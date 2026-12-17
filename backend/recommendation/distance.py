"""Geographic coordinate validation and Haversine distance calculations."""

from __future__ import annotations

import math
from typing import Any

EARTH_RADIUS_KM = 6371.0


def validate_coordinates(latitude: Any, longitude: Any) -> tuple[float, float] | None:
    """Validate WGS84 latitude/longitude values and return (lat, lon) or None."""
    if isinstance(latitude, bool) or isinstance(longitude, bool):
        return None
    if latitude is None or longitude is None:
        return None

    try:
        lat = float(latitude)
        lon = float(longitude)
    except (TypeError, ValueError):
        return None

    if math.isnan(lat) or math.isinf(lat) or math.isnan(lon) or math.isinf(lon):
        return None

    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
        return None

    return lat, lon


def calculate_distance_km(
    ground_lat: Any,
    ground_lon: Any,
    station_lat: Any,
    station_lon: Any,
) -> float | None:
    """Calculate great-circle distance in kilometers using the Haversine formula.

    Returns None when any coordinate is missing, non-numeric, or out of WGS84 bounds.
    """
    ground_coords = validate_coordinates(ground_lat, ground_lon)
    station_coords = validate_coordinates(station_lat, station_lon)
    if ground_coords is None or station_coords is None:
        return None

    lat1, lon1 = ground_coords
    lat2, lon2 = station_coords

    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)

    sin_half_dphi = math.sin(d_phi / 2.0)
    sin_half_dlambda = math.sin(d_lambda / 2.0)
    a = sin_half_dphi ** 2 + math.cos(phi1) * math.cos(phi2) * (sin_half_dlambda ** 2)
    # Clamp floating-point drift slightly above 1.0 at antipodal points.
    a = min(1.0, max(0.0, a))
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return round(EARTH_RADIUS_KM * c, 4)


def rank_stations_by_distance(
    ground: dict[str, Any],
    stations: list[dict[str, Any]],
    max_distance_km: float | None = None,
) -> list[dict[str, Any]]:
    """Return stations with valid coordinates ranked ascending by distance from ground.

    Stations with invalid/missing coordinates or exceeding max_distance_km are excluded.
    """
    if not isinstance(ground, dict) or not isinstance(stations, list):
        return []

    g_coords = validate_coordinates(ground.get("latitude"), ground.get("longitude"))
    if g_coords is None:
        return []

    ranked: list[dict[str, Any]] = []
    for station in stations:
        if not isinstance(station, dict):
            continue
        station_id = station.get("station_id")
        if not station_id:
            continue

        distance_km = calculate_distance_km(
            g_coords[0],
            g_coords[1],
            station.get("latitude"),
            station.get("longitude"),
        )
        if distance_km is None:
            continue
        if max_distance_km is not None and distance_km > max_distance_km:
            continue

        ranked.append(
            {
                "station": station,
                "station_id": str(station_id),
                "distance_km": round(distance_km, 2),
                "raw_distance_km": distance_km,
            }
        )

    ranked.sort(key=lambda item: (item["raw_distance_km"], item["station_id"]))
    return ranked
