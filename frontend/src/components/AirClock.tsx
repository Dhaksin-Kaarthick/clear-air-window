import { useCountUp } from '../hooks/useCountUp';
import { AQI_TONE_COLORS, aqiCategory, aqiTone } from '../lib/aqi';

interface AirClockProps {
  aqi: number | null | undefined;
  windowStart?: string | null;
  windowEnd?: string | null;
}

const C = 140;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

function hourOf(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return hour + minute / 60;
}

function pointAt(frac: number, radius: number): { x: number; y: number } {
  const rad = frac * Math.PI * 2;
  return { x: C + Math.sin(rad) * radius, y: C - Math.cos(rad) * radius };
}

/** 24-hour dial: the lime arc is the recommended practice window; the inner arc shows the AQI. */
export default function AirClock({ aqi, windowStart, windowEnd }: AirClockProps) {
  const tone = aqiTone(aqi);
  const toneColor = AQI_TONE_COLORS[tone];
  const aqiKnown = aqi !== null && aqi !== undefined && Number.isFinite(aqi);
  const shown = useCountUp(aqiKnown ? Math.round(aqi as number) : null);

  const now = new Date();
  const nowFrac = (now.getHours() + now.getMinutes() / 60) / 24;
  const nowPoint = pointAt(nowFrac, 122);

  const start = hourOf(windowStart);
  const end = hourOf(windowEnd);
  let windowArc: { offset: number; length: number } | null = null;
  let windowMid: { x: number; y: number } | null = null;
  if (start !== null && end !== null) {
    const startFrac = (((start % 24) + 24) % 24) / 24;
    const endHour = end > start ? end : end + 24;
    const length = Math.min(1, (endHour - start) / 24);
    windowArc = { offset: startFrac, length };
    windowMid = pointAt(startFrac + length / 2, 137);
  }

  const aqiArc = aqiKnown ? Math.min(1, Math.max(0.02, (aqi as number) / 300)) : 0;

  return (
    <svg
      className="airclock"
      viewBox="0 0 280 280"
      role="img"
      aria-label={
        aqiKnown
          ? `24-hour air clock. Estimated AQI ${aqi}, ${aqiCategory(aqi)}.` +
            (windowArc ? ` Practice window ${windowStart} to ${windowEnd}.` : ' No confirmed practice window.')
          : '24-hour air clock. No AQI estimate.'
      }
    >
      {/* Hour ticks */}
      {HOURS.map((hour) => {
        const frac = hour / 24;
        const major = hour % 3 === 0;
        const from = pointAt(frac, major ? 101 : 105);
        const to = pointAt(frac, 110);
        return (
          <line
            key={hour}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            className={major ? 'airclock-tick is-major' : 'airclock-tick'}
          />
        );
      })}

      {/* Hour labels at 00, 06, 12, 18 */}
      {[0, 6, 12, 18].map((hour) => {
        const p = pointAt(hour / 24, 131);
        return (
          <text key={`l-${hour}`} x={p.x} y={p.y + 3.5} textAnchor="middle" className="airclock-hour">
            {String(hour).padStart(2, '0')}
          </text>
        );
      })}

      {/* Track */}
      <circle cx={C} cy={C} r="94" className="airclock-track" />

      {/* AQI arc (0-300 scale) */}
      {aqiKnown && (
        <circle
          cx={C}
          cy={C}
          r="94"
          className="airclock-aqi"
          pathLength={1}
          strokeDasharray={`${aqiArc} ${1 - aqiArc}`}
          strokeDashoffset="0"
          stroke={toneColor}
          transform={`rotate(-90 ${C} ${C})`}
        />
      )}

      {/* Practice window arc */}
      {windowArc && (
        <circle
          cx={C}
          cy={C}
          r="118"
          className="airclock-window"
          pathLength={1}
          strokeDasharray={`${windowArc.length} ${1 - windowArc.length}`}
          strokeDashoffset={-windowArc.offset}
          transform={`rotate(-90 ${C} ${C})`}
        />
      )}
      {!windowArc && <circle cx={C} cy={C} r="118" className="airclock-window-empty" />}

      {/* Window mid label */}
      {windowMid && (
        <text x={windowMid.x} y={windowMid.y + 3} textAnchor="middle" className="airclock-window-tag">
          PLAY
        </text>
      )}

      {/* Now marker */}
      <circle cx={nowPoint.x} cy={nowPoint.y} r="4.6" className="airclock-now" />

      {/* Centre reading */}
      <text x={C} y={C - 44} textAnchor="middle" className="airclock-kicker">
        EST. AQI
      </text>
      <text x={C} y={C + 32} textAnchor="middle" className="airclock-value" fill={toneColor}>
        {shown !== null ? shown : '—'}
      </text>
      <text x={C} y={C + 62} textAnchor="middle" className="airclock-cat">
        {aqiKnown ? aqiCategory(aqi).toUpperCase() : 'NO ESTIMATE'}
      </text>
    </svg>
  );
}
