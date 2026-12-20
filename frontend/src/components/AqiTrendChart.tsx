import { useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { Reading, Station } from '../types';
import { aqiCategory, aqiTone, deriveStationAqi } from '../lib/aqi';
import { formatClock } from '../lib/format';

export type ChartMetric = 'aqi' | 'pm25' | 'pm10';

interface AqiTrendChartProps {
  readings: Reading[];
  stations: Station[];
  stationIds: string[];
  highlightStationIds?: string[];
  estimateAqi?: number | null;
  pollutantEstimates?: Record<string, number>;
}

interface Point {
  t: number;
  aqi: number | null;
  pm25: number | null;
  pm10: number | null;
  timestamp: string;
}

interface Series {
  stationId: string;
  name: string;
  latestValue: number | null;
  points: Point[];
}

const WIDTH = 660;
const HEIGHT = 320;
const MARGIN = { top: 24, right: 24, bottom: 38, left: 48 };
const LINE_COLORS = ['#5b9bff', '#34d399', '#f5b14a', '#c4b5fd', '#22d3ee', '#f472b6', '#a3e635'];

const METRIC_META: Record<
  ChartMetric,
  { label: string; unit: string; limit: number; limitLabel: string; estimatePrefix: string }
> = {
  aqi: {
    label: 'CPCB AQI',
    unit: 'AQI',
    limit: 100,
    limitLabel: 'Suitable limit · AQI 100',
    estimatePrefix: 'Ground estimate · AQI',
  },
  pm25: {
    label: 'PM2.5',
    unit: 'µg/m³',
    limit: 60,
    limitLabel: 'Satisfactory limit · 60 µg/m³',
    estimatePrefix: 'Ground estimate · PM2.5',
  },
  pm10: {
    label: 'PM10',
    unit: 'µg/m³',
    limit: 100,
    limitLabel: 'Satisfactory limit · 100 µg/m³',
    estimatePrefix: 'Ground estimate · PM10',
  },
};

function valueFor(point: Point, metric: ChartMetric): number | null {
  if (metric === 'pm25') return point.pm25;
  if (metric === 'pm10') return point.pm10;
  return point.aqi;
}

function buildSeries(
  readings: Reading[],
  stations: Station[],
  stationIds: string[],
  metric: ChartMetric,
): Series[] {
  const wanted = stationIds.length > 0 ? new Set(stationIds) : null;
  const stationNames: Record<string, string> = {};
  for (const station of stations) stationNames[station.station_id] = station.station_name;

  const grouped = new Map<string, Point[]>();
  for (const reading of readings) {
    if (wanted && !wanted.has(reading.station_id)) continue;
    const t = Date.parse(reading.timestamp);
    if (Number.isNaN(t)) continue;
    const aqi = deriveStationAqi(reading);
    const pm25 = reading.pm25 ?? reading.pollutant_values?.pm25 ?? null;
    const pm10 = reading.pm10 ?? reading.pollutant_values?.pm10 ?? null;
    const point: Point = {
      t,
      aqi,
      pm25: pm25 !== null && pm25 !== undefined && Number.isFinite(pm25) ? pm25 : null,
      pm10: pm10 !== null && pm10 !== undefined && Number.isFinite(pm10) ? pm10 : null,
      timestamp: reading.timestamp,
    };
    if (valueFor(point, metric) === null) continue;
    const list = grouped.get(reading.station_id) ?? [];
    list.push(point);
    grouped.set(reading.station_id, list);
  }

  const series: Series[] = [];
  for (const [stationId, points] of grouped) {
    points.sort((a, b) => a.t - b.t);
    const latest = points[points.length - 1];
    series.push({
      stationId,
      name: stationNames[stationId] ?? stationId,
      latestValue: latest ? valueFor(latest, metric) : null,
      points,
    });
  }
  return series.sort((a, b) => a.stationId.localeCompare(b.stationId));
}

export default function AqiTrendChart({
  readings,
  stations,
  stationIds,
  highlightStationIds = [],
  estimateAqi = null,
  pollutantEstimates,
}: AqiTrendChartProps) {
  const uid = useId().replace(/:/g, '');
  const [metric, setMetric] = useState<ChartMetric>('aqi');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const stationKey = stationIds.join('|');
  useEffect(() => {
    setHidden(new Set());
    setHoverTime(null);
  }, [stationKey]);

  const series = useMemo(
    () => buildSeries(readings, stations, stationIds, metric),
    [readings, stations, stationIds, metric],
  );

  const colorByStation = useMemo(() => {
    const map: Record<string, string> = {};
    series.forEach((item, index) => {
      map[item.stationId] = LINE_COLORS[index % LINE_COLORS.length];
    });
    return map;
  }, [series]);

  const toggle = (stationId: string) => {
    setHidden((previous) => {
      const next = new Set(previous);
      if (next.has(stationId)) next.delete(stationId);
      else next.add(stationId);
      return next;
    });
  };

  const meta = METRIC_META[metric];

  const estimate = useMemo(() => {
    if (metric === 'aqi') {
      return estimateAqi !== null && estimateAqi !== undefined && Number.isFinite(estimateAqi)
        ? estimateAqi
        : null;
    }
    const raw = pollutantEstimates?.[metric];
    return raw !== undefined && raw !== null && Number.isFinite(raw) ? Math.round(raw * 10) / 10 : null;
  }, [metric, estimateAqi, pollutantEstimates]);

  if (series.length === 0) {
    return (
      <div className="chart-wrap">
        <div className="chart-toolbar">
          <div className="map-tabs" role="group" aria-label="Chart metric">
            {(['aqi', 'pm25', 'pm10'] as ChartMetric[]).map((item) => (
              <button
                key={item}
                type="button"
                className={metric === item ? 'active' : ''}
                aria-pressed={metric === item}
                onClick={() => setMetric(item)}
              >
                {METRIC_META[item].label}
              </button>
            ))}
          </div>
        </div>
        <div className="chart-empty">
          <p>No station readings with {meta.label} values are available yet.</p>
        </div>
      </div>
    );
  }

  const visible = series.filter((item) => !hidden.has(item.stationId));
  const allPoints = visible.flatMap((item) => item.points);
  const domainPoints = allPoints.length > 0 ? allPoints : series.flatMap((item) => item.points);

  const minT = Math.min(...domainPoints.map((point) => point.t));
  const maxT = Math.max(...domainPoints.map((point) => point.t));
  const maxVal = Math.max(
    ...domainPoints.map((point) => valueFor(point, metric) ?? 0),
    estimate ?? 0,
    meta.limit,
  );
  const step = metric === 'pm25' && maxVal <= 120 ? 30 : 50;
  const yMax = Math.max(meta.limit + step, Math.ceil((maxVal + 10) / step) * step);

  const innerW = WIDTH - MARGIN.left - MARGIN.right;
  const innerH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const xFor = (t: number) => MARGIN.left + (maxT === minT ? innerW / 2 : ((t - minT) / (maxT - minT)) * innerW);
  const yFor = (val: number) => MARGIN.top + innerH - (Math.min(val, yMax) / yMax) * innerH;

  const yTicks: number[] = [];
  for (let value = 0; value <= yMax; value += step) yTicks.push(value);

  const xTickCount = 4;
  const xTicks = Array.from({ length: xTickCount }, (_, index) =>
    minT + ((maxT - minT) * index) / (xTickCount - 1),
  );

  const uniqueTimes = Array.from(new Set(allPoints.map((point) => point.t))).sort((a, b) => a - b);

  const handleSvgMouseMove = (event: MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current || uniqueTimes.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * WIDTH;
    if (svgX < MARGIN.left - 12 || svgX > WIDTH - MARGIN.right + 12) {
      setHoverTime(null);
      return;
    }
    const targetT =
      maxT === minT
        ? minT
        : minT + ((Math.max(MARGIN.left, Math.min(WIDTH - MARGIN.right, svgX)) - MARGIN.left) / innerW) * (maxT - minT);

    let closest = uniqueTimes[0];
    let bestDist = Math.abs(closest - targetT);
    for (let i = 1; i < uniqueTimes.length; i += 1) {
      const dist = Math.abs(uniqueTimes[i] - targetT);
      if (dist < bestDist) {
        bestDist = dist;
        closest = uniqueTimes[i];
      }
    }
    setHoverTime(closest);
  };

  // Snap window: within 20 minutes of the hovered timestamp so nearby stations compare cleanly.
  const snapToleranceMs = Math.max(20 * 60 * 1000, (maxT - minT) * 0.04);
  const hoverSnapshot =
    hoverTime === null
      ? null
      : visible
          .map((item) => {
            let bestPoint: Point | null = null;
            let bestDelta = Infinity;
            for (const point of item.points) {
              const delta = Math.abs(point.t - hoverTime);
              if (delta <= snapToleranceMs && delta < bestDelta) {
                bestDelta = delta;
                bestPoint = point;
              }
            }
            if (!bestPoint) return null;
            const val = valueFor(bestPoint, metric);
            if (val === null) return null;
            return {
              stationId: item.stationId,
              name: item.name,
              color: colorByStation[item.stationId],
              point: bestPoint,
              value: val,
            };
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
          .sort((a, b) => b.value - a.value);

  const estimateText = estimate !== null ? `${meta.estimatePrefix} ${estimate}` : '';
  const estimateLabelY =
    estimate !== null ? (estimate <= meta.limit ? yFor(estimate) - 9 : yFor(estimate) + 18) : 0;
  const estimateLabelWidth = estimate !== null ? Math.max(142, estimateText.length * 6.8 + 18) : 0;

  const hoverX = hoverTime !== null ? xFor(hoverTime) : null;
  const tooltipOnLeft = hoverX !== null && hoverX > WIDTH * 0.58;

  return (
    <div className="chart-wrap">
      <div className="chart-toolbar">
        <div className="map-tabs" role="group" aria-label="Chart metric">
          {(['aqi', 'pm25', 'pm10'] as ChartMetric[]).map((item) => (
            <button
              key={item}
              type="button"
              className={metric === item ? 'active' : ''}
              aria-pressed={metric === item}
              onClick={() => setMetric(item)}
            >
              {METRIC_META[item].label}
            </button>
          ))}
        </div>

        {hidden.size > 0 && (
          <button type="button" className="link-btn" onClick={() => setHidden(new Set())}>
            Show all {series.length} stations
          </button>
        )}
      </div>

      <div className="chart-legend" role="group" aria-label="Stations shown in the chart">
        {series.map((item) => {
          const isHidden = hidden.has(item.stationId);
          const latestTone =
            metric === 'aqi' && item.latestValue !== null ? `tone-${aqiTone(item.latestValue)}` : '';
          return (
            <button
              key={item.stationId}
              type="button"
              className={`legend-chip ${isHidden ? 'off' : ''} ${highlightStationIds.includes(item.stationId) ? 'highlight' : ''}`}
              onClick={() => toggle(item.stationId)}
              aria-pressed={!isHidden}
              title={`${item.name} — click to ${isHidden ? 'show' : 'hide'}`}
            >
              <i className="line-swatch" style={{ background: colorByStation[item.stationId] }} />
              {item.stationId}
              <span className={`tone-text ${latestTone}`}>
                {item.latestValue !== null
                  ? metric === 'aqi'
                    ? `AQI ${item.latestValue}`
                    : `${item.latestValue} ${meta.unit}`
                  : '—'}
              </span>
            </button>
          );
        })}
      </div>

      <div className="chart-stage">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="chart-svg"
          role="img"
          aria-label={`Station ${meta.label} trend over recent readings`}
          onMouseMove={handleSvgMouseMove}
          onMouseLeave={() => setHoverTime(null)}
        >
          <defs>
            <linearGradient id={`chart-safe-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#34d399" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0.02" />
            </linearGradient>
            <linearGradient id={`chart-area-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#5b9bff" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#5b9bff" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* CPCB suitable range band */}
          <rect
            fill={`url(#chart-safe-${uid})`}
            x={MARGIN.left}
            y={yFor(meta.limit)}
            width={innerW}
            height={yFor(0) - yFor(meta.limit)}
          />

          {/* Vertical guide lines */}
          {xTicks.map((t, index) => (
            <line
              key={`xg-${index}`}
              x1={xFor(t)}
              x2={xFor(t)}
              y1={MARGIN.top}
              y2={HEIGHT - MARGIN.bottom}
              stroke="var(--rule)"
              strokeWidth="0.8"
            />
          ))}

          {yTicks.map((value) => (
            <g key={`y-${value}`}>
              <line
                x1={MARGIN.left}
                x2={WIDTH - MARGIN.right}
                y1={yFor(value)}
                y2={yFor(value)}
                stroke={value === 0 ? 'var(--muted)' : 'var(--rule)'}
                strokeWidth={value === 0 ? 1 : 0.7}
              />
              <text x={MARGIN.left - 8} y={yFor(value) + 4} textAnchor="end" className="chart-axis-label">
                {value}
              </text>
            </g>
          ))}

          {/* Suitable practice threshold */}
          <line
            x1={MARGIN.left}
            x2={WIDTH - MARGIN.right}
            y1={yFor(meta.limit)}
            y2={yFor(meta.limit)}
            stroke="var(--ink)"
            strokeWidth="1.1"
            strokeDasharray="2 4"
          />
          <text x={WIDTH - MARGIN.right - 4} y={yFor(meta.limit) - 6} textAnchor="end" className="chart-threshold-label">
            {meta.limitLabel}
          </text>

          {xTicks.map((t, index) => (
            <text
              key={`x-${index}`}
              x={xFor(t)}
              y={HEIGHT - 12}
              textAnchor={index === 0 ? 'start' : index === xTicks.length - 1 ? 'end' : 'middle'}
              className="chart-axis-label"
            >
              {formatClock(new Date(t).toISOString())}
            </text>
          ))}

          {visible.map((item, seriesIndex) => {
            const color = colorByStation[item.stationId];
            const isHighlighted = highlightStationIds.includes(item.stationId);
            const coords = item.points
              .map((point) => `${xFor(point.t)},${yFor(valueFor(point, metric) ?? 0)}`)
              .join(' ');
            const lastPoint = item.points[item.points.length - 1];
            const activeEntry = hoverSnapshot?.find((entry) => entry.stationId === item.stationId);
            const areaCoords =
              seriesIndex === 0 && item.points.length > 1
                ? `${xFor(item.points[0].t)},${yFor(0)} ${coords} ${xFor(lastPoint.t)},${yFor(0)}`
                : null;
            return (
              <g key={`${stationIds.join('-')}-${metric}-${item.stationId}`}>
                {areaCoords && (
                  <polygon points={areaCoords} fill={`url(#chart-area-${uid})`} pointerEvents="none" />
                )}
                <polyline
                  className="chart-line"
                  pathLength={1}
                  points={coords}
                  fill="none"
                  stroke={color}
                  strokeWidth={isHighlighted ? 2.8 : 2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  opacity={isHighlighted ? 0.98 : 0.82}
                />
                {lastPoint && (
                  <circle
                    cx={xFor(lastPoint.t)}
                    cy={yFor(valueFor(lastPoint, metric) ?? 0)}
                    r={8}
                    fill={color}
                    opacity="0.16"
                    pointerEvents="none"
                  />
                )}
                {item.points.map((point) => {
                  const val = valueFor(point, metric) ?? 0;
                  const isActive = activeEntry?.point === point;
                  return (
                    <circle
                      key={`${item.stationId}-${point.timestamp}`}
                      cx={xFor(point.t)}
                      cy={yFor(val)}
                      r={isActive ? 5.6 : point === lastPoint ? 4.4 : 2.8}
                      fill={isActive || point === lastPoint ? color : 'var(--paper)'}
                      stroke={isActive ? 'var(--text)' : color}
                      strokeWidth={isActive ? '2.2' : '1.8'}
                      className="chart-point"
                      tabIndex={0}
                      onFocus={() => setHoverTime(point.t)}
                      onBlur={() => setHoverTime((prev) => (prev === point.t ? null : prev))}
                    >
                      <title>
                        {`${item.name} (${item.stationId})\n${formatClock(point.timestamp)} · ${meta.label} ${val}${
                          metric === 'aqi' ? ` (${aqiCategory(val)})` : ` ${meta.unit}`
                        }`}
                      </title>
                    </circle>
                  );
                })}
              </g>
            );
          })}

          {/* Crosshair vertical glow band and line */}
          {hoverX !== null && hoverSnapshot && hoverSnapshot.length > 0 && (
            <g pointerEvents="none">
              <rect
                x={hoverX - 10}
                y={MARGIN.top}
                width="20"
                height={innerH}
                fill="rgba(91, 155, 255, 0.08)"
              />
              <line
                x1={hoverX}
                x2={hoverX}
                y1={MARGIN.top}
                y2={HEIGHT - MARGIN.bottom}
                stroke="var(--lime)"
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
            </g>
          )}

          {/* Selected ground estimate reference line and label (drawn above the lines) */}
          {estimate !== null && (
            <g>
              <line
                x1={MARGIN.left}
                x2={WIDTH - MARGIN.right}
                y1={yFor(estimate)}
                y2={yFor(estimate)}
                stroke="var(--ink)"
                strokeWidth="1.5"
                strokeDasharray="7 3"
              />
              <rect
                x={MARGIN.left + 8}
                y={estimateLabelY - 12.5}
                width={estimateLabelWidth}
                height="18"
                rx="2"
                fill="var(--ink)"
              />
              <text x={MARGIN.left + 16} y={estimateLabelY} className="chart-estimate-label">
                {estimateText}
              </text>
            </g>
          )}

          {visible.length === 0 && (
            <text x={WIDTH / 2} y={HEIGHT / 2} textAnchor="middle" className="chart-empty-label">
              All stations are hidden. Select a station above to show its line.
            </text>
          )}
        </svg>

        {hoverTime !== null && hoverSnapshot && hoverSnapshot.length > 0 && hoverX !== null && (
          <div
            className={`chart-tooltip ${tooltipOnLeft ? 'is-left' : 'is-right'}`}
            style={{
              left: `${(hoverX / WIDTH) * 100}%`,
            }}
            role="status"
          >
            <div className="chart-tooltip-time">{formatClock(new Date(hoverTime).toISOString())}</div>
            <ul className="chart-tooltip-list">
              {hoverSnapshot.map((entry) => (
                <li key={entry.stationId}>
                  <i style={{ background: entry.color }} />
                  <span className="ct-id">{entry.stationId}</span>
                  <span className="ct-val">
                    {metric === 'aqi' ? `AQI ${entry.value}` : `${entry.value} ${meta.unit}`}
                  </span>
                  {metric !== 'aqi' && entry.point.aqi !== null && (
                    <span className="ct-sub">AQI {entry.point.aqi}</span>
                  )}
                  {metric === 'aqi' && entry.point.pm25 !== null && (
                    <span className="ct-sub">PM2.5 {entry.point.pm25}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <p className="chart-note">
        Station AQI is the highest CPCB sub-index across the pollutants in each reading (PM2.5 and PM10 here).
        Move across the chart or focus a point to compare readings at a timestamp. Older readings are shown as stored.
      </p>
    </div>
  );
}
