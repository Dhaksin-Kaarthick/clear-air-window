import type {
  DashboardData,
  GroundsResponse,
  ReadingsResponse,
  RecommendationsResponse,
  StationsResponse,
} from '../types';
import { ApiError } from './errors';
import { mockRequest } from './mock';

type RequestParams = Record<string, string | number | undefined>;

/**
 * Data source switch:
 * - VITE_API_BASE_URL empty  -> bundled mock JSON (default, for local demos)
 * - VITE_API_BASE_URL set    -> live API Gateway endpoints (/stations, /grounds,
 *                               /readings, /recommendations)
 */
const rawBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '').trim();
export const API_BASE_URL = rawBaseUrl.replace(/\/+$/, '');
export const IS_LIVE_API = API_BASE_URL.length > 0;
export const DATA_SOURCE: 'live' | 'mock' = IS_LIVE_API ? 'live' : 'mock';

async function getJson<T>(path: string, params: RequestParams = {}): Promise<T> {
  if (!IS_LIVE_API) {
    return (await mockRequest(path, params)) as T;
  }

  const url = new URL(`${API_BASE_URL}${path}`, window.location.origin);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
  }

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(
      0,
      `Cannot reach the API at ${API_BASE_URL}. Check the URL, your network, and the CORS AllowedOrigin setting.`,
    );
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const apiMessage =
      body && typeof body === 'object' && 'error' in body && typeof (body as { error: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `Request failed with status ${response.status}`;
    throw new ApiError(response.status, apiMessage);
  }

  return body as T;
}

export async function fetchDashboardData(): Promise<DashboardData> {
  const [stations, grounds, readings, recommendations] = await Promise.all([
    getJson<StationsResponse>('/stations'),
    getJson<GroundsResponse>('/grounds'),
    getJson<ReadingsResponse>('/readings', { limit: 100 }),
    getJson<RecommendationsResponse>('/recommendations'),
  ]);

  return {
    stations: stations?.stations ?? [],
    grounds: grounds?.grounds ?? [],
    readings: readings?.readings ?? [],
    recommendations: recommendations?.recommendations ?? [],
    engineStatus: recommendations?.engine_status ?? 'unknown',
    fetchedAt: new Date().toISOString(),
  };
}
