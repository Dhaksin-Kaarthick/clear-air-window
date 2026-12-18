"""Generate frontend mock JSON files in the exact shape of the backend API.

Runs the real Member 2 recommendation engine on synthetic sample data, so the
mock files match the `/stations`, `/grounds`, `/readings`, and `/recommendations`
responses byte-for-byte in structure. Run from the repository root:

    python3 frontend/scripts/generate_mock_data.py
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
sys.path.insert(0, str(BACKEND_DIR))

from recommendation.engine import generate_recommendations  # noqa: E402

OUT_DIR = REPO_ROOT / "frontend" / "src" / "data" / "mock"
BASE_TIME = datetime(2026, 12, 17, 6, 20, 0, tzinfo=timezone.utc)

GROUNDS = [
    {"ground_id": "G001", "ground_name": "Main Campus Oval", "latitude": 28.6860, "longitude": 77.2100},
    {"ground_id": "G002", "ground_name": "East City Cricket Ground", "latitude": 28.6500, "longitude": 77.3200},
    {"ground_id": "G003", "ground_name": "West City Practice Ground", "latitude": 28.7100, "longitude": 77.1000},
    {"ground_id": "G004", "ground_name": "South Ridge Ground", "latitude": 28.4200, "longitude": 76.8500},
]

STATIONS = [
    {"station_id": "S001", "station_name": "Rajendra Nagar Monitoring Station", "latitude": 28.6890, "longitude": 77.2110, "provider": "openaq"},
    {"station_id": "S002", "station_name": "Patel Nagar Monitoring Station", "latitude": 28.6820, "longitude": 77.2030, "provider": "openaq"},
    {"station_id": "S003", "station_name": "Karol Bagh Monitoring Station", "latitude": 28.6760, "longitude": 77.2220, "provider": "openaq"},
    {"station_id": "S004", "station_name": "Dwarka Sector 8 Monitoring Station", "latitude": 28.5900, "longitude": 77.0600, "provider": "openaq"},
    {"station_id": "S005", "station_name": "Pusa Road Monitoring Station", "latitude": 28.6905, "longitude": 77.1985, "provider": "openaq"},
]

# Hourly history per station: 12 values oldest -> newest, the last one is the latest reading.
# duration_minutes = age of the newest reading; sampling_gap_minutes = spacing between points.
STATION_SERIES = {
    "S001": {"age": 8, "gap": 45, "pm25": [28, 31, 30, 33, 36, 34, 32, 35, 38, 36, 35, 34], "pm10": [55, 58, 57, 61, 66, 63, 60, 64, 70, 68, 66, 62]},
    "S002": {"age": 12, "gap": 45, "pm25": [36, 38, 41, 40, 44, 46, 43, 45, 48, 46, 44, 41], "pm10": [66, 70, 74, 72, 80, 84, 78, 82, 88, 84, 80, 74]},
    "S003": {"age": 10, "gap": 45, "pm25": [80, 88, 95, 102, 110, 118, 112, 104, 98, 101, 99, 96], "pm10": [150, 162, 175, 185, 198, 210, 202, 190, 182, 186, 180, 178]},
    "S004": {"age": 25, "gap": 45, "pm25": [42, 44, 46, 45, 48, 47, 45, 46, 47, 48, 46, 45], "pm10": [80, 84, 88, 86, 92, 90, 86, 88, 90, 92, 88, 86]},
    "S005": {"age": 110, "gap": 45, "pm25": [40, 42, 44, 45, 46, 47, 48, 49, 50, 48, 49, 48], "pm10": [78, 80, 84, 86, 88, 90, 92, 94, 96, 92, 94, 90]},
}

STALE_AFTER_MINUTES = 180


def iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def build_readings() -> list[dict]:
    now_iso = iso(BASE_TIME)
    records: list[dict] = []
    for station in STATIONS:
        sid = station["station_id"]
        series = STATION_SERIES[sid]
        count = len(series["pm25"])
        for index in range(count):
            minutes_ago = series["age"] + (count - 1 - index) * series["gap"]
            ts = iso(BASE_TIME - timedelta(minutes=minutes_ago))
            pm25 = float(series["pm25"][index])
            pm10 = float(series["pm10"][index])
            records.append(
                {
                    "station_id": sid,
                    "timestamp": ts,
                    "pm25": pm25,
                    "pm10": pm10,
                    "pollutant_values": {"pm25": pm25, "pm10": pm10},
                    "ingestion_timestamp": now_iso,
                    "source": "openaq",
                    "_age": float(minutes_ago),
                }
            )
    records.sort(key=lambda r: r["timestamp"], reverse=True)
    return records


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    stations_by_id = {s["station_id"]: s for s in STATIONS}
    raw_readings = build_readings()

    # Build the /readings response (enriched with age, staleness, and station info).
    api_readings: list[dict] = []
    for record in raw_readings:
        age = record.pop("_age")
        station = stations_by_id[record["station_id"]]
        api_readings.append(
            {
                **record,
                "age_minutes": age,
                "is_stale": age > STALE_AFTER_MINUTES,
                "station": {
                    "station_id": station["station_id"],
                    "station_name": station["station_name"],
                    "latitude": station["latitude"],
                    "longitude": station["longitude"],
                    "provider": station["provider"],
                },
            }
        )

    # Build /recommendations with the real engine (latest reading per station is enough).
    engine_readings: list[dict] = []
    seen: set[str] = set()
    for record in api_readings:
        sid = record["station_id"]
        if sid in seen:
            continue
        seen.add(sid)
        engine_readings.append(
            {
                "station_id": sid,
                "timestamp": record["timestamp"],
                "pm25": record["pm25"],
                "pm10": record["pm10"],
                "pollutant_values": record["pollutant_values"],
            }
        )

    recommendations = generate_recommendations(
        grounds=GROUNDS,
        stations=STATIONS,
        readings=engine_readings,
        reference_time=BASE_TIME,
    )

    files = {
        "stations.json": {"stations": STATIONS, "count": len(STATIONS)},
        "grounds.json": {"grounds": GROUNDS, "count": len(GROUNDS)},
        "readings.json": {"readings": api_readings, "count": len(api_readings)},
        "recommendations.json": {
            "recommendations": recommendations,
            "count": len(recommendations),
            "engine_status": "active",
        },
        "meta.json": {"base_time": iso(BASE_TIME), "generated_by": "frontend/scripts/generate_mock_data.py"},
    }
    for name, payload in files.items():
        (OUT_DIR / name).write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        print(f"wrote {OUT_DIR / name}")

    for rec in recommendations:
        window = rec.get("recommended_window") or {}
        print(
            f"  {rec['ground_id']} {rec['ground_name']}: aqi={rec['estimated_aqi']} "
            f"confidence={rec['confidence']} ({rec['confidence_score']}) rank={rec['rank']} "
            f"status={rec['comparison_status']} window={window.get('start')}-{window.get('end')}"
        )


if __name__ == "__main__":
    main()
