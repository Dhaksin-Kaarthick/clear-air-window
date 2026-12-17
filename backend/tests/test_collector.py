"""Unit tests for Stage 1 air-quality collector, normalizer, and DynamoDB persistence.

All fixtures in this file are synthetic sample data used strictly for local testing.
"""

from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
import requests
from botocore.exceptions import ClientError

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from collector.aq_api import AQApiClient, AQApiError  # noqa: E402
from collector.data_normalizer import (  # noqa: E402
    build_sensor_parameter_map,
    compute_age_minutes,
    is_reading_stale,
    normalize_station,
    normalize_station_readings,
)
from collector.lambda_function import run_collection  # noqa: E402
from config.settings import Settings  # noqa: E402
from database.dynamodb import DynamoDBClient  # noqa: E402


class InMemoryTable:
    """Minimal in-memory stand-in for a boto3 DynamoDB Table supporting conditional puts."""

    def __init__(self, key_fields: tuple[str, ...]) -> None:
        self.key_fields = key_fields
        self.items: dict[tuple[Any, ...], dict[str, Any]] = {}

    def put_item(self, Item: dict[str, Any], ConditionExpression: str | None = None, **kwargs: Any) -> dict[str, Any]:
        key = tuple(Item[field] for field in self.key_fields)
        if ConditionExpression and "attribute_not_exists" in ConditionExpression and key in self.items:
            raise ClientError(
                {
                    "Error": {
                        "Code": "ConditionalCheckFailedException",
                        "Message": "Duplicate reading rejected",
                    }
                },
                "PutItem",
            )
        self.items[key] = dict(Item)
        return {"ResponseMetadata": {"HTTPStatusCode": 200}}

    def scan(self, **kwargs: Any) -> dict[str, Any]:
        return {"Items": list(self.items.values())}

    def query(self, **kwargs: Any) -> dict[str, Any]:
        return {"Items": list(self.items.values())}


class FakeDynamoResource:
    """Fake boto3 DynamoDB resource backed by in-memory tables."""

    def __init__(self, settings: Settings) -> None:
        self.tables = {
            settings.stations_table: InMemoryTable(("station_id",)),
            settings.readings_table: InMemoryTable(("station_id", "timestamp")),
            settings.grounds_table: InMemoryTable(("ground_id",)),
        }

    def Table(self, name: str) -> InMemoryTable:
        return self.tables[name]


class StubResponse:
    """Minimal requests.Response stub for HTTP client tests."""

    def __init__(self, status_code: int, payload: Any = None, exc: Exception | None = None) -> None:
        self.status_code = status_code
        self._payload = payload
        self._exc = exc

    def raise_for_status(self) -> None:
        if self._exc:
            raise self._exc
        if self.status_code >= 400:
            raise requests.HTTPError(f"HTTP {self.status_code}")

    def json(self) -> Any:
        if isinstance(self._payload, Exception):
            raise self._payload
        return self._payload


class StubSession:
    """Minimal requests.Session stub mapping URL substrings to responses."""

    def __init__(self, routes: dict[str, StubResponse | Exception]) -> None:
        self.routes = routes

    def get(self, url: str, **kwargs: Any) -> StubResponse:
        for fragment, result in self.routes.items():
            if fragment in url:
                if isinstance(result, Exception):
                    raise result
                return result
        raise AssertionError(f"Unexpected URL requested: {url}")


def _test_settings() -> Settings:
    return Settings(
        aws_region="ap-south-1",
        stations_table="test-stations",
        readings_table="test-readings",
        grounds_table="test-grounds",
        aq_api_provider="openaq",
        openaq_base_url="https://api.openaq.org/v3",
        openaq_api_key="synthetic-test-key",
        openaq_secret_arn="",
        aq_search_latitude=28.6863,
        aq_search_longitude=77.2110,
        aq_search_radius_m=25000,
        aq_locations_limit=10,
        aq_request_timeout_sec=5.0,
        max_reading_age_minutes=120,
        allowed_origin="*",
        log_level="INFO",
    )


