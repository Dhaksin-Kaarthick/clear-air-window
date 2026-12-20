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
    '--tone-color': AQI_TONE_COLORS[tone],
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
      aria-label={`${recommendation.ground_name}, ${
        aqi === null || aqi === undefined ? 'no AQI estimate' : `estimated AQI ${aqi}, ${aqiCategory(aqi)}`
      }, ${ranked ? `rank ${recommendation.rank}` : 'not ranked'}`}
    >
      {selected && <span className="card-selected-flag">Selected</span>}

      <div className="card-top">
        <span className="card-rank">{rankText}</span>
        <span className="card-status">{ranked ? 'Ranked' : 'Not ranked'}</span>
      </div>

      <h3 className="card-name">{recommendation.ground_name}</h3>

      <div className="card-aqi">
        <span className="card-number">{aqi === null || aqi === undefined ? '—' : aqi}</span>
        <span className="card-cat">
          <i aria-hidden="true" />
          {aqiCategory(aqi)}
        </span>
      </div>

      <div className="card-meter" aria-hidden="true" title="CPCB AQI 0–300 scale · tick marks AQI 100 practice limit">
        <span className="card-meter-track">
          {aqi !== null && aqi !== undefined && (
            <span
              className="card-meter-fill"
              style={{
                width: `${Math.max(3, Math.min(100, (aqi / 300) * 100))}%`,
                background: AQI_TONE_COLORS[tone],
              }}
            />
          )}
          <span className="card-meter-limit" />
        </span>
      </div>

      <dl className="card-facts">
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
        <p className="card-warn">
          {staleCount} stale reading{staleCount === 1 ? '' : 's'} used
        </p>
      )}

      <span className="card-cue" aria-hidden="true">
        {selected ? 'Selected · follows every view' : 'Select ground'}
        <span className="card-cue-arrow"> →</span>
      </span>
    </div>
  );
}
