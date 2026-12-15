import React, { useEffect, useMemo, useState } from 'react';
import { Globe2, Search, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { SpaceObject } from '@helios/astro-core';
import { useArchiveSearch, useRemoteSearch } from '../state/apiHooks.js';
import { useUiStore } from '../state/uiStore.js';

interface CommandSearchModalProps {
  objects: SpaceObject[];
}

export const CommandSearchModal: React.FC<CommandSearchModalProps> = ({ objects }) => {
  const qc = useQueryClient();
  const searchOpen = useUiStore((s) => s.searchOpen);
  const setSearchOpen = useUiStore((s) => s.setSearchOpen);
  const selectObject = useUiStore((s) => s.selectObject);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [archiveQuery, setArchiveQuery] = useState('');

  const remote = useRemoteSearch(query);
  const liveArchive = useArchiveSearch(archiveQuery, Boolean(archiveQuery));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(!searchOpen);
      } else if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, setSearchOpen]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return objects.slice(0, 14);
    }
    const base =
      remote.data?.items && remote.data.items.length > 0
        ? remote.data.items
        : objects.filter(
            (o) =>
              o.name.toLowerCase().includes(q) ||
              (o.designation?.toLowerCase().includes(q) ?? false) ||
              o.category.toLowerCase().includes(q) ||
              o.summary.toLowerCase().includes(q),
          );

    const archiveItems =
      archiveQuery.toLowerCase() === q ? (liveArchive.data?.items ?? []) : [];
    if (archiveItems.length === 0) return base.slice(0, 20);

    const merged = new Map<string, SpaceObject>();
    for (const item of base) merged.set(item.id, item);
    for (const item of archiveItems) {
      if (!merged.has(item.id)) merged.set(item.id, item);
    }
    return Array.from(merged.values()).slice(0, 24);
  }, [query, objects, remote.data, archiveQuery, liveArchive.data]);

  useEffect(() => {
    setActiveIndex(0);
    setArchiveQuery('');
  }, [query, searchOpen]);

  if (!searchOpen) return null;

  const choose = (obj: SpaceObject) => {
    if (obj.id.startsWith('simbad-') || obj.id.startsWith('tap-exo-')) {
      void qc.invalidateQueries({ queryKey: ['objects', 'all'] });
    }
    selectObject(obj.id, obj.scale);
    setSearchOpen(false);
    setQuery('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/75 p-4 pt-16 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Universal Space Search"
      onClick={() => setSearchOpen(false)}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-slate-700/80 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-sky-400" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && results[activeIndex]) {
                e.preventDefault();
                choose(results[activeIndex]);
              }
            }}
            placeholder="Search satellites, probes, planets, asteroids, exoplanets, galaxies..."
            className="w-full bg-transparent text-sm text-slate-100 placeholder-slate-500 outline-none"
          />
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            aria-label="Close search"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul className="max-h-96 divide-y divide-slate-800/60 overflow-y-auto">
          {results.length === 0 ? (
            <li className="px-4 py-8 text-center text-xs text-slate-400">
              No matching cosmic objects found for "{query}".
            </li>
          ) : (
            results.map((obj, idx) => {
              const active = idx === activeIndex;
              return (
                <li key={obj.id}>
                  <button
                    type="button"
                    onClick={() => choose(obj)}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition ${
                      active ? 'bg-sky-500/15' : 'hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: obj.colorHex }}
                        />
                        <span className="truncate text-sm font-medium text-slate-100">
                          {obj.name}
                        </span>
                        {obj.designation && (
                          <span className="hidden truncate text-xs text-slate-500 sm:inline">
                            {obj.designation}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate pl-4.5 text-xs text-slate-400">
                        {obj.summary}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-sky-300">
                        {obj.category.replace('_', ' ')}
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {obj.scale.replace('_', ' ')}
                      </span>
                    </div>
                  </button>
                </li>
              );
            })
          )}
        </ul>

        {query.trim().length >= 2 && (
          <div className="flex items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/90 px-4 py-2 font-mono text-[10px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <Globe2 className="h-3.5 w-3.5 text-cyan-400" />
              {liveArchive.isFetching
                ? 'Querying CDS SIMBAD & NASA Exoplanet Archive...'
                : liveArchive.data && archiveQuery.toLowerCase() === query.trim().toLowerCase()
                  ? `Live archives returned ${liveArchive.data.total} objects`
                  : 'Expand beyond local catalog into NGC / IC / SIMBAD & 5,700+ Exoplanets'}
            </span>
            <button
              type="button"
              data-testid="search-live-archives-btn"
              onClick={() => setArchiveQuery(query.trim())}
              disabled={liveArchive.isFetching}
              className="shrink-0 rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 text-[10px] text-cyan-300 transition hover:bg-cyan-500/20 disabled:opacity-50"
            >
              {liveArchive.isFetching ? 'QUERYING...' : 'QUERY SIMBAD & NASA EXOPLANETS'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
