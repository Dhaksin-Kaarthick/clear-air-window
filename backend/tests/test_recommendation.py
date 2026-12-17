"""Integration and scenario tests for the recommendation engine and time windows.

All datasets in this file are synthetic test fixtures.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from api.lambda_function import route_request  # noqa: E402
from config.settings import Settings  # noqa: E402
from database.dynamodb import DynamoDBClient  # noqa: E402
from recommendation.engine import compare_grounds, generate_recommendations  # noqa: E402
from recommendation.engine_interface import get_ground_recommendations  # noqa: E402
from recommendation.time_recommendation import evaluate_practice_windows  # noqa: E402


class InMemoryTable:
    """Minimal in-memory stand-in for boto3 Table used in integration tests."""

    def __init__(self, key_fields: tuple[str, ...]) -> None:
        self.key_fields = key_fields
        self.items: dict[tuple[Any, ...], dict[str, Any]] = {}

    def put_item(self, Item: dict[str, Any], ConditionExpression: str | None = None, **kwargs: Any) -> dict[str, Any]:
        key = tuple(Item[field] for field in self.key_fields)
        self.items[key] = dict(Item)
        return {"ResponseMetadata": {"HTTPStatusCode": 200}}

    def scan(self, **kwargs: Any) -> dict[str, Any]:
        return {"Items": list(self.items.values())}

    def query(self, KeyConditionExpression: Any = None, ScanIndexForward: bool = True, Limit: int | None = None, **kwargs: Any) -> dict[str, Any]:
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
    """Fake DynamoDB resource for end-to-end backend-to-engine integration testing."""

    def __init__(self, settings: Settings) -> None:
        self.tables = {
            settings.stations_table: InMemoryTable(("station_id",)),
            settings.readings_table: InMemoryTable(("station_id", "timestamp")),
            settings.grounds_table: InMemoryTable(("ground_id",)),
        }

    def Table(self, name: str) -> InMemoryTable:
        return self.tables[name]


def test_multiple_ground_comparison_with_inconclusive_ground() -> None:
    """Test 13: Compares 3+ cricket grounds, ranking supported ones and marking unsupported inconclusive."""
    now = datetime(2026, 12, 17, 7, 15, 0, tzinfo=timezone.utc)
    ts_fresh = (now - timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M:%SZ")

    grounds = [
        {"ground_id": "G1", "ground_name": "Synthetic North Ground", "latitude": 28.6850, "longitude": 77.2070},
        {"ground_id": "G2", "ground_name": "Synthetic South Ground", "latitude": 28.5500, "longitude": 77.2000},
        {"ground_id": "G3", "ground_name": "Synthetic Remote Ground", "latitude": 29.4000, "longitude": 78.1000},
    ]
    stations = [
        # Near G1 (cleaner)
        {"station_id": "S1", "latitude": 28.6890, "longitude": 77.2110},
        {"station_id": "S2", "latitude": 28.6800, "longitude": 77.2020},
        # Near G2 (more polluted)
        {"station_id": "S3", "latitude": 28.5540, "longitude": 77.2040},
        {"station_id": "S4", "latitude": 28.5460, "longitude": 77.1960},
    ]
    readings = [
        {"station_id": "S1", "timestamp": ts_fresh, "pm25": 35.0, "pm10": 65.0},
        {"station_id": "S2", "timestamp": ts_fresh, "pm25": 38.0, "pm10": 70.0},
        {"station_id": "S3", "timestamp": ts_fresh, "pm25": 115.0, "pm10": 210.0},
        {"station_id": "S4", "timestamp": ts_fresh, "pm25": 120.0, "pm10": 220.0},
    ]

    comparison = compare_grounds(grounds, stations, readings, reference_time=now)
    assert comparison["comparison_supported"] is True
    assert comparison["best_ground_id"] == "G1"
    assert [g["ground_id"] for g in comparison["ranked_grounds"]] == ["G1", "G2"]
    assert [g["ground_id"] for g in comparison["inconclusive_grounds"]] == ["G3"]
    assert comparison["inconclusive_grounds"][0]["rank"] is None
    assert comparison["ranked_grounds"][0]["rank"] == 1
    assert comparison["ranked_grounds"][0]["recommended_window"]["start"] == "07:00"


def test_practice_window_selection_never_invents_future_forecasts() -> None:
    """Test 14: Latest reading evaluates current window only; future windows without forecast stay INSUFFICIENT_DATA."""
    now = datetime(2026, 12, 17, 6, 15, 0, tzinfo=timezone.utc)
    estimation = {
        "estimated_aqi": 72,
        "stations_considered": [{"station_id": "S1", "freshness": "FRESH"}],
    }
    confidence = {"score": 82, "level": "HIGH"}

    # Without forecast/historical data: 06:00-07:00 uses live observation; 08:00-09:00 & 09:00-10:00 are INSUFFICIENT_DATA
    no_forecast = evaluate_practice_windows(
        ground_id="G1",
        estimation_result=estimation,
        confidence_result=confidence,
        reference_time=now,
    )
    statuses = {f"{w['start']}-{w['end']}": w["status"] for w in no_forecast["windows_evaluated"]}
    assert statuses["06:00-07:00"] == "SUITABLE"
    assert statuses["08:00-09:00"] == "INSUFFICIENT_DATA"
    assert statuses["09:00-10:00"] == "INSUFFICIENT_DATA"
    assert no_forecast["recommended_window"]["start"] == "06:00"

    # With explicit forecast data showing cleaner air at 07:00-08:00 and smog spike at 09:00-10:00
    with_forecast = evaluate_practice_windows(
        ground_id="G1",
        estimation_result=estimation,
        confidence_result=confidence,
        reference_time=now,
        forecast_data={
            "G1": {
                "07:00-08:00": {"aqi": 55, "confidence_score": 80},
                "09:00-10:00": {"aqi": 190, "confidence_score": 78},
            }
        },
    )
    statuses_f = {f"{w['start']}-{w['end']}": w["status"] for w in with_forecast["windows_evaluated"]}
    assert statuses_f["07:00-08:00"] == "SUITABLE"
    assert statuses_f["09:00-10:00"] == "UNSUITABLE"
    assert with_forecast["recommended_window"]["start"] == "07:00"
    assert "not a medical safety guarantee" in with_forecast["decision_support_notice"]


def test_engine_interface_and_api_backend_integration() -> None:
    """Test 15: Member 1's engine_interface and GET /recommendations invoke Member 2's engine cleanly."""
    now = datetime(2026, 12, 17, 7, 15, 0, tzinfo=timezone.utc)
    ts_fresh = (now - timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M:%SZ")

    settings = Settings(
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
        max_reading_age_minutes=180,
        allowed_origin="*",
        log_level="INFO",
    )
    db = DynamoDBClient(settings=settings, dynamodb_resource=FakeDynamoResource(settings))
    db.upsert_ground({"ground_id": "G-INT-1", "ground_name": "Integration Oval", "latitude": 28.6850, "longitude": 77.2070})
    db.upsert_station({"station_id": "S-INT-1", "station_name": "North Sensor", "latitude": 28.6892, "longitude": 77.2115, "provider": "openaq"})
    db.upsert_station({"station_id": "S-INT-2", "station_name": "South Sensor", "latitude": 28.6805, "longitude": 77.2025, "provider": "openaq"})
    db.save_readings(
        [
            {"station_id": "S-INT-1", "timestamp": ts_fresh, "pm25": 42.0, "pm10": 78.0, "ingestion_timestamp": ts_fresh, "source": "openaq"},
            {"station_id": "S-INT-2", "timestamp": ts_fresh, "pm25": 46.0, "pm10": 82.0, "ingestion_timestamp": ts_fresh, "source": "openaq"},
        ]
    )

    # Direct interface call
    direct = get_ground_recommendations(
        grounds=db.list_grounds(),
        stations=db.list_stations(),
        readings=db.list_recent_readings(),
        reference_time=now,
    )
    assert direct["engine_status"] == "active"
    assert len(direct["recommendations"]) == 1

    # Full API Gateway router call
    api_resp = route_request(
        {"httpMethod": "GET", "path": "/recommendations", "queryStringParameters": None},
        settings=settings,
        db_client=db,
        reference_time=now,
    )
    assert api_resp["statusCode"] == 200
    body = json.loads(api_resp["body"])
    assert body["engine_status"] == "active"
    rec = body["recommendations"][0]
    assert rec["ground_id"] == "G-INT-1"
    assert rec["is_estimated"] is True
    assert isinstance(rec["estimated_aqi"], int)
    assert rec["confidence"] in {"HIGH", "MODERATE", "LOW"}
    assert rec["confidence_details"]["score"] == rec["confidence_score"]
    assert rec["recommended_window"]["start"] == "07:00"
    assert len(rec["stations_used"]) == 2
