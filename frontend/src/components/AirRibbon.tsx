import { useMemo, useState, type CSSProperties } from 'react';
import type { Reading, Recommendation } from '../types';
import { AQI_TONE_COLORS, aqiCategory, aqiTone, deriveStationAqi } from '../lib/aqi';
import { windowLabel } from '../lib/format';

interface AirRibbonProps {
  recommendation: Recommendation;
  readings: Reading[];
  fetchedAt?: string | null;
}

interface Cell {
  hour: number;
  aqi: number | null;
  count: number;
  future: boolean;
  inWindow: boolean;
  isNow: boolean;
}

function hourFromLabel(label: string | undefined): number | null {
  if (!label) return null;
  const match = /^(\d{1,2}):/.exec(label.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  return Number.isFinite(hour) ? hour : null;
}

function pad(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

/** One day, one row: hours 00-23 with the average AQI of the stations used in this estimate. */
export default function AirRibbon({ recommendation, readings, fetchedAt }: AirRibbonProps) {
  const [activeHour, setActiveHour] = useState<number | null>(null);

  const now = useMemo(() => {
    void fetchedAt;
    void readings;
    return new Date();
  }, [fetchedAt, readings]);

  const model = useMemo(() => {
    const usedIds = new Set((recommendation.stations_used ?? []).map((station) => station.station_id));
    const sums = Array.from({ length: 24 }, () => ({ total: 0, count: 0 }));

    for (const reading of readings) {
      if (usedIds.size > 0 && !usedIds.has(reading.station_id)) continue;
      const aqi = deriveStationAqi(reading);
      const time = Date.parse(reading.timestamp);
      if (aqi === null || Number.isNaN(time)) continue;
      const date = new Date(time);
      if (
        date.getFullYear() !== now.getFullYear() ||
        date.getMonth() !== now.getMonth() ||
        date.getDate() !== now.getDate()
      ) {
        continue;
      }
      const bucket = sums[date.getHours()];
      bucket.total += aqi;
      bucket.count += 1;
    }

    const windowStart = hourFromLabel(recommendation.recommended_window?.start);
    const windowEnd = hourFromLabel(recommendation.recommended_window?.end);
    const currentHour = now.getHours();

    const cells: Cell[] = sums.map((bucket, hour) => ({
      hour,
      aqi: bucket.count > 0 ? Math.round(bucket.total / bucket.count) : null,
      count: bucket.count,
      future: hour > currentHour,
      inWindow:
        windowStart !== null &&
        windowEnd !== null &&
        windowEnd > windowStart &&
        hour >= windowStart &&
        hour < windowEnd,
      isNow: hour === currentHour,
    }));

    const filled = cells.filter((cell) => cell.aqi !== null);
    const cleanest = [...filled].sort((a, b) => (a.aqi as number) - (b.aqi as number))[0] ?? null;
    const highest = [...filled].sort((a, b) => (b.aqi as number) - (a.aqi as number))[0] ?? null;

    return { cells, cleanest, highest, currentHour };
  }, [readings, recommendation, now]);

  const dateLabel = now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  const window = recommendation.recommended_window;
  const inspected = activeHour !== null ? model.cells[activeHour] ?? null : null;

  const summary = model.cells
    .filter((cell) => cell.aqi !== null)
    .map((cell) => `${pad(cell.hour)} AQI ${cell.aqi}`)
    .join(', ');

  return (
    <section className="ribbon-panel" aria-labelledby="ribbon-title">
      <header className="ribbon-head">
        <div>
          <p className="eyebrow">Day ribbon · {dateLabel}</p>
          <h3 id="ribbon-title">
            Air through the day at <span>{recommendation.ground_name}</span>
          </h3>
        </div>
        {window ? (
          <div className="ribbon-window-chip">
            <span>Practice window</span>
            <strong>{windowLabel(window)}</strong>
          </div>
        ) : (
          <div className="ribbon-window-chip is-off">
            <span>Practice window</span>
            <strong>None confirmed</strong>
          </div>
        )}
      </header>

      <div className="ribbon-scroll">
        <div
          className="ribbon-grid"
          role="group"
          aria-label={`Hourly air quality at ${recommendation.ground_name} today. ${summary || 'No hourly readings are available today.'
            }. Practice window ${window ? windowLabel(window) : 'not confirmed'}. Future hours have no forecast.`}
          onMouseLeave={() => setActiveHour(null)}
        >
          {model.cells.map((cell) => {
            const tone = aqiTone(cell.aqi);
            const color = AQI_TONE_COLORS[tone];
            const height = cell.aqi === null ? 0 : Math.max(10, Math.min(100, (cell.aqi / 300) * 100));
            const isActive = activeHour === cell.hour;
            const classes = [
              'ribbon-cell',
              cell.aqi === null ? 'is-empty' : '',
              cell.future ? 'is-future' : '',
              cell.inWindow ? 'is-window' : '',
              cell.isNow ? 'is-now' : '',
              isActive ? 'is-active' : '',
            ]
              .filter(Boolean)
              .join(' ');
            const label =
              cell.aqi !== null
                ? `${pad(cell.hour)} · AQI ${cell.aqi} · ${aqiCategory(cell.aqi)} · ${cell.count} reading${cell.count === 1 ? '' : 's'
                }`
                : cell.future
                  ? `${pad(cell.hour)} · no forecast for future hours`
                  : `${pad(cell.hour)} · no reading`;
            const style = {
              '--bar-color': color,
              '--bar-h': `${height}%`,
            } as CSSProperties;
            return (
              <div
                key={cell.hour}
                className={classes}
                style={style}
                tabIndex={0}
                role="button"
                aria-label={label}
                aria-pressed={isActive}
                onMouseEnter={() => setActiveHour(cell.hour)}
                onFocus={() => setActiveHour(cell.hour)}
                onBlur={() => setActiveHour((prev) => (prev === cell.hour ? null : prev))}
                onClick={() => setActiveHour((prev) => (prev === cell.hour ? null : cell.hour))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setActiveHour((prev) => (prev === cell.hour ? null : cell.hour));
                  }
                }}
              >
                <div className="ribbon-bar-slot">
                  <span className="ribbon-safe-zone" aria-hidden="true" />
                  <span className="ribbon-limit-line" aria-hidden="true" />
                  {cell.hour === 0 && <span className="ribbon-limit-tag" aria-hidden="true">100</span>}
                  {cell.inWindow && <span className="ribbon-flag">Window</span>}
                  {!cell.inWindow && cell.isNow && <span className="ribbon-now-flag">Now</span>}
                  {cell.aqi !== null ? (
                    <span className="ribbon-bar" />
                  ) : (
                    <span className="ribbon-empty-bar">{cell.future ? '' : '—'}</span>
                  )}
                </div>
                <span className="ribbon-val">{cell.aqi !== null ? cell.aqi : cell.future ? '' : '·'}</span>
                <span className="ribbon-hour">
                  {cell.hour % 2 === 0 || cell.isNow ? String(cell.hour).padStart(2, '0') : ''}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="ribbon-inspect" aria-live="polite">
        {inspected ? (
          <>
            <span className="ribbon-inspect-hour">{pad(inspected.hour)}</span>
            {inspected.aqi !== null ? (
              <>
                <strong style={{ color: AQI_TONE_COLORS[aqiTone(inspected.aqi)] }}>
                  AQI {inspected.aqi} · {aqiCategory(inspected.aqi)}
                </strong>
                <span>
                  {inspected.count} station reading{inspected.count === 1 ? '' : 's'}
                </span>
                <span>{inspected.aqi <= 100 ? 'Within AQI 100 limit' : 'Above AQI 100 limit'}</span>
              </>
            ) : inspected.future ? (
              <span>Future hour · no forecast is invented</span>
            ) : (
              <span>No station reading recorded in this hour</span>
            )}
            {inspected.inWindow && <span className="ribbon-inspect-tag">Practice window</span>}
            {inspected.isNow && <span className="ribbon-inspect-now">Current hour</span>}
          </>
        ) : (
          <span className="ribbon-inspect-hint">
            Hover or tap any hour bar to inspect · dashed line marks the AQI 100 practice threshold
          </span>
        )}
      </div>

      <footer className="ribbon-foot">
        <div className="ribbon-legend">
          <span>
            <i style={{ background: AQI_TONE_COLORS.good }} />
            Good 0–50
          </span>
          <span>
            <i style={{ background: AQI_TONE_COLORS.satisfactory }} />
            Satisfactory 51–100
          </span>
          <span>
            <i style={{ background: AQI_TONE_COLORS.moderately }} />
            Moderate 101–200
          </span>
          <span>
            <i style={{ background: AQI_TONE_COLORS.poor }} />
            Poor 201–300
          </span>
          <span>
            <i style={{ background: AQI_TONE_COLORS['very-poor'] }} />
            Very poor 301+
          </span>
          <span>
            <i className="dash" />
            No reading / future
          </span>
        </div>
        <p className="ribbon-stats">
          {model.cleanest
            ? `Cleanest hour ${pad(model.cleanest.hour)} · AQI ${model.cleanest.aqi}`
            : 'No hourly readings for today yet'}
          {model.highest && model.highest.hour !== model.cleanest?.hour
            ? ` · Highest ${pad(model.highest.hour)} · AQI ${model.highest.aqi}`
            : ''}
          {' · '}Hourly average of the stations used in this estimate. Future hours are never forecast.
        </p>
      </footer>
    </section>
  );
}
