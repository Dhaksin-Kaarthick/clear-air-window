import { useMemo, useState, type FocusEvent, type MouseEvent } from 'react';
import type { Ground, Reading, Recommendation, Station } from '../types';
import {
  AQI_TONE_COLORS,
  aqiCategory,
  aqiTone,
  confidenceLabel,
  deriveStationAqi,
  freshnessTone,
} from '../lib/aqi';
import { formatAge, formatClock, windowLabel } from '../lib/format';

interface MapViewProps {
  grounds: Ground[];
  stations: Station[];
  readings: Reading[];
  recommendations: Recommendation[];
  selectedGroundId: string | null;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onSelectGround: (groundId: string) => void;
}

interface TooltipState {
  x: number;
  y: number;
  title: string;
  lines: string[];
}

type ViewMode = 'all' | 'focus';
type Freshness = 'fresh' | 'aging' | 'stale' | 'expired' | 'unknown';

const WIDTH = 680;
const HEIGHT = 470;
const PAD = 68;

const FRESHNESS_COLORS: Record<Freshness, string> = {
  fresh: 'var(--fresh-col)',
  aging: 'var(--aging-col)',
  stale: 'var(--stale-col)',
  expired: 'var(--expired-col)',
  unknown: 'var(--rule-strong)',
};

function readingFreshness(reading: Reading | undefined): Freshness {
  if (!reading) return 'unknown';
  if (reading.is_stale) return 'stale';
  const age = reading.age_minutes ?? 0;
  if (age > 90) return 'stale';
  if (age > 30) return 'aging';
  return 'fresh';
}

function shortStationName(name: string): string {
  return name.replace(/\s+monitoring station$/i, '').replace(/\s+station$/i, '');
}

