import React from 'react';
import type { CloseApproachEvent } from '@helios/astro-core';

interface NeoScatterPlotProps {
  events: CloseApproachEvent[];
  thresholdLd: number;
}

export const NeoScatterPlot: React.FC<NeoScatterPlotProps> = ({ events, thresholdLd }) => {
  const width = 560;
  const height = 135;
  const padL = 42;
  const padR = 16;
  const padT = 16;
  const padB = 26;

  const minLogLd = Math.log10(0.05);
  const maxLogLd = Math.log10(25);
  const xForLd = (ld: number) => {
    const clamped = Math.max(0.05, Math.min(25, ld));
    const norm = (Math.log10(clamped) - minLogLd) / (maxLogLd - minLogLd);
    return padL + norm * (width - padL - padR);
  };

  const yForDiam = (diamKm = 0.05) => {
    const norm = Math.min(1, Math.max(0, diamKm / 0.6));
    return height - padB - norm * (height - padT - padB);
  };

  const oneLdX = xForLd(1);
  const alertX = xForLd(thresholdLd);

  return (
    <div className="telemetry-panel p-3" data-testid="neo-scatter-plot">
      <div className="mb-1 flex items-center justify-between font-mono text-[10px] tracking-wider text-slate-400 uppercase">
        <span>Miss Distance (Log LD) vs Estimated Size</span>
        <span className="text-amber-400">Watchlist Threshold: {thresholdLd} LD</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-32 w-full">
        <line x1={padL} y1={height - padB} x2={width - padR} y2={height - padB} stroke="#334155" />
        <line x1={padL} y1={padT} x2={padL} y2={height - padB} stroke="#334155" />

        {/* 1 LD Lunar Orbit Marker */}
        <line
          x1={oneLdX}
          y1={padT}
          x2={oneLdX}
          y2={height - padB}
          stroke="#38bdf8"
          strokeDasharray="3 3"
        />
        <text x={oneLdX + 4} y={padT + 9} fill="#38bdf8" fontSize="9" fontFamily="monospace">
          1 LD (Moon)
        </text>

        {/* User Alert Threshold */}
        <line
          x1={alertX}
          y1={padT}
          x2={alertX}
          y2={height - padB}
          stroke="#f59e0b"
          strokeDasharray="2 2"
        />

        {[0.1, 1, 5, 10, 20].map((ld) => {
          const x = xForLd(ld);
          return (
            <text
              key={ld}
              x={x}
              y={height - 8}
              textAnchor="middle"
              fill="#64748b"
              fontSize="9"
              fontFamily="monospace"
            >
              {ld} LD
            </text>
          );
        })}

        {events.slice(0, 25).map((ev) => {
          const cx = xForLd(ev.missDistanceLd);
          const cy = yForDiam(ev.estimatedDiameterKm);
          return (
            <g key={ev.id}>
              <circle
                cx={cx}
                cy={cy}
                r={ev.hazardous ? 5 : 3.5}
                fill={ev.hazardous ? '#f43f5e' : '#38bdf8'}
                opacity="0.85"
              />
              {ev.missDistanceLd < 5 && (
                <text x={cx + 6} y={cy + 3} fill="#cbd5e1" fontSize="8" fontFamily="monospace">
                  {ev.designation}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
