"""Integration interface between the AWS backend and the recommendation algorithm.

Another team member develops the core recommendation algorithm independently.
To connect their implementation without modifying the backend API handlers:
1. Place their module at `recommendation/engine.py` (or set the
   `RECOMMENDATION_ENGINE_MODULE` environment variable to its import path),
   exposing:
       generate_recommendations(
           grounds: list[dict],
           stations: list[dict],
           readings: list[dict],
           reference_time: datetime | None = None,
       ) -> list[dict]
2. Each returned item must follow the API integration contract documented below.
"""

from __future__ import annotations

import importlib
import logging
import math
import os
from datetime import datetime, timezone
from typing import Any, Callable

from collector.data_normalizer import compute_age_minutes

logger = logging.getLogger(__name__)

EngineCallable = Callable[..., list[dict[str, Any]]]


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculate great-circle distance in kilometers between two WGS84 points."""
    earth_radius_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)

    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * (math.sin(d_lambda / 2.0) ** 2)
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return round(earth_radius_km * c, 2)


def _latest_readings_by_station(readings: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Index the newest reading per station_id based on original measurement timestamp."""
    latest: dict[str, dict[str, Any]] = {}
    for reading in readings:
        station_id = reading.get("station_id")
        ts = reading.get("timestamp")
        if not station_id or not ts:
            continue
        existing = latest.get(station_id)
        if existing is None or str(ts) > str(existing.get("timestamp", "")):
            latest[station_id] = reading
    return latest


def _load_external_engine(module_name: str | None = None) -> EngineCallable | None:
    """Attempt to dynamically load the teammate's recommendation module."""
    target = module_name or os.environ.get("RECOMMENDATION_ENGINE_MODULE", "recommendation.engine")
    try:
        module = importlib.import_module(target)
    except ImportError:
        return None

    candidate = getattr(module, "generate_recommendations", None) or getattr(module, "recommend", None)
    if callable(candidate):
        return candidate
    logger.warning("Module %s loaded but has no callable generate_recommendations/recommend", target)
    return None


def _placeholder_recommendations(
    grounds: list[dict[str, Any]],
    stations: list[dict[str, Any]],
    readings: list[dict[str, Any]],
    reference_time: datetime | None = None,
) -> list[dict[str, Any]]:
    """Return a clearly labelled placeholder response matching the integration contract.

    Does not duplicate or approximate the teammate's AQI/window algorithm; instead,
    passes through real station distances and reading ages computed from stored data.
    """
    now = reference_time or datetime.now(timezone.utc)
    latest_by_station = _latest_readings_by_station(readings)
    results: list[dict[str, Any]] = []

    for ground in grounds:
        ground_id = ground.get("ground_id")
        ground_name = ground.get("ground_name")
        g_lat = ground.get("latitude")
        g_lon = ground.get("longitude")

        stations_used: list[dict[str, Any]] = []
        if g_lat is not None and g_lon is not None:
            for station in stations:
                station_id = station.get("station_id")
                s_lat = station.get("latitude")
                s_lon = station.get("longitude")
                if not station_id or s_lat is None or s_lon is None:
                    continue

                latest = latest_by_station.get(station_id)
                last_reported = latest.get("timestamp") if latest else None
                age = compute_age_minutes(last_reported, reference_time=now) if last_reported else None
                stations_used.append(
                    {
                        "station_id": station_id,
                        "distance_km": haversine_km(float(g_lat), float(g_lon), float(s_lat), float(s_lon)),
                        "last_reported": last_reported,
                        "age_minutes": age,
                    }
                )
            stations_used.sort(key=lambda item: item["distance_km"])

        reason = (
            "Placeholder response: recommendation algorithm module is not connected yet; "
            "no station readings available."
            if not latest_by_station
            else "Placeholder response: recommendation algorithm module is not connected yet; "
            "awaiting distance-weighted AQI and practice-window scoring."
        )

        results.append(
            {
                "ground_id": ground_id,
                "ground_name": ground_name,
                "estimated_aqi": None,
                "confidence": "UNAVAILABLE",
                "recommended_window": None,
                "stations_used": stations_used,
                "reason": reason,
                "is_placeholder": True,
            }
        )

    return results


def get_ground_recommendations(
    grounds: list[dict[str, Any]],
    stations: list[dict[str, Any]],
    readings: list[dict[str, Any]],
    reference_time: datetime | None = None,
    engine_fn: EngineCallable | None = None,
    engine_module: str | None = None,
) -> dict[str, Any]:
    """Invoke the recommendation engine (or placeholder fallback) with backend data.

    Returns a dictionary containing:
      - 'recommendations': list of per-ground recommendation objects
      - 'engine_status': 'active' or 'placeholder'
    """
    if not grounds:
        return {
            "recommendations": [],
            "engine_status": "active" if (engine_fn or _load_external_engine(engine_module)) else "placeholder",
        }

    resolved_engine = engine_fn or _load_external_engine(engine_module)
    if resolved_engine is not None:
        recommendations = resolved_engine(
            grounds=grounds,
            stations=stations,
            readings=readings,
            reference_time=reference_time,
        )
        return {
            "recommendations": recommendations,
            "engine_status": "active",
        }

    logger.info("External recommendation module not found; returning placeholder response.")
    return {
        "recommendations": _placeholder_recommendations(
            grounds=grounds,
            stations=stations,
            readings=readings,
            reference_time=reference_time,
        ),
        "engine_status": "placeholder",
    }
