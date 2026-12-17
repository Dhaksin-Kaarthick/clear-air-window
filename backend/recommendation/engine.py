"""Complete Clear Air Window AQI intelligence and recommendation engine."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from recommendation.confidence import ConfidenceConfig, compute_confidence
from recommendation.estimation import (
    EstimationConfig,
    compare_with_baseline,
    estimate_ground_aqi,
)
from recommendation.time_recommendation import (
    DECISION_SUPPORT_NOTICE,
    TimeRecommendationConfig,
    evaluate_practice_windows,
)


@dataclass(frozen=True)
class RecommendationConfig:
    """Top-level configuration for the recommendation engine."""

    estimation: EstimationConfig = field(default_factory=EstimationConfig)
    confidence: ConfidenceConfig = field(default_factory=ConfidenceConfig)
    time_recommendation: TimeRecommendationConfig = field(default_factory=TimeRecommendationConfig)
    min_comparison_confidence: int = 40


def _deduplicate_preserve_order(items: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        if item and item not in seen:
            seen.add(item)
            result.append(item)
    return result


def _build_reason(
    estimation: dict[str, Any],
    confidence: dict[str, Any],
    window_eval: dict[str, Any],
) -> str:
    if estimation.get("estimated_aqi") is None:
        return (
            "Insufficient usable station measurements nearby to estimate ground-level air quality."
        )

    usable_count = estimation["coverage"]["usable_station_count"]
    nearest_km = estimation["coverage"]["nearest_station_distance_km"]
    disagreement_level = estimation["disagreement"]["level"]
    conf_level = confidence["level"]
    rec_win = window_eval.get("recommended_window")

    parts = [
        f"Estimated AQI {estimation['estimated_aqi']} from {usable_count} station(s) "
        f"(nearest {nearest_km} km, confidence {conf_level} [{confidence['score']}/100])."
    ]
    if disagreement_level == "HIGH":
        parts.append("Nearby stations show high disagreement; interpret cautiously.")
    if rec_win is not None:
        parts.append(f"Best candidate window: {rec_win['start']}–{rec_win['end']}.")
    else:
        parts.append("No suitable practice window could be confirmed from available evidence.")
    return " ".join(parts)


def evaluate_single_ground(
    ground: dict[str, Any],
    stations: list[dict[str, Any]],
    readings: list[dict[str, Any]],
    reference_time: datetime | None = None,
    config: RecommendationConfig | None = None,
    forecast_data: dict[str, Any] | None = None,
    historical_patterns: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run full spatial, temporal, confidence, window, and baseline evaluation for one ground."""
    cfg = config or RecommendationConfig()
    now = reference_time or datetime.now(timezone.utc)
    ground_id = ground.get("ground_id")
    ground_name = ground.get("ground_name")

    estimation = estimate_ground_aqi(
        ground=ground,
        stations=stations,
        readings=readings,
        reference_time=now,
        config=cfg.estimation,
    )
    confidence = compute_confidence(
        ground=ground,
        estimation_result=estimation,
        config=cfg.confidence,
    )
    window_eval = evaluate_practice_windows(
        ground_id=ground_id,
        estimation_result=estimation,
        confidence_result=confidence,
        reference_time=now,
        forecast_data=forecast_data,
        historical_patterns=historical_patterns,
        config=cfg.time_recommendation,
    )
    baseline_comparison = compare_with_baseline(
        ground=ground,
        stations=stations,
        readings=readings,
        reference_time=now,
        config=cfg.estimation,
    )

    stations_used = [
        {
            "station_id": s["station_id"],
            "distance_km": s["distance_km"],
            "last_reported": s["last_reported"],
            "age_minutes": s["age_minutes"],
            "freshness": s["freshness"],
            "freshness_score": s["freshness_score"],
            "weight": s.get("normalized_weight", s["weight"]),
            "aqi": s["aqi"],
        }
        for s in estimation["stations_considered"]
    ]

    warnings = _deduplicate_preserve_order(
        list(estimation.get("warnings") or []) + list(confidence.get("warnings") or [])
    )

    return {
        "ground_id": ground_id,
        "ground_name": ground_name,
        "estimated_aqi": estimation["estimated_aqi"],
        "is_estimated": estimation["is_estimated"],
        "aqi_basis": estimation["aqi_basis"],
        "cpcb_category": estimation["cpcb_category"],
        "pollutant_estimates": estimation["pollutant_estimates"],
        # String confidence preserves Member 1 API contract; confidence_details provides rich object
        "confidence": confidence["level"],
        "confidence_score": confidence["score"],
        "confidence_details": {
            "score": confidence["score"],
            "level": confidence["level"],
            "factors": confidence["factors"],
        },
        "recommended_window": window_eval["recommended_window"],
        "suitable_windows": window_eval["suitable_windows"],
        "windows_evaluated": window_eval["windows_evaluated"],
        "stations_used": stations_used,
        "usable_station_count": estimation["coverage"]["usable_station_count"],
        "nearest_station_distance_km": estimation["coverage"]["nearest_station_distance_km"],
        "oldest_reading_age_minutes": estimation["coverage"]["oldest_reading_age_minutes"],
        "disagreement": estimation["disagreement"],
        "baseline_comparison": baseline_comparison,
        "warnings": warnings,
        "decision_support_notice": DECISION_SUPPORT_NOTICE,
        "reason": _build_reason(estimation, confidence, window_eval),
        "comparison_status": "INCONCLUSIVE",
        "rank": None,
    }


