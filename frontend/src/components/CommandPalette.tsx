import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { View } from '../types';
import { VIEWS } from '../lib/views';

export interface PaletteGround {
  id: string;
  name: string;
  aqi: number | null;
  rank: number | null;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  grounds: PaletteGround[];
  mapView: 'all' | 'focus';
  canFocusMap: boolean;
  onSelectGround: (groundId: string) => void;
  onRefresh: () => void;
  onSetMapView: (view: 'all' | 'focus') => void;
  onSetView: (view: View) => void;
}

type Group = 'Grounds' | 'Views' | 'Actions';

interface Item {
  id: string;
  group: Group;
  label: string;
  hint: string;
  keywords: string;
  run: () => void;
}

const GROUP_ORDER: Group[] = ['Grounds', 'Views', 'Actions'];

export default function CommandPalette({
  open,
  onClose,
  grounds,
  mapView,
  canFocusMap,
  onSelectGround,
  onRefresh,
  onSetMapView,
  onSetView,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const items = useMemo<Item[]>(() => {
    const groundItems: Item[] = grounds.map((ground) => ({
      id: `ground-${ground.id}`,
      group: 'Grounds',
      label: ground.name,
      hint:
        ground.aqi === null || ground.aqi === undefined
          ? 'No estimate'
          : `AQI ${ground.aqi}${ground.rank !== null ? ` · Rank #${ground.rank}` : ' · Not ranked'}`,
      keywords: `ground select ${ground.id} ${ground.name}`,
      run: () => onSelectGround(ground.id),
    }));

    const viewItems: Item[] = VIEWS.map((view, index) => ({
      id: `view-${view.id}`,
      group: 'Views',
      label: `Go to ${view.label}`,
      hint: `View ${view.no} · key ${index + 1}`,
      keywords: `view page tab go ${view.label}`,
      run: () => onSetView(view.id),
    }));

    const topGround = grounds.find((ground) => ground.rank === 1);

    const actionItems: Item[] = [
      ...(topGround
        ? [
          {
            id: 'act-top-ground',
            group: 'Actions' as const,
            label: `Select #1 ground (${topGround.name})`,
            hint: topGround.aqi !== null ? `AQI ${topGround.aqi} · cleanest` : 'Top ranked',
            keywords: 'top best cleanest rank 1 ground',
            run: () => onSelectGround(topGround.id),
          },
        ]
        : []),
      {
        id: 'act-refresh',
        group: 'Actions',
        label: 'Refresh data',
        hint: 'Reload all endpoints · key R',
        keywords: 'reload sync update fetch refresh',
        run: onRefresh,
      },
      {
        id: 'act-map-focus',
        group: 'Actions',
        label: 'Zoom map to selected ground',
        hint: canFocusMap ? 'Show only its nearest stations' : 'Needs a ground with usable stations',
        keywords: 'map zoom focus station',
        run: () => onSetMapView('focus'),
      },
      {
        id: 'act-map-all',
        group: 'Actions',
        label: 'Show all grounds on the map',
        hint: mapView === 'all' ? 'Already shown' : 'Full map view',
        keywords: 'map zoom out all grounds',
        run: () => onSetMapView('all'),
      },
    ];

    return [...groundItems, ...viewItems, ...actionItems];
  }, [grounds, canFocusMap, mapView, onSelectGround, onRefresh, onSetMapView, onSetView]);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return items;
    return items.filter((item) => {
      const haystack = `${item.label} ${item.hint} ${item.keywords}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (activeIndex > filtered.length - 1) {
      setActiveIndex(Math.max(0, filtered.length - 1));
    }
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const active = listRef.current?.querySelector('.palette-item.active');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) return null;

  const indexed = filtered.map((item, index) => ({ item, index }));
  const groups = GROUP_ORDER.map((group) => ({
    group,
    entries: indexed.filter((entry) => entry.item.group === group),
  })).filter((entry) => entry.entries.length > 0);

  const run = (item: Item | undefined) => {
    if (!item) return;
    item.run();
    onClose();
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => (filtered.length === 0 ? 0 : (index + 1) % filtered.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => (filtered.length === 0 ? 0 : (index - 1 + filtered.length) % filtered.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(filtered[activeIndex]);
    }
  };

  return (
    <div
      className="palette-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette-input-row">
          <span className="palette-label">Jump to</span>
          <input
            ref={inputRef}
            className="palette-input"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onInputKeyDown}
            placeholder="Search grounds, views, actions…"
            aria-label="Search grounds, views and actions"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="palette-kbd" onClick={onClose}>
            Esc
          </button>
        </div>

        <div className="palette-list" ref={listRef} role="listbox" aria-label="Results">
          {groups.length === 0 && (
            <p className="palette-empty">Nothing matches “{query.trim()}”.</p>
          )}
          {groups.map(({ group, entries }) => (
            <div key={group} className="palette-group">
              <div className="palette-group-title">{group}</div>
              {entries.map(({ item, index }) => (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  className={`palette-item ${index === activeIndex ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => run(item)}
                >
                  <span className="pi-label">{item.label}</span>
                  <span className="pi-hint">{item.hint}</span>
                </button>
              ))}
            </div>
          ))}
        </div>

        <div className="palette-footer">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> navigate
          </span>
          <span>
            <kbd>↵</kbd> select
          </span>
          <span>
            <kbd>[</kbd>
            <kbd>]</kbd> cycle grounds
          </span>
          <span>
            <kbd>1</kbd>–<kbd>5</kbd> views
          </span>
          <span>
            <kbd>esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
