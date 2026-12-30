import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, Pause, Play, X } from 'lucide-react';
import type { UniverseScale } from '@helios/astro-core';
import { useUiStore } from '../state/uiStore.js';

interface TourStop {
  id: string;
  scale: UniverseScale;
  title: string;
  caption: string;
}

const TOUR_STOPS: TourStop[] = [
  {
    id: 'sat-iss',
    scale: 'earth_orbit',
    title: 'Low Earth Orbit: International Space Station',
    caption: 'Orbiting at ~418 km every 93 min with live sunlit/eclipsed ground-track telemetry.',
  },
  {
    id: 'sat-xposat',
    scale: 'earth_orbit',
    title: 'ISRO XPoSat Polarimeter Observatory',
    caption: "India's dedicated X-ray polarimetry telescope probing neutron stars and black holes.",
  },
  {
    id: 'moon-luna',
    scale: 'solar_system',
    title: 'Earth–Moon System (Luna)',
    caption: 'Tidally locked at 384,400 km; target of Artemis and ISRO Chandrayaan missions.',
  },
  {
    id: 'probe-aditya-l1',
    scale: 'solar_system',
    title: 'ISRO Aditya-L1 at Sun–Earth L1',
    caption: 'Solar observatory stationed 1.5M km sunward monitoring CMEs and coronal heating.',
  },
  {
    id: 'moon-europa',
    scale: 'solar_system',
    title: 'Jovian Ocean Moon: Europa',
    caption: 'Global subsurface saltwater ocean beneath cracked ice; target of NASA Europa Clipper.',
  },
  {
    id: 'probe-voyager1',
    scale: 'solar_system',
    title: 'Beyond the Heliopause: Voyager 1',
    caption: 'Cruising past the 121 AU heliopause boundary more than 23 light-hours from Earth.',
  },
  {
    id: 'exo-trappist-1e',
    scale: 'interstellar',
    title: 'Temperate Exoplanet: TRAPPIST-1 e',
    caption: 'Earth-sized habitable-zone world 40.7 light-years away with 6 sibling planets.',
  },
  {
    id: 'ds-sgra',
    scale: 'interstellar',
    title: 'Galactic Center: Sagittarius A*',
    caption: '4.3-million-solar-mass supermassive black hole anchoring the Milky Way 26,673 ly away.',
  },
  {
    id: 'gal-ton618',
    scale: 'extragalactic',
    title: 'Deep Cosmos: Quasar TON 618',
    caption: 'Hyperluminous quasar at z=2.22 powered by a ~66-billion-solar-mass black hole.',
  },
];

export const CosmicTourOverlay: React.FC = () => {
  const tourActive = useUiStore((s) => s.tourActive);
  const tourIndex = useUiStore((s) => s.tourIndex);
  const setTourActive = useUiStore((s) => s.setTourActive);
  const setTourIndex = useUiStore((s) => s.setTourIndex);
  const selectObject = useUiStore((s) => s.selectObject);

  const [autoPlay, setAutoPlay] = useState(false);

  useEffect(() => {
    if (!tourActive) {
      setAutoPlay(false);
      return;
    }
    const stop = TOUR_STOPS[tourIndex];
    if (stop) {
      selectObject(stop.id, stop.scale);
    }
  }, [tourActive, tourIndex, selectObject]);

  useEffect(() => {
    if (!tourActive || !autoPlay) return;
    const timer = setInterval(() => {
      setTourIndex((tourIndex + 1) % TOUR_STOPS.length);
    }, 7000);
    return () => clearInterval(timer);
  }, [tourActive, autoPlay, tourIndex, setTourIndex]);

  if (!tourActive) return null;

  const stop = TOUR_STOPS[tourIndex] ?? TOUR_STOPS[0];
  if (!stop) return null;

  return (
    <div
      className="telemetry-panel pointer-events-auto absolute top-4 left-1/2 z-30 w-[min(92vw,420px)] -translate-x-1/2 border-cyan-500/45 px-3.5 py-2.5 font-mono text-[11px] shadow-2xl"
      data-testid="cosmic-tour-hud"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1.5">
        <span className="flex items-center gap-1.5 text-[10px] font-bold text-cyan-300 uppercase">
          <Compass className="h-3.5 w-3.5" /> Cosmic Scale Tour ({tourIndex + 1}/{TOUR_STOPS.length})
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setAutoPlay((v) => !v)}
            className="inline-flex items-center gap-1 border border-slate-700 bg-black px-1.5 py-0.5 text-[9px] text-slate-300 hover:text-white"
          >
            {autoPlay ? <Pause className="h-2.5 w-2.5" /> : <Play className="h-2.5 w-2.5" />}
            {autoPlay ? 'PAUSE' : 'AUTO'}
          </button>
          <button
            type="button"
            aria-label="Exit cosmic tour"
            onClick={() => setTourActive(false)}
            className="border border-slate-700 bg-black p-0.5 text-slate-400 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      <div className="mt-1.5">
        <div className="font-sans text-xs font-semibold text-slate-100">{stop.title}</div>
        <p className="mt-0.5 font-sans text-[11px] leading-snug text-slate-400">{stop.caption}</p>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setTourIndex((tourIndex - 1 + TOUR_STOPS.length) % TOUR_STOPS.length)}
          className="inline-flex items-center gap-1 border border-slate-800 bg-black px-2 py-0.5 text-[9px] text-slate-300 hover:border-cyan-500/40 hover:text-white"
        >
          <ChevronLeft className="h-3 w-3" /> PREV
        </button>
        <div className="flex gap-1">
          {TOUR_STOPS.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              aria-label={`Tour stop ${idx + 1}`}
              onClick={() => setTourIndex(idx)}
              className={`h-1.5 w-3 transition ${
                idx === tourIndex ? 'bg-cyan-400' : 'bg-slate-800 hover:bg-slate-600'
              }`}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => setTourIndex((tourIndex + 1) % TOUR_STOPS.length)}
          className="inline-flex items-center gap-1 border border-cyan-500/45 bg-cyan-500/15 px-2 py-0.5 text-[9px] text-cyan-200 hover:bg-cyan-500/25"
        >
          NEXT <ChevronRight className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
};
