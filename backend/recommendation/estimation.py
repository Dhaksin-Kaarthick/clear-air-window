"""Distance- and freshness-weighted ground-level AQI estimation and baseline comparison."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from recommendation.distance import calculate_distance_km, rank_stations_by_distance
from recommendation.freshness import FreshnessConfig, evaluate_reading_freshness
from recommendation.station_analysis import DisagreementConfig, analyze_station_disagreement

# Official Indian CPCB National Air Quality Index (NAQI) breakpoint tables.
# Format: (conc_low, conc_high, aqi_low, aqi_high)
CPCB_BREAKPOINTS: dict[str, list[tuple[float, float, int, int]]] = {
    "pm25": [
        (0.0, 30.0, 0, 50),
        (30.0, 60.0, 51, 100),
        (60.0, 90.0, 101, 200),
        (90.0, 120.0, 201, 300),
        (120.0, 250.0, 301, 400),
        (250.0, 380.0, 401, 500),
    ],
    "pm10": [
        (0.0, 50.0, 0, 50),
        (50.0, 100.0, 51, 100),
        (100.0, 250.0, 101, 200),
        (250.0, 350.0, 201, 300),
        (350.0, 430.0, 301, 400),
        (430.0, 510.0, 401, 500),
    ],
    "no2": [
        (0.0, 40.0, 0, 50),
        (40.0, 80.0, 51, 100),
        (80.0, 180.0, 101, 200),
        (180.0, 280.0, 201, 300),
        (280.0, 400.0, 301, 400),
        (400.0, 520.0, 401, 500),
    ],
    "so2": [
        (0.0, 40.0, 0, 50),
        (40.0, 80.0, 51, 100),
        (80.0, 380.0, 101, 200),
        (380.0, 800.0, 201, 300),
        (800.0, 1600.0, 301, 400),
        (1600.0, 2400.0, 401, 500),
    ],
    "o3": [
        (0.0, 50.0, 0, 50),
        (50.0, 100.0, 51, 100),
        (100.0, 168.0, 101, 200),
        (168.0, 208.0, 201, 300),
        (208.0, 748.0, 301, 400),
        (748.0, 1000.0, 401, 500),
    ],
    # CO in mg/m3
    "co": [
        (0.0, 1.0, 0, 50),
        (1.0, 2.0, 51, 100),
        (2.0, 10.0, 101, 200),
        (10.0, 17.0, 201, 300),
        (17.0, 34.0, 301, 400),
        (34.0, 51.0, 401, 500),
    ],
}

CPCB_CATEGORIES: list[tuple[int, int, str, str]] = [
    (0, 50, "Good", "Minimal impact."),
    (51, 100, "Satisfactory", "Minor breathing discomfort to sensitive people."),
    (101, 200, "Moderately Polluted", "Breathing discomfort to people with lung/heart disease."),
    (201, 300, "Poor", "Breathing discomfort to most people on prolonged exposure."),
    (301, 400, "Very Poor", "Respiratory illness on prolonged exposure; avoid strenuous outdoor activity."),
    (401, 500, "Severe", "Affects healthy people and seriously impacts those with existing conditions."),
]


@dataclass(frozen=True)
class EstimationConfig:
    """Configurable parameters for distance- and freshness-weighted estimation."""

    max_distance_km: float = 25.0
    epsilon_km: float = 0.5
    compatible_aqi_scale: str = "CPCB"
    freshness: FreshnessConfig = field(default_factory=FreshnessConfig)
    disagreement: DisagreementConfig = field(default_factory=DisagreementConfig)


def classify_cpcb_aqi(aqi_value: float | int | None) -> dict[str, str] | None:
    """Return CPCB AQI category and health advisory text for a numeric AQI value."""
    if aqi_value is None or isinstance(aqi_value, bool):
        return None
    rounded = max(0, min(500, int(round(float(aqi_value)))))
    for low, high, category, impact in CPCB_CATEGORIES:
        if low <= rounded <= high:
            return {"category": category, "health_impact": impact}
    return {"category": "Severe", "health_impact": CPCB_CATEGORIES[-1][3]}


def _valid_numeric(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    if math.isnan(parsed) or math.isinf(parsed) or parsed < 0:
        return None
    return parsed


def calculate_cpcb_sub_index(pollutant: str, concentration: Any) -> int | None:
    """Compute CPCB sub-index for a single compatible pollutant concentration."""
    value = _valid_numeric(concentration)
    if value is None:
        return None
    breakpoints = CPCB_BREAKPOINTS.get(pollutant.lower())
    if not breakpoints:
        return None

    for c_low, c_high, i_low, i_high in breakpoints:
        if c_low <= value <= c_high:
            sub_index = ((i_high - i_low) / (c_high - c_low)) * (value - c_low) + i_low
            return int(round(sub_index))

    # Above highest defined breakpoint range -> cap at CPCB maximum 500.
    return 500


def _extract_compatible_pollutants(reading: dict[str, Any]) -> dict[str, float]:
    """Extract validated non-negative concentrations for known CPCB pollutants."""
    raw_map: dict[str, Any] = {}
    pollutant_values = reading.get("pollutant_values")
    if isinstance(pollutant_values, dict):
        for key, val in pollutant_values.items():
            raw_map[str(key).lower()] = val

    for key in ("pm25", "pm10", "no2", "so2", "o3", "co"):
        if reading.get(key) is not None and key not in raw_map:
            raw_map[key] = reading.get(key)

    valid: dict[str, float] = {}
    for pollutant, raw_val in raw_map.items():
        if pollutant not in CPCB_BREAKPOINTS:
            continue
        parsed = _valid_numeric(raw_val)
        if parsed is not None:
            valid[pollutant] = parsed
    return valid


def derive_station_aqi(
    reading: dict[str, Any],
    compatible_scale: str = "CPCB",
) -> dict[str, Any] | None:
    """Derive a compatible AQI value for a station reading.

    Never treats raw PM2.5 concentration as AQI. Uses an explicit compatible AQI
    when marked as compatible_scale, or computes CPCB sub-indices from concentrations.
    """
    if not isinstance(reading, dict):
        return None

    official_aqi = _valid_numeric(reading.get("aqi"))
    scale = str(reading.get("aqi_scale", "")).strip().upper()
    if official_aqi is not None and (not scale or scale == compatible_scale.upper()):
        bounded_aqi = int(round(min(500.0, official_aqi)))
        return {
            "aqi": bounded_aqi,
            "basis": "OFFICIAL_AQI",
            "dominant_pollutant": reading.get("dominant_pollutant"),
            "sub_indices": {},
            "pollutants": _extract_compatible_pollutants(reading),
        }

    pollutants = _extract_compatible_pollutants(reading)
    sub_indices: dict[str, int] = {}
    for pollutant, conc in pollutants.items():
        sub_idx = calculate_cpcb_sub_index(pollutant, conc)
        if sub_idx is not None:
            sub_indices[pollutant] = sub_idx

    if not sub_indices:
        return None

    dominant = max(sub_indices, key=lambda name: sub_indices[name])
    return {
        "aqi": sub_indices[dominant],
        "basis": "CPCB_SUB_INDEX",
        "dominant_pollutant": dominant,
        "sub_indices": sub_indices,
        "pollutants": pollutants,
    }


def latest_readings_by_station(
    readings: list[dict[str, Any]],
    reference_time: datetime | None = None,
    freshness_config: FreshnessConfig | None = None,
) -> dict[str, dict[str, Any]]:
    """Select the newest valid reading per station based on measurement timestamp."""
    latest: dict[str, dict[str, Any]] = {}
    for reading in readings:
        if not isinstance(reading, dict):
            continue
        station_id = reading.get("station_id")
        if not station_id:
            continue
        freshness = evaluate_reading_freshness(
            reading,
            reference_time=reference_time,
            config=freshness_config,
        )
        if not freshness["valid"]:
            continue
        sid = str(station_id)
        existing = latest.get(sid)
        if existing is None or freshness["age_minutes"] < existing["freshness"]["age_minutes"]:
            latest[sid] = {
                "reading": reading,
                "freshness": freshness,
            }
    return latest


def estimate_ground_aqi(
    ground: dict[str, Any],
    stations: list[dict[str, Any]],
    readings: list[dict[str, Any]],
    reference_time: datetime | None = None,
    config: EstimationConfig | None = None,
) -> dict[str, Any]:
    """Estimate ground-level AQI using inverse-distance and freshness weighting.

    Formula:
      D_i = 1 / (d_i + epsilon)^2
      W_i = D_i * F_i
      Estimated_AQI = SUM(W_i * AQI_i) / SUM(W_i)
    """
    cfg = config or EstimationConfig()
    now = reference_time or datetime.now(timezone.utc)

    ranked_stations = rank_stations_by_distance(
        ground,
        stations,
        max_distance_km=cfg.max_distance_km,
    )
    latest_map = latest_readings_by_station(
        readings,
        reference_time=now,
        freshness_config=cfg.freshness,
    )

    usable_entries: list[dict[str, Any]] = []
    excluded_stations: list[dict[str, Any]] = []

    for entry in ranked_stations:
        sid = entry["station_id"]
        distance_km = entry["raw_distance_km"]
        latest = latest_map.get(sid)
        if latest is None:
            excluded_stations.append({"station_id": sid, "reason": "No valid timestamped reading"})
            continue

        freshness = latest["freshness"]
        if not freshness["is_usable"]:
            excluded_stations.append({"station_id": sid, "reason": freshness["reason"]})
            continue

        aqi_info = derive_station_aqi(
            latest["reading"],
            compatible_scale=cfg.compatible_aqi_scale,
        )
        if aqi_info is None:
            excluded_stations.append({"station_id": sid, "reason": "No compatible pollutant or AQI values"})
            continue

        d_weight = 1.0 / ((distance_km + cfg.epsilon_km) ** 2)
        combined_weight = d_weight * freshness["freshness_score"]
        if combined_weight <= 0:
            excluded_stations.append({"station_id": sid, "reason": "Zero combined weight"})
            continue

        usable_entries.append(
            {
                "station_id": sid,
                "station": entry["station"],
                "distance_km": entry["distance_km"],
                "raw_distance_km": distance_km,
                "last_reported": latest["reading"].get("timestamp"),
                "age_minutes": freshness["age_minutes"],
                "freshness": freshness["category"],
                "freshness_score": freshness["freshness_score"],
                "distance_weight": round(d_weight, 6),
                "weight": round(combined_weight, 6),
                "raw_weight": combined_weight,
                "aqi": aqi_info["aqi"],
                "aqi_basis": aqi_info["basis"],
                "dominant_pollutant": aqi_info["dominant_pollutant"],
                "pollutants": aqi_info["pollutants"],
            }
        )

    if not usable_entries:
        return {
            "status": "INSUFFICIENT_DATA",
            "estimated_aqi": None,
            "is_estimated": False,
            "aqi_basis": "INSUFFICIENT_DATA",
            "cpcb_category": None,
            "pollutant_estimates": {},
            "stations_considered": [],
            "excluded_stations": excluded_stations,
            "disagreement": analyze_station_disagreement([], config=cfg.disagreement),
            "coverage": {
                "total_stations_provided": len(stations),
                "stations_within_radius": len(ranked_stations),
                "usable_station_count": 0,
                "nearest_station_distance_km": ranked_stations[0]["distance_km"] if ranked_stations else None,
                "oldest_reading_age_minutes": None,
            },
            "warnings": [
                f"Insufficient usable station measurements within {cfg.max_distance_km} km "
                f"and {cfg.freshness.stale_max_minutes} minutes."
            ],
        }

    total_weight = sum(item["raw_weight"] for item in usable_entries)
    estimated_aqi = int(
        round(sum(item["raw_weight"] * item["aqi"] for item in usable_entries) / total_weight)
    )

    # Normalize reported weights so callers can inspect relative station contributions.
    for item in usable_entries:
        item["normalized_weight"] = round(item["raw_weight"] / total_weight, 4)

    # Estimate compatible pollutant concentrations independently per pollutant.
    pollutant_estimates: dict[str, float] = {}
    for pollutant in ("pm25", "pm10", "no2", "so2", "o3", "co"):
        p_entries = [item for item in usable_entries if pollutant in item["pollutants"]]
        if not p_entries:
            continue
        p_weight_sum = sum(item["raw_weight"] for item in p_entries)
        if p_weight_sum > 0:
            est = sum(item["raw_weight"] * item["pollutants"][pollutant] for item in p_entries) / p_weight_sum
            pollutant_estimates[pollutant] = round(est, 2)

    bases = {item["aqi_basis"] for item in usable_entries}
    aqi_basis = next(iter(bases)) if len(bases) == 1 else "MIXED_COMPATIBLE_CPCB"

    disagreement = analyze_station_disagreement(
        usable_entries,
        value_key="aqi",
        config=cfg.disagreement,
    )

    warnings = list(disagreement["warnings"])
    stale_stations = [item["station_id"] for item in usable_entries if item["freshness"] == "STALE"]
    if stale_stations:
        warnings.append(
            f"Stale readings (> {cfg.freshness.aging_max_minutes} min) used from station(s): "
            f"{', '.join(stale_stations)}."
        )

    return {
        "status": "ESTIMATED",
        "estimated_aqi": estimated_aqi,
        "is_estimated": True,
        "aqi_basis": aqi_basis,
        "cpcb_category": classify_cpcb_aqi(estimated_aqi),
        "pollutant_estimates": pollutant_estimates,
        "stations_considered": usable_entries,
        "excluded_stations": excluded_stations,
        "disagreement": disagreement,
        "coverage": {
            "total_stations_provided": len(stations),
            "stations_within_radius": len(ranked_stations),
            "usable_station_count": len(usable_entries),
            "nearest_station_distance_km": min(item["distance_km"] for item in usable_entries),
            "oldest_reading_age_minutes": max(item["age_minutes"] for item in usable_entries),
        },
        "warnings": warnings,
    }


def estimate_nearest_station_baseline(
    ground: dict[str, Any],
    stations: list[dict[str, Any]],
    readings: list[dict[str, Any]],
    reference_time: datetime | None = None,
    config: EstimationConfig | None = None,
) -> dict[str, Any]:
    """Baseline algorithm: blindly selects the nearest station with any valid reading."""
    cfg = config or EstimationConfig()
    now = reference_time or datetime.now(timezone.utc)
    ranked = rank_stations_by_distance(ground, stations, max_distance_km=None)
    latest_map = latest_readings_by_station(
        readings,
        reference_time=now,
        freshness_config=cfg.freshness,
    )

    for entry in ranked:
        sid = entry["station_id"]
        latest = latest_map.get(sid)
        if latest is None:
            continue
        aqi_info = derive_station_aqi(
            latest["reading"],
            compatible_scale=cfg.compatible_aqi_scale,
        )
        if aqi_info is None:
            continue
        return {
            "station_id": sid,
            "distance_km": entry["distance_km"],
            "estimated_aqi": aqi_info["aqi"],
            "age_minutes": latest["freshness"]["age_minutes"],
            "freshness": latest["freshness"]["category"],
            "is_stale_or_expired": latest["freshness"]["category"] in {"STALE", "EXPIRED"},
            "exceeds_max_distance": entry["raw_distance_km"] > cfg.max_distance_km,
        }

    return {
        "station_id": None,
        "distance_km": None,
        "estimated_aqi": None,
        "age_minutes": None,
        "freshness": "NONE",
        "is_stale_or_expired": False,
        "exceeds_max_distance": False,
    }


def compare_with_baseline(
    ground: dict[str, Any],
    stations: list[dict[str, Any]],
    readings: list[dict[str, Any]],
    reference_time: datetime | None = None,
    config: EstimationConfig | None = None,
) -> dict[str, Any]:
    """Compare nearest-station baseline against distance+freshness-aware estimation."""
    proposed = estimate_ground_aqi(
        ground,
        stations,
        readings,
        reference_time=reference_time,
        config=config,
    )
    baseline = estimate_nearest_station_baseline(
        ground,
        stations,
        readings,
        reference_time=reference_time,
        config=config,
    )

    p_aqi = proposed["estimated_aqi"]
    b_aqi = baseline["estimated_aqi"]
    diff = (p_aqi - b_aqi) if (p_aqi is not None and b_aqi is not None) else None

    observations: list[str] = []
    if baseline["is_stale_or_expired"] and p_aqi is None:
        observations.append("Proposed model rejected expired nearest-station reading; baseline still used it.")
    elif baseline["is_stale_or_expired"]:
        observations.append("Nearest station is stale/expired; proposed model down-weighted or replaced it.")
    if baseline["exceeds_max_distance"] and p_aqi is None:
        observations.append("Nearest station exceeds max_distance_km threshold; proposed model marked insufficient data.")
    if diff is not None and abs(diff) >= 20:
        observations.append(f"Proposed estimate differs from nearest-station baseline by {diff:+d} AQI points.")

    return {
        "ground_id": ground.get("ground_id"),
        "baseline_nearest": baseline,
        "proposed_weighted": {
            "estimated_aqi": p_aqi,
            "usable_station_count": proposed["coverage"]["usable_station_count"],
            "nearest_station_distance_km": proposed["coverage"]["nearest_station_distance_km"],
            "status": proposed["status"],
        },
        "aqi_difference": diff,
        "observations": observations,
    }
