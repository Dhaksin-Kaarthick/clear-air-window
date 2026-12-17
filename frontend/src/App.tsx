import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchDashboardData, IS_LIVE_API } from './api/client';
import AqiTrendChart from './components/AqiTrendChart';
import BestPick from './components/BestPick';
import CommandPalette, { type PaletteGround } from './components/CommandPalette';
import GroundCard from './components/GroundCard';
import GroundDetail from './components/GroundDetail';
import Header from './components/Header';
import MapView from './components/MapView';
import PracticeWindows from './components/PracticeWindows';
import type { DashboardData, Recommendation } from './types';

type Theme = 'light' | 'dark';
type MapViewMode = 'all' | 'focus';

const THEME_KEY = 'caw-theme';

function resolveInitialTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* storage unavailable */
  }
  const hour = new Date().getHours();
  return hour >= 19 || hour < 6 ? 'dark' : 'light';
}

function orderRecommendations(recommendations: Recommendation[]): Recommendation[] {
  const ranked = recommendations.filter((rec) => rec.rank !== null && rec.rank !== undefined);
  const unranked = recommendations.filter((rec) => rec.rank === null || rec.rank === undefined);
  ranked.sort((a, b) => (a.rank as number) - (b.rank as number));
  unranked.sort((a, b) => {
    const aInsufficient = a.estimated_aqi === null || a.estimated_aqi === undefined ? 0 : 1;
    const bInsufficient = b.estimated_aqi === null || b.estimated_aqi === undefined ? 0 : 1;
    if (aInsufficient !== bInsufficient) return bInsufficient - aInsufficient;
    return a.ground_name.localeCompare(b.ground_name);
  });
  return [...ranked, ...unranked];
}

function LoadingSkeleton() {
  return (
    <div className="loading-layout" role="status" aria-live="polite">
      <span className="sr-only">Loading air-quality data…</span>
      <div className="skeleton sk-hero" />
      <div className="sk-grid" aria-hidden="true">
        <div className="skeleton sk-card" />
        <div className="skeleton sk-card" />
        <div className="skeleton sk-card" />
        <div className="skeleton sk-card" />
      </div>
      <div className="two-col" aria-hidden="true">
        <div className="skeleton sk-panel" />
        <div className="skeleton sk-panel" />
      </div>
    </div>
  );
}

