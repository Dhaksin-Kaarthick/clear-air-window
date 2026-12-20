import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchDashboardData, IS_LIVE_API } from './api/client';
import AirRibbon from './components/AirRibbon';
import AqiTrendChart from './components/AqiTrendChart';
import CommandPalette, { type PaletteGround } from './components/CommandPalette';
import GroundCard from './components/GroundCard';
import GroundDetail from './components/GroundDetail';
import GroundSelector from './components/GroundSelector';
import Header from './components/Header';
import MapView from './components/MapView';
import PracticeWindows from './components/PracticeWindows';
import ScoreboardHero from './components/ScoreboardHero';
import { AQI_TONE_COLORS, aqiCategory, aqiTone } from './lib/aqi';
import { windowLabel } from './lib/format';
import { isView, VIEWS } from './lib/views';
import type { DashboardData, Recommendation, View } from './types';

type MapViewMode = 'all' | 'focus';

const METHOD_STEPS = [
  {
    no: '01',
    title: 'Collect nearby stations',
    text: 'Stations within 25 km of the ground are found with distance calculation. A ground with no usable station in range gets no estimate.',
  },
  {
    no: '02',
    title: 'Check reading freshness',
    text: 'Each reading gets a freshness score from its age. Stale readings keep a small weight. Expired or invalid readings are not used.',
  },
  {
    no: '03',
    title: 'Weight by distance and freshness',
    text: 'Readings closer to the ground and fresher in time carry more weight. They give one weighted AQI estimate on the CPCB scale.',
  },
  {
    no: '04',
    title: 'Check agreement and outliers',
    text: 'Nearby stations should roughly agree. Disagreeing stations and statistical outliers are flagged, and they lower the confidence score.',
  },
  {
    no: '05',
    title: 'Score confidence, judge windows',
    text: 'Six factors give a confidence score out of 100. A practice window is marked suitable only when real current data covers it.',
  },
];

