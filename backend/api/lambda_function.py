"""AWS Lambda entrypoint and router for API Gateway endpoints."""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any

from botocore.exceptions import ClientError

from api.handlers import (
    build_response,
    handle_get_grounds,
    handle_get_readings,
    handle_get_recommendations,
    handle_get_stations,
)
from config.settings import Settings, get_settings
from database.dynamodb import DynamoDBClient
from recommendation.engine_interface import EngineCallable

logger = logging.getLogger(__name__)


def _configure_logging(level: str) -> None:
    root = logging.getLogger()
    if not root.handlers:
        logging.basicConfig(level=level)
    root.setLevel(level)


def _extract_method_and_path(event: dict[str, Any]) -> tuple[str, str]:
    """Support both API Gateway REST (v1) and HTTP API (v2) event formats."""
    request_ctx = event.get("requestContext") or {}
    http_ctx = request_ctx.get("http") or {}

    method = str(event.get("httpMethod") or http_ctx.get("method") or "").upper()
    raw_path = str(event.get("path") or event.get("rawPath") or "/")

    stage = request_ctx.get("stage")
    if stage and raw_path.startswith(f"/{stage}/"):
        raw_path = raw_path[len(stage) + 1 :]

    normalized_path = "/" + raw_path.strip("/") if raw_path.strip("/") else "/"
    return method, normalized_path


def route_request(
    event: dict[str, Any],
    settings: Settings | None = None,
    db_client: DynamoDBClient | None = None,
    reference_time: datetime | None = None,
    engine_fn: EngineCallable | None = None,
) -> dict[str, Any]:
    """Route an API Gateway event to the matching handler."""
    cfg = settings or get_settings()
    _configure_logging(cfg.log_level)

    if not isinstance(event, dict):
        return build_response(400, {"error": "Invalid request payload"}, allowed_origin=cfg.allowed_origin)

    method, path = _extract_method_and_path(event)
    query_params = event.get("queryStringParameters") or {}

    if method == "OPTIONS":
        return build_response(200, {"status": "ok"}, allowed_origin=cfg.allowed_origin)

    if method != "GET":
        return build_response(
            405,
            {"error": f"Method '{method or 'UNKNOWN'}' is not allowed"},
            allowed_origin=cfg.allowed_origin,
        )

    db = db_client or DynamoDBClient(settings=cfg)

    try:
        if path == "/stations":
            return handle_get_stations(db, cfg)
        if path == "/grounds":
            return handle_get_grounds(db, cfg)
        if path == "/readings":
            return handle_get_readings(db, cfg, query_params=query_params, reference_time=reference_time)
        if path == "/recommendations":
            return handle_get_recommendations(
                db,
                cfg,
                query_params=query_params,
                reference_time=reference_time,
                engine_fn=engine_fn,
            )
        return build_response(404, {"error": f"Route '{path}' not found"}, allowed_origin=cfg.allowed_origin)
    except ClientError as exc:
        logger.error("DynamoDB error serving %s %s: %s", method, path, exc)
        return build_response(500, {"error": "Database service error"}, allowed_origin=cfg.allowed_origin)
    except Exception:
        logger.exception("Unhandled error serving %s %s", method, path)
        return build_response(500, {"error": "Internal server error"}, allowed_origin=cfg.allowed_origin)


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """AWS Lambda handler invoked by Amazon API Gateway."""
    return route_request(event)
