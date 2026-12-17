"""Unit tests for temporal freshness decay and timestamp validation (synthetic fixtures)."""

from __future__ import annotations

import math
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from recommendation.freshness import (  # noqa: E402
    FreshnessConfig,
    calculate_freshness_score,
    evaluate_reading_freshness,
)


def test_fresh_reading_score_and_category() -> None:
    """Test 4: Fresh readings produce high exponential decay score and FRESH category."""
    now = datetime(2026, 12, 17, 7, 0, 0, tzinfo=timezone.utc)
    reading = {
        "station_id": "S-SYNTH-1",
        "timestamp": "2026-12-17T06:50:00Z",
        # Deliberately different ingestion_timestamp to confirm it is ignored
        "ingestion_timestamp": "2026-12-17T07:00:00Z",
    }

    result = evaluate_reading_freshness(reading, reference_time=now)
    assert result["valid"] is True
    assert result["is_usable"] is True
    assert result["age_minutes"] == 10.0
    assert result["category"] == "FRESH"
    assert math.isclose(result["freshness_score"], math.exp(-10.0 / 60.0), rel_tol=1e-5)


def test_aging_stale_and_expired_readings() -> None:
    """Test 5: Threshold classification distinguishes AGING, STALE, and EXPIRED."""
    now = datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc)
    cfg = FreshnessConfig(tau_minutes=60.0, fresh_max_minutes=30.0, aging_max_minutes=90.0, stale_max_minutes=180.0)

    aging = evaluate_reading_freshness(
        {"timestamp": (now - timedelta(minutes=60)).isoformat()},
        reference_time=now,
        config=cfg,
    )
    assert aging["category"] == "AGING"
    assert aging["is_usable"] is True

    stale = evaluate_reading_freshness(
        {"timestamp": (now - timedelta(minutes=150)).isoformat()},
        reference_time=now,
        config=cfg,
    )
    assert stale["category"] == "STALE"
    assert stale["is_usable"] is True

    expired = evaluate_reading_freshness(
        {"timestamp": (now - timedelta(minutes=240)).isoformat()},
        reference_time=now,
        config=cfg,
    )
    assert expired["category"] == "EXPIRED"
    assert expired["is_usable"] is False


def test_invalid_naive_and_future_timestamps_rejected() -> None:
    """Test 6: Missing, malformed, timezone-naive, and future timestamps are rejected."""
    now = datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc)

    # Timezone-offset aware timestamp works cleanly (+05:30 = 09:45 UTC -> 15 min old)
    offset_result = evaluate_reading_freshness(
        {"timestamp": "2026-12-17T15:15:00+05:30"},
        reference_time=now,
    )
    assert offset_result["valid"] is True
    assert offset_result["age_minutes"] == 15.0

    for bad_ts in [
        None,
        "",
        "not-a-timestamp",
        "2026-12-17T09:50:00",  # naive (no tz)
        (now + timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M:%SZ"),  # future
    ]:
        res = evaluate_reading_freshness({"timestamp": bad_ts}, reference_time=now)
        assert res["valid"] is False
        assert res["is_usable"] is False
        assert res["freshness_score"] == 0.0
        assert res["category"] == "INVALID"


def test_calculate_freshness_score_tau_validation() -> None:
    """Non-positive tau raises ValueError; negative age yields 0.0."""
    assert calculate_freshness_score(-5.0, tau_minutes=60.0) == 0.0
    try:
        calculate_freshness_score(10.0, tau_minutes=0.0)
        raise AssertionError("Expected ValueError for tau_minutes <= 0")
    except ValueError:
        pass