def generate_recommendations(
    grounds: list[dict[str, Any]],
    stations: list[dict[str, Any]],
    readings: list[dict[str, Any]],
    reference_time: datetime | None = None,
    config: RecommendationConfig | None = None,
    forecast_data: dict[str, Any] | None = None,
    historical_patterns: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Evaluate and compare all cricket grounds, ranking only evidence-supported grounds.

    Matches Member 1's `recommendation.engine_interface` entrypoint signature.
    """
    if not grounds:
        return []

    cfg = config or RecommendationConfig()
    now = reference_time or datetime.now(timezone.utc)

    results = [
        evaluate_single_ground(
            ground=ground,
            stations=stations,
            readings=readings,
            reference_time=now,
            config=cfg,
            forecast_data=forecast_data,
            historical_patterns=historical_patterns,
        )
        for ground in grounds
    ]

    comparable = [
        item
        for item in results
        if item["estimated_aqi"] is not None
        and item["confidence_score"] >= cfg.min_comparison_confidence
    ]
    comparable.sort(
        key=lambda item: (
            item["estimated_aqi"],
            -item["confidence_score"],
            item["nearest_station_distance_km"] if item["nearest_station_distance_km"] is not None else float("inf"),
        )
    )

    for idx, item in enumerate(comparable, start=1):
        item["rank"] = idx
        item["comparison_status"] = "RANKED"

    return results


def compare_grounds(
    grounds: list[dict[str, Any]],
    stations: list[dict[str, Any]],
    readings: list[dict[str, Any]],
    reference_time: datetime | None = None,
    config: RecommendationConfig | None = None,
    forecast_data: dict[str, Any] | None = None,
    historical_patterns: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compare multiple grounds and return ranked candidates plus inconclusive grounds."""
    evaluated = generate_recommendations(
        grounds=grounds,
        stations=stations,
        readings=readings,
        reference_time=reference_time,
        config=config,
        forecast_data=forecast_data,
        historical_patterns=historical_patterns,
    )
    ranked = [g for g in evaluated if g["comparison_status"] == "RANKED"]
    ranked.sort(key=lambda g: g["rank"] or 9999)
    inconclusive = [g for g in evaluated if g["comparison_status"] == "INCONCLUSIVE"]

    return {
        "best_ground_id": ranked[0]["ground_id"] if ranked else None,
        "ranked_grounds": ranked,
        "inconclusive_grounds": inconclusive,
        "all_grounds": evaluated,
        "comparison_supported": len(ranked) >= 2,
        "decision_support_notice": DECISION_SUPPORT_NOTICE,
    }
