import { useMemo, useState } from 'react';
import type { Reading, Station } from '../types';
import { aqiCategory, aqiTone, deriveStationAqi } from '../lib/aqi';
import { formatClock } from '../lib/format';

interface AqiTrendChartProps {
  readings: Reading[];
  stations: Station[];
  stationIds: string[];
  highlightStationIds?: string[];
  estimateAqi?: number | null;
}

interface Point {
  t: number;
  aqi: number;
  pm25: number | null;
  pm10: number | null;
  timestamp: string;
}

interface Series {
  stationId: string;
  name: string;
  latestAqi: number;
  points: Point[];
}

const WIDTH = 660;
const HEIGHT = 310;
const MARGIN = { top: 22, right: 22, bottom: 38, left: 46 };
const LINE_COLORS = ['#ff4b5c', '#8fe36b', '#ffb648', '#f7f2e2', '#4fd6c4', '#ff8fb3', '#c9e85a'];

function buildSeries(readings: Reading[], stations: Station[], stationIds: string[]): Series[] {
  const wanted = stationIds.length > 0 ? new Set(stationIds) : null;
  const stationNames: Record<string, string> = {};
  for (const station of stations) stationNames[station.station_id] = station.station_name;

  const grouped = new Map<string, Point[]>();
  for (const reading of readings) {
    if (wanted && !wanted.has(reading.station_id)) continue;
    const aqi = deriveStationAqi(reading);
    const t = Date.parse(reading.timestamp);
    if (aqi === null || Number.isNaN(t)) continue;
    const list = grouped.get(reading.station_id) ?? [];
    list.push({
      t,
      aqi,
      pm25: reading.pm25 ?? reading.pollutant_values?.pm25 ?? null,
      pm10: reading.pm10 ?? reading.pollutant_values?.pm10 ?? null,
      timestamp: reading.timestamp,
    });
    grouped.set(reading.station_id, list);
  }

  const series: Series[] = [];
  for (const [stationId, points] of grouped) {
    points.sort((a, b) => a.t - b.t);
    series.push({
      stationId,
      name: stationNames[stationId] ?? stationId,
      latestAqi: points[points.length - 1].aqi,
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
}: AqiTrendChartProps) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const series = useMemo(() => buildSeries(readings, stations, stationIds), [readings, stations, stationIds]);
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

  if (series.length === 0) {
    return (
      <div className="chart-empty">
        <p>No station readings with PM2.5 or PM10 values are available yet.</p>
      </div>
    );
  }

  const visible = series.filter((item) => !hidden.has(item.stationId));
  const allPoints = visible.flatMap((item) => item.points);
  const domainPoints = allPoints.length > 0 ? allPoints : series.flatMap((item) => item.points);
  const estimate =
    estimateAqi !== null && estimateAqi !== undefined && Number.isFinite(estimateAqi) ? estimateAqi : null;

  const minT = Math.min(...domainPoints.map((point) => point.t));
  const maxT = Math.max(...domainPoints.map((point) => point.t));
  const maxAqi = Math.max(...domainPoints.map((point) => point.aqi), estimate ?? 0, 100);
  const yMax = Math.max(120, Math.ceil((maxAqi + 10) / 50) * 50);

  const innerW = WIDTH - MARGIN.left - MARGIN.right;
  const innerH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const xFor = (t: number) => MARGIN.left + (maxT === minT ? innerW / 2 : ((t - minT) / (maxT - minT)) * innerW);
  const yFor = (aqi: number) => MARGIN.top + innerH - (Math.min(aqi, yMax) / yMax) * innerH;

  const yTicks: number[] = [];
  for (let value = 0; value <= yMax; value += 50) yTicks.push(value);

  const xTickCount = 4;
  const xTicks = Array.from({ length: xTickCount }, (_, index) =>
    minT + ((maxT - minT) * index) / (xTickCount - 1),
  );

  const estimateLabelY = estimate !== null ? (estimate <= 100 ? yFor(estimate) - 9 : yFor(estimate) + 18) : 0;
  const estimateLabelWidth = estimate !== null ? 136 + String(estimate).length * 7 : 0;

  return (
    <div className="chart-wrap">
      <div className="chart-legend" role="group" aria-label="Stations shown in the chart">
        {series.map((item) => {
          const isHidden = hidden.has(item.stationId);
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
              <span className={`tone-text tone-${aqiTone(item.latestAqi)}`}>AQI {item.latestAqi}</span>
            </button>
          );
        })}
      </div>

      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="chart-svg" role="img" aria-label="Station AQI trend over recent readings">
        {/* CPCB suitable range band (AQI 0-100) */}
        <rect className="chart-band" x={MARGIN.left} y={yFor(100)} width={innerW} height={yFor(0) - yFor(100)} />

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
          y1={yFor(100)}
          y2={yFor(100)}
          stroke="var(--ink)"
          strokeWidth="1.1"
          strokeDasharray="2 4"
        />
        <text x={WIDTH - MARGIN.right - 4} y={yFor(100) - 6} textAnchor="end" className="chart-threshold-label">
          Suitable limit · AQI 100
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

        {visible.map((item) => {
          const color = colorByStation[item.stationId];
          const isHighlighted = highlightStationIds.includes(item.stationId);
          const coords = item.points.map((point) => `${xFor(point.t)},${yFor(point.aqi)}`).join(' ');
          const lastPoint = item.points[item.points.length - 1];
          return (
            <g key={`${stationIds.join('-')}-${item.stationId}`}>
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
              {item.points.map((point) => (
                <circle
                  key={`${item.stationId}-${point.timestamp}`}
                  cx={xFor(point.t)}
                  cy={yFor(point.aqi)}
                  r={point === lastPoint ? 4.6 : 3}
                  fill={point === lastPoint ? color : 'var(--paper)'}
                  stroke={color}
                  strokeWidth="1.8"
                  className="chart-point"
                >
                  <title>
                    {`${item.name} (${item.stationId})\n${formatClock(point.timestamp)} · AQI ${point.aqi} (${aqiCategory(point.aqi)})`}
                    {point.pm25 !== null ? `\nPM2.5 ${point.pm25} µg/m³` : ''}
                    {point.pm10 !== null ? `\nPM10 ${point.pm10} µg/m³` : ''}
                  </title>
                </circle>
              ))}
            </g>
          );
        })}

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
              Ground estimate · AQI {estimate}
            </text>
          </g>
        )}

        {visible.length === 0 && (
          <text x={WIDTH / 2} y={HEIGHT / 2} textAnchor="middle" className="chart-empty-label">
            All stations are hidden. Select a station above to show its line.
          </text>
        )}
      </svg>
      <p className="chart-note">
        Station AQI is the highest CPCB sub-index across the pollutants in each reading (PM2.5 and PM10 here).
        Hover a point for details. Older readings are shown as stored; freshness is not applied to this chart.
      </p>
    </div>
  );
}
