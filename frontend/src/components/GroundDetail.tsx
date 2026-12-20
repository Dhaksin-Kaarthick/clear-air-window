import type { Recommendation, Station } from '../types';
import {
  AQI_TONE_COLORS,
  aqiCategory,
  aqiTone,
  confidenceLabel,
  confidenceTone,
  cpcbSubIndex,
  freshnessTone,
} from '../lib/aqi';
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

const POLLUTANT_META: Record<string, { label: string; unit: string; safeMax: number; barMax: number }> = {
  pm25: { label: 'PM2.5', unit: 'µg/m³', safeMax: 60, barMax: 150 },
  pm10: { label: 'PM10', unit: 'µg/m³', safeMax: 100, barMax: 300 },
  no2: { label: 'NO₂', unit: 'µg/m³', safeMax: 80, barMax: 240 },
  so2: { label: 'SO₂', unit: 'µg/m³', safeMax: 80, barMax: 240 },
  o3: { label: 'O₃', unit: 'µg/m³', safeMax: 100, barMax: 250 },
  co: { label: 'CO', unit: 'mg/m³', safeMax: 2, barMax: 10 },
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
  const pollutantEntries = Object.entries(recommendation.pollutant_estimates ?? {}).filter(
    ([, val]) => val !== null && val !== undefined && Number.isFinite(val),
  );
  const stationsUsed = recommendation.stations_used ?? [];
  const warnings = recommendation.warnings ?? [];
  const disagreement = recommendation.disagreement;
  const baseline = recommendation.baseline_comparison;
  const nearest = baseline?.baseline_nearest;
  const weighted = baseline?.proposed_weighted;
  const outliers = disagreement?.outliers ?? [];
  const outlierIds = new Set(outliers.map((outlier) => outlier.station_id));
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
          <div className="agreement-summary">
            <p className="inline-note">
              <span className="label">Station agreement</span>
              <span className={`agree agree-${agreementClass(disagreement.level)}`}>
                {agreementLabel(disagreement.level)}
              </span>
              {outliers.length > 0 && (
                <span className="muted">
                  Outlier flagged:{' '}
                  {outliers.map((outlier) => `${outlier.station_id} (AQI ${outlier.value})`).join(', ')}
                </span>
              )}
            </p>
            {(disagreement.spread !== null && disagreement.spread !== undefined) ||
              (disagreement.median !== null && disagreement.median !== undefined) ? (
              <div className="stat-pills">
                {disagreement.spread !== null && disagreement.spread !== undefined && (
                  <span className="stat-pill">
                    <span>Spread</span>
                    <strong>{Math.round(disagreement.spread)} AQI</strong>
                  </span>
                )}
                {disagreement.median !== null && disagreement.median !== undefined && (
                  <span className="stat-pill">
                    <span>Median</span>
                    <strong>{Math.round(disagreement.median)}</strong>
                  </span>
                )}
                {disagreement.mean !== null && disagreement.mean !== undefined && (
                  <span className="stat-pill">
                    <span>Mean</span>
                    <strong>{Math.round(disagreement.mean)}</strong>
                  </span>
                )}
                {disagreement.std_dev !== null && disagreement.std_dev !== undefined && (
                  <span className="stat-pill">
                    <span>Std dev</span>
                    <strong>{disagreement.std_dev.toFixed(1)}</strong>
                  </span>
                )}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {pollutantEntries.length > 0 && (
        <div className="detail-block">
          <h3 className="subhead">Pollutant estimates</h3>
          <div className="pollutant-grid">
            {pollutantEntries.map(([key, value]) => {
              const meta = POLLUTANT_META[key.toLowerCase()] ?? {
                label: key.toUpperCase(),
                unit: 'µg/m³',
                safeMax: 100,
                barMax: 250,
              };
              const subIndex = cpcbSubIndex(key, value);
              const tone = aqiTone(subIndex);
              const pct = Math.max(4, Math.min(100, (value / meta.barMax) * 100));
              const safePct = Math.min(100, (meta.safeMax / meta.barMax) * 100);
              return (
                <div
                  key={key}
                  className="pollutant-card"
                  style={{ borderTopColor: AQI_TONE_COLORS[tone] }}
                >
                  <div className="pollutant-head">
                    <span className="pollutant-name">{meta.label}</span>
                    {subIndex !== null && (
                      <span className="pollutant-sub" style={{ color: AQI_TONE_COLORS[tone] }}>
                        Sub-index {subIndex} · {aqiCategory(subIndex)}
                      </span>
                    )}
                  </div>
                  <div className="pollutant-val">
                    <strong>{value.toFixed(1)}</strong>
                    <span>{meta.unit}</span>
                  </div>
                  <div className="pollutant-bar" aria-hidden="true">
                    <span
                      className="pollutant-fill"
                      style={{ width: `${pct}%`, background: AQI_TONE_COLORS[tone] }}
                    />
                    <span className="pollutant-safe-mark" style={{ left: `${safePct}%` }} />
                  </div>
                  <span className="pollutant-limit">
                    CPCB satisfactory limit: ≤ {meta.safeMax} {meta.unit}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {nearest && weighted && (
        <div className="detail-block">
          <h3 className="subhead">Weighted estimate vs nearest station</h3>
          <div className="baseline-grid">
            <div className="baseline-col">
              <span className="label">Nearest station only</span>
              <strong>
                {nearest.estimated_aqi === null || nearest.estimated_aqi === undefined ? '—' : nearest.estimated_aqi}
              </strong>
              <small>
                {nearest.station_id ? stationNames[nearest.station_id] ?? nearest.station_id : 'No station'}
                {nearest.distance_km !== null && nearest.distance_km !== undefined ? ` · ${nearest.distance_km} km` : ''}
                {nearest.freshness ? ` · ${nearest.freshness.toLowerCase()}` : ''}
                {nearest.exceeds_max_distance ? ' · outside 25 km limit' : ''}
              </small>
            </div>
            <div className="baseline-col primary">
              <span className="label">Clear Air weighted estimate</span>
              <strong>
                {recommendation.estimated_aqi === null || recommendation.estimated_aqi === undefined
                  ? '—'
                  : recommendation.estimated_aqi}
              </strong>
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
                  const isOutlier = outlierIds.has(used.station_id);
                  const weightPct =
                    used.weight === null || used.weight === undefined ? null : Math.round(used.weight * 100);
                  return (
                    <tr key={used.station_id} className={isOutlier ? 'is-outlier-row' : undefined}>
                      <td>
                        <strong>{station?.station_name ?? stationNames[used.station_id] ?? used.station_id}</strong>
                        <small>
                          {used.station_id}
                          {isOutlier && <span className="outlier-tag">Outlier</span>}
                        </small>
                      </td>
                      <td>{used.distance_km} km</td>
                      <td>
                        <span
                          style={{
                            color:
                              used.aqi === null || used.aqi === undefined
                                ? undefined
                                : AQI_TONE_COLORS[aqiTone(used.aqi)],
                          }}
                        >
                          {used.aqi === null || used.aqi === undefined ? '—' : used.aqi}
                        </span>
                      </td>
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
                        {weightPct === null ? (
                          '—'
                        ) : (
                          <div className="weight-cell">
                            <span>{weightPct}%</span>
                            <span className="weight-bar" aria-hidden="true">
                              <span style={{ width: `${Math.max(4, weightPct)}%` }} />
                            </span>
                          </div>
                        )}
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
