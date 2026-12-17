"""AWS Lambda entrypoint for periodic air-quality data collection."""

from __future__ import annotations

import logging
from typing import Any

from collector.aq_api import AQApiClient, AQApiError
from collector.data_normalizer import (
    build_sensor_parameter_map,
    is_reading_stale,
    normalize_station,
    normalize_station_readings,
    utc_now_iso,
)
from config.settings import Settings, get_settings
from database.dynamodb import DynamoDBClient

logger = logging.getLogger(__name__)


def _configure_logging(level: str) -> None:
    root = logging.getLogger()
    if not root.handlers:
        logging.basicConfig(level=level)
    root.setLevel(level)


def run_collection(
    settings: Settings | None = None,
    api_client: AQApiClient | None = None,
    db_client: DynamoDBClient | None = None,
) -> dict[str, Any]:
    """Execute one collection cycle: fetch, normalize, deduplicate, and store readings."""
    cfg = settings or get_settings()
    _configure_logging(cfg.log_level)

    aq_client = api_client or AQApiClient(settings=cfg)
    db = db_client or DynamoDBClient(settings=cfg)
    ingestion_ts = utc_now_iso()

    try:
        raw_bundles = aq_client.fetch_stations_with_latest()
    except AQApiError as exc:
        logger.error("External air-quality API unavailable: %s", exc)
        return {
            "status": "degraded",
            "error": str(exc),
            "stations_processed": 0,
            "readings_normalized": 0,
            "readings_inserted": 0,
            "duplicates_skipped": 0,
            "stale_readings_seen": 0,
            "ingestion_timestamp": ingestion_ts,
        }

    stations_processed = 0
    all_readings: list[dict[str, Any]] = []
    stale_count = 0

    for bundle in raw_bundles:
        location = bundle.get("location") or {}
        measurements = bundle.get("measurements") or []

        station = normalize_station(location, provider=cfg.aq_api_provider)
        if station is None:
            continue

        db.upsert_station(station)
        stations_processed += 1

        sensor_map = build_sensor_parameter_map(location)
        station_readings = normalize_station_readings(
            station_id=station["station_id"],
            raw_measurements=measurements,
            sensor_map=sensor_map,
            provider=cfg.aq_api_provider,
            ingestion_timestamp=ingestion_ts,
        )

        for reading in station_readings:
            if is_reading_stale(reading["timestamp"], max_age_minutes=cfg.max_reading_age_minutes):
                stale_count += 1
        all_readings.extend(station_readings)

    save_summary = db.save_readings(all_readings) if all_readings else {
        "inserted": 0,
        "duplicates_skipped": 0,
    }

    summary = {
        "status": "ok",
        "stations_processed": stations_processed,
        "readings_normalized": len(all_readings),
        "readings_inserted": save_summary["inserted"],
        "duplicates_skipped": save_summary["duplicates_skipped"],
        "stale_readings_seen": stale_count,
        "ingestion_timestamp": ingestion_ts,
    }
    logger.info("Collection completed: %s", summary)
    return summary


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """AWS Lambda handler invoked by EventBridge."""
    logger.info("Collector Lambda invoked with event keys: %s", list(event.keys()) if isinstance(event, dict) else type(event).__name__)
    return run_collection()
