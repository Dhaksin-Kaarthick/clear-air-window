"""DynamoDB persistence layer for Clear Air Window."""

from __future__ import annotations

import logging
import math
from decimal import Decimal
from typing import Any

import boto3
from botocore.exceptions import ClientError

from config.settings import Settings, get_settings

logger = logging.getLogger(__name__)


def python_to_dynamo(value: Any) -> Any:
    """Recursively convert Python floats into DynamoDB-compatible Decimals."""
    if isinstance(value, bool):
        return value
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            return None
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: python_to_dynamo(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [python_to_dynamo(item) for item in value]
    return value


def dynamo_to_python(value: Any) -> Any:
    """Recursively convert DynamoDB Decimals back into native int or float."""
    if isinstance(value, Decimal):
        if value % 1 == 0:
            return int(value)
        return float(value)
    if isinstance(value, dict):
        return {k: dynamo_to_python(v) for k, v in value.items()}
    if isinstance(value, list):
        return [dynamo_to_python(item) for item in value]
    return value


class DynamoDBClient:
    """Thin repository wrapper over the Stations, Readings, and Grounds tables."""

    def __init__(
        self,
        settings: Settings | None = None,
        dynamodb_resource: Any | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self._resource = dynamodb_resource or boto3.resource(
            "dynamodb",
            region_name=self.settings.aws_region,
        )
        self.stations_table = self._resource.Table(self.settings.stations_table)
        self.readings_table = self._resource.Table(self.settings.readings_table)
        self.grounds_table = self._resource.Table(self.settings.grounds_table)

    def upsert_station(self, station: dict[str, Any]) -> None:
        """Create or update a monitoring station record."""
        item = python_to_dynamo(station)
        self.stations_table.put_item(Item=item)

    def upsert_ground(self, ground: dict[str, Any]) -> None:
        """Create or update a cricket ground record."""
        item = python_to_dynamo(ground)
        self.grounds_table.put_item(Item=item)

    def put_reading_if_absent(self, reading: dict[str, Any]) -> bool:
        """Insert a reading only if (station_id, timestamp) does not already exist.

        Returns True when inserted, False when skipped as a duplicate.
        """
        item = python_to_dynamo(reading)
        try:
            self.readings_table.put_item(
                Item=item,
                ConditionExpression="attribute_not_exists(station_id) AND attribute_not_exists(#ts)",
                ExpressionAttributeNames={"#ts": "timestamp"},
            )
            return True
        except ClientError as exc:
            error_code = exc.response.get("Error", {}).get("Code")
            if error_code == "ConditionalCheckFailedException":
                return False
            logger.error(
                "DynamoDB put_reading_if_absent failed for station=%s timestamp=%s: %s",
                reading.get("station_id"),
                reading.get("timestamp"),
                exc,
            )
            raise

    def save_readings(self, readings: list[dict[str, Any]]) -> dict[str, int]:
        """Persist normalized readings while skipping duplicates."""
        inserted = 0
        duplicates_skipped = 0
        for reading in readings:
            if self.put_reading_if_absent(reading):
                inserted += 1
            else:
                duplicates_skipped += 1
        return {
            "inserted": inserted,
            "duplicates_skipped": duplicates_skipped,
        }

    def list_stations(self) -> list[dict[str, Any]]:
        """Return all registered monitoring stations."""
        return self._scan_all(self.stations_table)

    def list_grounds(self) -> list[dict[str, Any]]:
        """Return all registered cricket grounds."""
        return self._scan_all(self.grounds_table)

    def get_station_readings(self, station_id: str, limit: int = 20) -> list[dict[str, Any]]:
        """Fetch latest readings for a single station sorted newest-first."""
        from boto3.dynamodb.conditions import Key

        response = self.readings_table.query(
            KeyConditionExpression=Key("station_id").eq(station_id),
            ScanIndexForward=False,
            Limit=limit,
        )
        return [dynamo_to_python(item) for item in response.get("Items", [])]

    def list_recent_readings(self, limit_per_station: int = 10) -> list[dict[str, Any]]:
        """Fetch recent readings across all known stations, newest-first per station."""
        stations = self.list_stations()
        if not stations:
            return []
        results: list[dict[str, Any]] = []
        for station in stations:
            station_id = station.get("station_id")
            if station_id:
                results.extend(self.get_station_readings(station_id, limit=limit_per_station))
        return results

    @staticmethod
    def _scan_all(table: Any) -> list[dict[str, Any]]:
        """Scan a table across all DynamoDB pages."""
        items: list[dict[str, Any]] = []
        response = table.scan()
        items.extend(response.get("Items", []))
        while "LastEvaluatedKey" in response:
            response = table.scan(ExclusiveStartKey=response["LastEvaluatedKey"])
            items.extend(response.get("Items", []))
        return [dynamo_to_python(item) for item in items]
