import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Orbit } from 'lucide-react';
import {
  compareSpaceObjects,
  computeHohmannTransfer,
  computePorkchopGrid,
  type PorkchopCell,
  type SpaceObject,
} from '@helios/astro-core';
import { clockStore } from '../state/clockStore.js';
import { useUiStore } from '../state/uiStore.js';

interface ComparePanelProps {
  objects: SpaceObject[];
}

export const ComparePanel: React.FC<ComparePanelProps> = ({ objects }) => {
  const compareAId = useUiStore((s) => s.compareAId);
  const compareBId = useUiStore((s) => s.compareBId);
  const setCompareObjects = useUiStore((s) => s.setCompareObjects);
  const selectObject = useUiStore((s) => s.selectObject);
  const setTransferMission = useUiStore((s) => s.setTransferMission);
  const setActiveScale = useUiStore((s) => s.setActiveScale);

  const [simTimeMs, setSimTimeMs] = useState(() => clockStore.getSnapshot().timeMs);
  const [selectedPorkchopCoords, setSelectedPorkchopCoords] = useState<{
    row: number;
    col: number;
  } | null>(null);

  useEffect(() => {
    let last = 0;
    return clockStore.subscribeTime((t) => {
      const now = performance.now();
      if (now - last >= 150) {
        last = now;
        setSimTimeMs(t);
      }
    });
  }, []);

  const objA = objects.find((o) => o.id === compareAId) ?? objects[0];
  const objB = objects.find((o) => o.id === compareBId) ?? objects[1] ?? objects[0];

  // Bucket simulation clock to whole days so Porkchop grid stays stable during live playback
  const simDayBucketMs = Math.floor(simTimeMs / 86_400_000) * 86_400_000;
  const porkchop = useMemo(
    () => (objA && objB ? computePorkchopGrid(objA, objB, simDayBucketMs, 14, 10, 840) : null),
    [objA, objB, simDayBucketMs],
  );

  useEffect(() => {
    setSelectedPorkchopCoords(null);
  }, [objA?.id, objB?.id]);

  if (!objA || !objB) return null;

  const activePorkchopCell: PorkchopCell | null = porkchop
    ? (selectedPorkchopCoords
        ? (porkchop.cells.find(
            (c) => c.row === selectedPorkchopCoords.row && c.col === selectedPorkchopCoords.col,
          ) ?? porkchop.bestCell)
        : porkchop.bestCell)
    : null;

  const cmp = compareSpaceObjects(objA, objB, simTimeMs);
  const hohmann = computeHohmannTransfer(objA, objB, simTimeMs);

  const launchTransferIn3d = () => {
    if (!hohmann) return;
    setTransferMission({ originId: hohmann.originId, targetId: hohmann.targetId });
    setActiveScale('solar_system');
  };

  return (
    <section
      aria-label="Side-by-Side Object Comparison"
      data-testid="compare-panel"
      className="telemetry-grid-bg flex-1 overflow-y-auto bg-black p-4 md:p-6"
    >
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-bold text-slate-100">
              <ArrowLeftRight className="h-5 w-5 text-sky-400" /> Side-by-Side Object Comparison
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Live separation distance, light-time delay, velocity, physical ratios, and transit
              estimates between any two objects.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setCompareObjects('planet-earth', 'planet-mars')}
              className="rounded border border-slate-800 bg-slate-900 px-2.5 py-1 text-slate-300 hover:border-sky-500/40"
            >
              Earth vs Mars
            </button>
            <button
              type="button"
              onClick={() => setCompareObjects('probe-jwst', 'probe-voyager1')}
              className="rounded border border-slate-800 bg-slate-900 px-2.5 py-1 text-slate-300 hover:border-sky-500/40"
            >
              JWST vs Voyager 1
            </button>
            <button
              type="button"
              onClick={() => setCompareObjects('neo-apophis', 'neo-bennu')}
              className="rounded border border-slate-800 bg-slate-900 px-2.5 py-1 text-slate-300 hover:border-sky-500/40"
            >
              Apophis vs Bennu
            </button>
            <button
              type="button"
              onClick={() => setCompareObjects('planet-earth', 'moon-luna')}
              className="rounded border border-slate-800 bg-slate-900 px-2.5 py-1 text-slate-300 hover:border-sky-500/40"
            >
              Earth vs Moon
            </button>
            <button
              type="button"
              onClick={() => setCompareObjects('sol', 'star-proxima')}
              className="rounded border border-slate-800 bg-slate-900 px-2.5 py-1 text-slate-300 hover:border-sky-500/40"
            >
              Sun vs Proxima
            </button>
            <button
              type="button"
              onClick={() => setCompareObjects('gal-milky-way', 'gal-m31')}
              className="rounded border border-slate-800 bg-slate-900 px-2.5 py-1 text-slate-300 hover:border-sky-500/40"
            >
              Milky Way vs M31
            </button>
          </div>
        </div>

        {/* Selectors */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <label className="block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              Object A
              <select
                aria-label="Select Object A"
                value={objA.id}
                onChange={(e) => setCompareObjects(e.target.value, objB.id)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100"
              >
                {objects.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.category.replace('_', ' ')})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <label className="block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              Object B
              <select
                aria-label="Select Object B"
                value={objB.id}
                onChange={(e) => setCompareObjects(objA.id, e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100"
              >
                {objects.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.category.replace('_', ' ')})
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Live Separation & Travel Time Banner */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3.5">
            <div className="text-[10px] text-sky-300 uppercase">Live Separation</div>
            <div className="mt-1 font-mono text-base font-bold text-white tabular-nums">
              {cmp.separationAu !== null
                ? `${cmp.separationAu.toFixed(4)} AU`
                : cmp.separationKm !== null
                  ? `${Math.round(cmp.separationKm).toLocaleString()} km`
                  : cmp.separationMpc !== null
                    ? `${cmp.separationMpc.toFixed(3)} Mpc`
                    : cmp.separationPc !== null
                      ? `${cmp.separationPc.toFixed(2)} pc`
                      : 'Cross-Scale'}
            </div>
            {cmp.separationKm !== null && (
              <div className="text-[11px] text-slate-400 tabular-nums">
                {Math.round(cmp.separationKm).toLocaleString()} km
              </div>
            )}
            {cmp.separationLy !== null && (
              <div className="text-[11px] text-slate-400 tabular-nums">
                {cmp.separationLy >= 1_000_000
                  ? `${(cmp.separationLy / 1_000_000).toFixed(2)} Mly`
                  : `${cmp.separationLy.toFixed(2)} ly`}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-[10px] text-slate-400 uppercase">One-Way Light Time</div>
            <div className="mt-1 font-mono text-base font-bold text-emerald-400 tabular-nums">
              {cmp.lightTimeBetween ?? '—'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-[10px] text-slate-400 uppercase">At Voyager Speed (17 km/s)</div>
            <div className="mt-1 font-mono text-base font-bold text-slate-100 tabular-nums">
              {cmp.voyagerTravelDays !== null
                ? `${Math.round(cmp.voyagerTravelDays).toLocaleString()} days`
                : '—'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-[10px] text-slate-400 uppercase">At Parker Max (191 km/s)</div>
            <div className="mt-1 font-mono text-base font-bold text-slate-100 tabular-nums">
              {cmp.parkerTravelDays !== null
                ? `${Math.round(cmp.parkerTravelDays).toLocaleString()} days`
                : '—'}
            </div>
          </div>
        </div>

        {/* Interplanetary Hohmann Transfer & Delta-v Mission Planner */}
        {hohmann && (
          <div className="telemetry-panel p-4" data-testid="hohmann-planner">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <h2 className="flex items-center gap-2 font-mono text-xs font-bold tracking-wider text-amber-300 uppercase">
                  <Orbit className="h-4 w-4" /> Interplanetary Hohmann Transfer &amp; Delta-v
                  Mission Planner
                </h2>
                <p className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                  {hohmann.originName} ({hohmann.originAu} AU) &rarr; {hohmann.targetName} (
                  {hohmann.targetAu} AU) • Transfer Eccentricity e={hohmann.eccentricity}
                </p>
              </div>
              <button
                type="button"
                onClick={launchTransferIn3d}
                className="border border-amber-500/45 bg-amber-500/15 px-3 py-1 font-mono text-[10px] font-semibold text-amber-300 hover:bg-amber-500/25"
              >
                PLOT TRANSFER IN 3D ATLAS
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 font-mono sm:grid-cols-5">
              <div className="border border-slate-800 bg-[#050608] p-2.5">
                <div className="text-[9px] text-slate-500 uppercase">Departure &Delta;v1</div>
                <div className="mt-0.5 text-sm font-bold text-cyan-300 tabular-nums">
                  {hohmann.deltaV1KmS} km/s
                </div>
              </div>
              <div className="border border-slate-800 bg-[#050608] p-2.5">
                <div className="text-[9px] text-slate-500 uppercase">Arrival &Delta;v2</div>
                <div className="mt-0.5 text-sm font-bold text-emerald-300 tabular-nums">
                  {hohmann.deltaV2KmS} km/s
                </div>
              </div>
              <div className="border border-slate-800 bg-[#050608] p-2.5">
                <div className="text-[9px] text-slate-500 uppercase">Total Mission &Delta;v</div>
                <div className="mt-0.5 text-sm font-bold text-amber-300 tabular-nums">
                  {hohmann.totalDeltaVKmS} km/s
                </div>
              </div>
              <div className="border border-slate-800 bg-[#050608] p-2.5">
                <div className="text-[9px] text-slate-500 uppercase">Transfer Flight</div>
                <div className="mt-0.5 text-sm font-bold text-slate-100 tabular-nums">
                  {hohmann.transferDays} days
                </div>
              </div>
              <div className="border border-slate-800 bg-[#050608] p-2.5">
                <div className="text-[9px] text-slate-500 uppercase">Next Window</div>
                <div className="mt-0.5 text-xs font-bold text-slate-100 tabular-nums">
                  {hohmann.nextWindowIso ? hohmann.nextWindowIso.slice(0, 10) : 'Continuous'}
                </div>
                <div className="text-[9px] text-slate-500 tabular-nums">
                  Phase {hohmann.currentPhaseDeg}° / Opt {hohmann.optimalPhaseDeg}°
                </div>
              </div>
            </div>
          </div>
        )}

        {porkchop && activePorkchopCell && (
          <div
            data-testid="porkchop-plot-card"
            className="rounded-xl border border-emerald-500/30 bg-emerald-950/10 p-4"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-mono text-[10px] tracking-widest text-emerald-300 uppercase">
                  Interplanetary Porkchop Plot · 840-Day Launch Window
                </div>
                <h3 className="text-xs font-semibold text-slate-100">
                  {porkchop.originName} → {porkchop.targetName} (Departure Date vs Time of Flight Δv)
                </h3>
              </div>
              <div className="text-right font-mono text-[10px] text-slate-400">
                Min Δv:{' '}
                <span className="font-bold text-emerald-300 tabular-nums">
                  {porkchop.minDeltaVKmS.toFixed(2)} km/s
                </span>{' '}
                · Max:{' '}
                <span className="text-slate-300 tabular-nums">
                  {porkchop.maxDeltaVKmS.toFixed(2)} km/s
                </span>
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
              <div className="space-y-1.5">
                <div
                  className="grid gap-1"
                  style={{ gridTemplateColumns: `repeat(${porkchop.cols}, minmax(0, 1fr))` }}
                >
                  {porkchop.cells.map((cell) => {
                    const span = Math.max(0.01, porkchop.maxDeltaVKmS - porkchop.minDeltaVKmS);
                    const norm = Math.min(1, Math.max(0, (cell.deltaVKmS - porkchop.minDeltaVKmS) / span));
                    const isBest =
                      cell.row === porkchop.bestCell.row && cell.col === porkchop.bestCell.col;
                    const isSelected =
                      cell.row === activePorkchopCell.row && cell.col === activePorkchopCell.col;
                    const hue = Math.round(145 - norm * 140);
                    const lightness = Math.round(48 - norm * 18);
                    return (
                      <button
                        key={`${cell.row}-${cell.col}`}
                        type="button"
                        onClick={() => setSelectedPorkchopCoords({ row: cell.row, col: cell.col })}
                        title={`Launch ${cell.departureIso.slice(0, 10)} · TOF ${cell.tofDays}d · Δv ${cell.deltaVKmS} km/s`}
                        aria-label={`Launch ${cell.departureIso.slice(0, 10)}, TOF ${cell.tofDays} days, delta-v ${cell.deltaVKmS} km/s`}
                        className={`h-5 w-full rounded-[2px] border transition ${
                          isSelected
                            ? 'scale-105 border-white ring-1 ring-white/70'
                            : isBest
                              ? 'border-emerald-200'
                              : 'border-black/40 hover:border-slate-200'
                        }`}
                        style={{ backgroundColor: `hsl(${hue} 78% ${lightness}%)` }}
                      />
                    );
                  })}
                </div>
                <div className="flex items-center justify-between font-mono text-[9px] text-slate-400">
                  <span>DEP: Today → +840d (cols)</span>
                  <span>TOF: Fast (top) → Slow (bottom)</span>
                </div>
              </div>

              <div className="flex flex-col justify-between border border-slate-800 bg-[#050608] p-3 text-xs">
                <div>
                  <div className="font-mono text-[9px] tracking-widest text-emerald-300 uppercase">
                    {activePorkchopCell.row === porkchop.bestCell.row &&
                    activePorkchopCell.col === porkchop.bestCell.col
                      ? 'Minimum-Δv Launch Slot'
                      : 'Selected Launch Slot'}
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-slate-100 tabular-nums">
                    {activePorkchopCell.departureIso.slice(0, 10)} →{' '}
                    {activePorkchopCell.arrivalIso.slice(0, 10)}
                  </div>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-2 border-t border-slate-800/80 pt-2 font-mono text-[10px]">
                  <div>
                    <dt className="text-slate-500 uppercase">Total Δv</dt>
                    <dd className="font-bold text-emerald-300 tabular-nums">
                      {activePorkchopCell.deltaVKmS.toFixed(2)} km/s
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 uppercase">Launch C3</dt>
                    <dd className="font-bold text-sky-300 tabular-nums">
                      {activePorkchopCell.c3Km2S2.toFixed(2)} km²/s²
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 uppercase">Time of Flight</dt>
                    <dd className="font-semibold text-slate-200 tabular-nums">
                      {activePorkchopCell.tofDays} d
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 uppercase">Offset</dt>
                    <dd className="font-semibold text-slate-200 tabular-nums">
                      T+{activePorkchopCell.depDayOffset} d
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        )}

        {/* Comparison Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900 text-[10px] text-slate-400 uppercase">
              <tr>
                <th className="px-4 py-3">Metric</th>
                <th className="px-4 py-3 text-sky-300">{objA.name}</th>
                <th className="px-4 py-3 text-emerald-300">{objB.name}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 tabular-nums">
              <tr>
                <td className="px-4 py-2.5 text-slate-400">Category / Scale</td>
                <td className="px-4 py-2.5 text-slate-200">
                  {objA.category.replace('_', ' ')} ({objA.scale.replace('_', ' ')})
                </td>
                <td className="px-4 py-2.5 text-slate-200">
                  {objB.category.replace('_', ' ')} ({objB.scale.replace('_', ' ')})
                </td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 text-slate-400">Live Speed</td>
                <td className="px-4 py-2.5 font-mono text-slate-200">
                  {cmp.speedKmSA !== null ? `${cmp.speedKmSA.toFixed(2)} km/s` : '—'}
                </td>
                <td className="px-4 py-2.5 font-mono text-slate-200">
                  {cmp.speedKmSB !== null ? `${cmp.speedKmSB.toFixed(2)} km/s` : '—'}
                </td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 text-slate-400">Distance from Sun / Earth</td>
                <td className="px-4 py-2.5 font-mono text-slate-200">
                  {cmp.distanceSunAuA !== null
                    ? `${cmp.distanceSunAuA.toFixed(4)} AU`
                    : cmp.distanceEarthLyA !== null
                      ? `${cmp.distanceEarthLyA >= 1_000_000 ? `${(cmp.distanceEarthLyA / 1_000_000).toFixed(2)} Mly` : `${cmp.distanceEarthLyA.toFixed(2)} ly`}`
                      : '—'}
                </td>
                <td className="px-4 py-2.5 font-mono text-slate-200">
                  {cmp.distanceSunAuB !== null
                    ? `${cmp.distanceSunAuB.toFixed(4)} AU`
                    : cmp.distanceEarthLyB !== null
                      ? `${cmp.distanceEarthLyB >= 1_000_000 ? `${(cmp.distanceEarthLyB / 1_000_000).toFixed(2)} Mly` : `${cmp.distanceEarthLyB.toFixed(2)} ly`}`
                      : '—'}
                </td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 text-slate-400">Mean Radius</td>
                <td className="px-4 py-2.5 font-mono text-slate-200">
                  {objA.radiusKm ? `${objA.radiusKm.toLocaleString()} km` : '—'}
                </td>
                <td className="px-4 py-2.5 font-mono text-slate-200">
                  {objB.radiusKm ? `${objB.radiusKm.toLocaleString()} km` : '—'}
                </td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 text-slate-400">Mass</td>
                <td className="px-4 py-2.5 font-mono text-slate-200">
                  {objA.massKg ? `${objA.massKg.toExponential(2)} kg` : '—'}
                </td>
                <td className="px-4 py-2.5 font-mono text-slate-200">
                  {objB.massKg ? `${objB.massKg.toExponential(2)} kg` : '—'}
                </td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 text-slate-400">Orbital Period / Eccentricity</td>
                <td className="px-4 py-2.5 font-mono text-slate-200">
                  {objA.kepler
                    ? `${objA.kepler.orbitalPeriodDays} d / e=${objA.kepler.eccentricity}`
                    : '—'}
                </td>
                <td className="px-4 py-2.5 font-mono text-slate-200">
                  {objB.kepler
                    ? `${objB.kepler.orbitalPeriodDays} d / e=${objB.kepler.eccentricity}`
                    : '—'}
                </td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 text-slate-400">3D View</td>
                <td className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => selectObject(objA.id, objA.scale)}
                    className="rounded bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/25"
                  >
                    Inspect {objA.name}
                  </button>
                </td>
                <td className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => selectObject(objB.id, objB.scale)}
                    className="rounded bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25"
                  >
                    Inspect {objB.name}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};

export default ComparePanel;
