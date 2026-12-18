import { useMemo, type CSSProperties } from 'react';
import type { Reading, Recommendation } from '../types';
import { AQI_TONE_COLORS, aqiCategory, aqiTone, deriveStationAqi } from '../lib/aqi';
import { windowLabel } from '../lib/format';

interface AirRibbonProps {
  recommendation: Recommendation;
  readings: Reading[];
}

interface Cell {
  hour: number;
  aqi: number | null;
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
export default function AirRibbon({ recommendation, readings }: AirRibbonProps) {
  const now = useMemo(() => new Date(), []);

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
          role="img"
          aria-label={`Hourly air quality at ${recommendation.ground_name} today. ${
            summary || 'No hourly readings are available today.'
          }. Practice window ${window ? windowLabel(window) : 'not confirmed'}. Future hours have no forecast.`}
        >
          {model.cells.map((cell) => {
            const tone = aqiTone(cell.aqi);
            const color = AQI_TONE_COLORS[tone];
            const height = cell.aqi === null ? 0 : Math.max(10, Math.min(100, (cell.aqi / 300) * 100));
            const classes = [
              'ribbon-cell',
              cell.aqi === null ? 'is-empty' : '',
              cell.future ? 'is-future' : '',
              cell.inWindow ? 'is-window' : '',
              cell.isNow ? 'is-now' : '',
            ]
              .filter(Boolean)
              .join(' ');
            const title =
              cell.aqi !== null
                ? `${pad(cell.hour)} · AQI ${cell.aqi} · ${aqiCategory(cell.aqi)}`
                : cell.future
                  ? `${pad(cell.hour)} · no forecast for future hours`
                  : `${pad(cell.hour)} · no reading`;
            const style = {
              '--bar-color': color,
              '--bar-h': `${height}%`,
            } as CSSProperties;
            return (
              <div key={cell.hour} className={classes} style={style} title={title}>
                <div className="ribbon-bar-slot">
                  {cell.inWindow && <span className="ribbon-flag">Window</span>}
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
