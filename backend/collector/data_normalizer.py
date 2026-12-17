"""Validation and normalization helpers for air-quality stations and readings."""

from __future__ import annotations

import logging
import math
from datetime import datetime, timezone
from typing import Any

logger = logging.getLogger(__name__)


def utc_now_iso() -> str:
    """Return the current UTC time formatted as ISO-8601 with trailing Z."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso_timestamp(raw_timestamp: Any) -> datetime | None:
    """Parse an ISO-8601 string or OpenAQ datetime dict into a UTC-aware datetime."""
    if isinstance(raw_timestamp, dict):
        raw_timestamp = raw_timestamp.get("utc") or raw_timestamp.get("local")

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
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt


def normalize_timestamp(raw_timestamp: Any) -> str | None:
    """Normalize a raw measurement timestamp into UTC ISO-8601 ('YYYY-MM-DDTHH:MM:SSZ')."""
    dt = parse_iso_timestamp(raw_timestamp)
    if dt is None:
        return None
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def compute_age_minutes(
    timestamp_str: str,
    reference_time: datetime | None = None,
) -> float | None:
    """Return age of a measurement in minutes relative to reference_time (UTC)."""
    dt = parse_iso_timestamp(timestamp_str)
    if dt is None:
        return None
    now = reference_time or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    delta_minutes = (now - dt).total_seconds() / 60.0
    return round(max(delta_minutes, 0.0), 2)


def is_reading_stale(
    timestamp_str: str,
    max_age_minutes: int,
    reference_time: datetime | None = None,
) -> bool:
    """Return True if the measurement timestamp is missing or older than max_age_minutes."""
    age = compute_age_minutes(timestamp_str, reference_time=reference_time)
    if age is None:
        return True
    return age > max_age_minutes


def _validate_float(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    if math.isnan(parsed) or math.isinf(parsed):
        return None
    return parsed


def _canonical_pollutant_name(raw_name: Any) -> str | None:
    if not isinstance(raw_name, str) or not raw_name.strip():
        return None
    cleaned = raw_name.strip().lower().replace(".", "")
    aliases = {
        "pm25": "pm25",
        "pm2_5": "pm25",
        "pm10": "pm10",
        "no2": "no2",
        "so2": "so2",
        "co": "co",
        "o3": "o3",
    }
    return aliases.get(cleaned, cleaned)


def build_sensor_parameter_map(location: dict[str, Any]) -> dict[int, str]:
    """Map OpenAQ sensor IDs from a location object to canonical pollutant names."""
    sensor_map: dict[int, str] = {}
    sensors = location.get("sensors") or []
    if not isinstance(sensors, list):
        return sensor_map

    for sensor in sensors:
        if not isinstance(sensor, dict):
            continue
        sensor_id = sensor.get("id")
        param = sensor.get("parameter")
        param_name = param.get("name") if isinstance(param, dict) else param
        canonical = _canonical_pollutant_name(param_name)
        if sensor_id is not None and canonical:
            try:
                sensor_map[int(sensor_id)] = canonical
            except (TypeError, ValueError):
                continue
    return sensor_map


def normalize_station(location: dict[str, Any], provider: str = "openaq") -> dict[str, Any] | None:
    """Validate and normalize a raw location object into a Stations entity dict."""
    if not isinstance(location, dict):
        return None

    raw_id = location.get("id") or location.get("station_id")
    if raw_id is None or str(raw_id).strip() == "":
        return None
    station_id = str(raw_id).strip()

    coords = location.get("coordinates") if isinstance(location.get("coordinates"), dict) else {}
    lat = _validate_float(coords.get("latitude", location.get("latitude")))
    lon = _validate_float(coords.get("longitude", location.get("longitude")))
    if lat is None or lon is None or not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
        logger.warning("Skipping station %s due to invalid coordinates", station_id)
        return None

    raw_name = location.get("name") or location.get("station_name")
    station_name = str(raw_name).strip() if isinstance(raw_name, str) and raw_name.strip() else f"Station {station_id}"

    return {
        "station_id": station_id,
        "station_name": station_name,
        "latitude": round(lat, 6),
        "longitude": round(lon, 6),
        "provider": provider,
    }


def normalize_station_readings(
    station_id: str,
    raw_measurements: list[dict[str, Any]],
    sensor_map: dict[int, str] | None = None,
    provider: str = "openaq",
    ingestion_timestamp: str | None = None,
) -> list[dict[str, Any]]:
    """Normalize raw sensor measurements into deduplicated timestamp-grouped Readings records.

    Preserves the original measurement timestamp separately from ingestion_timestamp,
    tolerates missing pollutants, and skips measurements without valid timestamps or values.
    """
    if not station_id or not isinstance(raw_measurements, list):
        return []

    ingested_at = ingestion_timestamp or utc_now_iso()
    sensor_lookup = sensor_map or {}
    grouped_by_ts: dict[str, dict[str, float]] = {}

    for item in raw_measurements:
        if not isinstance(item, dict):
            continue

        measurement_ts = normalize_timestamp(
            item.get("datetime") or item.get("timestamp") or item.get("date")
        )
        if measurement_ts is None:
            logger.debug("Skipping measurement for station %s with missing/invalid timestamp", station_id)
            continue

        param_name: str | None = None
        sensor_id = item.get("sensorsId") or item.get("sensor_id")
        if sensor_id is not None:
            try:
                param_name = sensor_lookup.get(int(sensor_id))
            except (TypeError, ValueError):
                param_name = None

        if param_name is None:
            raw_param = item.get("parameter")
            if isinstance(raw_param, dict):
                raw_param = raw_param.get("name")
            param_name = _canonical_pollutant_name(raw_param)

        value = _validate_float(item.get("value"))
        if param_name is None or value is None or value < 0:
            logger.debug(
                "Skipping invalid pollutant measurement for station %s (param=%s, value=%s)",
                station_id,
                param_name,
                item.get("value"),
            )
            continue

        grouped_by_ts.setdefault(measurement_ts, {})[param_name] = round(value, 3)

    normalized: list[dict[str, Any]] = []
    for ts, pollutants in sorted(grouped_by_ts.items()):
        if not pollutants:
            continue
        normalized.append(
            {
                "station_id": station_id,
                "timestamp": ts,
                "pm25": pollutants.get("pm25"),
                "pm10": pollutants.get("pm10"),
                "pollutant_values": pollutants,
                "ingestion_timestamp": ingested_at,
                "source": provider,
            }
        )
    return normalized
