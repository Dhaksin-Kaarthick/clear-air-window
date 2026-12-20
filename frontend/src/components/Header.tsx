import { useEffect, useState } from 'react';
import { DATA_SOURCE, IS_LIVE_API } from '../api/client';
import { formatClock } from '../lib/format';
import { VIEWS } from '../lib/views';
import type { View } from '../types';

interface HeaderProps {
  view: View;
  onView: (view: View) => void;
  fetchedAt: string | null;
  loading: boolean;
  onRefresh: () => void;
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
  view,
  onView,
  fetchedAt,
  loading,
  onRefresh,
  onOpenPalette,
}: HeaderProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <header className="site-header">
      <div className="header-inner">
        <div className="header-top">
          <button
            type="button"
            className="brand"
            onClick={() => onView('briefing')}
            aria-label="Clear Air Window — go to briefing"
          >
            <span className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 28 28" width="26" height="26">
                <rect width="28" height="28" rx="5" fill="var(--lime)" />
                <path
                  d="M8.5 20.5V10M14 20.5V8.5M19.5 20.5V10"
                  fill="none"
                  stroke="#06142b"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                />
                <path d="M6.5 7.2h15" fill="none" stroke="#06142b" strokeWidth="2.2" strokeLinecap="round" />
              </svg>
            </span>
            <span className="brand-text">
              <strong>Clear Air Window</strong>
              <span>Cricket practice · air briefing</span>
            </span>
          </button>

          <div className="header-tools">
            <span
              className={`source-pill ${IS_LIVE_API ? 'is-live' : 'is-mock'}`}
              title={
                IS_LIVE_API
                  ? `Live API: ${import.meta.env.VITE_API_BASE_URL}`
                  : 'Bundled mock JSON. Set VITE_API_BASE_URL to connect the live API.'
              }
            >
              <i aria-hidden="true" />
              {DATA_SOURCE === 'live' ? 'Live API' : 'Mock data'}
            </span>
            {fetchedAt && (
              <span className="header-time" title={new Date(fetchedAt).toLocaleString()}>
                {formatBriefingDate(fetchedAt)} · {formatClock(fetchedAt)}
                <span className="header-age"> · {relativeAge(fetchedAt, now)}</span>
              </span>
            )}
            <button type="button" className="tool-btn palette-trigger" onClick={onOpenPalette}>
              Jump <kbd className="inline-kbd">⌘K</kbd>
            </button>
            <button type="button" className="tool-btn" onClick={onRefresh} disabled={loading}>
              <svg
                className={`refresh-icon ${loading ? 'is-spinning' : ''}`}
                viewBox="0 0 16 16"
                width="12"
                height="12"
                aria-hidden="true"
              >
                <path
                  d="M13.5 8a5.5 5.5 0 1 1-1.4-3.67M13.5 2.5v2.7h-2.7"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {loading ? 'Syncing…' : 'Refresh'}
            </button>
          </div>
        </div>

        <nav className="view-nav" aria-label="Views">
          {VIEWS.map((tab, index) => (
            <button
              key={tab.id}
              type="button"
              className={`view-tab ${view === tab.id ? 'is-active' : ''}`}
              aria-current={view === tab.id ? 'page' : undefined}
              onClick={() => onView(tab.id)}
            >
              <span className="view-tab-no">{tab.no}</span>
              {tab.label}
              <span className="view-tab-key" aria-hidden="true">
                {index + 1}
              </span>
            </button>
          ))}
          <span className="nav-note">Keys 1–5 switch views</span>
        </nav>
      </div>
    </header>
  );
}