function readViewFromHash(): View {
  const raw = window.location.hash.replace(/^#\/?/, '');
  return isView(raw) ? raw : 'briefing';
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

function PageHead({ no, kicker, title, sub }: { no: string; kicker: string; title: string; sub?: string }) {
  return (
    <header className="page-head">
      <p className="eyebrow">
        <span className="page-no">{no}</span>
        {kicker}
      </p>
      <h2 className="page-title">{title}</h2>
      {sub && <p className="page-sub">{sub}</p>}
    </header>
  );
}

function LoadingSkeleton() {
  return (
    <div className="loading-layout" role="status" aria-live="polite">
      <span className="sr-only">Loading air-quality data…</span>
      <div className="skeleton sk-hero" />
      <div className="skeleton sk-ribbon" aria-hidden="true" />
      <div className="sk-grid" aria-hidden="true">
        <div className="skeleton sk-card" />
        <div className="skeleton sk-card" />
        <div className="skeleton sk-card" />
        <div className="skeleton sk-card" />
      </div>
    </div>
  );
}

export default function App() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedGroundId, setSelectedGroundId] = useState<string | null>(null);
  const [view, setView] = useState<View>(readViewFromHash);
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

  const changeView = useCallback((next: View) => {
    setView(next);
    try {
      window.history.replaceState(null, '', `#${next}`);
    } catch {
      /* history unavailable */
    }
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onHash = () => setView(readViewFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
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
  }, [data, view]);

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

  const topRec = useMemo(
    () => orderedRecommendations.find((rec) => rec.rank === 1) ?? null,
    [orderedRecommendations],
  );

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

  // Keyboard shortcuts: ⌘/Ctrl+K or / palette, R refresh, [ ] grounds, 1-5 views.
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

      if (event.key === 'r' || event.key === 'R') {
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
      } else if (/^[1-5]$/.test(event.key)) {
        const tab = VIEWS[Number(event.key) - 1];
        if (tab) changeView(tab.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, load, changeView, orderedRecommendations, selectedRec]);

  return (
    <div className="app-shell">
      <div className="scroll-progress" aria-hidden="true">
        <span style={{ transform: `scaleX(${progress})` }} />
      </div>

      <Header
        view={view}
        onView={changeView}
        fetchedAt={data?.fetchedAt ?? null}
        loading={loading}
        onRefresh={() => void load(true)}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      {error && (
        <div className="error-banner" role="alert">
          <div>
            <strong>Could not load data.</strong> {error}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      {loading && !data && <LoadingSkeleton />}

      {data && (
        <main className={`view view-${view}`} key={view} aria-busy={loading}>
          {view === 'briefing' && (
            <>
              <ScoreboardHero
                recommendation={selectedRec}
                stationNames={stationNames}
                topGroundId={topRec?.ground_id ?? null}
                topGroundName={topRec?.ground_name ?? null}
                onSelectGround={setSelectedGroundId}
                onView={changeView}
              />

              {selectedRec && (
                <AirRibbon recommendation={selectedRec} readings={data.readings} fetchedAt={data.fetchedAt} />
              )}

              <div className="two-col briefing-cols">
                <section className="panel" aria-labelledby="windows-title">
                  <div className="panel-head">
                    <div>
                      <p className="eyebrow">02 · Practice windows</p>
                      <h3 id="windows-title">
                        When to play{selectedRec ? ` · ${selectedRec.ground_name}` : ''}
                      </h3>
                    </div>
                    <button type="button" className="link-btn" onClick={() => changeView('method')}>
                      How windows are judged →
                    </button>
                  </div>
                  {selectedRec ? (
                    <PracticeWindows recommendation={selectedRec} />
                  ) : (
                    <p className="empty-note">Select a ground to see its practice windows.</p>
                  )}
                </section>

                <aside className="side-stack">
                  <section className="panel board-mini" aria-labelledby="board-mini-title">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">The board</p>
                        <h3 id="board-mini-title">All grounds</h3>
                      </div>
                      <button type="button" className="link-btn" onClick={() => changeView('grounds')}>
                        Full cards →
                      </button>
                    </div>
                    {orderedRecommendations.length === 0 ? (
                      <p className="empty-note">No recommendations returned yet.</p>
                    ) : (
                      <ol className="mini-board">
                        {orderedRecommendations.map((rec) => {
                          const isSelected = rec.ground_id === selectedRec?.ground_id;
                          const tone = aqiTone(rec.estimated_aqi);
                          const ranked = rec.rank !== null && rec.rank !== undefined;
                          return (
                            <li key={rec.ground_id}>
                              <button
                                type="button"
                                className={`mini-row ${isSelected ? 'is-selected' : ''}`}
                                onClick={() => setSelectedGroundId(rec.ground_id)}
                                aria-pressed={isSelected}
                              >
                                <span
                                  className="mini-tone-bar"
                                  aria-hidden="true"
                                  style={{ background: AQI_TONE_COLORS[tone] }}
                                />
                                <span className="mini-rank">
                                  {ranked ? String(rec.rank).padStart(2, '0') : '—'}
                                </span>
                                <span className="mini-name">{rec.ground_name}</span>
                                <span className="mini-window">
                                  {rec.recommended_window
                                    ? windowLabel(rec.recommended_window)
                                    : ranked
                                      ? 'No window'
                                      : 'No data'}
                                </span>
                                <span
                                  className="mini-aqi"
                                  style={{
                                    color:
                                      rec.estimated_aqi === null || rec.estimated_aqi === undefined
                                        ? undefined
                                        : AQI_TONE_COLORS[tone],
                                  }}
                                >
                                  {rec.estimated_aqi ?? '—'}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </section>

                  <div className="jump-cards">
                    <button type="button" className="jump-card" onClick={() => changeView('map')}>
                      <span className="eyebrow">03 · Map</span>
                      <strong>Stations around the ground</strong>
                      <span className="jc-arrow" aria-hidden="true">→</span>
                    </button>
                    <button type="button" className="jump-card" onClick={() => changeView('trends')}>
                      <span className="eyebrow">04 · Trends</span>
                      <strong>How the air moved</strong>
                      <span className="jc-arrow" aria-hidden="true">→</span>
                    </button>
                    <button type="button" className="jump-card" onClick={() => changeView('method')}>
                      <span className="eyebrow">05 · Method</span>
                      <strong>Evidence and confidence</strong>
                      <span className="jc-arrow" aria-hidden="true">→</span>
                    </button>
                  </div>
                </aside>
              </div>
            </>
          )}

          {view === 'grounds' && (
            <>
              <PageHead
                no="02"
                kicker="The board"
                title="Grounds, ranked by air"
                sub="Ranked by estimated AQI from nearby stations. Select a ground: every view follows it."
              />
              {orderedRecommendations.length === 0 ? (
                <p className="empty-note">
                  No recommendations returned. Check that grounds and stations exist in the backend.
                </p>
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

              {selectedRec && (
                <div className="two-col briefing-cols">
                  <section className="panel" aria-labelledby="grounds-windows-title">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Practice windows</p>
                        <h3 id="grounds-windows-title">{selectedRec.ground_name}</h3>
                      </div>
                    </div>
                    <PracticeWindows recommendation={selectedRec} />
                  </section>

                  <aside className="panel">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Selected ground</p>
                        <h3>At a glance</h3>
                      </div>
                    </div>
                    <dl className="glance">
                      <div>
                        <dt>Estimated AQI</dt>
                        <dd
                          style={{
                            color:
                              selectedRec.estimated_aqi === null || selectedRec.estimated_aqi === undefined
                                ? undefined
                                : AQI_TONE_COLORS[aqiTone(selectedRec.estimated_aqi)],
                          }}
                        >
                          {selectedRec.estimated_aqi === null || selectedRec.estimated_aqi === undefined
                            ? '—'
                            : `${selectedRec.estimated_aqi} · ${aqiCategory(selectedRec.estimated_aqi)}`}
                        </dd>
                      </div>
                      <div>
                        <dt>Confidence</dt>
                        <dd>
                          {selectedRec.confidence_score ?? selectedRec.confidence_details?.score ?? '—'}
                          {selectedRec.confidence_score !== undefined ? '/100' : ''}
                        </dd>
                      </div>
                      <div>
                        <dt>Best window</dt>
                        <dd>
                          {selectedRec.recommended_window
                            ? windowLabel(selectedRec.recommended_window)
                            : 'None confirmed'}
                        </dd>
                      </div>
                      <div>
                        <dt>Stations used</dt>
                        <dd>{selectedRec.stations_used?.length ?? 0}</dd>
                      </div>
                      <div>
                        <dt>Nearest station</dt>
                        <dd>
                          {selectedRec.nearest_station_distance_km !== null &&
                          selectedRec.nearest_station_distance_km !== undefined
                            ? `${selectedRec.nearest_station_distance_km} km`
                            : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt>Rank</dt>
                        <dd>
                          {selectedRec.rank !== null && selectedRec.rank !== undefined
                            ? `#${selectedRec.rank}`
                            : 'Not ranked'}
                        </dd>
                      </div>
                      {selectedRec.pollutant_estimates?.pm25 !== undefined && (
                        <div>
                          <dt>Est. PM2.5 / PM10</dt>
                          <dd>
                            {selectedRec.pollutant_estimates.pm25.toFixed(1)} /{' '}
                            {selectedRec.pollutant_estimates.pm10 !== undefined
                              ? `${selectedRec.pollutant_estimates.pm10.toFixed(1)} µg/m³`
                              : '—'}
                          </dd>
                        </div>
                      )}
                    </dl>
                    {(selectedRec.warnings ?? []).length > 0 && (
                      <ul className="warning-list warning-list-sm">
                        {(selectedRec.warnings ?? []).slice(0, 3).map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    )}
                    <div className="glance-actions">
                      <button type="button" className="btn btn-lime btn-full" onClick={() => changeView('method')}>
                        Full evidence & method →
                      </button>
                      <div className="glance-sub-actions">
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => changeView('map')}>
                          Map →
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => changeView('trends')}>
                          Trends →
                        </button>
                      </div>
                    </div>
                  </aside>
                </div>
              )}
            </>
          )}

          {view === 'map' && (
            <>
              <PageHead
                no="03"
                kicker="Grounds & stations"
                title="Who is measuring what"
                sub="Numbers in ground circles are ranks. Dashed lines link the selected ground to the stations used in its estimate."
              />
              <GroundSelector
                recommendations={orderedRecommendations}
                selectedGroundId={selectedRec?.ground_id}
                onSelect={setSelectedGroundId}
                label="Select a ground to inspect on the map"
              />
              <section className="panel map-panel" aria-label="Map of grounds and stations">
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
            </>
          )}

          {view === 'trends' && (
            <>
              <PageHead
                no="04"
                kicker="Reading history"
                title="How the air moved"
                sub="Each line is one monitoring station. The dashed line is the selected ground's estimate."
              />
              <GroundSelector
                recommendations={orderedRecommendations}
                selectedGroundId={selectedRec?.ground_id}
                onSelect={setSelectedGroundId}
                label="Select a ground to filter station trends"
              />
              <section className="panel" aria-labelledby="trend-panel-title">
                <div className="panel-head">
                  <div>
                    <p className="eyebrow">{selectedRec?.ground_name ?? 'All stations'}</p>
                    <h3 id="trend-panel-title">Station readings over time</h3>
                  </div>
                  <span className="panel-note">
                    {chartUsesGroundStations
                      ? `${selectedStationIds.length} stations used in this estimate`
                      : 'No station in range · all stations shown'}
                  </span>
                </div>
                <AqiTrendChart
                  readings={data.readings}
                  stations={data.stations}
                  stationIds={selectedStationIds}
                  highlightStationIds={selectedStationIds.slice(0, 3)}
                  estimateAqi={selectedRec?.estimated_aqi ?? null}
                  pollutantEstimates={selectedRec?.pollutant_estimates}
                />
              </section>

              <div className="info-grid">
                <article className="info-card">
                  <span className="eyebrow">Dashed line</span>
                  <h4>Ground estimate</h4>
                  <p>
                    {selectedRec && selectedRec.estimated_aqi !== null && selectedRec.estimated_aqi !== undefined
                      ? `The weighted estimate for ${selectedRec.ground_name} is AQI ${selectedRec.estimated_aqi}. It is one number for the ground, not a station reading.`
                      : 'No estimate is shown because this ground has no usable station reading in range.'}
                  </p>
                </article>
                <article className="info-card">
                  <span className="eyebrow">Shaded band</span>
                  <h4>Suitable limit · AQI 0–100</h4>
                  <p>
                    The shaded area marks the CPCB Good and Satisfactory range. Points above it show readings in the
                    Moderate or worse range.
                  </p>
                </article>
                <article className="info-card">
                  <span className="eyebrow">Points</span>
                  <h4>One point, one reading</h4>
                  <p>
                    Station AQI is the highest CPCB sub-index across the pollutants in a reading. Older values are
                    shown as stored; freshness is handled on the Method view.
                  </p>
                </article>
              </div>
            </>
          )}

          {view === 'method' && (
            <>
              <PageHead
                no="05"
                kicker="Method & evidence"
                title="How the call is made"
                sub="Every estimate is built from real nearby readings. Missing data stays missing; nothing is guessed."
              />

              <ol className="steps-grid">
                {METHOD_STEPS.map((step) => (
                  <li key={step.no} className="step-card">
                    <span className="step-no">{step.no}</span>
                    <h4>{step.title}</h4>
                    <p>{step.text}</p>
                  </li>
                ))}
              </ol>

              <GroundSelector
                recommendations={orderedRecommendations}
                selectedGroundId={selectedRec?.ground_id}
                onSelect={setSelectedGroundId}
                label="Select a ground to inspect evidence"
              />

              {selectedRec && (
                <section className="panel" aria-labelledby="evidence-title">
                  <div className="panel-head">
                    <div>
                      <p className="eyebrow">Evidence for</p>
                      <h3 id="evidence-title">{selectedRec.ground_name}</h3>
                    </div>
                    <button type="button" className="link-btn" onClick={() => changeView('grounds')}>
                      Back to the board →
                    </button>
                  </div>
                  <GroundDetail
                    recommendation={selectedRec}
                    stations={data.stations}
                    stationNames={stationNames}
                  />
                </section>
              )}
            </>
          )}

          <footer className="app-footer">
            <p>
              {selectedRec?.decision_support_notice ??
                'Decision-support guidance based on CPCB AQI thresholds; not a medical safety guarantee.'}
            </p>
            <p className="footer-meta">
              Data source: {IS_LIVE_API ? 'live backend API' : 'bundled mock JSON'} · Engine:{' '}
              {data.engineStatus} · CPCB National AQI breakpoints
            </p>
          </footer>
        </main>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        grounds={paletteGrounds}
        mapView={mapView}
        canFocusMap={canFocusMap}
        onSelectGround={setSelectedGroundId}
        onRefresh={() => void load(true)}
        onSetMapView={setMapView}
        onSetView={changeView}
      />

      <button
        type="button"
        className={`back-to-top ${showTop ? 'show' : ''}`}
        aria-label="Back to top"
        tabIndex={showTop ? 0 : -1}
        onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d="M8 13V3M3.5 7.5L8 3l4.5 4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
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
