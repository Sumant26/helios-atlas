import React, { useMemo, useState } from 'react';
import { AlertTriangle, Radar } from 'lucide-react';
import { useCloseApproaches } from '../state/apiHooks.js';
import { clockStore } from '../state/clockStore.js';
import { useUiStore } from '../state/uiStore.js';
import { useWatchlistStore } from '../state/watchlistStore.js';
import { NeoScatterPlot } from './NeoScatterPlot.js';

export const CloseApproachRadarPanel: React.FC = () => {
  const selectObject = useUiStore((s) => s.selectObject);
  const setFlybyEncounter = useUiStore((s) => s.setFlybyEncounter);
  const thresholdLd = useWatchlistStore((s) => s.neoAlertThresholdLd);
  const setThresholdLd = useWatchlistStore((s) => s.setNeoAlertThresholdLd);
  const cad = useCloseApproaches(true);
  const [hazardousOnly, setHazardousOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'distance' | 'date'>('distance');

  const items = useMemo(() => {
    const base = cad.data?.items ?? [];
    const filtered = hazardousOnly ? base.filter((i) => i.hazardous) : base;
    return [...filtered].sort((a, b) =>
      sortBy === 'distance'
        ? a.missDistanceLd - b.missDistanceLd
        : Date.parse(a.approachIso) - Date.parse(b.approachIso),
    );
  }, [cad.data?.items, hazardousOnly, sortBy]);

  return (
    <section
      aria-label="Close-Approach Radar Timeline"
      data-testid="neo-radar-panel"
      className="telemetry-grid-bg flex-1 overflow-y-auto bg-black p-4 md:p-6"
    >
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="telemetry-panel flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h1 className="flex items-center gap-2 font-mono text-sm font-bold tracking-wider text-slate-100 uppercase">
              <Radar className="h-4 w-4 text-rose-400" /> Close-Approach Radar Timeline
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Near-Earth Asteroids monitored via NASA JPL CNEOS CAD &amp; NeoWs (1 LD = 384,400 km).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <label className="flex items-center gap-1.5 border border-slate-800 bg-slate-950 px-2.5 py-1 text-slate-300">
              <span>Alert &le;</span>
              <input
                type="number"
                min={0.1}
                max={30}
                step={0.5}
                value={thresholdLd}
                onChange={(e) => setThresholdLd(Number(e.target.value) || 15)}
                className="w-12 bg-transparent text-amber-300 outline-none"
              />
              <span>LD</span>
            </label>

            <button
              type="button"
              onClick={() => setHazardousOnly(!hazardousOnly)}
              aria-pressed={hazardousOnly}
              className={`inline-flex items-center gap-1.5 border px-2.5 py-1 transition ${
                hazardousOnly
                  ? 'border-rose-500/50 bg-rose-500/20 text-rose-300'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:text-white'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" /> PHA ONLY
            </button>

            <div className="flex border border-slate-800 bg-slate-950 p-0.5">
              <button
                type="button"
                onClick={() => setSortBy('distance')}
                className={`px-2 py-0.5 ${
                  sortBy === 'distance' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'
                }`}
              >
                NEAREST
              </button>
              <button
                type="button"
                onClick={() => setSortBy('date')}
                className={`px-2 py-0.5 ${
                  sortBy === 'date' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'
                }`}
              >
                DATE
              </button>
            </div>
          </div>
        </div>

        <NeoScatterPlot events={items} thresholdLd={thresholdLd} />

        <div className="telemetry-panel overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-[#070b13] font-mono text-[10px] text-slate-400 uppercase">
              <tr>
                <th className="px-4 py-2.5">Object</th>
                <th className="px-4 py-2.5">Close Approach (UTC)</th>
                <th className="px-4 py-2.5">Miss Distance</th>
                <th className="px-4 py-2.5">Rel. Velocity</th>
                <th className="px-4 py-2.5">Est. Diameter</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">3D Orbit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {items.map((ev) => {
                const insideThreshold = ev.missDistanceLd <= thresholdLd;
                const launchEncounter = () => {
                  const targetId = ev.objectId.startsWith('neo-') ? ev.objectId : 'neo-apophis';
                  setFlybyEncounter({
                    objectId: targetId,
                    name: ev.name,
                    missDistanceLd: ev.missDistanceLd,
                    velocityKmS: ev.relativeVelocityKmS,
                    approachIso: ev.approachIso,
                  });
                  const tMs = Date.parse(ev.approachIso);
                  if (Number.isFinite(tMs)) {
                    clockStore.setTimeMs(tMs);
                  }
                  selectObject('planet-earth', 'solar_system');
                };
                return (
                  <tr
                    key={ev.id}
                    onClick={launchEncounter}
                    className={`cursor-pointer hover:bg-slate-900/80 ${insideThreshold ? 'bg-amber-500/5' : ''}`}
                  >
                    <td className="px-4 py-2.5 font-sans">
                      <div className="font-semibold text-slate-100">{ev.name}</div>
                      <div className="text-[10px] text-slate-500">{ev.source}</div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-300">
                      {ev.approachIso.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="px-4 py-2.5">
                      <div
                        className={`font-semibold ${
                          insideThreshold ? 'text-amber-300' : 'text-cyan-300'
                        }`}
                      >
                        {ev.missDistanceLd} LD
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {ev.missDistanceKm.toLocaleString()} km
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-200">{ev.relativeVelocityKmS} km/s</td>
                    <td className="px-4 py-2.5 text-slate-300">
                      {ev.estimatedDiameterKm !== undefined ? `${ev.estimatedDiameterKm} km` : '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`border px-1.5 py-0.5 text-[10px] uppercase ${
                          ev.hazardous
                            ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                            : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                        }`}
                      >
                        {ev.hazardous ? 'PHA ALERT' : 'NOMINAL'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            launchEncounter();
                          }}
                          className="border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/25"
                        >
                          SIMULATE FLYBY
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            selectObject(
                              ev.objectId.startsWith('neo-') ? ev.objectId : 'neo-bennu',
                              'solar_system',
                            );
                          }}
                          className="border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-0.5 text-[10px] text-cyan-300 hover:bg-cyan-500/25"
                        >
                          TRACK PATH
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};

export default CloseApproachRadarPanel;