def _synthetic_openaq_location(station_id: int = 1001) -> dict[str, Any]:
    return {
        "id": station_id,
        "name": "Synthetic Campus North Station",
        "coordinates": {"latitude": 28.6892, "longitude": 77.2115},
        "sensors": [
            {"id": 501, "parameter": {"name": "pm25", "units": "µg/m³"}},
            {"id": 502, "parameter": {"name": "pm10", "units": "µg/m³"}},
        ],
    }


def test_successful_aqi_collection_preserves_original_timestamp_and_stores_records() -> None:
    """Test 1: Successful AQI API response stores station and reading without altering measurement time."""
    settings = _test_settings()
    fake_dynamo = FakeDynamoResource(settings)
    db = DynamoDBClient(settings=settings, dynamodb_resource=fake_dynamo)

    original_ts = "2026-12-17T06:50:00Z"
    session = StubSession(
        {
            "/locations/1001/latest": StubResponse(
                200,
                {
                    "results": [
                        {"sensorsId": 501, "value": 54.2, "datetime": {"utc": original_ts}},
                        {"sensorsId": 502, "value": 98.6, "datetime": {"utc": original_ts}},
                    ]
                },
            ),
            "/locations": StubResponse(200, {"results": [_synthetic_openaq_location(1001)]}),
        }
    )
    api_client = AQApiClient(settings=settings, session=session)

    summary = run_collection(settings=settings, api_client=api_client, db_client=db)

    assert summary["status"] == "ok"
    assert summary["stations_processed"] == 1
    assert summary["readings_inserted"] == 1
    assert summary["duplicates_skipped"] == 0

    stored_stations = db.list_stations()
    assert len(stored_stations) == 1
    assert stored_stations[0]["station_id"] == "1001"
    assert stored_stations[0]["station_name"] == "Synthetic Campus North Station"
    assert stored_stations[0]["provider"] == "openaq"

    stored_readings = db.get_station_readings("1001")
    assert len(stored_readings) == 1
    reading = stored_readings[0]
    assert reading["timestamp"] == original_ts
    assert reading["ingestion_timestamp"] != original_ts
    assert reading["pm25"] == 54.2
    assert reading["pm10"] == 98.6
    assert reading["pollutant_values"] == {"pm25": 54.2, "pm10": 98.6}
    assert reading["source"] == "openaq"


def test_failed_external_api_request_handled_gracefully_without_fake_data() -> None:
    """Test 2: External API timeout or HTTP 500 degrades cleanly and writes zero fake readings."""
    settings = _test_settings()
    fake_dynamo = FakeDynamoResource(settings)
    db = DynamoDBClient(settings=settings, dynamodb_resource=fake_dynamo)

    session = StubSession(
        {
            "/locations": requests.Timeout("OpenAQ timed out"),
        }
    )
    api_client = AQApiClient(settings=settings, session=session)

    summary = run_collection(settings=settings, api_client=api_client, db_client=db)

    assert summary["status"] == "degraded"
    assert "error" in summary
    assert summary["stations_processed"] == 0
    assert summary["readings_inserted"] == 0
    assert db.list_stations() == []
    assert db.list_recent_readings() == []


