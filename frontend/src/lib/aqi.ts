import type { Reading } from '../types';

/**
 * Display helpers based on the Indian CPCB National AQI breakpoints.
 * The backend estimate itself always comes from the API. These helpers only
 * convert pollutant readings into a per-station AQI for the trend chart and
 * map colour labels, using the same CPCB sub-index rule as the engine.
 */

type Breakpoint = [number, number, number, number];

const CPCB_BREAKPOINTS: Record<string, Breakpoint[]> = {
  pm25: [
    [0, 30, 0, 50],
    [30, 60, 51, 100],
    [60, 90, 101, 200],
    [90, 120, 201, 300],
    [120, 250, 301, 400],
    [250, 380, 401, 500],
  ],
  pm10: [
    [0, 50, 0, 50],
    [50, 100, 51, 100],
    [100, 250, 101, 200],
    [250, 350, 201, 300],
    [350, 430, 301, 400],
    [430, 510, 401, 500],
  ],
  no2: [
    [0, 40, 0, 50],
    [40, 80, 51, 100],
    [80, 180, 101, 200],
    [180, 280, 201, 300],
    [280, 400, 301, 400],
    [400, 520, 401, 500],
  ],
  so2: [
    [0, 40, 0, 50],
    [40, 80, 51, 100],
    [80, 380, 101, 200],
    [380, 800, 201, 300],
    [800, 1600, 301, 400],
    [1600, 2400, 401, 500],
  ],
  o3: [
    [0, 50, 0, 50],
    [50, 100, 51, 100],
    [100, 168, 101, 200],
    [168, 208, 201, 300],
    [208, 748, 301, 400],
    [748, 1000, 401, 500],
  ],
  co: [
    [0, 1, 0, 50],
    [1, 2, 51, 100],
    [2, 10, 101, 200],
    [10, 17, 201, 300],
    [17, 34, 301, 400],
    [34, 51, 401, 500],
  ],
};

export function cpcbSubIndex(pollutant: string, concentration: number | null | undefined): number | null {
  if (concentration === null || concentration === undefined || !Number.isFinite(concentration) || concentration < 0) {
    return null;
  }
  const table = CPCB_BREAKPOINTS[pollutant.toLowerCase()];
  if (!table) return null;
  for (const [cLow, cHigh, iLow, iHigh] of table) {
    if (concentration >= cLow && concentration <= cHigh) {
      return Math.round(((iHigh - iLow) / (cHigh - cLow)) * (concentration - cLow) + iLow);
    }
  }
  return 500;
}

/** Derive a station AQI from one reading: the highest CPCB pollutant sub-index. */
export function deriveStationAqi(reading: Reading): number | null {
  const values: Record<string, number | null | undefined> = { ...(reading.pollutant_values ?? {}) };
  if (values.pm25 === undefined || values.pm25 === null) values.pm25 = reading.pm25;
  if (values.pm10 === undefined || values.pm10 === null) values.pm10 = reading.pm10;

  let best: number | null = null;
  for (const [pollutant, concentration] of Object.entries(values)) {
    const subIndex = cpcbSubIndex(pollutant, concentration);
    if (subIndex !== null && (best === null || subIndex > best)) best = subIndex;
  }
  return best;
}

export type AqiTone = 'good' | 'satisfactory' | 'moderately' | 'poor' | 'very-poor' | 'severe' | 'unknown';

export function aqiTone(aqi: number | null | undefined): AqiTone {
  if (aqi === null || aqi === undefined || !Number.isFinite(aqi)) return 'unknown';
  if (aqi <= 50) return 'good';
  if (aqi <= 100) return 'satisfactory';
  if (aqi <= 200) return 'moderately';
  if (aqi <= 300) return 'poor';
  if (aqi <= 400) return 'very-poor';
  return 'severe';
}

export function aqiCategory(aqi: number | null | undefined): string {
  switch (aqiTone(aqi)) {
    case 'good':
      return 'Good';
    case 'satisfactory':
      return 'Satisfactory';
    case 'moderately':
      return 'Moderately Polluted';
    case 'poor':
      return 'Poor';
    case 'very-poor':
      return 'Very Poor';
    case 'severe':
      return 'Severe';
    default:
      return 'No estimate';
  }
}

export const AQI_TONE_COLORS: Record<AqiTone, string> = {
  good: '#34d399',
  satisfactory: '#a3d65c',
  moderately: '#f5b14a',
  poor: '#fb8a4c',
  'very-poor': '#f2685f',
  severe: '#dc3b5d',
  unknown: '#8391ab',
};

export function freshnessTone(freshness: string | null | undefined): 'fresh' | 'aging' | 'stale' | 'expired' | 'unknown' {
  switch ((freshness ?? '').toUpperCase()) {
    case 'FRESH':
      return 'fresh';
    case 'AGING':
      return 'aging';
    case 'STALE':
      return 'stale';
    case 'EXPIRED':
    case 'INVALID':
      return 'expired';
    default:
      return 'unknown';
  }
}

export function confidenceTone(confidence: string | null | undefined): 'high' | 'moderate' | 'low' | 'insufficient' {
  switch ((confidence ?? '').toUpperCase()) {
    case 'HIGH':
      return 'high';
    case 'MODERATE':
      return 'moderate';
    case 'LOW':
      return 'low';
    default:
      return 'insufficient';
  }
}

export function confidenceLabel(confidence: string | null | undefined): string {
  const raw = (confidence ?? '').trim();
  if (!raw) return 'No confidence data';
  const upper = raw.toUpperCase();
  if (upper === 'INSUFFICIENT DATA' || upper === 'UNAVAILABLE') return 'Insufficient data';
  return upper.charAt(0) + upper.slice(1).toLowerCase();
}
