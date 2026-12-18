export function formatAge(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return 'no recent reading';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${Math.round(minutes)} min ago`;
  const hours = minutes / 60;
  if (hours < 24) return `${hours.toFixed(hours < 10 ? 1 : 0)} hr ago`;
  return `${(hours / 24).toFixed(1)} days ago`;
}

function parseDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Local clock time, e.g. "06:12". */
export function formatClock(iso: string | null | undefined): string {
  const date = parseDate(iso);
  if (!date) return '—';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Local date and time, e.g. "17 Dec, 06:12". */
export function formatDateTime(iso: string | null | undefined): string {
  const date = parseDate(iso);
  if (!date) return '—';
  return date.toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function formatSourceLabel(dataSource: string | null | undefined): string {
  switch ((dataSource ?? '').toUpperCase()) {
    case 'CURRENT_OBSERVATION':
      return 'Current observations';
    case 'EXPLICIT_FORECAST':
      return 'Explicit forecast';
    case 'HISTORICAL_PATTERN':
      return 'Historical pattern';
    case 'STALE_OBSERVATION':
      return 'Stale observations';
    default:
      return 'No data';
  }
}

export function windowLabel(window: { start: string; end: string } | null | undefined): string {
  if (!window) return 'No suitable window';
  return `${window.start}–${window.end}`;
}
