import { useEffect, useState } from 'react';
import { DATA_SOURCE, IS_LIVE_API } from '../api/client';
import { formatClock } from '../lib/format';

interface HeaderProps {
  fetchedAt: string | null;
  loading: boolean;
  theme: 'light' | 'dark';
  onRefresh: () => void;
  onToggleTheme: () => void;
  onOpenPalette: () => void;
}

function formatBriefingDate(iso: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

function relativeAge(fetchedAt: string | null, now: number): string {
  if (!fetchedAt) return '';
  const ms = Date.parse(fetchedAt);
  if (Number.isNaN(ms)) return '';
  const minutes = Math.max(0, Math.round((now - ms) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} hr${hours === 1 ? '' : 's'} ago`;
}

export default function Header({
  fetchedAt,
  loading,
  theme,
  onRefresh,
  onToggleTheme,
  onOpenPalette,
}: HeaderProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const night = theme === 'dark';

  return (
    <header className="masthead">
      <div className="masthead-bar">
        <p className="masthead-kicker">Cricket practice · Air-quality briefing</p>
        <div className="masthead-tools">
          <span
            className={`source-tag ${IS_LIVE_API ? 'live' : 'mock'}`}
            title={
              IS_LIVE_API
                ? `Live API: ${import.meta.env.VITE_API_BASE_URL}`
                : 'Bundled mock JSON. Set VITE_API_BASE_URL to connect the live API.'
            }
          >
            <span className="source-mark" aria-hidden="true" />
            {DATA_SOURCE === 'live' ? 'Live API' : 'Mock data'}
          </span>
          {fetchedAt && (
            <span className="masthead-time" title={new Date(fetchedAt).toLocaleString()}>
              {formatBriefingDate(fetchedAt)} · {formatClock(fetchedAt)}
              <span className="masthead-age"> · {relativeAge(fetchedAt, now)}</span>
            </span>
          )}
          <button type="button" className="text-button palette-trigger" onClick={onOpenPalette}>
            Jump <kbd className="inline-kbd">⌘K</kbd>
          </button>
          <button
            type="button"
            className="text-button theme-button"
            onClick={onToggleTheme}
            aria-label={night ? 'Switch to paper theme' : 'Switch to night theme'}
            title={night ? 'Switch to paper theme (T)' : 'Switch to night theme (T)'}
          >
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              {night ? (
                <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <circle cx="8" cy="8" r="3" />
                  <path d="M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M12.8 3.2l-1.1 1.1M4.3 11.7l-1.1 1.1" />
                </g>
              ) : (
                <path d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.8 5.8 0 1 0 6.8 6.8z" fill="currentColor" />
              )}
            </svg>
            {night ? 'Paper' : 'Night'}
          </button>
          <button type="button" className="text-button" onClick={onRefresh} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>
      <div className="masthead-title">
        <h1>Clear Air Window</h1>
        <p className="masthead-dek">Which cricket ground to use, and when, judged from nearby air-quality stations.</p>
      </div>
    </header>
  );
}
