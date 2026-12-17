"""Application settings loaded from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass


def _get_float(name: str, default: float) -> float:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def _get_int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return int(raw)
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    """Configuration values for the Clear Air Window backend."""

    aws_region: str
    stations_table: str
    readings_table: str
    grounds_table: str
    aq_api_provider: str
    openaq_base_url: str
    openaq_api_key: str
    openaq_secret_arn: str
    aq_search_latitude: float
    aq_search_longitude: float
    aq_search_radius_m: int
    aq_locations_limit: int
    aq_request_timeout_sec: float
    max_reading_age_minutes: int
    allowed_origin: str
    log_level: str


def get_settings() -> Settings:
    """Build a Settings instance from current environment variables."""
    return Settings(
        aws_region=os.environ.get("AWS_REGION", "ap-south-1"),
        stations_table=os.environ.get("STATIONS_TABLE", "clear-air-window-stations"),
        readings_table=os.environ.get("READINGS_TABLE", "clear-air-window-readings"),
        grounds_table=os.environ.get("GROUNDS_TABLE", "clear-air-window-grounds"),
        aq_api_provider=os.environ.get("AQ_API_PROVIDER", "openaq"),
        openaq_base_url=os.environ.get("OPENAQ_BASE_URL", "https://api.openaq.org/v3").rstrip("/"),
        openaq_api_key=os.environ.get("OPENAQ_API_KEY", ""),
        openaq_secret_arn=os.environ.get("OPENAQ_SECRET_ARN", ""),
        aq_search_latitude=_get_float("AQ_SEARCH_LATITUDE", 28.6863),
        aq_search_longitude=_get_float("AQ_SEARCH_LONGITUDE", 77.2110),
        aq_search_radius_m=_get_int("AQ_SEARCH_RADIUS_M", 25000),
        aq_locations_limit=_get_int("AQ_LOCATIONS_LIMIT", 25),
        aq_request_timeout_sec=_get_float("AQ_REQUEST_TIMEOUT_SEC", 10.0),
        max_reading_age_minutes=_get_int("MAX_READING_AGE_MINUTES", 180),
        allowed_origin=os.environ.get("ALLOWED_ORIGIN", "*"),
        log_level=os.environ.get("LOG_LEVEL", "INFO").upper(),
    )
