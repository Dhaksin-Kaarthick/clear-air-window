import type { Recommendation, View } from '../types';
import { aqiCategory, aqiTone, confidenceLabel } from '../lib/aqi';
import { formatAge, formatClock, formatSourceLabel, windowLabel } from '../lib/format';
import { useCountUp } from '../hooks/useCountUp';
import AirClock from './AirClock';

interface ScoreboardHeroProps {
  recommendation: Recommendation | null;
  stationNames: Record<string, string>;
  onView: (view: View) => void;
}

function confidenceTicks(score: number): boolean[] {
  const filled = Math.max(0, Math.min(10, Math.round(score / 10)));
  return Array.from({ length: 10 }, (_, index) => index < filled);
}

function sublineFor(recommendation: Recommendation): string {
  if (recommendation.is_placeholder) return 'The recommendation engine is not connected yet.';
  const aqi = recommendation.estimated_aqi;
  const ranked = recommendation.rank !== null && recommendation.rank !== undefined;
  if (aqi === null || aqi === undefined) return 'does not have enough data for a call right now.';
  if (ranked) return 'is the cleanest ground right now.';
  return 'has the lowest estimate, but the evidence is thin.';
}

export default function ScoreboardHero({ recommendation, stationNames, onView }: ScoreboardHeroProps) {
  const aqi = recommendation?.estimated_aqi ?? null;
  const aqiKnown = aqi !== null && aqi !== undefined;
  const tone = aqiTone(aqi);
  const confScore =
    recommendation?.confidence_score ?? recommendation?.confidence_details?.score ?? null;
  const shownConf = useCountUp(confScore);

  if (!recommendation) {
    return (
      <section className="hero hero-empty" aria-labelledby="hero-name">
        <p className="eyebrow">The call</p>
        <h2 id="hero-name" className="hero-name">
          No grounds registered yet
        </h2>
        <p className="hero-sentence">Add cricket grounds to the backend to see a recommendation.</p>
      </section>
    );
  }

  const ranked = recommendation.rank !== null && recommendation.rank !== undefined;
  const recommended = recommendation.recommended_window ?? null;
  const stationsUsed = recommendation.stations_used ?? [];
  const staleCount = stationsUsed.filter((station) => (station.freshness ?? '').toUpperCase() === 'STALE').length;
  const freshest = [...stationsUsed]
    .filter((station) => station.age_minutes !== null && station.age_minutes !== undefined)
    .sort((a, b) => (a.age_minutes as number) - (b.age_minutes as number))[0];

  let sentence: string;
  if (recommendation.is_placeholder) {
    sentence = 'This is a placeholder response. Ground estimates and windows appear once the engine is connected.';
  } else if (!aqiKnown) {
    sentence = 'No usable station reading is within range of this ground, so no AQI is estimated.';
  } else {
    sentence = `Air at the ground is estimated at AQI ${aqi}, which is ${aqiCategory(aqi).toLowerCase()}.`;
  }

  const healthText =
    aqiKnown && recommendation.cpcb_category && typeof recommendation.cpcb_category === 'object'
      ? recommendation.cpcb_category.health_impact
      : null;

  return (
    <section className="hero" aria-labelledby="hero-name">
      <div className="hero-top">
        <span className="hero-top-label">
          <i className="blink-square" aria-hidden="true" />
          The call · Practice briefing
        </span>
        <span className="hero-top-tags">
          <span className={`hero-tag ${ranked ? 'is-rank' : ''}`}>
            {ranked ? `Rank #${recommendation.rank}` : 'Not ranked'}
          </span>
          <span className={`hero-tag tone-tag-${tone}`}>
            <i className="tone-dot" aria-hidden="true" />
            {aqiKnown ? aqiCategory(aqi) : 'No estimate'}
          </span>
        </span>
      </div>

      <div className="hero-main">
        <div className="hero-copy">
          <p className="eyebrow">Recommended ground</p>
          <h2 id="hero-name" className="hero-name">
            {recommendation.ground_name}
          </h2>
          <p className="hero-sub">{sublineFor(recommendation)}</p>
          <p className="hero-sentence">{sentence}</p>
          {healthText && (
            <p className="hero-health">
              <i className={`tone-block tone-bg-${tone}`} aria-hidden="true" />
              {healthText}
            </p>
          )}
          {recommendation.reason && (
            <p className="hero-why">
              <span className="lbl">Why</span>
              {recommendation.reason}
            </p>
          )}
          <div className="hero-actions">
            <button type="button" className="btn btn-lime" onClick={() => onView('grounds')}>
              Compare grounds
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => onView('method')}>
              How it is scored
            </button>
          </div>
        </div>

        <div className="hero-clock">
          <AirClock
            aqi={aqi}
            windowStart={recommended?.start ?? null}
            windowEnd={recommended?.end ?? null}
          />
          <p className="clock-caption">
            <span>
              <i className="cap-arc" aria-hidden="true" />
              Practice window
            </span>
            <span>
              <i className="cap-dot" aria-hidden="true" />
              Now
            </span>
            <span>
              <i className="cap-bar" aria-hidden="true" />
              AQI (0–300)
            </span>
          </p>
        </div>
      </div>

      <dl className="hero-stats">
        <div className="hstat">
          <dt>Confidence</dt>
          <dd className="hstat-value">
            {shownConf !== null ? shownConf : '—'}
            {confScore !== null && <small>/100</small>}
          </dd>
          {confScore !== null && (
            <dd className="hstat-ticks">
              <span className="ticks" aria-hidden="true">
                {confidenceTicks(confScore).map((on, index) => (
                  <i key={index} className={on ? 'on' : ''} />
                ))}
              </span>
            </dd>
          )}
          <dd className="hstat-note">{confidenceLabel(recommendation.confidence)}</dd>
        </div>

        <div className="hstat">
          <dt>Best window</dt>
          <dd className="hstat-value hstat-value-md">{recommended ? windowLabel(recommended) : '—'}</dd>
          <dd className="hstat-note">
            {recommended ? formatSourceLabel(recommended.data_source) : 'None confirmed'}
          </dd>
        </div>

        <div className="hstat">
          <dt>Latest nearby reading</dt>
          <dd className="hstat-value hstat-value-md">{freshest ? formatClock(freshest.last_reported) : '—'}</dd>
          <dd className="hstat-note">
            {freshest
              ? `${formatAge(freshest.age_minutes)} · ${freshest.distance_km} km · ${
                  stationNames[freshest.station_id] ?? freshest.station_id
                }`
              : 'No usable reading'}
          </dd>
        </div>

        <div className="hstat">
          <dt>Stations in estimate</dt>
          <dd className="hstat-value">
            {stationsUsed.length}
            <small>used</small>
          </dd>
          <dd className="hstat-note">
            {aqiKnown &&
            recommendation.nearest_station_distance_km !== null &&
            recommendation.nearest_station_distance_km !== undefined
              ? `Nearest ${recommendation.nearest_station_distance_km} km`
              : 'No station in range'}
            {staleCount > 0 ? ` · ${staleCount} stale` : ''}
          </dd>
        </div>
      </dl>
    </section>
  );
}
