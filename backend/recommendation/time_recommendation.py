"""Practice time window evaluation using observed freshness, explicit forecasts, or historical patterns."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

from recommendation.estimation import classify_cpcb_aqi

DEFAULT_PRACTICE_WINDOWS: tuple[tuple[str, str], ...] = (
    ("06:00", "07:00"),
    ("07:00", "08:00"),
    ("08:00", "09:00"),
    ("09:00", "10:00"),
)

DECISION_SUPPORT_NOTICE = (
    "Decision-support guidance based on CPCB AQI thresholds; not a medical safety guarantee. "
    "Captains and athletes with respiratory conditions should exercise extra caution."
)


@dataclass(frozen=True)
class TimeRecommendationConfig:
    """Configurable thresholds and windows for practice-time recommendation."""

    windows: tuple[tuple[str, str], ...] = DEFAULT_PRACTICE_WINDOWS
    suitable_max_aqi: int = 100
    min_confidence_score: int = 50
    current_window_lookahead_minutes: int = 30
    historical_confidence_penalty: int = 20
    timezone_offset_minutes: int = 0


def _window_key(start: str, end: str) -> str:
    return f"{start}-{end}"


def _parse_hhmm(hhmm: str) -> tuple[int, int]:
    parts = hhmm.strip().split(":")
    return int(parts[0]), int(parts[1])


def _is_current_observation_applicable(
    start: str,
    end: str,
    reference_time: datetime,
    lookahead_minutes: int,
    timezone_offset_minutes: int,
) -> bool:
    """Return True only if reference_time is within or just before the candidate window.

    Prevents treating a current reading as a forecast for hours later in the day.
    """
    local_now = reference_time.astimezone(timezone(timedelta(minutes=timezone_offset_minutes)))
    s_h, s_m = _parse_hhmm(start)
    e_h, e_m = _parse_hhmm(end)

    win_start = local_now.replace(hour=s_h, minute=s_m, second=0, microsecond=0)
    win_end = local_now.replace(hour=e_h, minute=e_m, second=0, microsecond=0)
    earliest_applicable = win_start - timedelta(minutes=lookahead_minutes)
    return earliest_applicable <= local_now <= win_end


def _lookup_window_data(
    store: dict[str, Any] | None,
    ground_id: str | None,
    start: str,
    end: str,
) -> dict[str, Any] | None:
    if not isinstance(store, dict):
        return None
    key = _window_key(start, end)
    if ground_id and isinstance(store.get(ground_id), dict):
        ground_map = store[ground_id]
        if key in ground_map and isinstance(ground_map[key], dict):
            return ground_map[key]
    if key in store and isinstance(store[key], dict):
        return store[key]
    return None


def evaluate_practice_windows(
    ground_id: str | None,
    estimation_result: dict[str, Any],
    confidence_result: dict[str, Any],
    reference_time: datetime | None = None,
    forecast_data: dict[str, Any] | None = None,
    historical_patterns: dict[str, Any] | None = None,
    config: TimeRecommendationConfig | None = None,
) -> dict[str, Any]:
    """Compare candidate practice windows without fabricating future AQI readings."""
    cfg = config or TimeRecommendationConfig()
    now = reference_time or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    else:
        now = now.astimezone(timezone.utc)

    current_aqi = estimation_result.get("estimated_aqi")
    current_conf = int(confidence_result.get("score") or 0)
    usable_stations = estimation_result.get("stations_considered") or []
    all_stale = bool(usable_stations) and all(s.get("freshness") == "STALE" for s in usable_stations)

    evaluated: list[dict[str, Any]] = []

    for start, end in cfg.windows:
        explicit_forecast = _lookup_window_data(forecast_data, ground_id, start, end)
        historical = _lookup_window_data(historical_patterns, ground_id, start, end)
        current_applies = _is_current_observation_applicable(
            start,
            end,
            now,
            lookahead_minutes=cfg.current_window_lookahead_minutes,
            timezone_offset_minutes=cfg.timezone_offset_minutes,
        )

        win_aqi: int | None = None
        win_conf: int = 0
        source = "NONE"
        detail_reason = ""

        if current_applies and current_aqi is not None and not all_stale:
            win_aqi = int(current_aqi)
            win_conf = current_conf
            source = "CURRENT_OBSERVATION"
            detail_reason = "Evaluated from current nearby station observations."
        elif explicit_forecast is not None and explicit_forecast.get("aqi") is not None:
            win_aqi = int(round(float(explicit_forecast["aqi"])))
            win_conf = int(explicit_forecast.get("confidence_score", max(50, current_conf)))
            source = "EXPLICIT_FORECAST"
            detail_reason = "Evaluated from explicitly labelled forecast data."
        elif historical is not None and historical.get("typical_aqi") is not None:
            win_aqi = int(round(float(historical["typical_aqi"])))
            base_hist_conf = int(historical.get("confidence_score", 65))
            win_conf = max(1, base_hist_conf - cfg.historical_confidence_penalty)
            source = "HISTORICAL_PATTERN"
            detail_reason = "Evaluated from historical hourly pattern (not a live measurement)."
        elif current_applies and all_stale:
            source = "STALE_OBSERVATION"
            detail_reason = "Current observations are STALE; insufficient freshness to recommend this window."
        else:
            detail_reason = (
                "Insufficient data: no forecast or historical pattern available for this window, "
                "and current readings are not treated as a future forecast."
            )

        if win_aqi is None or win_conf < cfg.min_confidence_score:
            status = "INSUFFICIENT_DATA"
            if win_aqi is not None and win_conf < cfg.min_confidence_score:
                detail_reason = (
                    f"Confidence score ({win_conf}) is below minimum threshold "
                    f"({cfg.min_confidence_score}) for recommending this window."
                )
        elif win_aqi <= cfg.suitable_max_aqi:
            status = "SUITABLE"
        else:
            status = "UNSUITABLE"
            cpcb = classify_cpcb_aqi(win_aqi)
            cat = cpcb["category"] if cpcb else "Elevated"
            detail_reason = (
                f"Estimated AQI ({win_aqi}, CPCB '{cat}') exceeds suitable practice threshold "
                f"({cfg.suitable_max_aqi})."
            )

        evaluated.append(
            {
                "start": start,
                "end": end,
                "status": status,
                "expected_aqi": win_aqi,
                "cpcb_category": classify_cpcb_aqi(win_aqi)["category"] if win_aqi is not None else None,
                "confidence_score": win_conf,
                "data_source": source,
                "reason": detail_reason,
            }
        )

    suitable = [w for w in evaluated if w["status"] == "SUITABLE"]
    source_priority = {"CURRENT_OBSERVATION": 0, "EXPLICIT_FORECAST": 1, "HISTORICAL_PATTERN": 2}
    best_window: dict[str, Any] | None = None
    if suitable:
        chosen = min(
            suitable,
            key=lambda w: (
                w["expected_aqi"],
                -w["confidence_score"],
                source_priority.get(w["data_source"], 9),
                w["start"],
            ),
        )
        best_window = {
            "start": chosen["start"],
            "end": chosen["end"],
            "expected_aqi": chosen["expected_aqi"],
            "confidence_score": chosen["confidence_score"],
            "data_source": chosen["data_source"],
        }

    return {
        "recommended_window": best_window,
        "suitable_windows": suitable,
        "windows_evaluated": evaluated,
        "decision_support_notice": DECISION_SUPPORT_NOTICE,
    }
