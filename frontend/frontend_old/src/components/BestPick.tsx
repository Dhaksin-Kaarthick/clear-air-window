import type { Recommendation } from '../types';
import { aqiCategory, aqiTone, confidenceLabel } from '../lib/aqi';
import { formatAge, formatClock, formatSourceLabel, windowLabel } from '../lib/format';
import { useCountUp } from '../hooks/useCountUp';

interface BestPickProps {
  recommendation: Recommendation | null;
  stationNames: Record<string, string>;
}

function confidenceTicks(score: number): boolean[] {
  const filled = Math.max(0, Math.min(10, Math.round(score / 10)));
  return Array.from({ length: 10 }, (_, index) => index < filled);
}

function headlineFor(recommendation: Recommendation | null): string {
  if (!recommendation) return 'No cricket grounds are registered yet.';
  if (recommendation.is_placeholder) return 'The recommendation engine is not connected yet.';
  const aqi = recommendation.estimated_aqi;
  const ranked = recommendation.rank !== null && recommendation.rank !== undefined;
  if (aqi === null || aqi === undefined) return 'No ground has enough data for a call right now.';
  if (ranked) return `${recommendation.ground_name} is the cleanest ground right now.`;
  return `${recommendation.ground_name} has the lowest estimate, but the evidence is thin.`;
}

export default function BestPick({ recommendation, stationNames }: BestPickProps) {
  const aqi = recommendation?.estimated_aqi ?? null;
  const tone = aqiTone(aqi);
  const confScore =
    recommendation?.confidence_score ?? recommendation?.confidence_details?.score ?? null;
  const recommended = recommendation?.recommended_window ?? null;
  const freshest = [...(recommendation?.stations_used ?? [])]
    .filter((station) => station.age_minutes !== null && station.age_minutes !== undefined)
    .sort((a, b) => (a.age_minutes as number) - (b.age_minutes as number))[0];
  const aqiTarget = aqi !== null && aqi !== undefined ? aqi : null;
  const shownAqi = useCountUp(aqiTarget);
  const shownConf = useCountUp(confScore);

  if (!recommendation) {
    return (
      <section className="briefing briefing-empty">
        <p className="kicker">Practice briefing</p>
        <h2 className="headline">No cricket grounds are registered yet.</h2>
        <p className="standfirst">Add grounds to the backend to see a recommendation.</p>
      </section>
    );
  }

  const aqiKnown = aqi !== null && aqi !== undefined;
  const standfirstParts: string[] = [];
  if (recommendation.is_placeholder) {
    standfirstParts.push('This is a placeholder response. Ground estimates and windows appear once the engine is connected.');
  } else if (!aqiKnown) {
    standfirstParts.push('No usable station reading is within range of this ground, so no AQI is estimated.');
  } else {
    standfirstParts.push(`Air at the ground is estimated at AQI ${aqi}, which is ${aqiCategory(aqi).toLowerCase()}.`);
    if (recommended) {
      standfirstParts.push(`Best practice window: ${windowLabel(recommended)}.`);
    } else {
      standfirstParts.push('No practice window is confirmed from current data.');
    }
  }
  const healthText =
    aqiKnown && recommendation.cpcb_category && typeof recommendation.cpcb_category === 'object'
      ? recommendation.cpcb_category.health_impact
      : null;

  return (
    <section className="briefing" aria-labelledby="briefing-headline">
      <div className="briefing-lead">
        <p className="kicker">
          Practice briefing
          {recommendation.rank !== null && recommendation.rank !== undefined && (
            <span className="kicker-aside">{recommendation.rank === 1 ? 'Top pick' : `Rank ${recommendation.rank}`}</span>
          )}
        </p>
        <h2 id="briefing-headline" className="headline">
          {headlineFor(recommendation)}
        </h2>
        <p className="standfirst">
          {standfirstParts.map((part) => (
            <span key={part}>{part} </span>
          ))}
        </p>
        {healthText && (
          <p className="health-line">
            <i className={`swatch tone-bg-${tone}`} aria-hidden="true" />
            {healthText}
          </p>
        )}
        {recommendation.reason && (
          <p className="briefing-why">
            <span className="label">Why</span>
            {recommendation.reason}
          </p>
        )}
      </div>

      <dl className="briefing-stats">
        <div className="stat">
          <dt>Estimated AQI</dt>
          <dd className={`stat-value ${aqiKnown ? `tone-${tone}` : 'tone-unknown'}`}>
            {shownAqi !== null ? shownAqi : '—'}
          </dd>
          <dd className="stat-note">{aqiKnown ? aqiCategory(aqi) : 'No estimate'}</dd>
        </div>
        <div className="stat">
          <dt>Confidence</dt>
          <dd className="stat-value">
            {shownConf !== null ? shownConf : '—'}
            {confScore !== null && <small>/100</small>}
          </dd>
          {confScore !== null && (
            <dd className="stat-ticks">
              <span className="ticks" aria-hidden="true">
                {confidenceTicks(confScore).map((on, index) => (
                  <i key={index} className={on ? 'on' : ''} />
                ))}
              </span>
            </dd>
          )}
          <dd className="stat-note">{confidenceLabel(recommendation.confidence)}</dd>
        </div>
        <div className="stat">
          <dt>Best window</dt>
          <dd className="stat-value stat-value-sm">{recommended ? windowLabel(recommended) : '—'}</dd>
          <dd className="stat-note">
            {recommended ? formatSourceLabel(recommended.data_source) : 'None confirmed'}
          </dd>
        </div>
        <div className="stat">
          <dt>Latest nearby reading</dt>
          <dd className="stat-value stat-value-sm">{freshest ? formatClock(freshest.last_reported) : '—'}</dd>
          <dd className="stat-note">
            {freshest
              ? `${formatAge(freshest.age_minutes)} · ${freshest.distance_km} km · ${stationNames[freshest.station_id] ?? freshest.station_id}`
              : 'No usable reading'}
          </dd>
        </div>
      </dl>
    </section>
  );
}
