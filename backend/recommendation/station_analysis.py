"""Inter-station measurement comparison, outlier detection, and disagreement analysis."""

from __future__ import annotations

import statistics
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class DisagreementConfig:
    """Configurable thresholds for classifying inter-station disagreement."""

    low_cv_threshold: float = 0.12
    moderate_cv_threshold: float = 0.25
    low_spread_threshold: float = 20.0
    moderate_spread_threshold: float = 50.0
    modified_z_threshold: float = 3.5
    zero_mad_abs_threshold: float = 35.0
    zero_mad_rel_threshold: float = 0.35


def _detect_outliers(
    station_values: list[tuple[str, float]],
    median_val: float,
    config: DisagreementConfig,
) -> list[dict[str, Any]]:
    """Identify statistical outliers without discarding them from reporting."""
    if len(station_values) < 3:
        return []

    abs_deviations = [abs(val - median_val) for _, val in station_values]
    mad = statistics.median(abs_deviations)
    outliers: list[dict[str, Any]] = []

    for station_id, value in station_values:
        deviation = abs(value - median_val)
        if mad > 0:
            modified_z = (0.6745 * deviation) / mad
            if modified_z >= config.modified_z_threshold:
                outliers.append(
                    {
                        "station_id": station_id,
                        "value": round(value, 2),
                        "deviation_from_median": round(value - median_val, 2),
                        "modified_z_score": round(modified_z, 2),
                    }
                )
        else:
            rel_threshold = max(
                config.zero_mad_abs_threshold,
                abs(median_val) * config.zero_mad_rel_threshold,
            )
            if deviation >= rel_threshold:
                outliers.append(
                    {
                        "station_id": station_id,
                        "value": round(value, 2),
                        "deviation_from_median": round(value - median_val, 2),
                        "modified_z_score": None,
                    }
                )

    return outliers


def analyze_station_disagreement(
    station_readings: list[dict[str, Any]],
    value_key: str = "aqi",
    config: DisagreementConfig | None = None,
) -> dict[str, Any]:
    """Compare measurements across stations and classify disagreement.

    Does not discard outlier stations automatically; instead returns flagged
    outliers, summary statistics, disagreement classification, and warnings.
    """
    cfg = config or DisagreementConfig()
    pairs: list[tuple[str, float]] = []

    for item in station_readings:
        if not isinstance(item, dict):
            continue
        sid = item.get("station_id")
        val = item.get(value_key)
        if sid is None or val is None or isinstance(val, bool):
            continue
        try:
            numeric = float(val)
        except (TypeError, ValueError):
            continue
        pairs.append((str(sid), numeric))

    count = len(pairs)
    if count == 0:
        return {
            "station_count": 0,
            "mean": None,
            "median": None,
            "std_dev": None,
            "cv": None,
            "spread": None,
            "outliers": [],
            "level": "INSUFFICIENT_DATA",
            "warnings": ["No valid station measurements available for comparison."],
        }

    values = [v for _, v in pairs]
    mean_val = statistics.mean(values)
    median_val = statistics.median(values)

    if count == 1:
        return {
            "station_count": 1,
            "mean": round(mean_val, 2),
            "median": round(median_val, 2),
            "std_dev": 0.0,
            "cv": 0.0 if mean_val > 0 else None,
            "spread": 0.0,
            "outliers": [],
            "level": "SINGLE_STATION",
            "warnings": ["Only one usable station available; inter-station agreement cannot be verified."],
        }

    std_dev = statistics.stdev(values)
    spread = max(values) - min(values)
    cv = (std_dev / mean_val) if mean_val > 0 else None
    outliers = _detect_outliers(pairs, median_val, cfg)

    if (
        (cv is not None and cv >= cfg.moderate_cv_threshold)
        or spread >= cfg.moderate_spread_threshold
        or len(outliers) > 0
    ):
        level = "HIGH"
    elif (
        (cv is not None and cv >= cfg.low_cv_threshold)
        or spread >= cfg.low_spread_threshold
    ):
        level = "MODERATE"
    else:
        level = "LOW"

    warnings: list[str] = []
    if level == "HIGH":
        warnings.append(
            f"High disagreement across stations (spread={round(spread, 1)}, "
            f"mean={round(mean_val, 1)}, median={round(median_val, 1)})."
        )
    elif level == "MODERATE":
        warnings.append(
            f"Moderate variation across stations (spread={round(spread, 1)})."
        )
    if outliers:
        outlier_ids = ", ".join(o["station_id"] for o in outliers)
        warnings.append(f"Potential outlier reading(s) flagged at station(s): {outlier_ids}.")

    return {
        "station_count": count,
        "mean": round(mean_val, 2),
        "median": round(median_val, 2),
        "std_dev": round(std_dev, 2),
        "cv": round(cv, 4) if cv is not None else None,
        "spread": round(spread, 2),
        "outliers": outliers,
        "level": level,
        "warnings": warnings,
    }