def test_missing_and_invalid_pollutant_values_handled_safely() -> None:
    """Test 3: Partial pollutants are preserved; negative, NaN, or empty pollutant groups are skipped."""
    location = _synthetic_openaq_location(2002)
    station = normalize_station(location)
    assert station is not None
    sensor_map = build_sensor_parameter_map(location)

    raw_measurements = [
        # Only pm25 valid; pm10 is missing (None)
        {"sensorsId": 501, "value": 41.5, "datetime": {"utc": "2026-12-17T06:00:00Z"}},
        {"sensorsId": 502, "value": None, "datetime": {"utc": "2026-12-17T06:00:00Z"}},
        # Negative value and missing timestamp at a different timestamp -> should yield nothing
        {"sensorsId": 501, "value": -12.0, "datetime": {"utc": "2026-12-17T05:00:00Z"}},
        {"sensorsId": 502, "value": 80.0, "datetime": None},
    ]

    readings = normalize_station_readings(
        station_id=station["station_id"],
        raw_measurements=raw_measurements,
        sensor_map=sensor_map,
        ingestion_timestamp="2026-12-17T07:00:00Z",
    )

    assert len(readings) == 1
    assert readings[0]["timestamp"] == "2026-12-17T06:00:00Z"
    assert readings[0]["pm25"] == 41.5
    assert readings[0]["pm10"] is None
    assert readings[0]["pollutant_values"] == {"pm25": 41.5}


def test_duplicate_readings_are_skipped_by_dynamodb_conditional_put() -> None:
    """Test 4: Re-ingesting the same (station_id, timestamp) skips duplicates rather than overwriting."""
    settings = _test_settings()
    fake_dynamo = FakeDynamoResource(settings)
    db = DynamoDBClient(settings=settings, dynamodb_resource=fake_dynamo)

    reading = {
        "station_id": "1001",
        "timestamp": "2026-12-17T06:50:00Z",
        "pm25": 60.0,
        "pm10": 110.0,
        "pollutant_values": {"pm25": 60.0, "pm10": 110.0},
        "ingestion_timestamp": "2026-12-17T07:00:00Z",
        "source": "openaq",
    }

    first_save = db.save_readings([reading])
    second_save = db.save_readings([{**reading, "pm25": 999.0}])

    assert first_save == {"inserted": 1, "duplicates_skipped": 0}
    assert second_save == {"inserted": 0, "duplicates_skipped": 1}
    stored = db.get_station_readings("1001")
    assert len(stored) == 1
    assert stored[0]["pm25"] == 60.0


def test_stale_measurements_flagged_without_altering_timestamp() -> None:
    """Test 5: Stale measurements retain original timestamp and are counted as stale."""
    now = datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc)
    stale_ts = (now - timedelta(hours=6)).strftime("%Y-%m-%dT%H:%M:%SZ")
    fresh_ts = (now - timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M:%SZ")

    assert compute_age_minutes(stale_ts, reference_time=now) == 360.0
    assert is_reading_stale(stale_ts, max_age_minutes=120, reference_time=now) is True
    assert is_reading_stale(fresh_ts, max_age_minutes=120, reference_time=now) is False

    actual_now = datetime.now(timezone.utc)
    live_stale_ts = (actual_now - timedelta(hours=6)).strftime("%Y-%m-%dT%H:%M:%SZ")

    settings = _test_settings()
    fake_dynamo = FakeDynamoResource(settings)
    db = DynamoDBClient(settings=settings, dynamodb_resource=fake_dynamo)
    session = StubSession(
        {
            "/locations/3003/latest": StubResponse(
                200,
                {
                    "results": [
                        {"sensorsId": 501, "value": 72.0, "datetime": {"utc": live_stale_ts}},
                    ]
                },
            ),
            "/locations": StubResponse(200, {"results": [_synthetic_openaq_location(3003)]}),
        }
    )
    api_client = AQApiClient(settings=settings, session=session)

    summary = run_collection(settings=settings, api_client=api_client, db_client=db)

    assert summary["status"] == "ok"
    assert summary["stale_readings_seen"] == 1
    stored = db.get_station_readings("3003")
    assert stored[0]["timestamp"] == live_stale_ts


def test_aq_api_raises_on_invalid_json() -> None:
    """Invalid JSON from the upstream API raises AQApiError cleanly."""
    settings = _test_settings()
    session = StubSession({"/locations": StubResponse(200, ValueError("Bad JSON"))})
    client = AQApiClient(settings=settings, session=session)

    with pytest.raises(AQApiError):
        client.fetch_locations()
