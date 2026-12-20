import type { PracticeWindow, Recommendation } from '../types';
import { aqiCategory, aqiTone, confidenceLabel, confidenceTone } from '../lib/aqi';
import { formatSourceLabel, windowLabel } from '../lib/format';

interface PracticeWindowsProps {
  recommendation: Recommendation;
}

function statusLabel(status: string): string {
  switch (status) {
    case 'SUITABLE':
      return 'Suitable';
    case 'UNSUITABLE':
      return 'Not suitable';
    default:
      return 'Insufficient data';
  }
}

function statusClass(status: string): string {
  switch (status) {
    case 'SUITABLE':
      return 'suitable';
    case 'UNSUITABLE':
      return 'unsuitable';
    default:
      return 'insufficient';
  }
}

function StatusIcon({ status }: { status: string }) {
  if (status === 'SUITABLE') {
    return (
      <svg className="status-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2.5 8.4l3.4 3.4L13.5 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (status === 'UNSUITABLE') {
    return (
      <svg className="status-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg className="status-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8h9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export default function PracticeWindows({ recommendation }: PracticeWindowsProps) {
  const windows: PracticeWindow[] = recommendation.windows_evaluated ?? recommendation.suitable_windows ?? [];
  const recommended = recommendation.recommended_window;
  const isRecommended = (window: PracticeWindow) =>
    recommended !== null && recommended !== undefined && recommended.start === window.start && recommended.end === window.end;

  return (
    <div className="windows">
      <div className="window-summary">
        <div>
          <span className="label">Recommended window</span>
          <strong className={`window-summary-value ${recommended ? 'has-window' : ''}`}>
            {recommended ? windowLabel(recommended) : 'None confirmed'}
          </strong>
        </div>
        <div className="window-summary-side">
          <span className={`conf-word conf-${confidenceTone(recommendation.confidence)}`}>
            {confidenceLabel(recommendation.confidence)} confidence
            {recommendation.confidence_score !== undefined ? ` · ${recommendation.confidence_score}/100` : ''}
          </span>
          {recommended?.expected_aqi !== undefined && recommended?.expected_aqi !== null && (
            <span className="window-summary-aqi">
              AQI {recommended.expected_aqi} · {aqiCategory(recommended.expected_aqi)}
            </span>
          )}
        </div>
      </div>

      {windows.length > 0 && (
        <div className="window-timeline" aria-hidden="true">
          {windows.map((window) => {
            const chosen = isRecommended(window);
            const cls = statusClass(window.status);
            return (
              <div
                key={`tl-${window.start}-${window.end}`}
                className={`wt-block status-${cls} ${chosen ? 'is-recommended' : ''}`}
              >
                <span className="wt-time">
                  {window.start}–{window.end}
                </span>
                <strong className="wt-val">
                  {window.expected_aqi !== null && window.expected_aqi !== undefined
                    ? `AQI ${window.expected_aqi}`
                    : statusLabel(window.status)}
                </strong>
              </div>
            );
          })}
        </div>
      )}

      {windows.length === 0 ? (
        <p className="empty-note">The engine did not return any practice-time windows for this ground.</p>
      ) : (
        <ul className="window-list">
          {windows.map((window) => {
            const chosen = isRecommended(window);
            const cls = statusClass(window.status);
            return (
              <li
                key={`${window.start}-${window.end}`}
                className={`window-row status-${cls} ${chosen ? 'is-recommended' : ''}`}
              >
                <div className="window-time">
                  <span>{window.start}</span>
                  <span className="window-dash" aria-hidden="true">–</span>
                  <span>{window.end}</span>
                </div>
                <div className="window-body">
                  <div className="window-head">
                    <span className={`window-status wst-${cls}`}>
                      <StatusIcon status={window.status} />
                      {statusLabel(window.status)}
                    </span>
                    {chosen && <span className="window-tag">Recommended</span>}
                    {window.expected_aqi !== null && window.expected_aqi !== undefined && (
                      <span className={`window-aqi tone-${aqiTone(window.expected_aqi)}`}>
                        AQI {window.expected_aqi}
                        {window.cpcb_category ? ` · ${window.cpcb_category}` : ''}
                      </span>
                    )}
                    {window.confidence_score > 0 && (
                      <span className="window-conf">Confidence {window.confidence_score}/100</span>
                    )}
                  </div>
                  <p className="window-reason">{window.reason}</p>
                  <p className="window-source">{formatSourceLabel(window.data_source)}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <p className="notice">
        {recommendation.decision_support_notice ??
          'Decision-support guidance only. Practice recommendations do not guarantee safe air quality.'}
      </p>
    </div>
  );
}
