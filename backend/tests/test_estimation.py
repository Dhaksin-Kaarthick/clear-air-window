"""Unit tests for AQI estimation, CPCB sub-indices, station disagreement, and baseline comparison.

All fixtures in this file are synthetic sample data.
"""

from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from recommendation.estimation import (  # noqa: E402
    EstimationConfig,
    calculate_cpcb_sub_index,
    compare_with_baseline,
    derive_station_aqi,
    estimate_ground_aqi,
)
from recommendation.station_analysis import analyze_station_disagreement  # noqa: E402


def test_cpcb_sub_index_never_treats_pm25_concentration_as_aqi() -> None:
    """PM2.5 concentration of 45 ug/m3 maps to CPCB Satisfactory AQI (~76), not 45."""
    sub_idx = calculate_cpcb_sub_index("pm25", 45.0)
    assert sub_idx is not None
    assert 74 <= sub_idx <= 78

    derived = derive_station_aqi({"pm25": 45.0, "pm10": 80.0})
    assert derived is not None
    assert derived["basis"] == "CPCB_SUB_INDEX"
    assert derived["aqi"] == max(calculate_cpcb_sub_index("pm25", 45.0), calculate_cpcb_sub_index("pm10", 80.0))


def test_missing_and_invalid_pollutant_values_handled_safely() -> None:
    """Test 7: Partial pollutants compute valid sub-indices; all-invalid readings return None."""
    partial = derive_station_aqi({"pm25": None, "pm10": 90.0})
    assert partial is not None
    assert partial["dominant_pollutant"] == "pm10"
    assert partial["aqi"] == calculate_cpcb_sub_index("pm10", 90.0)

    assert derive_station_aqi({"pm25": None, "pm10": -5.0, "no2": "bad"}) is None


def test_multiple_agreeing_stations_weighted_estimate() -> None:
    """Test 8: Multiple agreeing stations produce combined weighted AQI and LOW disagreement."""
    now = datetime(2026, 12, 17, 7, 0, 0, tzinfo=timezone.utc)
    ground = {"ground_id": "G-SYNTH-1", "ground_name": "Synthetic Main", "latitude": 28.6850, "longitude": 77.2070}
    stations = [
        {"station_id": "S1", "latitude": 28.6892, "longitude": 77.2115},
        {"station_id": "S2", "latitude": 28.6800, "longitude": 77.2000},
        {"station_id": "S3", "latitude": 28.6950, "longitude": 77.1950},
    ]
    ts = (now - timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M:%SZ")
    readings = [
        {"station_id": "S1", "timestamp": ts, "pm25": 54.0, "pm10": 92.0},
        {"station_id": "S2", "timestamp": ts, "pm25": 56.0, "pm10": 95.0},
        {"station_id": "S3", "timestamp": ts, "pm25": 52.0, "pm10": 90.0},
    ]

    result = estimate_ground_aqi(ground, stations, readings, reference_time=now)
    assert result["status"] == "ESTIMATED"
    assert result["is_estimated"] is True
    assert result["disagreement"]["level"] == "LOW"
    assert result["coverage"]["usable_station_count"] == 3
    assert 85 <= result["estimated_aqi"] <= 100
    assert "pm25" in result["pollutant_estimates"]
    assert "pm10" in result["pollutant_estimates"]


def test_conflicting_stations_flag_disagreement_and_outlier_without_dropping() -> None:
    """Test 9: Conflicting stations flag HIGH disagreement and retain outlier station."""
    analysis = analyze_station_disagreement(
        [
            {"station_id": "S1", "aqi": 82},
            {"station_id": "S2", "aqi": 85},
            {"station_id": "S3", "aqi": 240},
        ]
    )
    assert analysis["level"] == "HIGH"
    assert analysis["station_count"] == 3
    assert len(analysis["outliers"]) == 1
    assert analysis["outliers"][0]["station_id"] == "S3"
    assert len(analysis["warnings"]) >= 1


def test_no_stations_and_all_readings_expired_return_insufficient_data() -> None:
    """Tests 10 & 11: No stations or all expired readings yield INSUFFICIENT_DATA."""
    now = datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc)
    ground = {"ground_id": "G-SYNTH-1", "latitude": 28.6850, "longitude": 77.2070}

    no_stations = estimate_ground_aqi(ground, [], [], reference_time=now)
    assert no_stations["status"] == "INSUFFICIENT_DATA"
    assert no_stations["estimated_aqi"] is None

    expired_ts = (now - timedelta(hours=8)).strftime("%Y-%m-%dT%H:%M:%SZ")
    stations = [{"station_id": "S1", "latitude": 28.6892, "longitude": 77.2115}]
    readings = [{"station_id": "S1", "timestamp": expired_ts, "pm25": 40.0}]

    all_expired = estimate_ground_aqi(ground, stations, readings, reference_time=now)
    assert all_expired["status"] == "INSUFFICIENT_DATA"
    assert all_expired["estimated_aqi"] is None
    assert len(all_expired["excluded_stations"]) == 1


def test_baseline_comparison_highlights_stale_nearest_station() -> None:
    """Baseline nearest-station vs weighted estimation comparison catches stale nearest station."""
    now = datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc)
    ground = {"ground_id": "G-SYNTH-1", "latitude": 28.6850, "longitude": 77.2070}
    stations = [
        {"station_id": "S-NEAR-STALE", "latitude": 28.6860, "longitude": 77.2080},
        {"station_id": "S-FRESH-2", "latitude": 28.7050, "longitude": 77.2200},
    ]
    readings = [
        {
            "station_id": "S-NEAR-STALE",
            "timestamp": (now - timedelta(minutes=170)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "pm25": 150.0,
        },
        {
            "station_id": "S-FRESH-2",
            "timestamp": (now - timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "pm25": 45.0,
        },
    ]

    comparison = compare_with_baseline(
        ground,
        stations,
        readings,
        reference_time=now,
        config=EstimationConfig(),
    )
    assert comparison["baseline_nearest"]["station_id"] == "S-NEAR-STALE"
    assert comparison["baseline_nearest"]["is_stale_or_expired"] is True
    assert comparison["proposed_weighted"]["status"] == "ESTIMATED"
    assert len(comparison["observations"]) >= 1
