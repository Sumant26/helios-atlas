import React, { useEffect, useState } from 'react';
import { History, Pause, Play, RotateCcw } from 'lucide-react';
import { MS_PER_DAY } from '@helios/astro-core';
import { clockStore } from '../state/clockStore.js';
import { useUiStore } from '../state/uiStore.js';

const SPEED_PRESETS = [
  { label: '-30d/s', rate: -30 * 86_400 },
  { label: '-1d/s', rate: -86_400 },
  { label: '1x', rate: 1 },
  { label: '1,000x', rate: 1000 },
  { label: '1d/s', rate: 86_400 },
  { label: '30d/s', rate: 30 * 86_400 },
];

const EPOCH_PRESETS: Array<{ id: string; label: string; iso: string }> = [
  { id: 'j2000', label: 'J2000 Reference (2000)', iso: '2000-01-01T12:00:00Z' },
  { id: 'apollo11', label: 'Apollo 11 Landing (1969)', iso: '1969-07-20T20:17:40Z' },
  { id: 'voyager1', label: 'Voyager 1 Launch (1977)', iso: '1977-09-05T12:56:00Z' },
  { id: 'halley1986', label: 'Halley Perihelion (1986)', iso: '1986-02-09T10:00:00Z' },
  { id: 'eclipse2026', label: 'Total Solar Eclipse (2026)', iso: '2026-08-12T17:47:00Z' },
  { id: 'apophis2029', label: 'Apophis Earth Flyby (2029)', iso: '2029-04-13T21:46:00Z' },
  { id: 'halley2061', label: 'Halley Return (2061)', iso: '2061-07-28T12:00:00Z' },
];

export const TimeScrubberBar: React.FC = () => {
  const activeScale = useUiStore((s) => s.activeScale);
  const [snap, setSnap] = useState(() => clockStore.getSnapshot());
  const [anchorMs, setAnchorMs] = useState(() => Date.now());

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
  const effectiveAnchor = Math.abs(snap.timeMs - anchorMs) > spanMs ? snap.timeMs : anchorMs;
  const minMs = effectiveAnchor - spanMs;
  const maxMs = effectiveAnchor + spanMs;
  const clampedValue = Math.min(maxMs, Math.max(minMs, snap.timeMs));

  return (
    <footer
      aria-label="Simulation time scrubber"
      className="se-hud-bar z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-t px-3 md:px-4"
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
          onClick={() => {
            setAnchorMs(Date.now());
            clockStore.resetToLive();
          }}
          className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition ${
            snap.live
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              : 'border-slate-800 bg-slate-900 text-slate-300 hover:text-white'
          }`}
        >
          <RotateCcw className="h-3 w-3" />
          <span>LIVE</span>
        </button>

        <div className="hidden items-center gap-0.5 rounded-md border border-slate-800 bg-slate-900 p-0.5 md:flex">
          {SPEED_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => clockStore.setPlaybackRate(p.rate)}
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                snap.playbackRate === p.rate
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <label className="hidden items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-1.5 py-1 text-[10px] text-slate-300 lg:flex">
          <History className="h-3 w-3 text-cyan-400" />
          <select
            aria-label="Jump to astronomical epoch"
            data-testid="time-epoch-select"
            value=""
            onChange={(e) => {
              const chosen = EPOCH_PRESETS.find((ep) => ep.id === e.target.value);
              if (!chosen) return;
              const targetMs = Date.parse(chosen.iso);
              setAnchorMs(targetMs);
              clockStore.setTimeMs(targetMs);
              clockStore.setPlaying(false);
            }}
            className="bg-transparent text-[10px] text-slate-200 outline-none"
          >
            <option value="" className="bg-slate-950">
              Epoch Jump...
            </option>
            {EPOCH_PRESETS.map((ep) => (
              <option key={ep.id} value={ep.id} className="bg-slate-950">
                {ep.label}
              </option>
            ))}
          </select>
        </label>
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
