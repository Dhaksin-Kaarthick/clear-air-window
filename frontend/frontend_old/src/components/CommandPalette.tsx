import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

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
  theme: 'light' | 'dark';
  mapView: 'all' | 'focus';
  canFocusMap: boolean;
  onSelectGround: (groundId: string) => void;
  onRefresh: () => void;
  onToggleTheme: () => void;
  onSetMapView: (view: 'all' | 'focus') => void;
  onJump: (sectionId: string) => void;
}

interface Item {
  id: string;
  group: 'Grounds' | 'Actions';
  label: string;
  hint: string;
  keywords: string;
  run: () => void;
}

export default function CommandPalette({
  open,
  onClose,
  grounds,
  theme,
  mapView,
  canFocusMap,
  onSelectGround,
  onRefresh,
  onToggleTheme,
  onSetMapView,
  onJump,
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
      keywords: `ground ${ground.id} ${ground.name}`,
      run: () => onSelectGround(ground.id),
    }));

    const actionItems: Item[] = [
      {
        id: 'act-refresh',
        group: 'Actions',
        label: 'Refresh data',
        hint: 'Reload all endpoints',
        keywords: 'reload sync update fetch',
        run: onRefresh,
      },
      {
        id: 'act-map-focus',
        group: 'Actions',
        label: 'Zoom map to selected ground',
        hint: canFocusMap ? 'Show only the nearest stations' : 'Needs a ground with usable stations',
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
      {
        id: 'act-theme',
        group: 'Actions',
        label: theme === 'light' ? 'Switch to night theme' : 'Switch to paper theme',
        hint: 'Shortcut: T',
        keywords: 'theme dark light night paper appearance',
        run: onToggleTheme,
      },
      {
        id: 'jump-grounds',
        group: 'Actions',
        label: 'Jump to: Grounds at a glance',
        hint: 'Section 01',
        keywords: 'jump scroll section grounds rank',
        run: () => onJump('section-grounds'),
      },
      {
        id: 'jump-map',
        group: 'Actions',
        label: 'Jump to: Grounds and stations map',
        hint: 'Section 02',
        keywords: 'jump scroll section map stations',
        run: () => onJump('section-map'),
      },
      {
        id: 'jump-trend',
        group: 'Actions',
        label: 'Jump to: Reading history',
        hint: 'Section 03',
        keywords: 'jump scroll section chart history trend',
        run: () => onJump('section-trend'),
      },
      {
        id: 'jump-windows',
        group: 'Actions',
        label: 'Jump to: Practice windows',
        hint: 'Section 04',
        keywords: 'jump scroll section window time practice',
        run: () => onJump('section-windows'),
      },
      {
        id: 'jump-evidence',
        group: 'Actions',
        label: 'Jump to: How solid is this estimate',
        hint: 'Section 05',
        keywords: 'jump scroll section evidence confidence warning',
        run: () => onJump('section-evidence'),
      },
    ];

    return [...groundItems, ...actionItems];
  }, [grounds, theme, mapView, canFocusMap, onSelectGround, onRefresh, onToggleTheme, onSetMapView, onJump]);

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

  const runItem = (item: Item | undefined) => {
    if (!item) return;
    item.run();
    onClose();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => Math.min(filtered.length - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(Math.max(0, filtered.length - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      runItem(filtered[activeIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  const activeItem = filtered[activeIndex];

  return (
    <div
      className="palette-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={handleKeyDown}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-label="Jump to a ground or action">
        <div className="palette-input-row">
          <span className="label" id="palette-label">
            Jump to
          </span>
          <input
            ref={inputRef}
            className="palette-input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-labelledby="palette-label"
            aria-activedescendant={activeItem ? `palette-opt-${activeItem.id}` : undefined}
            placeholder="Ground, action or section…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="palette-kbd">Esc</kbd>
        </div>

        <div className="palette-list" id="palette-list" role="listbox" aria-labelledby="palette-label" ref={listRef}>
          {filtered.length === 0 && (
            <p className="palette-empty">
              Nothing matches “{query.trim()}”. Try a ground name, “theme”, “map” or “window”.
            </p>
          )}
          {filtered.map((item, index) => {
            const showGroup = index === 0 || filtered[index - 1].group !== item.group;
            return (
              <div key={item.id}>
                {showGroup && <p className="palette-group-title">{item.group}</p>}
                <button
                  type="button"
                  id={`palette-opt-${item.id}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  className={`palette-item ${index === activeIndex ? 'active' : ''}`}
                  onMouseMove={() => setActiveIndex(index)}
                  onClick={() => runItem(item)}
                >
                  <span className="pi-label">{item.label}</span>
                  <span className="pi-hint">{item.hint}</span>
                </button>
              </div>
            );
          })}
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
            <kbd>⌘</kbd>
            <kbd>K</kbd> or <kbd>/</kbd> jump
          </span>
          <span>
            <kbd>T</kbd> theme
          </span>
          <span>
            <kbd>R</kbd> refresh
          </span>
          <span>
            <kbd>[</kbd>
            <kbd>]</kbd> grounds
          </span>
        </div>
      </div>
    </div>
  );
}
