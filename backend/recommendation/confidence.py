"""Confidence scoring (0-100) for ground-level air-quality estimates.

Prototype Scoring Model & Limitations:
- Combines six normalized dimensions (proximity, freshness, station count,
  inter-station agreement, pollutant availability, and geographic coverage).
- Confidence reflects spatial/temporal evidence quality, NEVER low AQI levels.
- Thresholds and weights are prototype heuristics and have NOT been
  statistically calibrated against reference ground-truth monitors.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from recommendation.distance import validate_coordinates


@dataclass(frozen=True)
class ConfidenceConfig:
    """Configurable weights, thresholds, and safety caps for confidence scoring."""

    high_min: int = 80
    moderate_min: int = 50
    low_min: int = 1

    weight_proximity: float = 25.0
    weight_freshness: float = 25.0
    weight_station_count: float = 15.0
    weight_agreement: float = 15.0
    weight_data_availability: float = 10.0
    weight_geographic_coverage: float = 10.0

    proximity_scale_km: float = 6.0
    ideal_station_count: int = 3

    # Safety caps preventing over-confident outputs from weak evidence
    single_station_max_score: int = 75
    single_stale_max_score: int = 45
    all_stale_max_score: int = 49
    high_disagreement_max_score: int = 65


def classify_confidence_level(score: int, config: ConfidenceConfig | None = None) -> str:
    """Map numeric 0-100 confidence score to HIGH, MODERATE, LOW, or INSUFFICIENT DATA."""
    cfg = config or ConfidenceConfig()
    if score <= 0:
        return "INSUFFICIENT DATA"
    if score >= cfg.high_min:
        return "HIGH"
    if score >= cfg.moderate_min:
        return "MODERATE"
    return "LOW"


def _compute_geographic_coverage_factor(
    ground: dict[str, Any],
    usable_stations: list[dict[str, Any]],
) -> float:
    """Score angular dispersion around the ground (0..1)."""
    count = len(usable_stations)
    if count == 0:
        return 0.0
    if count == 1:
        return 0.25

    g_coords = validate_coordinates(ground.get("latitude"), ground.get("longitude"))
    if g_coords is None:
        return 0.4

    bearings: list[float] = []
    for entry in usable_stations:
        station = entry.get("station") or {}
        s_coords = validate_coordinates(station.get("latitude"), station.get("longitude"))
        if s_coords is None:
            continue
        d_lon = s_coords[1] - g_coords[1]
        d_lat = s_coords[0] - g_coords[0]
        if abs(d_lon) < 1e-9 and abs(d_lat) < 1e-9:
            continue
        angle = math.degrees(math.atan2(d_lat, d_lon)) % 360.0
        bearings.append(angle)

    if len(bearings) < 2:
        return 0.45

    bearings.sort()
    gaps = [bearings[i + 1] - bearings[i] for i in range(len(bearings) - 1)]
    gaps.append(360.0 - bearings[-1] + bearings[0])
    max_gap = max(gaps)
    # 360 deg gap -> 0 spread; evenly spaced stations reduce max_gap toward 360/n
    angular_coverage = max(0.0, min(1.0, (360.0 - max_gap) / 240.0))
    station_factor = min(1.0, count / 3.0)
    return round(0.4 * station_factor + 0.6 * angular_coverage, 4)


def compute_confidence(
    ground: dict[str, Any],
    estimation_result: dict[str, Any],
    config: ConfidenceConfig | None = None,
) -> dict[str, Any]:
    """Compute a 0-100 confidence score, level, factor breakdown, and warnings."""
    cfg = config or ConfidenceConfig()
    usable = estimation_result.get("stations_considered") or []
    disagreement = estimation_result.get("disagreement") or {}

    if not usable or estimation_result.get("estimated_aqi") is None:
        return {
            "score": 0,
            "level": "INSUFFICIENT DATA",
            "factors": {
                "proximity": 0.0,
                "freshness": 0.0,
                "station_count": 0.0,
                "agreement": 0.0,
                "data_availability": 0.0,
                "geographic_coverage": 0.0,
            },
            "warnings": ["Insufficient data: no usable stations available to score confidence."],
        }

    warnings: list[str] = []

    # 1. Proximity factor (weighted average + nearest boost)
    nearest_km = min(float(s["distance_km"]) for s in usable)
    total_weight = sum(float(s.get("raw_weight") or s.get("weight") or 0.0) for s in usable)
    if total_weight > 0:
        weighted_dist = sum(
            float(s["distance_km"]) * float(s.get("raw_weight") or s.get("weight") or 0.0)
            for s in usable
        ) / total_weight
    else:
        weighted_dist = nearest_km
    proximity_factor = round(
        0.5 * math.exp(-nearest_km / cfg.proximity_scale_km)
        + 0.5 * math.exp(-weighted_dist / (cfg.proximity_scale_km * 1.5)),
        4,
    )

    # 2. Freshness factor
    if total_weight > 0:
        freshness_factor = sum(
            float(s["freshness_score"]) * float(s.get("raw_weight") or s.get("weight") or 0.0)
            for s in usable
        ) / total_weight
    else:
        freshness_factor = sum(float(s["freshness_score"]) for s in usable) / len(usable)
    freshness_factor = round(max(0.0, min(1.0, freshness_factor)), 4)

    # 3. Station count factor
    station_count_factor = round(min(1.0, len(usable) / max(1, cfg.ideal_station_count)), 4)

    # 4. Agreement factor
    disagreement_level = disagreement.get("level", "SINGLE_STATION")
    agreement_map = {
        "LOW": 1.0,
        "MODERATE": 0.6,
        "HIGH": 0.2,
        "SINGLE_STATION": 0.35,
        "INSUFFICIENT_DATA": 0.0,
    }
    agreement_factor = agreement_map.get(disagreement_level, 0.35)

    # 5. Data availability factor (completeness of core pollutants pm25 + pm10)
    completeness_scores: list[float] = []
    for entry in usable:
        pollutants = entry.get("pollutants") or {}
        has_pm25 = "pm25" in pollutants
        has_pm10 = "pm10" in pollutants
        if has_pm25 and has_pm10:
            completeness_scores.append(1.0)
        elif has_pm25 or has_pm10 or entry.get("aqi_basis") == "OFFICIAL_AQI":
            completeness_scores.append(0.65)
        else:
            completeness_scores.append(0.45)
    data_availability_factor = round(sum(completeness_scores) / len(completeness_scores), 4)
    if data_availability_factor < 0.9:
        warnings.append("Partial pollutant coverage at one or more stations reduces data completeness.")

    # 6. Geographic coverage factor
    geographic_coverage_factor = _compute_geographic_coverage_factor(ground, usable)

    raw_score = (
        cfg.weight_proximity * proximity_factor
        + cfg.weight_freshness * freshness_factor
        + cfg.weight_station_count * station_count_factor
        + cfg.weight_agreement * agreement_factor
        + cfg.weight_data_availability * data_availability_factor
        + cfg.weight_geographic_coverage * geographic_coverage_factor
    )
    score = int(round(max(1.0, min(100.0, raw_score))))

    # Apply conservative safety caps
    all_stale = all(entry.get("freshness") == "STALE" for entry in usable)
    if len(usable) == 1:
        if usable[0].get("freshness") == "STALE":
            score = min(score, cfg.single_stale_max_score)
            warnings.append("Single stale station reading limits confidence to LOW.")
        else:
            score = min(score, cfg.single_station_max_score)
            warnings.append("Single station coverage cannot yield HIGH confidence without corroboration.")
    elif all_stale:
        score = min(score, cfg.all_stale_max_score)
        warnings.append("All usable station readings are STALE; confidence capped at LOW.")

    if disagreement_level == "HIGH":
        score = min(score, cfg.high_disagreement_max_score)
        warnings.append("Conflicting station measurements capped confidence.")

    if nearest_km > 10.0:
        warnings.append(f"Nearest usable station is {nearest_km} km away; local microclimate may differ.")

    level = classify_confidence_level(score, config=cfg)
    return {
        "score": score,
        "level": level,
        "factors": {
            "proximity": proximity_factor,
            "freshness": freshness_factor,
            "station_count": station_count_factor,
            "agreement": agreement_factor,
            "data_availability": data_availability_factor,
            "geographic_coverage": geographic_coverage_factor,
        },
        "warnings": warnings,
    }
