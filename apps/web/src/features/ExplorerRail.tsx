import React, { useMemo, useState } from 'react';
import type {
  DsnSnapshot,
  ObjectCategory,
  SpaceObject,
  SpaceWeatherEvent,
} from '@helios/astro-core';
import { useUiStore } from '../state/uiStore.js';
import { useWatchlistStore } from '../state/watchlistStore.js';

interface ExplorerRailProps {
  objects: SpaceObject[];
  dsn?: DsnSnapshot;
  weather: SpaceWeatherEvent[];
}

const SHORT_CAT: Record<ObjectCategory, string> = {
  satellite: 'SAT',
  spacecraft: 'PRB',
  planet: 'PLN',
  dwarf_planet: 'DWF',
  moon: 'MON',
  asteroid: 'NEO',
  comet: 'CMT',
  exoplanet: 'EXO',
  star: 'STR',
  deep_sky: 'DSO',
  galaxy: 'GAL',
  constellation: 'CON',
};

export const ExplorerRail: React.FC<ExplorerRailProps> = ({ objects, dsn, weather }) => {
  const railOpen = useUiStore((s) => s.railOpen);
  const activeScale = useUiStore((s) => s.activeScale);
  const selectedObjectId = useUiStore((s) => s.selectedObjectId);
  const categoryFilter = useUiStore((s) => s.categoryFilter);
  const setCategoryFilter = useUiStore((s) => s.setCategoryFilter);
  const selectObject = useUiStore((s) => s.selectObject);

  const pinnedIds = useWatchlistStore((s) => s.pinnedIds);
  const togglePin = useWatchlistStore((s) => s.togglePin);
  const [tab, setTab] = useState<'scale' | 'pinned'>('scale');
  const [agencyFilter, setAgencyFilter] = useState<string>('ALL');

  const pinnedObjects = useMemo(
    () => objects.filter((o) => pinnedIds.includes(o.id)),
    [objects, pinnedIds],
  );

  const scaleObjects = useMemo(
    () => objects.filter((o) => o.scale === activeScale),
    [objects, activeScale],
  );

  const categories = useMemo(() => {
    const set = new Set<ObjectCategory>();
    for (const o of scaleObjects) set.add(o.category);
    return Array.from(set);
  }, [scaleObjects]);

  const agencies = useMemo(() => {
    const set = new Set<string>();
    for (const o of scaleObjects) {
      if (o.agency) set.add(o.agency);
    }
    return Array.from(set).sort();
  }, [scaleObjects]);

  const filtered = useMemo(() => {
    const base = tab === 'pinned' ? pinnedObjects : scaleObjects;
    return base.filter((o) => {
      if (tab === 'scale' && categoryFilter !== 'all' && o.category !== categoryFilter) {
        return false;
      }
      if (agencyFilter !== 'ALL' && o.agency !== agencyFilter) {
        return false;
      }
      return true;
    });
  }, [tab, pinnedObjects, scaleObjects, categoryFilter, agencyFilter]);

  if (!railOpen) return null;

  return (
    <aside
      aria-label="Space catalog explorer"
      className="se-hud-panel pointer-events-auto z-20 flex h-full w-72 shrink-0 flex-col overflow-hidden md:my-2.5 md:ml-2.5 md:h-[calc(100%-1.25rem)] max-md:fixed max-md:top-13 max-md:bottom-14 max-md:left-0"
    >
      {/* Flat Tab Strip */}
      <div className="flex border-b border-slate-800/90 font-mono text-[10px] tracking-wider uppercase">
        <button
          type="button"
          onClick={() => setTab('scale')}
          className={`flex-1 border-b-2 py-2 transition ${
            tab === 'scale'
              ? 'border-cyan-400 text-slate-100'
              : 'border-transparent text-slate-500 hover:text-slate-300'
          }`}
        >
          Targets ({scaleObjects.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('pinned')}
          className={`flex-1 border-b-2 py-2 transition ${
            tab === 'pinned'
              ? 'border-amber-400 text-amber-300'
              : 'border-transparent text-slate-500 hover:text-slate-300'
          }`}
        >
          Watchlist ({pinnedObjects.length})
        </button>
      </div>

      {/* Compact Filter Strip */}
      <div className="space-y-1.5 border-b border-slate-800/80 px-2.5 py-2 font-mono text-[10px]">
        {tab === 'scale' && (
          <div className="flex flex-wrap gap-x-2.5 gap-y-1">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`border-b pb-0.5 uppercase transition ${
                categoryFilter === 'all'
                  ? 'border-cyan-400 text-cyan-300'
                  : 'border-transparent text-slate-500 hover:text-slate-300'
              }`}
            >
              All
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`border-b pb-0.5 uppercase transition ${
                  categoryFilter === cat
                    ? 'border-cyan-400 text-cyan-300'
                    : 'border-transparent text-slate-500 hover:text-slate-300'
                }`}
              >
                {cat.replace('_', ' ')}
              </button>
            ))}
          </div>
        )}

        {agencies.length > 0 && (
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[9px] text-slate-500 uppercase">Agency</span>
            <select
              aria-label="Filter by space agency"
              value={agencyFilter}
              onChange={(e) => setAgencyFilter(e.target.value)}
              className="w-36 border border-slate-800 bg-[#05080f] px-1.5 py-0.5 text-[10px] text-slate-300 outline-none"
            >
              <option value="ALL">ALL AGENCIES</option>
              {agencies.map((ag) => (
                <option key={ag} value={ag}>
                  {ag}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Dense Tabular Object Index */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ul className="divide-y divide-slate-800/50">
          {filtered.map((obj) => {
            const selected = obj.id === selectedObjectId;
            const pinned = pinnedIds.includes(obj.id);
            return (
              <li
                key={obj.id}
                className={`group flex items-center justify-between border-l-2 transition ${
                  selected
                    ? 'border-l-cyan-400 bg-cyan-500/8'
                    : 'border-l-transparent hover:bg-slate-900/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => selectObject(obj.id, obj.scale)}
                  className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left"
                >
                  <span className="w-7 shrink-0 font-mono text-[9px] font-semibold text-slate-500">
                    {SHORT_CAT[obj.category]}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs text-slate-200">
                    {obj.name}
                  </span>
                  {obj.agency && (
                    <span className="shrink-0 font-mono text-[9px] text-slate-500">
                      {obj.agency}
                    </span>
                  )}
                  {obj.missDistanceLd !== undefined && (
                    <span className="shrink-0 font-mono text-[9px] text-rose-400 tabular-nums">
                      {obj.missDistanceLd}LD
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => togglePin(obj.id)}
                  aria-label={pinned ? `Unpin ${obj.name}` : `Pin ${obj.name}`}
                  className={`shrink-0 px-2 py-1.5 font-mono text-[10px] transition ${
                    pinned
                      ? 'text-amber-400'
                      : 'text-slate-700 opacity-0 group-hover:opacity-100 hover:text-slate-300'
                  }`}
                >
                  {pinned ? '★' : '☆'}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {/* DSN Console Matrix */}
      <div className="border-t border-slate-800/90 bg-[#04070d] p-2.5 font-mono text-[10px]">
        <div className="mb-1 flex items-center justify-between text-[9px] tracking-wider text-slate-500 uppercase">
          <span>DSN DOWNLINK MATRIX</span>
          <span className={dsn?.epistemicClass === 'live_telemetry' ? 'text-emerald-400' : 'text-slate-500'}>
            {dsn?.epistemicClass === 'live_telemetry' ? 'LIVE' : 'BASE'}
          </span>
        </div>
        <table className="w-full text-left">
          <tbody className="divide-y divide-slate-800/40">
            {(dsn?.links ?? []).slice(0, 3).map((link, i) => (
              <tr key={`${link.dishName}-${link.targetCode}-${i}`}>
                <td className="py-0.5 text-slate-400">{link.dishName}</td>
                <td className="py-0.5 text-slate-200">{link.targetCode}</td>
                <td className="py-0.5 text-right text-cyan-400">{link.frequencyBand}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {weather.length > 0 && (
          <div className="mt-2 truncate border-t border-slate-800/60 pt-1.5 text-[10px] text-amber-300/90">
            SWPC/DONKI: {weather[0]?.title}
          </div>
        )}
      </div>
    </aside>
  );
};
