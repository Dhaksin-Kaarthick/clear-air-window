/** Types that mirror the backend API responses (see backend/README.md). */

/** Top-level views of the app. */
export type View = 'briefing' | 'grounds' | 'map' | 'trends' | 'method';

export interface Station {
  station_id: string;
  station_name: string;
  latitude: number;
  longitude: number;
  provider?: string | null;
}

export interface Ground {
  ground_id: string;
  ground_name: string;
  latitude: number;
  longitude: number;
}

export interface Reading {
  station_id: string;
  timestamp: string;
  pm25?: number | null;
  pm10?: number | null;
  pollutant_values?: Record<string, number | null>;
  ingestion_timestamp?: string;
  source?: string;
  age_minutes?: number | null;
  is_stale?: boolean;
  station?: Station | null;
}

export interface StationsResponse {
  stations: Station[];
  count: number;
}

export interface GroundsResponse {
  grounds: Ground[];
  count: number;
}

export interface ReadingsResponse {
  readings: Reading[];
  count: number;
}

export interface StationUsed {
  station_id: string;
  distance_km: number;
  last_reported: string | null;
  age_minutes: number | null;
  freshness?: string;
  freshness_score?: number;
  weight?: number;
  aqi?: number | null;
}

export type WindowStatus = 'SUITABLE' | 'UNSUITABLE' | 'INSUFFICIENT_DATA';

export interface PracticeWindow {
  start: string;
  end: string;
  status: WindowStatus | string;
  expected_aqi: number | null;
  cpcb_category: string | null;
  confidence_score: number;
  data_source: string;
  reason: string;
}

export interface RecommendedWindow {
  start: string;
  end: string;
  expected_aqi?: number | null;
  confidence_score?: number;
  data_source?: string;
}

export interface DisagreementInfo {
  level?: string;
  station_count?: number;
  mean?: number | null;
  median?: number | null;
  std_dev?: number | null;
  spread?: number | null;
  outliers?: { station_id: string; value: number; modified_z_score?: number }[];
  warnings?: string[];
}

export interface BaselineComparison {
  baseline_nearest?: {
    station_id: string | null;
    distance_km: number | null;
    estimated_aqi: number | null;
    age_minutes: number | null;
    freshness?: string;
    is_stale_or_expired?: boolean;
    exceeds_max_distance?: boolean;
  };
  proposed_weighted?: {
    estimated_aqi: number | null;
    usable_station_count?: number;
    nearest_station_distance_km?: number | null;
    status?: string;
  };
  aqi_difference?: number | null;
  observations?: string[];
}

export interface Recommendation {
  ground_id: string;
  ground_name: string;
  estimated_aqi: number | null;
  is_estimated?: boolean;
  aqi_basis?: string;
  cpcb_category?: { category: string; health_impact: string } | string | null;
  pollutant_estimates?: Record<string, number>;
  confidence: string;
  confidence_score?: number;
  confidence_details?: {
    score: number;
    level: string;
    factors?: Record<string, number>;
  };
  recommended_window: RecommendedWindow | null;
  suitable_windows?: PracticeWindow[];
  windows_evaluated?: PracticeWindow[];
  stations_used: StationUsed[];
  usable_station_count?: number;
  nearest_station_distance_km?: number | null;
  oldest_reading_age_minutes?: number | null;
  disagreement?: DisagreementInfo;
  baseline_comparison?: BaselineComparison;
  warnings?: string[];
  decision_support_notice?: string;
  reason?: string;
  comparison_status?: string;
  rank?: number | null;
  is_placeholder?: boolean;
}

export interface RecommendationsResponse {
  recommendations: Recommendation[];
  count: number;
  engine_status?: string;
}

export interface DashboardData {
  stations: Station[];
  grounds: Ground[];
  readings: Reading[];
  recommendations: Recommendation[];
  engineStatus: string;
  fetchedAt: string;
}
