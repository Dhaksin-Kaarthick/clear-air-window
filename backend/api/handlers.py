"""Route handlers for the Clear Air Window API Gateway endpoints."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from collector.data_normalizer import compute_age_minutes, is_reading_stale
from config.settings import Settings
from database.dynamodb import DynamoDBClient
from recommendation.engine_interface import EngineCallable, get_ground_recommendations


def build_response(
    status_code: int,
    body: dict[str, Any],
    allowed_origin: str = "*",
) -> dict[str, Any]:
    """Build an API Gateway proxy JSON response with CORS headers."""
    return {
        "statusCode": status_code,
        "headers": {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": allowed_origin,
            "Access-Control-Allow-Methods": "GET,OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type,Authorization",
        },
        "body": json.dumps(body),
    }


def _parse_positive_int(raw_value: Any, name: str, default: int, max_value: int = 100) -> int:
    if raw_value is None or str(raw_value).strip() == "":
        return default
    try:
        parsed = int(raw_value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Query parameter '{name}' must be an integer") from exc
    if parsed < 1 or parsed > max_value:
        raise ValueError(f"Query parameter '{name}' must be between 1 and {max_value}")
    return parsed


def handle_get_stations(db: DynamoDBClient, settings: Settings) -> dict[str, Any]:
    """GET /stations: return all available monitoring stations and coordinates."""
    stations = db.list_stations()
    stations.sort(key=lambda s: str(s.get("station_id", "")))
    return build_response(
        200,
        {"stations": stations, "count": len(stations)},
        allowed_origin=settings.allowed_origin,
    )


def handle_get_grounds(db: DynamoDBClient, settings: Settings) -> dict[str, Any]:
    """GET /grounds: return all registered cricket grounds."""
    grounds = db.list_grounds()
    grounds.sort(key=lambda g: str(g.get("ground_id", "")))
    return build_response(
        200,
        {"grounds": grounds, "count": len(grounds)},
        allowed_origin=settings.allowed_origin,
    )


def handle_get_readings(
    db: DynamoDBClient,
    settings: Settings,
    query_params: dict[str, Any] | None = None,
    reference_time: datetime | None = None,
) -> dict[str, Any]:
    """GET /readings: return readings with original timestamps and station metadata."""
    params = query_params or {}
    try:
        limit = _parse_positive_int(params.get("limit"), "limit", default=20, max_value=100)
    except ValueError as exc:
        return build_response(400, {"error": str(exc)}, allowed_origin=settings.allowed_origin)

    raw_station_id = params.get("station_id")
    station_id: str | None = None
    if raw_station_id is not None:
        station_id = str(raw_station_id).strip()
        if not station_id:
            return build_response(
                400,
                {"error": "Query parameter 'station_id' cannot be blank"},
                allowed_origin=settings.allowed_origin,
            )

    stations = db.list_stations()
    stations_by_id = {s["station_id"]: s for s in stations if s.get("station_id")}

    if station_id:
        readings = db.get_station_readings(station_id, limit=limit)
    else:
        readings = db.list_recent_readings(limit_per_station=limit)
        readings.sort(key=lambda r: str(r.get("timestamp", "")), reverse=True)
        readings = readings[:limit]

    now = reference_time or datetime.now(timezone.utc)
    enriched: list[dict[str, Any]] = []
    for reading in readings:
        sid = reading.get("station_id")
        station = stations_by_id.get(sid) if sid else None
        ts = reading.get("timestamp")
        age_minutes = compute_age_minutes(ts, reference_time=now) if ts else None
        stale = is_reading_stale(
            ts,
            max_age_minutes=settings.max_reading_age_minutes,
            reference_time=now,
        ) if ts else True

        item = dict(reading)
        item["age_minutes"] = age_minutes
        item["is_stale"] = stale
        item["station"] = (
            {
                "station_id": station.get("station_id"),
                "station_name": station.get("station_name"),
                "latitude": station.get("latitude"),
                "longitude": station.get("longitude"),
                "provider": station.get("provider"),
            }
            if station
            else None
        )
        enriched.append(item)

    return build_response(
        200,
        {"readings": enriched, "count": len(enriched)},
        allowed_origin=settings.allowed_origin,
    )


def handle_get_recommendations(
    db: DynamoDBClient,
    settings: Settings,
    query_params: dict[str, Any] | None = None,
    reference_time: datetime | None = None,
    engine_fn: EngineCallable | None = None,
) -> dict[str, Any]:
    """GET /recommendations: pass grounds, stations, and readings to the recommendation engine."""
    params = query_params or {}
    raw_ground_id = params.get("ground_id")
    ground_id: str | None = None
    if raw_ground_id is not None:
        ground_id = str(raw_ground_id).strip()
        if not ground_id:
            return build_response(
                400,
                {"error": "Query parameter 'ground_id' cannot be blank"},
                allowed_origin=settings.allowed_origin,
            )

    grounds = db.list_grounds()
    if ground_id is not None:
        matched = [g for g in grounds if g.get("ground_id") == ground_id]
        if not matched:
            return build_response(
                404,
                {"error": f"Ground '{ground_id}' not found"},
                allowed_origin=settings.allowed_origin,
            )
        target_grounds = matched
    else:
        target_grounds = sorted(grounds, key=lambda g: str(g.get("ground_id", "")))

    stations = db.list_stations()
    readings = db.list_recent_readings(limit_per_station=5)

    result = get_ground_recommendations(
        grounds=target_grounds,
        stations=stations,
        readings=readings,
        reference_time=reference_time,
        engine_fn=engine_fn,
    )
    return build_response(
        200,
        {
            "recommendations": result["recommendations"],
            "count": len(result["recommendations"]),
            "engine_status": result["engine_status"],
        },
        allowed_origin=settings.allowed_origin,
    )