export default function App() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedGroundId, setSelectedGroundId] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>(resolveInitialTheme);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mapView, setMapView] = useState<MapViewMode>('all');
  const [progress, setProgress] = useState(0);
  const [showTop, setShowTop] = useState(false);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const toastTimer = useRef<number | null>(null);

  const notify = useCallback((text: string) => {
    setToast({ id: Date.now(), text });
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const load = useCallback(
    async (announce = false) => {
      setLoading(true);
      setError(null);
      try {
        const next = await fetchDashboardData();
        setData(next);
        if (announce) notify('Data refreshed');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load air-quality data.');
      } finally {
        setLoading(false);
      }
    },
    [notify],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Theme: apply to <html> and remember the choice.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* storage unavailable */
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === 'light' ? 'dark' : 'light'));
  }, []);

  // Scroll progress bar and back-to-top button.
  useEffect(() => {
    const onScroll = () => {
      const root = document.documentElement;
      const max = root.scrollHeight - root.clientHeight;
      setProgress(max > 0 ? Math.min(1, Math.max(0, root.scrollTop / max)) : 0);
      setShowTop(root.scrollTop > 520);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [data]);

  // Pause page scrolling while the palette is open.
  useEffect(() => {
    if (!paletteOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [paletteOpen]);

  const orderedRecommendations = useMemo(
    () => orderRecommendations(data?.recommendations ?? []),
    [data],
  );

  const stationNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const station of data?.stations ?? []) map[station.station_id] = station.station_name;
    for (const rec of data?.recommendations ?? []) {
      for (const used of rec.stations_used ?? []) {
        if (!map[used.station_id]) map[used.station_id] = used.station_id;
      }
    }
    return map;
  }, [data]);

  const selectedRec = useMemo(() => {
    if (orderedRecommendations.length === 0) return null;
    return (
      orderedRecommendations.find((rec) => rec.ground_id === selectedGroundId) ??
      orderedRecommendations.find((rec) => rec.rank !== null && rec.rank !== undefined) ??
      orderedRecommendations[0]
    );
  }, [orderedRecommendations, selectedGroundId]);

  const bestRec =
    orderedRecommendations.find((rec) => rec.rank !== null && rec.rank !== undefined) ?? selectedRec;

  const selectedStationIds = useMemo(
    () => (selectedRec?.stations_used ?? []).map((station) => station.station_id),
    [selectedRec],
  );
  const chartUsesGroundStations = selectedStationIds.length > 0;
  const canFocusMap = selectedStationIds.length > 0;

  const paletteGrounds = useMemo<PaletteGround[]>(
    () =>
      orderedRecommendations.map((rec) => ({
        id: rec.ground_id,
        name: rec.ground_name,
        aqi: rec.estimated_aqi ?? null,
        rank: rec.rank ?? null,
      })),
    [orderedRecommendations],
  );

  const jumpTo = useCallback((sectionId: string) => {
    document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  // Keyboard shortcuts: ⌘/Ctrl+K or / for the palette, T theme, R refresh, [ ] grounds.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if ((event.metaKey || event.ctrlKey) && (event.key === 'k' || event.key === 'K')) {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (typing || paletteOpen || event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === 't' || event.key === 'T') {
        toggleTheme();
      } else if (event.key === 'r' || event.key === 'R') {
        void load(true);
      } else if (event.key === '/') {
        event.preventDefault();
        setPaletteOpen(true);
      } else if (event.key === '[' || event.key === ']') {
        if (orderedRecommendations.length === 0) return;
        const currentIndex = Math.max(
          0,
          orderedRecommendations.findIndex((rec) => rec.ground_id === selectedRec?.ground_id),
        );
        const step = event.key === ']' ? 1 : -1;
        const next =
          orderedRecommendations[
            (currentIndex + step + orderedRecommendations.length) % orderedRecommendations.length
          ];
        setSelectedGroundId(next.ground_id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, toggleTheme, load, orderedRecommendations, selectedRec]);

  return (
    <div className="app-shell">
      <div className="scroll-progress" aria-hidden="true">
        <span style={{ transform: `scaleX(${progress})` }} />
      </div>

      <Header
        fetchedAt={data?.fetchedAt ?? null}
        loading={loading}
        theme={theme}
        onRefresh={() => void load(true)}
        onToggleTheme={toggleTheme}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      {error && (
        <div className="error-banner" role="alert">
          <div>
            <strong>Could not load data.</strong> {error}
          </div>
          <button type="button" className="text-button" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      {loading && !data && <LoadingSkeleton />}

      {data && (
        <main className={`content-enter ${loading ? 'is-refreshing' : ''}`} aria-busy={loading}>
          <div data-reveal="" className="briefing-reveal">
            <BestPick recommendation={bestRec} stationNames={stationNames} />
          </div>

          <section className="brief-section" id="section-grounds" aria-labelledby="grounds-title" data-reveal="">
            <div className="section-head">
              <h2 id="grounds-title">
                <span className="sec-no">01</span>
                Grounds at a glance
              </h2>
              <p>Ranked by estimated AQI. Select a ground to update the map, chart, windows and evidence below.</p>
            </div>
            {orderedRecommendations.length === 0 ? (
              <p className="empty-note">No recommendations returned. Check that grounds and stations exist in the backend.</p>
            ) : (
              <div className="ground-grid">
                {orderedRecommendations.map((rec, index) => (
                  <GroundCard
                    key={rec.ground_id}
                    recommendation={rec}
                    selected={selectedRec?.ground_id === rec.ground_id}
                    revealDelay={index * 70}
                    onSelect={setSelectedGroundId}
                  />
                ))}
              </div>
            )}
          </section>

          <div className="two-col map-chart-col">
            <section className="brief-section" id="section-map" aria-labelledby="map-title" data-reveal="">
              <div className="section-head">
                <h2 id="map-title">
                  <span className="sec-no">02</span>
                  Grounds and stations
                </h2>
                <p>Select a ground marker. Hover or focus a marker or station name for details.</p>
              </div>
              <MapView
                grounds={data.grounds}
                stations={data.stations}
                readings={data.readings}
                recommendations={data.recommendations}
                selectedGroundId={selectedRec?.ground_id ?? null}
                viewMode={mapView}
                onViewModeChange={setMapView}
                onSelectGround={setSelectedGroundId}
              />
            </section>

            <section className="brief-section" id="section-trend" aria-labelledby="trend-title" data-reveal="">
              <div className="section-head">
                <h2 id="trend-title">
                  <span className="sec-no">03</span>
                  Reading history
                  {selectedRec && <em className="section-ground">{selectedRec.ground_name}</em>}
                </h2>
                <p>
                  {chartUsesGroundStations
                    ? 'Stations used in this ground estimate.'
                    : 'No station is within range of this ground, so all stations are shown.'}
                </p>
              </div>
              <AqiTrendChart
                readings={data.readings}
                stations={data.stations}
                stationIds={selectedStationIds}
                highlightStationIds={selectedStationIds.slice(0, 3)}
                estimateAqi={selectedRec?.estimated_aqi ?? null}
              />
            </section>
          </div>

          {selectedRec && (
            <div className="two-col detail-col">
              <section
                className="brief-section"
                id="section-windows"
                aria-labelledby="windows-title"
                data-reveal=""
              >
                <div className="section-head">
                  <h2 id="windows-title">
                    <span className="sec-no">04</span>
                    Practice windows
                    <em className="section-ground">{selectedRec.ground_name}</em>
                  </h2>
                  <p>Each window is judged only from data that exists for it. Future windows are never invented from current readings.</p>
                </div>
                <PracticeWindows recommendation={selectedRec} />
              </section>

              <section
                className="brief-section"
                id="section-evidence"
                aria-labelledby="detail-title"
                data-reveal=""
              >
                <div className="section-head">
                  <h2 id="detail-title">
                    <span className="sec-no">05</span>
                    How solid is this estimate
                    <em className="section-ground">{selectedRec.ground_name}</em>
                  </h2>
                  <p>How the estimate was built and how reliable the nearby readings are.</p>
                </div>
                <GroundDetail
                  recommendation={selectedRec}
                  stations={data.stations}
                  stationNames={stationNames}
                />
              </section>
            </div>
          )}

          <footer className="app-footer">
            <p>
              {selectedRec?.decision_support_notice ??
                'Decision-support guidance based on CPCB AQI thresholds; not a medical safety guarantee.'}
            </p>
            <p className="footer-meta">
              Data source: {IS_LIVE_API ? 'live backend API' : 'bundled mock JSON'} · Engine: {data.engineStatus} ·
              CPCB National AQI breakpoints
            </p>
          </footer>
        </main>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        grounds={paletteGrounds}
        theme={theme}
        mapView={mapView}
        canFocusMap={canFocusMap}
        onSelectGround={setSelectedGroundId}
        onRefresh={() => void load(true)}
        onToggleTheme={toggleTheme}
        onSetMapView={setMapView}
        onJump={jumpTo}
      />

      <button
        type="button"
        className={`back-to-top ${showTop ? 'show' : ''}`}
        aria-label="Back to top"
        tabIndex={showTop ? 0 : -1}
        onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {toast && (
        <div key={toast.id} className="toast" role="status" aria-live="polite">
          {toast.text}
        </div>
      )}
    </div>
  );
}
