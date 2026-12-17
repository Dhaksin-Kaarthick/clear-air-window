"""Reading freshness evaluation using exponential temporal decay."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any


@dataclass(frozen=True)
class FreshnessConfig:
    """Configurable thresholds for measurement freshness decay and categorization."""

    tau_minutes: float = 60.0
    fresh_max_minutes: float = 30.0
    aging_max_minutes: float = 90.0
    stale_max_minutes: float = 180.0


def parse_aware_timestamp(raw_timestamp: Any) -> datetime | None:
    """Parse a timezone-aware ISO-8601 string or datetime into UTC.

    Rejects missing, non-string, malformed, or timezone-naive timestamps.
    """
    if isinstance(raw_timestamp, datetime):
        if raw_timestamp.tzinfo is None:
            return None
        return raw_timestamp.astimezone(timezone.utc)

    if not isinstance(raw_timestamp, str) or not raw_timestamp.strip():
        return None

    candidate = raw_timestamp.strip()
    if candidate.endswith("Z"):
        candidate = candidate[:-1] + "+00:00"

    try:
        dt = datetime.fromisoformat(candidate)
    except ValueError:
        return None

    if dt.tzinfo is None:
        return None
    return dt.astimezone(timezone.utc)


def calculate_freshness_score(age_minutes: float, tau_minutes: float = 60.0) -> float:
    """Compute exponential temporal decay F_i = exp(-age_i / tau)."""
    if tau_minutes <= 0:
        raise ValueError("tau_minutes must be positive")
    if age_minutes < 0:
        return 0.0
    return round(math.exp(-age_minutes / tau_minutes), 6)


def classify_freshness(
    age_minutes: float,
    config: FreshnessConfig | None = None,
) -> str:
    """Classify reading age into FRESH, AGING, STALE, or EXPIRED."""
    cfg = config or FreshnessConfig()
    if age_minutes <= cfg.fresh_max_minutes:
        return "FRESH"
    if age_minutes <= cfg.aging_max_minutes:
        return "AGING"
    if age_minutes <= cfg.stale_max_minutes:
        return "STALE"
    return "EXPIRED"


def evaluate_reading_freshness(
    reading: dict[str, Any],
    reference_time: datetime | None = None,
    config: FreshnessConfig | None = None,
) -> dict[str, Any]:
    """Evaluate freshness strictly from the original measurement timestamp.

    Never falls back to database ingestion_timestamp. Rejects future or invalid timestamps.
    """
    cfg = config or FreshnessConfig()
    now = reference_time or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    else:
        now = now.astimezone(timezone.utc)

    raw_ts = reading.get("timestamp") if isinstance(reading, dict) else None
    measured_at = parse_aware_timestamp(raw_ts)
    if measured_at is None:
        return {
            "valid": False,
            "is_usable": False,
            "age_minutes": None,
            "freshness_score": 0.0,
            "category": "INVALID",
            "reason": "Missing or invalid timezone-aware measurement timestamp",
        }

    age_minutes = round((now - measured_at).total_seconds() / 60.0, 2)
    if age_minutes < 0:
        return {
            "valid": False,
            "is_usable": False,
            "age_minutes": age_minutes,
            "freshness_score": 0.0,
            "category": "INVALID",
            "reason": "Measurement timestamp is in the future relative to evaluation time",
        }

    category = classify_freshness(age_minutes, config=cfg)
    score = calculate_freshness_score(age_minutes, tau_minutes=cfg.tau_minutes)
    is_usable = category != "EXPIRED"

    return {
        "valid": True,
        "is_usable": is_usable,
        "age_minutes": age_minutes,
        "freshness_score": score,
        "category": category,
        "reason": None if is_usable else f"Reading expired (age {age_minutes} min > {cfg.stale_max_minutes} min)",
    }
