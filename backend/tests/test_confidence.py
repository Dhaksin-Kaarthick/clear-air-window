"""Unit tests for confidence scoring rules and edge cases (synthetic fixtures)."""

from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from recommendation.confidence import ConfidenceConfig, compute_confidence  # noqa: E402
from recommendation.estimation import estimate_ground_aqi  # noqa: E402


def test_high_confidence_with_nearby_fresh_agreeing_distributed_stations() -> None:
    """Close, fresh, agreeing stations distributed around ground produce HIGH confidence."""
    now = datetime(2026, 12, 17, 7, 0, 0, tzinfo=timezone.utc)
    ground = {"ground_id": "G-SYNTH", "latitude": 28.6850, "longitude": 77.2070}
    # Distributed North-East, South-West, North-West within ~1.5 km
    stations = [
        {"station_id": "S1", "latitude": 28.6930, "longitude": 77.2150},
        {"station_id": "S2", "latitude": 28.6770, "longitude": 77.1990},
        {"station_id": "S3", "latitude": 28.6930, "longitude": 77.1990},
    ]
    ts = (now - timedelta(minutes=8)).strftime("%Y-%m-%dT%H:%M:%SZ")
    readings = [
        {"station_id": "S1", "timestamp": ts, "pm25": 48.0, "pm10": 85.0},
        {"station_id": "S2", "timestamp": ts, "pm25": 50.0, "pm10": 88.0},
        {"station_id": "S3", "timestamp": ts, "pm25": 49.0, "pm10": 86.0},
    ]

    est = estimate_ground_aqi(ground, stations, readings, reference_time=now)
    conf = compute_confidence(ground, est)
    assert conf["score"] >= 80
    assert conf["level"] == "HIGH"


def test_low_aqi_does_not_create_high_confidence_and_single_stale_capped() -> None:
    """Test 12: Clean/low AQI with a single stale reading must remain LOW confidence."""
    now = datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc)
    ground = {"ground_id": "G-SYNTH", "latitude": 28.6850, "longitude": 77.2070}
    stations = [{"station_id": "S1", "latitude": 28.6860, "longitude": 77.2080}]
    stale_ts = (now - timedelta(minutes=150)).strftime("%Y-%m-%dT%H:%M:%SZ")
    readings = [{"station_id": "S1", "timestamp": stale_ts, "pm25": 10.0, "pm10": 20.0}]  # Very low AQI!

    est = estimate_ground_aqi(ground, stations, readings, reference_time=now)
    conf = compute_confidence(ground, est)
    assert est["estimated_aqi"] <= 50
    assert conf["score"] <= 45
    assert conf["level"] == "LOW"
    assert len(conf["warnings"]) >= 1


def test_conflicting_stations_reduce_confidence() -> None:
    """Conflicting readings between stations prevent HIGH confidence and add a warning."""
    now = datetime(2026, 12, 17, 7, 0, 0, tzinfo=timezone.utc)
    ground = {"ground_id": "G-SYNTH", "latitude": 28.6850, "longitude": 77.2070}
    stations = [
        {"station_id": "S1", "latitude": 28.6890, "longitude": 77.2110},
        {"station_id": "S2", "latitude": 28.6810, "longitude": 77.2030},
        {"station_id": "S3", "latitude": 28.6900, "longitude": 77.2000},
    ]
    ts = (now - timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M:%SZ")
    readings = [
        {"station_id": "S1", "timestamp": ts, "pm25": 35.0, "pm10": 60.0},
        {"station_id": "S2", "timestamp": ts, "pm25": 38.0, "pm10": 65.0},
        {"station_id": "S3", "timestamp": ts, "pm25": 180.0, "pm10": 310.0},
    ]

    est = estimate_ground_aqi(ground, stations, readings, reference_time=now)
    conf = compute_confidence(ground, est, config=ConfidenceConfig())
    assert conf["score"] <= 65
    assert conf["level"] != "HIGH"
    assert any("Conflicting" in w for w in conf["warnings"])


def test_insufficient_data_returns_zero_confidence() -> None:
    """Zero usable stations yields score 0 and INSUFFICIENT DATA."""
    ground = {"ground_id": "G-SYNTH", "latitude": 28.6850, "longitude": 77.2070}
    est = estimate_ground_aqi(ground, [], [])
    conf = compute_confidence(ground, est)
    assert conf["score"] == 0
    assert conf["level"] == "INSUFFICIENT DATA"
