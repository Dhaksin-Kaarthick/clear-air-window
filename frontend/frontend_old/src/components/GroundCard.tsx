import type { CSSProperties } from 'react';
import type { Recommendation } from '../types';
import { AQI_TONE_COLORS, aqiCategory, aqiTone, confidenceLabel } from '../lib/aqi';
import { formatAge, formatClock, windowLabel } from '../lib/format';

interface GroundCardProps {
  recommendation: Recommendation;
  selected: boolean;
  revealDelay?: number;
  onSelect: (groundId: string) => void;
}

export default function GroundCard({ recommendation, selected, revealDelay = 0, onSelect }: GroundCardProps) {
  const aqi = recommendation.estimated_aqi;
  const tone = aqiTone(aqi);
  const ranked = recommendation.rank !== null && recommendation.rank !== undefined;
  const stationsUsed = recommendation.stations_used ?? [];
  const freshest = [...stationsUsed]
    .filter((station) => station.age_minutes !== null && station.age_minutes !== undefined)
    .sort((a, b) => (a.age_minutes as number) - (b.age_minutes as number))[0];
  const staleCount = stationsUsed.filter(
    (station) => (station.freshness ?? '').toUpperCase() === 'STALE',
  ).length;
  const confScore = recommendation.confidence_score ?? recommendation.confidence_details?.score;
  const rankText = ranked ? String(recommendation.rank).padStart(2, '0') : '—';
  const cardStyle = {
    borderTopColor: AQI_TONE_COLORS[tone],
    '--reveal-delay': `${revealDelay}ms`,
  } as CSSProperties;

  return (
    <div
      role="button"
      tabIndex={0}
      style={cardStyle}
      data-reveal=""
      className={`ground-card ${selected ? 'selected' : ''} ${ranked ? '' : 'inconclusive'}`}
      onClick={() => onSelect(recommendation.ground_id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(recommendation.ground_id);
        }
      }}
      aria-pressed={selected}
    >
      <div className="ground-card-top">
        <span className="ground-rank">{rankText}</span>
        <span className="ground-status">{ranked ? 'Ranked' : 'Not ranked'}</span>
      </div>

      <h3 className="ground-name">{recommendation.ground_name}</h3>

      <div className="ground-aqi">
        <span className={`ground-number tone-${tone}`}>{aqi === null || aqi === undefined ? '—' : aqi}</span>
        <span className="ground-cat">
          <i className="swatch" style={{ background: AQI_TONE_COLORS[tone] }} aria-hidden="true" />
          {aqiCategory(aqi)}
        </span>
      </div>

      <dl className="ground-facts">
        <div>
          <dt>Window</dt>
          <dd>
            {recommendation.recommended_window
              ? windowLabel(recommendation.recommended_window)
              : aqi === null || aqi === undefined
                ? 'Insufficient data'
                : 'None confirmed'}
          </dd>
        </div>
        <div>
          <dt>Confidence</dt>
          <dd>
            {confidenceLabel(recommendation.confidence)}
            {confScore !== undefined ? ` · ${confScore}/100` : ''}
          </dd>
        </div>
        <div>
          <dt>Latest reading</dt>
          <dd>
            {freshest
              ? `${formatClock(freshest.last_reported)} · ${formatAge(freshest.age_minutes)}`
              : 'No recent reading'}
          </dd>
        </div>
        <div>
          <dt>Stations</dt>
          <dd>
            {aqi === null || aqi === undefined
              ? 'None within 25 km'
              : `${stationsUsed.length} used · nearest ${
                  recommendation.nearest_station_distance_km !== null &&
                  recommendation.nearest_station_distance_km !== undefined
                    ? `${recommendation.nearest_station_distance_km} km`
                    : '—'
                }`}
          </dd>
        </div>
      </dl>

      {staleCount > 0 && (
        <p className="ground-warn">
          {staleCount} stale reading{staleCount === 1 ? '' : 's'} used
        </p>
      )}

      <span className="ground-cue" aria-hidden="true">
        {selected ? 'Showing below ↓' : 'Select →'}
      </span>
    </div>
  );
}
