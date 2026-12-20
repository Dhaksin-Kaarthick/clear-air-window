import { AQI_TONE_COLORS, aqiTone } from '../lib/aqi';
import type { Recommendation } from '../types';

interface GroundSelectorProps {
  recommendations: Recommendation[];
  selectedGroundId: string | null | undefined;
  onSelect: (groundId: string) => void;
  label?: string;
}

export default function GroundSelector({
  recommendations,
  selectedGroundId,
  onSelect,
  label = 'Select a ground',
}: GroundSelectorProps) {
  if (recommendations.length === 0) return null;

  return (
    <div className="chip-row" role="group" aria-label={label}>
      {recommendations.map((rec) => {
        const isSelected = rec.ground_id === selectedGroundId;
        const ranked = rec.rank !== null && rec.rank !== undefined;
        const hasAqi = rec.estimated_aqi !== null && rec.estimated_aqi !== undefined;
        return (
          <button
            key={rec.ground_id}
            type="button"
            className={`ground-chip ${isSelected ? 'is-active' : ''}`}
            onClick={() => onSelect(rec.ground_id)}
            aria-pressed={isSelected}
          >
            <span className="ground-chip-rank">{ranked ? `#${rec.rank}` : '—'}</span>
            {rec.ground_name}
            <span
              className="ground-chip-aqi"
              style={{
                color: hasAqi ? AQI_TONE_COLORS[aqiTone(rec.estimated_aqi)] : undefined,
              }}
            >
              {hasAqi ? rec.estimated_aqi : '—'}
            </span>
          </button>
        );
      })}
    </div>
  );
}