export default function MapView({
  grounds,
  stations,
  readings,
  recommendations,
  selectedGroundId,
  viewMode,
  onViewModeChange,
  onSelectGround,
}: MapViewProps) {
  const [hover, setHover] = useState<TooltipState | null>(null);
  const [hotStationId, setHotStationId] = useState<string | null>(null);

  const latestByStation = useMemo(() => {
    const map: Record<string, Reading> = {};
    for (const reading of readings) {
      const current = map[reading.station_id];
      if (!current || Date.parse(reading.timestamp) > Date.parse(current.timestamp)) {
        map[reading.station_id] = reading;
      }
    }
    return map;
  }, [readings]);

  const recByGround = useMemo(() => {
    const map: Record<string, Recommendation> = {};
    for (const rec of recommendations) map[rec.ground_id] = rec;
    return map;
  }, [recommendations]);

  const stationById = useMemo(() => {
    const map: Record<string, Station> = {};
    for (const station of stations) map[station.station_id] = station;
    return map;
  }, [stations]);

  const selectedRec = selectedGroundId ? recByGround[selectedGroundId] : undefined;
  const selectedGround = grounds.find((ground) => ground.ground_id === selectedGroundId);

  const usedStationIds = useMemo(() => {
    if (!selectedRec) return new Set<string>();
    return new Set((selectedRec.stations_used ?? []).map((station) => station.station_id));
  }, [selectedRec]);

  // Focus view keeps the selected ground and its three nearest contributing stations.
  const focusStationIds = useMemo(() => {
    if (!selectedRec) return [];
    return [...(selectedRec.stations_used ?? [])]
      .sort((a, b) => a.distance_km - b.distance_km)
      .slice(0, 3)
      .map((station) => station.station_id);
  }, [selectedRec]);

  const canFocus = Boolean(selectedGround && focusStationIds.length > 0);
  const effectiveMode: ViewMode = viewMode === 'focus' && canFocus ? 'focus' : 'all';

  const visibleGrounds = useMemo(
    () => (effectiveMode === 'focus' && selectedGround ? [selectedGround] : grounds),
    [effectiveMode, selectedGround, grounds],
  );
  const visibleStations = useMemo(
    () =>
      effectiveMode === 'focus'
        ? stations.filter((station) => focusStationIds.includes(station.station_id))
        : stations,
    [effectiveMode, focusStationIds, stations],
  );
  const visibleStationIds = useMemo(
    () => new Set(visibleStations.map((station) => station.station_id)),
    [visibleStations],
  );

  const projection = useMemo(() => {
    const lats = [...visibleGrounds, ...visibleStations].map((point) => point.latitude);
    const lons = [...visibleGrounds, ...visibleStations].map((point) => point.longitude);
    if (lats.length === 0) {
      return { project: (_lat: number, _lon: number) => ({ x: WIDTH / 2, y: HEIGHT / 2 }), bounds: null };
    }
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const latPad = Math.max((maxLat - minLat) * 0.14, 0.004);
    const lonPad = Math.max((maxLon - minLon) * 0.14, 0.004);
    const south = minLat - latPad;
    const north = maxLat + latPad;
    const west = minLon - lonPad;
    const east = maxLon + lonPad;

    const meanLat = (south + north) / 2;
    const lonScale = Math.cos((meanLat * Math.PI) / 180);
    const spanX = Math.max((east - west) * lonScale, 0.001);
    const spanY = Math.max(north - south, 0.001);
    const scale = Math.min((WIDTH - 2 * PAD) / spanX, (HEIGHT - 2 * PAD) / spanY);
    const usedW = spanX * scale;
    const usedH = spanY * scale;
    const offsetX = (WIDTH - usedW) / 2;
    const offsetY = (HEIGHT - usedH) / 2;

    const project = (lat: number, lon: number) => ({
      x: offsetX + (lon - west) * lonScale * scale,
      y: offsetY + (north - lat) * scale,
    });
    return { project, bounds: { south, north, west, east } };
  }, [visibleGrounds, visibleStations]);

  // Station labels near a ground are stacked under that ground so they do not overlap its circle.
  const stationLabelLayout = useMemo(() => {
    const counter = new Map<string, number>();
    const layout: Record<string, { x: number; y: number; anchor: 'start' | 'middle' | 'end' }> = {};
    for (const station of visibleStations) {
      const point = projection.project(station.latitude, station.longitude);
      const near = visibleGrounds
        .map((ground) => ({ ground, p: projection.project(ground.latitude, ground.longitude) }))
        .find(({ p }) => Math.hypot(p.x - point.x, p.y - point.y) < 32);
      if (near) {
        const index = counter.get(near.ground.ground_id) ?? 0;
        counter.set(near.ground.ground_id, index + 1);
        layout[station.station_id] = {
          x: near.p.x - 22,
          y: near.p.y + 31 + index * 12.5,
          anchor: 'end',
        };
      } else {
        layout[station.station_id] = { x: point.x + 11, y: point.y + 3.4, anchor: 'start' };
      }
    }
    return layout;
  }, [visibleStations, visibleGrounds, projection]);

  const clampAnchor = (x: number) => {
    if (x < 110) return 'start';
    if (x > WIDTH - 110) return 'end';
    return 'middle';
  };

  const showHover = (event: MouseEvent | FocusEvent, x: number, y: number, title: string, lines: string[]) => {
    event.stopPropagation();
    setHover({ x, y, title, lines });
  };

  const hideHover = (event: MouseEvent | FocusEvent) => {
    event.stopPropagation();
    setHover(null);
  };

  const focusHint =
    effectiveMode === 'focus'
      ? 'Zoomed to the selected ground and its three nearest contributing stations.'
      : 'Number in a ground circle is its AQI rank. Dashed lines link the selected ground to the stations used in its estimate.';

  return (
    <div className="map-wrap">
      <div className="map-controls">
        <div className="map-tabs" role="group" aria-label="Map range">
          <button
            type="button"
            className={effectiveMode === 'all' ? 'active' : ''}
            aria-pressed={effectiveMode === 'all'}
            onClick={() => onViewModeChange('all')}
          >
            All grounds
          </button>
          <button
            type="button"
            className={effectiveMode === 'focus' ? 'active' : ''}
            aria-pressed={effectiveMode === 'focus'}
            disabled={!canFocus}
            title={
              canFocus
                ? 'Zoom to the selected ground and its nearest stations'
                : 'Select a ground with usable stations to zoom in'
            }
            onClick={() => onViewModeChange('focus')}
          >
            Selected ground
          </button>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="map-svg"
        role="img"
        aria-label="Map of cricket grounds and air-quality monitoring stations"
      >
        <rect className="map-bg" x="0" y="0" width={WIDTH} height={HEIGHT} />
        <rect className="map-frame" x="0.5" y="0.5" width={WIDTH - 1} height={HEIGHT - 1} />

        {/* Graticule: 3 x 3 light grid over the map area */}
        {[0.25, 0.5, 0.75].map((fraction) => (
          <g key={fraction} className="map-grid">
            <line x1={PAD - 14} x2={WIDTH - PAD + 14} y1={PAD + fraction * (HEIGHT - 2 * PAD)} y2={PAD + fraction * (HEIGHT - 2 * PAD)} />
            <line x1={PAD + fraction * (WIDTH - 2 * PAD)} x2={PAD + fraction * (WIDTH - 2 * PAD)} y1={PAD - 14} y2={HEIGHT - PAD + 14} />
          </g>
        ))}

        {projection.bounds && (
          <>
            <text x="18" y="26" className="map-axis-label">
              {projection.bounds.north.toFixed(2)}° N
            </text>
            <text x="18" y={HEIGHT - 16} className="map-axis-label">
              {projection.bounds.south.toFixed(2)}° N
            </text>
            <text x={WIDTH - 18} y="26" textAnchor="end" className="map-axis-label">
              {projection.bounds.west.toFixed(2)}° E
            </text>
            <text x={WIDTH - 18} y={HEIGHT - 16} textAnchor="end" className="map-axis-label">
              {projection.bounds.east.toFixed(2)}° E
            </text>
          </>
        )}

        {/* Dashed lines from the selected ground to the stations used for its estimate */}
        {selectedGround &&
          selectedRec?.stations_used.map((used) => {
            const station = stationById[used.station_id];
            if (!station || !visibleStationIds.has(station.station_id)) return null;
            const from = projection.project(selectedGround.latitude, selectedGround.longitude);
            const to = projection.project(station.latitude, station.longitude);
            const fresh = freshnessTone(used.freshness);
            const isStale = fresh === 'stale' || fresh === 'expired';
            const isHot = hotStationId === station.station_id;
            return (
              <line
                key={`link-${used.station_id}`}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke={isStale ? 'var(--rule-strong)' : 'var(--ink)'}
                strokeWidth={isHot ? '2' : '1.2'}
                strokeDasharray={isStale ? '2 5' : '5 4'}
                opacity={isHot ? 0.85 : 0.55}
              />
            );
          })}

        {visibleStations.map((station) => {
          const point = projection.project(station.latitude, station.longitude);
          const reading = latestByStation[station.station_id];
          const fresh = readingFreshness(reading);
          const color = FRESHNESS_COLORS[fresh];
          const isUsed = usedStationIds.has(station.station_id);
          const isHot = hotStationId === station.station_id;
          const label = stationLabelLayout[station.station_id] ?? {
            x: point.x + 11,
            y: point.y + 3.4,
            anchor: 'start' as const,
          };
          const aqi = reading ? deriveStationAqi(reading) : null;
          const lines = [
            aqi === null ? 'Station AQI: no usable pollutant value' : `Station AQI: ${aqi} (${aqiCategory(aqi)})`,
            `Last reported: ${reading ? `${formatClock(reading.timestamp)} · ${formatAge(reading.age_minutes)}` : 'no reading'}`,
            `Reading status: ${fresh === 'unknown' ? 'no data' : fresh.charAt(0).toUpperCase() + fresh.slice(1)}`,
          ];
          if (isUsed) lines.push('Used in the selected ground estimate');
          return (
            <g
              key={station.station_id}
              className={`map-station ${isHot ? 'is-hot' : ''}`}
              onMouseEnter={(event) => showHover(event, point.x, point.y, station.station_name, lines)}
              onMouseLeave={hideHover}
              onFocus={(event) => showHover(event, point.x, point.y, station.station_name, lines)}
              onBlur={hideHover}
              tabIndex={0}
            >
              {isHot && <rect x={point.x - 15} y={point.y - 15} width="30" height="30" className="map-station-halo" />}
              <circle cx={point.x} cy={point.y} r="7.5" fill="var(--paper)" stroke={color} strokeWidth={isHot ? '3.2' : '2.4'} />
              <circle cx={point.x} cy={point.y} r="2.8" fill={color} />
              <text x={label.x} y={label.y} textAnchor={label.anchor} className="map-station-label">
                {station.station_id}
              </text>
            </g>
          );
        })}

        {visibleGrounds.map((ground, index) => {
          const rec = recByGround[ground.ground_id];
          const aqi = rec?.estimated_aqi ?? null;
          const tone = aqiTone(aqi);
          const color = AQI_TONE_COLORS[tone];
          const point = projection.project(ground.latitude, ground.longitude);
          const isSelected = ground.ground_id === selectedGroundId;
          const ranked = rec?.rank !== null && rec?.rank !== undefined;
          const lines = [
            aqi === null || aqi === undefined
              ? 'Estimated AQI: no usable data'
              : `Estimated AQI: ${aqi} (${aqiCategory(aqi)})`,
            `Confidence: ${confidenceLabel(rec?.confidence)}${rec?.confidence_score !== undefined ? ` · ${rec.confidence_score}/100` : ''}`,
            `Practice window: ${windowLabel(rec?.recommended_window)}`,
          ];
          const labelAnchor = clampAnchor(point.x);
          const labelX = labelAnchor === 'start' ? point.x - 14 : labelAnchor === 'end' ? point.x + 14 : point.x;
          // Alternate label sides so labels of nearby grounds do not overlap each other.
          const placeBelow = index % 2 === 1 && point.y < HEIGHT - 84;
          const labelY = placeBelow ? point.y + 34 : point.y - 24;
          return (
            <g
              key={ground.ground_id}
              className={`map-ground ${isSelected ? 'is-selected' : ''}`}
              role="button"
              tabIndex={0}
              aria-label={`${ground.ground_name}. ${lines.join('. ')}`}
              aria-pressed={isSelected}
              onClick={() => onSelectGround(ground.ground_id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelectGround(ground.ground_id);
                }
              }}
              onMouseEnter={(event) => showHover(event, point.x, point.y, ground.ground_name, lines)}
              onMouseLeave={hideHover}
              onFocus={(event) => showHover(event, point.x, point.y, ground.ground_name, lines)}
              onBlur={hideHover}
            >
              {isSelected && <circle className="map-pulse" cx={point.x} cy={point.y} r="21" fill="var(--ink)" opacity="0.1" />}
              {isSelected && (
                <circle cx={point.x} cy={point.y} r="19" fill="none" stroke="var(--ink)" strokeWidth="1.4" />
              )}
              <circle cx={point.x} cy={point.y} r="13.5" fill={color} stroke="var(--paper)" strokeWidth="2.4" />
              <text x={point.x} y={point.y + 4.2} textAnchor="middle" className="map-ground-rank">
                {ranked ? rec?.rank : '–'}
              </text>
              <text
                x={labelX}
                y={labelY}
                textAnchor={labelAnchor}
                className={`map-ground-label ${isSelected ? 'selected' : ''}`}
              >
                {ground.ground_name}
              </text>
            </g>
          );
        })}
      </svg>

      {hover && (
        <div
          className="map-tooltip"
          style={{
            left: `${Math.min(82, Math.max(18, (hover.x / WIDTH) * 100))}%`,
            top: `${Math.max(10, (hover.y / HEIGHT) * 100)}%`,
          }}
          role="status"
        >
          <strong>{hover.title}</strong>
          {hover.lines.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </div>
      )}

      <div className="station-strip" aria-label="Monitoring stations">
        {visibleStations.map((station) => {
          const reading = latestByStation[station.station_id];
          const fresh = readingFreshness(reading);
          const aqi = reading ? deriveStationAqi(reading) : null;
          const isUsed = usedStationIds.has(station.station_id);
          return (
            <button
              type="button"
              key={station.station_id}
              className={`station-chip ${hotStationId === station.station_id ? 'is-hot' : ''} ${isUsed ? 'in-use' : ''}`}
              title={`${station.station_name}${isUsed ? ' — used in the selected ground estimate' : ''}`}
              onMouseEnter={() => setHotStationId(station.station_id)}
              onMouseLeave={() => setHotStationId(null)}
              onFocus={() => setHotStationId(station.station_id)}
              onBlur={() => setHotStationId(null)}
            >
              <span className={`station-chip-ring ring-${fresh}`} aria-hidden="true" />
              <span className="station-chip-id">{station.station_id}</span>
              <span className="station-chip-name">{shortStationName(station.station_name)}</span>
              <span className={`station-chip-aqi tone-${aqiTone(aqi)}`}>{aqi ?? '—'}</span>
              <span className="station-chip-age">{reading ? formatAge(reading.age_minutes) : 'no data'}</span>
            </button>
          );
        })}
      </div>

      <div className="map-legend">
        <span className="legend-title">Ground circle</span>
        <span className="legend-item"><i className="dot-swatch" style={{ background: AQI_TONE_COLORS.good }} />Good 0–50</span>
        <span className="legend-item"><i className="dot-swatch" style={{ background: AQI_TONE_COLORS.satisfactory }} />Satisfactory 51–100</span>
        <span className="legend-item"><i className="dot-swatch" style={{ background: AQI_TONE_COLORS.moderately }} />Moderately polluted 101–200</span>
        <span className="legend-item"><i className="dot-swatch" style={{ background: AQI_TONE_COLORS.poor }} />Poor 201–300</span>
        <span className="legend-item"><i className="dot-swatch" style={{ background: AQI_TONE_COLORS.unknown }} />No estimate</span>
        <span className="legend-title legend-title-gap">Station ring</span>
        <span className="legend-item"><i className="ring-swatch" style={{ borderColor: FRESHNESS_COLORS.fresh }} />Fresh</span>
        <span className="legend-item"><i className="ring-swatch" style={{ borderColor: FRESHNESS_COLORS.aging }} />Aging</span>
        <span className="legend-item"><i className="ring-swatch" style={{ borderColor: FRESHNESS_COLORS.stale }} />Stale</span>
      </div>
      <p className="map-hint">{focusHint}</p>
    </div>
  );
}
