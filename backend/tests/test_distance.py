"""Unit tests for Haversine distance calculations and station ranking (synthetic fixtures)."""

from __future__ import annotations

import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from recommendation.distance import (  # noqa: E402
    calculate_distance_km,
    rank_stations_by_distance,
    validate_coordinates,
)


def test_valid_haversine_calculation() -> None:
    """Test 1: Haversine returns zero for identical points and known ~km for separated points."""
    assert calculate_distance_km(28.6850, 77.2070, 28.6850, 77.2070) == 0.0

    # 1 degree latitude is ~111.19 km
    dist = calculate_distance_km(28.0, 77.0, 29.0, 77.0)
    assert dist is not None
    assert 110.5 <= dist <= 111.5


def test_invalid_and_missing_coordinates_rejected() -> None:
    """Test 2: Out-of-bounds, missing, boolean, NaN, and non-numeric coordinates return None."""
    assert validate_coordinates(91.0, 77.0) is None
    assert validate_coordinates(-91.0, 77.0) is None
    assert validate_coordinates(28.6, 181.0) is None
    assert validate_coordinates(None, 77.0) is None
    assert validate_coordinates(True, 77.0) is None
    assert validate_coordinates("not-a-number", 77.0) is None
    assert validate_coordinates(float("nan"), 77.0) is None
    assert calculate_distance_km(28.6850, 77.2070, 120.0, 77.2070) is None


def test_nearby_versus_distant_station_ranking_and_threshold() -> None:
    """Test 3: Stations are ranked closest-first and filtered by max_distance_km."""
    ground = {"ground_id": "G-SYNTH", "latitude": 28.6850, "longitude": 77.2070}
    stations = [
        {"station_id": "S-FAR", "latitude": 28.8500, "longitude": 77.3500},
        {"station_id": "S-BAD", "latitude": None, "longitude": 77.2100},
        {"station_id": "S-NEAR", "latitude": 28.6892, "longitude": 77.2115},
        {"station_id": "S-MID", "latitude": 28.7200, "longitude": 77.2400},
    ]

    ranked_all = rank_stations_by_distance(ground, stations)
    assert [item["station_id"] for item in ranked_all] == ["S-NEAR", "S-MID", "S-FAR"]
    assert ranked_all[0]["distance_km"] < ranked_all[1]["distance_km"] < ranked_all[2]["distance_km"]

    ranked_within_10km = rank_stations_by_distance(ground, stations, max_distance_km=10.0)
    assert [item["station_id"] for item in ranked_within_10km] == ["S-NEAR", "S-MID"]
