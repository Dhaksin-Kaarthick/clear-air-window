"""Client for fetching air-quality station metadata and measurements from OpenAQ v3."""

from __future__ import annotations

import json
import logging
from typing import Any

import boto3
import requests
from botocore.exceptions import ClientError

from config.settings import Settings, get_settings

logger = logging.getLogger(__name__)


class AQApiError(Exception):
    """Raised when the external air-quality API cannot be reached or returns invalid data."""


class AQApiClient:
    """HTTP client for retrieving air-quality stations and latest readings."""

    def __init__(
        self,
        settings: Settings | None = None,
        session: requests.Session | None = None,
        secrets_client: Any | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.session = session or requests.Session()
        self._secrets_client = secrets_client
        self._cached_api_key: str | None = None

    def _resolve_api_key(self) -> str:
        """Resolve API key from env var or optional AWS Secrets Manager secret."""
        if self._cached_api_key is not None:
            return self._cached_api_key

        if self.settings.openaq_api_key:
            self._cached_api_key = self.settings.openaq_api_key
            return self._cached_api_key

        if self.settings.openaq_secret_arn:
            try:
                client = self._secrets_client or boto3.client(
                    "secretsmanager",
                    region_name=self.settings.aws_region,
                )
                secret_resp = client.get_secret_value(SecretId=self.settings.openaq_secret_arn)
                secret_str = secret_resp.get("SecretString", "")
                if secret_str.strip().startswith("{"):
                    parsed = json.loads(secret_str)
                    self._cached_api_key = str(
                        parsed.get("OPENAQ_API_KEY") or parsed.get("api_key") or ""
                    )
                else:
                    self._cached_api_key = secret_str.strip()
                return self._cached_api_key
            except (ClientError, ValueError, KeyError) as exc:
                logger.warning("Failed to retrieve OpenAQ API key from Secrets Manager: %s", exc)

        self._cached_api_key = ""
        return self._cached_api_key

    def _headers(self) -> dict[str, str]:
        headers = {"Accept": "application/json"}
        api_key = self._resolve_api_key()
        if api_key:
            headers["X-API-Key"] = api_key
        return headers

    def _get_json(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        url = f"{self.settings.openaq_base_url}/{path.lstrip('/')}"
        try:
            response = self.session.get(
                url,
                params=params,
                headers=self._headers(),
                timeout=self.settings.aq_request_timeout_sec,
            )
            response.raise_for_status()
            payload = response.json()
        except requests.RequestException as exc:
            raise AQApiError(f"Air-quality API request failed for {url}: {exc}") from exc
        except ValueError as exc:
            raise AQApiError(f"Air-quality API returned invalid JSON for {url}: {exc}") from exc

        if not isinstance(payload, dict):
            raise AQApiError(f"Unexpected non-object JSON payload from {url}")
        return payload

    def fetch_locations(
        self,
        latitude: float | None = None,
        longitude: float | None = None,
        radius_m: int | None = None,
        limit: int | None = None,
    ) -> list[dict[str, Any]]:
        """Fetch monitoring locations near the configured coordinates."""
        lat = self.settings.aq_search_latitude if latitude is None else latitude
        lon = self.settings.aq_search_longitude if longitude is None else longitude
        radius = self.settings.aq_search_radius_m if radius_m is None else radius_m
        max_results = self.settings.aq_locations_limit if limit is None else limit

        payload = self._get_json(
            "/locations",
            params={
                "coordinates": f"{lat},{lon}",
                "radius": radius,
                "limit": max_results,
            },
        )
        results = payload.get("results", [])
        if not isinstance(results, list):
            raise AQApiError("OpenAQ /locations payload 'results' is not a list")
        return results

    def fetch_latest_measurements(self, location_id: str | int) -> list[dict[str, Any]]:
        """Fetch latest sensor measurements for a single OpenAQ location."""
        payload = self._get_json(f"/locations/{location_id}/latest")
        results = payload.get("results", [])
        if not isinstance(results, list):
            raise AQApiError(f"OpenAQ /locations/{location_id}/latest 'results' is not a list")
        return results

    def fetch_stations_with_latest(self) -> list[dict[str, Any]]:
        """Fetch nearby monitoring stations along with their latest sensor measurements.

        Returns a list of dicts with keys:
          - 'location': raw OpenAQ location object
          - 'measurements': list of raw OpenAQ latest measurement objects
        """
        locations = self.fetch_locations()
        bundle: list[dict[str, Any]] = []

        for location in locations:
            loc_id = location.get("id")
            if loc_id is None:
                continue
            try:
                measurements = self.fetch_latest_measurements(loc_id)
            except AQApiError as exc:
                logger.warning(
                    "Skipping latest measurements for location %s due to API error: %s",
                    loc_id,
                    exc,
                )
                measurements = []

            bundle.append(
                {
                    "location": location,
                    "measurements": measurements,
                }
            )
        return bundle
