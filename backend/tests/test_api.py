"""Unit tests for Stage 2 API Gateway endpoints and recommendation integration.

All fixtures in this file are synthetic sample data used strictly for local testing.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from botocore.exceptions import ClientError

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from api.lambda_function import route_request  # noqa: E402
from config.settings import Settings  # noqa: E402
from database.dynamodb import DynamoDBClient  # noqa: E402


class InMemoryTable:
    """Minimal in-memory stand-in for a boto3 DynamoDB Table."""

    def __init__(self, key_fields: tuple[str, ...]) -> None:
        self.key_fields = key_fields
        self.items: dict[tuple[Any, ...], dict[str, Any]] = {}

    def put_item(self, Item: dict[str, Any], ConditionExpression: str | None = None, **kwargs: Any) -> dict[str, Any]:
        key = tuple(Item[field] for field in self.key_fields)
        if ConditionExpression and "attribute_not_exists" in ConditionExpression and key in self.items:
            raise ClientError(
                {"Error": {"Code": "ConditionalCheckFailedException", "Message": "Duplicate"}},
                "PutItem",
            )
        self.items[key] = dict(Item)
        return {"ResponseMetadata": {"HTTPStatusCode": 200}}

    def scan(self, **kwargs: Any) -> dict[str, Any]:
        return {"Items": list(self.items.values())}

    def query(
        self,
        KeyConditionExpression: Any = None,
        ScanIndexForward: bool = True,
        Limit: int | None = None,
        **kwargs: Any,
    ) -> dict[str, Any]:
        items = list(self.items.values())
        if KeyConditionExpression is not None and hasattr(KeyConditionExpression, "get_expression"):
            expr = KeyConditionExpression.get_expression()
            values = expr.get("values") or []
            if len(values) >= 2:
                target_sid = values[1]
                items = [item for item in items if item.get("station_id") == target_sid]
        items.sort(key=lambda item: str(item.get("timestamp", "")), reverse=not ScanIndexForward)
        if Limit is not None:
            items = items[:Limit]
        return {"Items": items}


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


def _test_settings() -> Settings:
    return Settings(
        aws_region="ap-south-1",
        stations_table="test-stations",
        readings_table="test-readings",
        grounds_table="test-grounds",
        aq_api_provider="openaq",
        openaq_base_url="https://api.openaq.org/v3",
        openaq_api_key="",
        openaq_secret_arn="",
        aq_search_latitude=28.6863,
        aq_search_longitude=77.2110,
        aq_search_radius_m=25000,
        aq_locations_limit=10,
        aq_request_timeout_sec=5.0,
        max_reading_age_minutes=120,
        allowed_origin="http://localhost:5173",
        log_level="INFO",
    )


def _api_event(method: str, path: str, query_params: dict[str, str] | None = None) -> dict[str, Any]:
    return {
        "httpMethod": method,
        "path": path,
        "queryStringParameters": query_params,
    }


def _seed_sample_data(db: DynamoDBClient, now: datetime) -> None:
    db.upsert_ground(
        {
            "ground_id": "G-SYNTH-1",
            "ground_name": "Synthetic North Oval",
            "latitude": 28.6850,
            "longitude": 77.2070,
        }
    )
    db.upsert_station(
        {
            "station_id": "S-SYNTH-1",
            "station_name": "Synthetic Nearby Sensor",
            "latitude": 28.6892,
            "longitude": 77.2115,
            "provider": "openaq",
        }
    )
    db.upsert_station(
        {
            "station_id": "S-SYNTH-2",
            "station_name": "Synthetic Distant Sensor",
            "latitude": 28.7500,
            "longitude": 77.2900,
            "provider": "openaq",
        }
    )
    fresh_ts = (now - timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M:%SZ")
    stale_ts = (now - timedelta(hours=5)).strftime("%Y-%m-%dT%H:%M:%SZ")
    db.save_readings(
        [
            {
                "station_id": "S-SYNTH-1",
                "timestamp": fresh_ts,
                "pm25": 48.0,
                "pm10": 88.0,
                "pollutant_values": {"pm25": 48.0, "pm10": 88.0},
                "ingestion_timestamp": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "source": "openaq",
            },
            {
                "station_id": "S-SYNTH-2",
                "timestamp": stale_ts,
                "pm25": 112.0,
                "pm10": 190.0,
                "pollutant_values": {"pm25": 112.0, "pm10": 190.0},
                "ingestion_timestamp": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "source": "openaq",
            },
        ]
    )


def test_empty_dynamodb_returns_200_and_empty_lists() -> None:
    """Test 5: Empty DynamoDB tables return clean 200 JSON payloads across all GET endpoints."""
    settings = _test_settings()
    db = DynamoDBClient(settings=settings, dynamodb_resource=FakeDynamoResource(settings))

    for route, key in [
        ("/stations", "stations"),
        ("/grounds", "grounds"),
        ("/readings", "readings"),
        ("/recommendations", "recommendations"),
    ]:
        resp = route_request(_api_event("GET", route), settings=settings, db_client=db)
        assert resp["statusCode"] == 200
        assert resp["headers"]["Access-Control-Allow-Origin"] == "http://localhost:5173"
        payload = json.loads(resp["body"])
        assert payload[key] == []
        assert payload["count"] == 0


def test_stations_and_grounds_endpoints() -> None:
    """Test 7a: GET /stations and GET /grounds return stored records and CORS headers."""
    settings = _test_settings()
    db = DynamoDBClient(settings=settings, dynamodb_resource=FakeDynamoResource(settings))
    now = datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc)
    _seed_sample_data(db, now)

    stations_resp = route_request(_api_event("GET", "/stations"), settings=settings, db_client=db)
    assert stations_resp["statusCode"] == 200
    stations_body = json.loads(stations_resp["body"])
    assert stations_body["count"] == 2
    assert stations_body["stations"][0]["station_id"] == "S-SYNTH-1"

    grounds_resp = route_request(_api_event("GET", "/grounds"), settings=settings, db_client=db)
    assert grounds_resp["statusCode"] == 200
    grounds_body = json.loads(grounds_resp["body"])
    assert grounds_body["count"] == 1
    assert grounds_body["grounds"][0]["ground_name"] == "Synthetic North Oval"


def test_readings_endpoint_includes_station_info_and_staleness() -> None:
    """Test 6 & 7b: GET /readings enriches station metadata and flags stale readings."""
    settings = _test_settings()
    db = DynamoDBClient(settings=settings, dynamodb_resource=FakeDynamoResource(settings))
    now = datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc)
    _seed_sample_data(db, now)

    resp = route_request(
        _api_event("GET", "/readings"),
        settings=settings,
        db_client=db,
        reference_time=now,
    )
    assert resp["statusCode"] == 200
    body = json.loads(resp["body"])
    assert body["count"] == 2

    newest, oldest = body["readings"]
    assert newest["station_id"] == "S-SYNTH-1"
    assert newest["is_stale"] is False
    assert newest["age_minutes"] == 15.0
    assert newest["station"]["station_name"] == "Synthetic Nearby Sensor"

    assert oldest["station_id"] == "S-SYNTH-2"
    assert oldest["is_stale"] is True
    assert oldest["age_minutes"] == 300.0

    # Filter by station_id
    filtered = route_request(
        _api_event("GET", "/readings", {"station_id": "S-SYNTH-2", "limit": "5"}),
        settings=settings,
        db_client=db,
        reference_time=now,
    )
    assert filtered["statusCode"] == 200
    filtered_body = json.loads(filtered["body"])
    assert filtered_body["count"] == 1
    assert filtered_body["readings"][0]["station_id"] == "S-SYNTH-2"


def test_recommendations_placeholder_and_custom_engine_integration(monkeypatch: Any) -> None:
    """Test 8: Recommendation interface returns placeholder when absent and integrates cleanly when provided."""
    settings = _test_settings()
    db = DynamoDBClient(settings=settings, dynamodb_resource=FakeDynamoResource(settings))
    now = datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc)
    _seed_sample_data(db, now)

    # Without teammate module -> clearly labelled placeholder with real station distances and ages
    monkeypatch.setenv("RECOMMENDATION_ENGINE_MODULE", "recommendation._missing_for_placeholder_test")
    placeholder_resp = route_request(
        _api_event("GET", "/recommendations"),
        settings=settings,
        db_client=db,
        reference_time=now,
    )
    monkeypatch.delenv("RECOMMENDATION_ENGINE_MODULE", raising=False)
    assert placeholder_resp["statusCode"] == 200
    placeholder_body = json.loads(placeholder_resp["body"])
    assert placeholder_body["engine_status"] == "placeholder"
    assert placeholder_body["count"] == 1
    rec = placeholder_body["recommendations"][0]
    assert rec["ground_id"] == "G-SYNTH-1"
    assert rec["is_placeholder"] is True
    assert rec["estimated_aqi"] is None
    assert len(rec["stations_used"]) == 2
    assert rec["stations_used"][0]["station_id"] == "S-SYNTH-1"
    assert rec["stations_used"][0]["age_minutes"] == 15.0
    assert rec["stations_used"][0]["distance_km"] < rec["stations_used"][1]["distance_km"]

    # With teammate module injected -> backend passes grounds, stations, readings seamlessly
    captured_inputs: dict[str, Any] = {}

    def fake_teammate_engine(
        grounds: list[dict[str, Any]],
        stations: list[dict[str, Any]],
        readings: list[dict[str, Any]],
        reference_time: datetime | None = None,
    ) -> list[dict[str, Any]]:
        captured_inputs["grounds"] = grounds
        captured_inputs["stations"] = stations
        captured_inputs["readings"] = readings
        return [
            {
                "ground_id": grounds[0]["ground_id"],
                "ground_name": grounds[0]["ground_name"],
                "estimated_aqi": 78,
                "confidence": "HIGH",
                "recommended_window": {"start": "07:00", "end": "08:30"},
                "stations_used": [
                    {
                        "station_id": "S-SYNTH-1",
                        "distance_km": 0.64,
                        "last_reported": readings[0]["timestamp"],
                        "age_minutes": 15,
                    }
                ],
                "reason": "Synthetic test engine output",
            }
        ]

    active_resp = route_request(
        _api_event("GET", "/recommendations"),
        settings=settings,
        db_client=db,
        reference_time=now,
        engine_fn=fake_teammate_engine,
    )
    assert active_resp["statusCode"] == 200
    active_body = json.loads(active_resp["body"])
    assert active_body["engine_status"] == "active"
    assert active_body["recommendations"][0]["estimated_aqi"] == 78
    assert len(captured_inputs["grounds"]) == 1
    assert len(captured_inputs["stations"]) == 2
    assert len(captured_inputs["readings"]) == 2


def test_api_validation_errors_cors_preflight_and_db_failure() -> None:
    """Validate 400, 404, 405, OPTIONS CORS, and 500 error responses."""
    settings = _test_settings()
    db = DynamoDBClient(settings=settings, dynamodb_resource=FakeDynamoResource(settings))

    # Invalid limit
    bad_limit = route_request(
        _api_event("GET", "/readings", {"limit": "abc"}),
        settings=settings,
        db_client=db,
    )
    assert bad_limit["statusCode"] == 400

    # Unknown ground_id
    missing_ground = route_request(
        _api_event("GET", "/recommendations", {"ground_id": "G-DOES-NOT-EXIST"}),
        settings=settings,
        db_client=db,
    )
    assert missing_ground["statusCode"] == 404

    # Unknown route
    not_found = route_request(_api_event("GET", "/unknown"), settings=settings, db_client=db)
    assert not_found["statusCode"] == 404

    # Method not allowed
    method_err = route_request(_api_event("POST", "/stations"), settings=settings, db_client=db)
    assert method_err["statusCode"] == 405

    # CORS preflight
    preflight = route_request(_api_event("OPTIONS", "/recommendations"), settings=settings, db_client=db)
    assert preflight["statusCode"] == 200
    assert preflight["headers"]["Access-Control-Allow-Origin"] == "http://localhost:5173"
    assert "GET" in preflight["headers"]["Access-Control-Allow-Methods"]

    # Database ClientError -> clean 500 JSON
    class BrokenDB(DynamoDBClient):
        def list_stations(self) -> list[dict[str, Any]]:
            raise ClientError({"Error": {"Code": "InternalServerError", "Message": "Boom"}}, "Scan")

    broken_resp = route_request(
        _api_event("GET", "/stations"),
        settings=settings,
        db_client=BrokenDB(settings=settings, dynamodb_resource=FakeDynamoResource(settings)),
    )
    assert broken_resp["statusCode"] == 500
    assert json.loads(broken_resp["body"]) == {"error": "Database service error"}
