import React, { useMemo, useState } from 'react';
import { Camera, Rocket, Sparkles } from 'lucide-react';
import type { SpaceObject } from '@helios/astro-core';
import { useCapturedGallery, useNasaApod } from '../state/apiHooks.js';
import { useUiStore } from '../state/uiStore.js';

interface CapturedGalleryPanelProps {
  objects?: SpaceObject[];
}

const AGENCIES = ['ALL', 'NASA', 'ISRO', 'ESA', 'JAXA', 'CNSA', 'Roscosmos'] as const;

export const CapturedGalleryPanel: React.FC<CapturedGalleryPanelProps> = ({ objects = [] }) => {
  const selectObject = useUiStore((s) => s.selectObject);
  const gallery = useCapturedGallery(true);
  const apod = useNasaApod(true);
  const [agencyFilter, setAgencyFilter] = useState<string>('ALL');
  const [craftFilter, setCraftFilter] = useState<string>('ALL');

  const items = gallery.data?.items ?? [];

  const spacecraftList = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      map.set(item.objectId, item.spacecraftName);
    }
    return Array.from(map.entries());
  }, [items]);

  const filteredPhotos = useMemo(() => {
    return items.filter((item) => {
      if (
        agencyFilter !== 'ALL' &&
        !item.agency.toUpperCase().includes(agencyFilter.toUpperCase())
      ) {
        return false;
      }
      if (craftFilter !== 'ALL' && item.objectId !== craftFilter) {
        return false;
      }
      return true;
    });
  }, [items, agencyFilter, craftFilter]);

  const agencyMissions = useMemo(() => {
    return objects.filter((o) => {
      if (o.category !== 'spacecraft' && o.category !== 'satellite') return false;
      if (agencyFilter === 'ALL') return true;
      return (o.agency ?? '').toUpperCase().includes(agencyFilter.toUpperCase());
    });
  }, [objects, agencyFilter]);

  return (
    <section
      aria-label="Photos Collected by Spacecraft and Satellites"
      data-testid="captured-gallery-panel"
      className="telemetry-grid-bg flex-1 overflow-y-auto bg-black p-4 md:p-6"
    >
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="telemetry-panel flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h1 className="flex items-center gap-2 font-mono text-sm font-bold tracking-wider text-slate-100 uppercase">
              <Camera className="h-4 w-4 text-cyan-400" /> Global Agency Missions &amp; Captured
              Observations
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Science photos, instruments, and mission telemetry across NASA, ISRO, ESA, JAXA,
              CNSA, and Roscosmos spacecraft.
            </p>
          </div>
          <div className="flex items-center gap-2 font-mono text-[10px]">
            <span className="border border-slate-800 bg-black px-2.5 py-1 text-emerald-300">
              {agencyMissions.length} MISSIONS
            </span>
            <span className="border border-slate-800 bg-black px-2.5 py-1 text-cyan-300">
              {filteredPhotos.length} PHOTOS
            </span>
          </div>
        </div>

        {/* Agency & Spacecraft Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-[10px]">
          <div className="flex flex-wrap gap-1.5">
            {AGENCIES.map((ag) => (
              <button
                key={ag}
                type="button"
                onClick={() => {
                  setAgencyFilter(ag);
                  setCraftFilter('ALL');
                }}
                className={`border px-2.5 py-1 uppercase transition ${
                  agencyFilter === ag
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                    : 'border-slate-800 bg-black text-slate-400 hover:text-slate-200'
                }`}
              >
                {ag}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter captures by spacecraft"
            value={craftFilter}
            onChange={(e) => setCraftFilter(e.target.value)}
            className="border border-slate-800 bg-black px-2.5 py-1 text-xs text-slate-200 outline-none"
          >
            <option value="ALL">ALL SPACECRAFT &amp; SATELLITES</option>
            {spacecraftList.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>

        {/* Featured NASA Astronomy Picture of the Day */}
        {apod.data && (
          <article
            data-testid="nasa-apod-card"
            className="telemetry-panel grid grid-cols-1 overflow-hidden border border-cyan-500/30 bg-[#05080f] md:grid-cols-3"
          >
            <div className="relative h-56 bg-black md:h-auto">
              {apod.data.mediaType === 'image' ? (
                <img
                  src={apod.data.imageUrl}
                  alt={apod.data.title}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className="h-full w-full object-cover"
                  loading="lazy"
                />
              ) : (
                <div className="flex h-full items-center justify-center p-4 font-mono text-xs text-cyan-300">
                  <a
                    href={apod.data.imageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="underline hover:text-white"
                  >
                    Open NASA APOD Media
                  </a>
                </div>
              )}
              <span className="absolute top-2 left-2 border border-cyan-500/50 bg-black/85 px-2 py-0.5 font-mono text-[10px] text-cyan-300 uppercase">
                NASA APOD • {apod.data.date}
              </span>
            </div>
            <div className="flex flex-col justify-between p-4 md:col-span-2">
              <div>
                <div className="flex items-center gap-1.5 font-mono text-[10px] text-cyan-400 uppercase">
                  <Sparkles className="h-3.5 w-3.5" /> Astronomy Picture of the Day
                </div>
                <h2 className="mt-1 text-base font-bold text-slate-100">{apod.data.title}</h2>
                <p className="mt-2 line-clamp-4 text-xs leading-relaxed text-slate-300">
                  {apod.data.explanation}
                </p>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2 font-mono text-[10px] text-slate-400">
                <span>Credit: {apod.data.copyright ?? 'NASA / Public Domain'}</span>
                <a
                  href={apod.data.hdUrl ?? apod.data.imageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-cyan-300 hover:underline"
                >
                  HIGH-RES ARCHIVE →
                </a>
              </div>
            </div>
          </article>
        )}

        {/* Captured Observations Photo Grid */}
        <div>
          <h2 className="mb-2 font-mono text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            Captured Photos &amp; Observations ({filteredPhotos.length})
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredPhotos.map((photo) => (
              <article
                key={photo.id}
                className="telemetry-panel flex flex-col justify-between overflow-hidden bg-[#06070a]"
              >
                <div>
                  <div className="relative h-44 w-full bg-black">
                    <img
                      src={photo.imageUrl}
                      alt={photo.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute top-2 left-2 border border-slate-700 bg-black/85 px-1.5 py-0.5 font-mono text-[9px] text-cyan-300 uppercase">
                      {photo.agency}
                    </span>
                  </div>

                  <div className="p-3">
                    <div className="font-mono text-[10px] text-amber-300 uppercase">
                      Target: {photo.target}
                    </div>
                    <h3 className="mt-1 text-sm font-bold text-slate-100">{photo.title}</h3>
                    <p className="mt-1 line-clamp-3 text-xs text-slate-400">
                      {photo.description}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-slate-800/80 px-3 py-2 font-mono text-[10px]">
                  <div className="min-w-0 truncate text-slate-400">
                    {photo.spacecraftName} • {photo.instrument}
                  </div>
                  <button
                    type="button"
                    onClick={() => selectObject(photo.objectId)}
                    className="ml-2 shrink-0 border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] text-cyan-300 hover:bg-cyan-500/25"
                  >
                    INSPECT
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>

        {/* All-Agency Mission Data Directory */}
        {agencyMissions.length > 0 && (
          <div>
            <h2 className="mb-2 flex items-center gap-2 font-mono text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              <Rocket className="h-3.5 w-3.5 text-cyan-400" /> Mission Specifications Directory (
              {agencyMissions.length})
            </h2>
            <div className="telemetry-panel overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 bg-[#050608] font-mono text-[10px] text-slate-400 uppercase">
                  <tr>
                    <th className="px-3 py-2">Agency</th>
                    <th className="px-3 py-2">Mission / Craft</th>
                    <th className="px-3 py-2">Launch</th>
                    <th className="px-3 py-2">Vehicle / Orbit</th>
                    <th className="px-3 py-2">Instruments / Payloads</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono">
                  {agencyMissions.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-900/70">
                      <td className="px-3 py-2 text-cyan-300">{m.agency ?? 'Intl'}</td>
                      <td className="px-3 py-2 font-sans">
                        <div className="font-semibold text-slate-100">{m.name}</div>
                        <div className="text-[10px] text-slate-400">{m.missionStatus ?? ''}</div>
                      </td>
                      <td className="px-3 py-2 text-slate-300 tabular-nums">
                        {m.launchDateIso ?? '—'}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-slate-300">
                        {String(
                          m.metrics.launchVehicle ??
                            m.metrics.orbitRegime ??
                            m.metrics.orbitLocation ??
                            m.scale.replace('_', ' '),
                        )}
                      </td>
                      <td className="max-w-xs truncate px-3 py-2 text-[11px] text-slate-400">
                        {String(
                          m.metrics.instruments ??
                            m.metrics.payloads ??
                            m.metrics.payload ??
                            m.metrics.targetBody ??
                            m.summary.slice(0, 60),
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => selectObject(m.id, m.scale)}
                          className="border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] text-cyan-300 hover:bg-cyan-500/25"
                        >
                          TRACK
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

export default CapturedGalleryPanel;
