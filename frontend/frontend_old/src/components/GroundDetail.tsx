import type { Recommendation, Station } from '../types';
import { confidenceLabel, confidenceTone, freshnessTone } from '../lib/aqi';
import { formatAge, formatClock, formatDateTime } from '../lib/format';

interface GroundDetailProps {
  recommendation: Recommendation;
  stations: Station[];
  stationNames: Record<string, string>;
}

const FACTOR_LABELS: Record<string, string> = {
  proximity: 'Station proximity',
  freshness: 'Reading freshness',
  station_count: 'Station count',
  agreement: 'Station agreement',
  data_availability: 'Pollutant completeness',
  geographic_coverage: 'Geographic coverage',
};

function formatFactorValue(value: number): string {
  const percent = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return `${percent}%`;
}

function agreementLabel(level: string): string {
  if (level === 'SINGLE_STATION') return 'Single station';
  if (level === 'INSUFFICIENT_DATA') return 'Insufficient data';
  return level.charAt(0) + level.slice(1).toLowerCase();
}

function agreementClass(level: string): string {
  if (level === 'LOW') return 'low';
  if (level === 'HIGH') return 'high';
  if (level === 'MODERATE') return 'moderate';
  return 'neutral';
}

export default function GroundDetail({ recommendation, stations, stationNames }: GroundDetailProps) {
  const stationById: Record<string, Station> = {};
  for (const station of stations) stationById[station.station_id] = station;

  const factors = recommendation.confidence_details?.factors ?? {};
  const factorEntries = Object.entries(factors);
  const stationsUsed = recommendation.stations_used ?? [];
  const warnings = recommendation.warnings ?? [];
  const disagreement = recommendation.disagreement;
  const baseline = recommendation.baseline_comparison;
  const nearest = baseline?.baseline_nearest;
  const weighted = baseline?.proposed_weighted;
  const outliers = disagreement?.outliers ?? [];
  const score = recommendation.confidence_score ?? recommendation.confidence_details?.score ?? 0;
  const filled = Math.max(0, Math.min(10, Math.round(score / 10)));

  return (
    <div className="detail-stack">
      <div className="detail-block">
        <h3 className="subhead">Confidence</h3>
        <div className="confidence-row">
          <span className={`confidence-word conf-${confidenceTone(recommendation.confidence)}`}>
            {confidenceLabel(recommendation.confidence)}
          </span>
          <span className="ticks" aria-hidden="true">
            {Array.from({ length: 10 }, (_, index) => (
              <i key={index} className={index < filled ? 'on' : ''} />
            ))}
          </span>
          <span className="confidence-score">
            {score}
            <small>/100</small>
          </span>
        </div>

        {factorEntries.length > 0 && (
          <ul className="factor-list">
            {factorEntries.map(([key, value]) => (
              <li key={key}>
                <span className="factor-label">{FACTOR_LABELS[key] ?? key.replace(/_/g, ' ')}</span>
                <span className="factor-bar" aria-hidden="true">
                  <span className="factor-fill" style={{ width: formatFactorValue(value) }} />
                </span>
                <span className="factor-value">{formatFactorValue(value)}</span>
              </li>
            ))}
          </ul>
        )}

        {disagreement?.level && (
          <p className="inline-note">
            <span className="label">Station agreement</span>
            <span className={`agree agree-${agreementClass(disagreement.level)}`}>
              {agreementLabel(disagreement.level)}
            </span>
            {outliers.length > 0 && (
              <span className="muted">
                Outlier flagged: {outliers.map((outlier) => `${outlier.station_id} (AQI ${outlier.value})`).join(', ')}
              </span>
            )}
          </p>
        )}
      </div>

      {nearest && weighted && (
        <div className="detail-block">
          <h3 className="subhead">Weighted estimate vs nearest station</h3>
          <div className="baseline-grid">
            <div className="baseline-col">
              <span className="label">Nearest station only</span>
              <strong>{nearest.estimated_aqi === null || nearest.estimated_aqi === undefined ? '—' : nearest.estimated_aqi}</strong>
              <small>
                {nearest.station_id ? stationNames[nearest.station_id] ?? nearest.station_id : 'No station'}
                {nearest.distance_km !== null && nearest.distance_km !== undefined ? ` · ${nearest.distance_km} km` : ''}
              </small>
            </div>
            <div className="baseline-col primary">
              <span className="label">Clear Air weighted estimate</span>
              <strong>{recommendation.estimated_aqi === null || recommendation.estimated_aqi === undefined ? '—' : recommendation.estimated_aqi}</strong>
              <small>
                {weighted.usable_station_count ?? stationsUsed.length} station
                {(weighted.usable_station_count ?? stationsUsed.length) === 1 ? '' : 's'} used
                {baseline.aqi_difference !== null && baseline.aqi_difference !== undefined
                  ? ` · ${baseline.aqi_difference > 0 ? '+' : ''}${baseline.aqi_difference} vs nearest`
                  : ''}
              </small>
            </div>
          </div>
          {(baseline.observations ?? []).length > 0 && (
            <ul className="observation-list">
              {(baseline.observations ?? []).map((observation) => (
                <li key={observation}>{observation}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="detail-block">
        <h3 className="subhead">Stations used for this estimate</h3>
        {stationsUsed.length === 0 ? (
          <p className="empty-note">
            No monitoring station within 25 km has a usable recent reading for this ground, so no AQI is estimated.
          </p>
        ) : (
          <div className="table-scroll">
            <table className="station-table">
              <thead>
                <tr>
                  <th scope="col">Station</th>
                  <th scope="col">Dist.</th>
                  <th scope="col">AQI</th>
                  <th scope="col">Reported</th>
                  <th scope="col">Freshness</th>
                  <th scope="col">Weight</th>
                </tr>
              </thead>
              <tbody>
                {stationsUsed.map((used) => {
                  const fresh = freshnessTone(used.freshness);
                  const station = stationById[used.station_id];
                  return (
                    <tr key={used.station_id}>
                      <td>
                        <strong>{station?.station_name ?? stationNames[used.station_id] ?? used.station_id}</strong>
                        <small>{used.station_id}</small>
                      </td>
                      <td>{used.distance_km} km</td>
                      <td>{used.aqi === null || used.aqi === undefined ? '—' : used.aqi}</td>
                      <td>
                        <span title={formatDateTime(used.last_reported)}>{formatClock(used.last_reported)}</span>
                        <small>{formatAge(used.age_minutes)}</small>
                      </td>
                      <td>
                        <span className={`freshness-chip f-${fresh}`}>
                          {fresh === 'unknown' ? 'Unknown' : fresh.charAt(0).toUpperCase() + fresh.slice(1)}
                        </span>
                      </td>
                      <td>
                        {used.weight === null || used.weight === undefined
                          ? '—'
                          : `${Math.round(used.weight * 100)}%`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {warnings.length > 0 && (
        <div className="detail-block">
          <h3 className="subhead">Warnings</h3>
          <ul className="warning-list">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
