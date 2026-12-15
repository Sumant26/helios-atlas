import React, { useEffect, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { MS_PER_DAY } from '@helios/astro-core';
import { clockStore } from '../state/clockStore.js';
import { useUiStore } from '../state/uiStore.js';

const SPEED_PRESETS = [
  { label: '1x', rate: 1 },
  { label: '1,000x', rate: 1000 },
  { label: '1d/s', rate: 86_400 },
  { label: '30d/s', rate: 30 * 86_400 },
];

export const TimeScrubberBar: React.FC = () => {
  const activeScale = useUiStore((s) => s.activeScale);
  const [snap, setSnap] = useState(() => clockStore.getSnapshot());
  const [nowAnchor] = useState(() => Date.now());

  useEffect(() => {
    const unsubState = clockStore.subscribeState(() => {
      setSnap(clockStore.getSnapshot());
    });
    let last = 0;
    const unsubTime = clockStore.subscribeTime(() => {
      const p = performance.now();
      if (p - last >= 100) {
        last = p;
        setSnap(clockStore.getSnapshot());
      }
    });
    return () => {
      unsubState();
      unsubTime();
    };
  }, []);

  const spanMs = activeScale === 'earth_orbit' ? 90 * 60_000 : 180 * MS_PER_DAY;
  const minMs = nowAnchor - spanMs;
  const maxMs = nowAnchor + spanMs;
  const clampedValue = Math.min(maxMs, Math.max(minMs, snap.timeMs));

  return (
    <footer
      aria-label="Simulation time scrubber"
      className="z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-t border-slate-800/90 bg-slate-950/95 px-3 backdrop-blur md:px-4"
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => clockStore.setPlaying(!snap.playing)}
          aria-label={snap.playing ? 'Pause orbital clock' : 'Play orbital clock'}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-800 bg-slate-900 text-slate-200 hover:border-sky-500/50"
        >
          {snap.playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={() => clockStore.resetToLive()}
          className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition ${
            snap.live
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              : 'border-slate-800 bg-slate-900 text-slate-300 hover:text-white'
          }`}
        >
          <RotateCcw className="h-3 w-3" />
          <span>LIVE</span>
        </button>

        <div className="hidden items-center gap-1 rounded-md border border-slate-800 bg-slate-900 p-0.5 sm:flex">
          {SPEED_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => clockStore.setPlaybackRate(p.rate)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                snap.playbackRate === p.rate
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Time Slider */}
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <input
          type="range"
          aria-label="Scrub orbital timestamp"
          min={minMs}
          max={maxMs}
          step={activeScale === 'earth_orbit' ? 10_000 : 3_600_000}
          value={clampedValue}
          onChange={(e) => clockStore.setTimeMs(Number(e.target.value))}
          className="h-1.5 w-full cursor-pointer accent-sky-400"
        />
      </div>

      <div className="shrink-0 font-mono text-[11px] text-slate-300 tabular-nums">
        {new Date(snap.timeMs).toISOString().slice(0, 19).replace('T', ' ')} UTC
      </div>
    </footer>
  );
};
