import groundsJson from '../data/mock/grounds.json';
import metaJson from '../data/mock/meta.json';
import readingsJson from '../data/mock/readings.json';
import recommendationsJson from '../data/mock/recommendations.json';
import stationsJson from '../data/mock/stations.json';
import type {
  GroundsResponse,
  ReadingsResponse,
  RecommendationsResponse,
  StationsResponse,
} from '../types';
import { ApiError } from './errors';

/**
 * Mock API adapter. It serves the bundled JSON files through the same paths and
 * query parameters as the live backend. Timestamps in the files were written
 * for a fixed base time, so they are shifted by the elapsed time on every
 * request. This keeps "last reported" and reading ages realistic whenever the
 * frontend is opened.
 */

type RequestParams = Record<string, string | number | undefined>;

const BASE_TIME_MS = Date.parse(metaJson.base_time);
const TIMESTAMP_KEYS = new Set(['timestamp', 'ingestion_timestamp', 'last_reported']);
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

function shiftValue(value: unknown, deltaMs: number): unknown {
  if (Array.isArray(value)) return value.map((item) => shiftValue(item, deltaMs));
  if (value && typeof value === 'object') {
    const shifted: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (TIMESTAMP_KEYS.has(key) && typeof item === 'string' && ISO_PATTERN.test(item)) {
        const ms = Date.parse(item);
        shifted[key] = Number.isNaN(ms)
          ? item
          : new Date(ms + deltaMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
      } else {
        shifted[key] = shiftValue(item, deltaMs);
      }
    }
    return shifted;
  }
  return value;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function mockRequest(path: string, params: RequestParams = {}): Promise<unknown> {
  await delay(160);
  const deltaMs = Date.now() - BASE_TIME_MS;

  switch (path) {
    case '/stations':
      return shiftValue(stationsJson as StationsResponse, deltaMs);

    case '/grounds':
      return shiftValue(groundsJson as GroundsResponse, deltaMs);

    case '/readings': {
      const payload = shiftValue(readingsJson as ReadingsResponse, deltaMs) as ReadingsResponse;
      let readings = payload.readings;
      const stationId = params.station_id === undefined ? '' : String(params.station_id).trim();
      if (stationId) readings = readings.filter((reading) => reading.station_id === stationId);
      const rawLimit = Number(params.limit ?? 100);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 100;
      readings = readings.slice(0, limit);
      return { readings, count: readings.length };
    }

    case '/recommendations': {
      const payload = shiftValue(
        recommendationsJson as RecommendationsResponse,
        deltaMs,
      ) as RecommendationsResponse;
      const groundId = params.ground_id === undefined ? '' : String(params.ground_id).trim();
      if (!groundId) return payload;
      const recommendations = payload.recommendations.filter((item) => item.ground_id === groundId);
      if (recommendations.length === 0) {
        throw new ApiError(404, `Ground '${groundId}' not found`);
      }
      return { ...payload, recommendations, count: recommendations.length };
    }

    default:
      throw new ApiError(404, `Route '${path}' not found`);
  }
}
