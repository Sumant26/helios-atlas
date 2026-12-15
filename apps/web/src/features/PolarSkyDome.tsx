import React, { useState } from 'react';
import type {
  DeepSkyDomeTarget,
  PlanetSkyStatus,
  PolarConstellationProjection,
  SkyArcSample,
  UniverseScale,
} from '@helios/astro-core';

interface PolarSkyDomeProps {
  planets: PlanetSkyStatus[];
  constellations?: PolarConstellationProjection[];
  deepSkyTargets?: DeepSkyDomeTarget[];
  selectedPassLabel?: string;
  selectedArc?: SkyArcSample[];
  onSelectObject?: (objectId: string, scale?: UniverseScale) => void;
}

function polarToSvg(azimuthDeg: number, elevationDeg: number, radiusMax = 104): [number, number] {
  const r = ((90 - Math.max(0, Math.min(90, elevationDeg))) / 90) * radiusMax;
  const azRad = ((azimuthDeg - 90) * Math.PI) / 180;
  // Astronomical sky chart orientation: North up, East left, West right
  return [130 - Math.cos(azRad) * r, 130 + Math.sin(azRad) * r];
}

export const PolarSkyDome: React.FC<PolarSkyDomeProps> = ({
  planets,
  constellations = [],
  deepSkyTargets = [],
  selectedPassLabel,
  selectedArc = [],
  onSelectObject,
}) => {
  const [showConstellations, setShowConstellations] = useState(true);
  const [showDeepSky, setShowDeepSky] = useState(true);

  const arcPath =
    selectedArc.length > 1
      ? selectedArc
          .map((pt, idx) => {
            const [x, y] = polarToSvg(pt.azimuthDeg, pt.elevationDeg);
            return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
          })
          .join(' ')
      : '';

  return (
    <div className="telemetry-panel p-3" data-testid="polar-sky-dome">
      <div className="mb-2 flex items-center justify-between gap-2 font-mono text-[10px] tracking-wider text-slate-400 uppercase">
        <span>360° Planetarium Sky Dome</span>
        <div className="flex items-center gap-1.5">
          {constellations.length > 0 && (
            <button
              type="button"
              onClick={() => setShowConstellations((v) => !v)}
              className={`border px-1.5 py-0.5 text-[9px] transition ${
                showConstellations
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                  : 'border-slate-800 bg-black text-slate-500'
              }`}
            >
              {showConstellations ? 'CONSTELLATIONS ON' : 'CONSTELLATIONS OFF'}
            </button>
          )}
          {deepSkyTargets.length > 0 && (
            <button
              type="button"
              onClick={() => setShowDeepSky((v) => !v)}
              className={`border px-1.5 py-0.5 text-[9px] transition ${
                showDeepSky
                  ? 'border-fuchsia-500/50 bg-fuchsia-500/15 text-fuchsia-300'
                  : 'border-slate-800 bg-black text-slate-500'
              }`}
            >
              {showDeepSky ? 'DSO ON' : 'DSO OFF'}
            </button>
          )}
          <span className="truncate text-cyan-400">{selectedPassLabel ?? 'Horizon → Zenith'}</span>
        </div>
      </div>

      <svg viewBox="0 0 260 260" className="mx-auto h-60 w-60" aria-label="Polar Sky Dome Radar">
        <circle cx="130" cy="130" r="104" fill="#03050a" stroke="#1e293b" strokeWidth="1" />
        <circle cx="130" cy="130" r="69.3" fill="none" stroke="#1e293b" strokeDasharray="2 3" />
        <circle cx="130" cy="130" r="34.6" fill="none" stroke="#1e293b" strokeDasharray="2 3" />

        <line x1="26" y1="130" x2="234" y2="130" stroke="#1e293b" strokeWidth="1" />
        <line x1="130" y1="26" x2="130" y2="234" stroke="#1e293b" strokeWidth="1" />

        {/* Cardinal Labels */}
        <text x="130" y="18" textAnchor="middle" fill="#38bdf8" fontSize="10" fontFamily="monospace">
          N (0°)
        </text>
        <text x="130" y="250" textAnchor="middle" fill="#64748b" fontSize="10" fontFamily="monospace">
          S (180°)
        </text>
        <text x="12" y="133" textAnchor="middle" fill="#64748b" fontSize="10" fontFamily="monospace">
          E
        </text>
        <text x="248" y="133" textAnchor="middle" fill="#64748b" fontSize="10" fontFamily="monospace">
          W
        </text>

        {/* Live Sidereal Constellations Projected Onto Dome */}
        {showConstellations &&
          constellations.map((con) => {
            const pts = con.stars.map((s) => ({
              ...s,
              xy: polarToSvg(s.azimuthDeg, s.altitudeDeg),
            }));
            const visiblePts = pts.filter((p) => p.altitudeDeg > 2);
            if (visiblePts.length === 0) return null;

            const centroidX =
              visiblePts.reduce((sum, p) => sum + p.xy[0], 0) / visiblePts.length;
            const centroidY =
              visiblePts.reduce((sum, p) => sum + p.xy[1], 0) / visiblePts.length;

            return (
              <g
                key={con.id}
                data-testid={`dome-constellation-${con.id}`}
                onClick={() => onSelectObject?.(con.id, 'interstellar')}
                className="cursor-pointer"
              >
                <title>
                  {con.name} ({con.abbreviation}) — Click to inspect star map &amp; FOV
                </title>
                {con.edges.map(([aIdx, bIdx], eIdx) => {
                  const a = pts[aIdx];
                  const b = pts[bIdx];
                  if (!a || !b || (a.altitudeDeg <= 0 && b.altitudeDeg <= 0)) return null;
                  return (
                    <line
                      key={`${con.id}-edge-${eIdx}`}
                      x1={a.xy[0]}
                      y1={a.xy[1]}
                      x2={b.xy[0]}
                      y2={b.xy[1]}
                      stroke={con.colorHex}
                      strokeOpacity="0.45"
                      strokeWidth="0.9"
                    />
                  );
                })}
                {visiblePts.map((st) => (
                  <circle
                    key={`${con.id}-${st.name}`}
                    cx={st.xy[0]}
                    cy={st.xy[1]}
                    r={Math.max(1.1, 2.5 - st.mag * 0.35)}
                    fill="#e2e8f0"
                    opacity="0.88"
                  />
                ))}
                <text
                  x={centroidX}
                  y={centroidY - 4}
                  textAnchor="middle"
                  fill={con.colorHex}
                  fontSize="6.5"
                  fontFamily="monospace"
                  opacity="0.85"
                >
                  {con.abbreviation.toUpperCase()}
                </text>
              </g>
            );
          })}

        {/* Satellite Pass Trajectory Arc */}
        {arcPath && (
          <path d={arcPath} fill="none" stroke="#34d399" strokeWidth="2" strokeDasharray="4 2" />
        )}

        {/* Visible Messier & Deep-Sky Targets */}
        {showDeepSky &&
          deepSkyTargets
            .filter((d) => d.isAboveHorizon)
            .slice(0, 12)
            .map((d) => {
              const [x, y] = polarToSvg(d.azimuthDeg, d.altitudeDeg);
              return (
                <g
                  key={d.id}
                  data-testid={`dome-dso-${d.id}`}
                  onClick={() => onSelectObject?.(d.id, d.scale)}
                  className="cursor-pointer"
                >
                  <title>
                    {d.name} ({d.category.replace('_', ' ')}): Alt {d.altitudeDeg}°, Az{' '}
                    {d.azimuthDeg}° {d.compassDir}
                  </title>
                  <polygon
                    points={`${x},${y - 3.5} ${x + 3.5},${y} ${x},${y + 3.5} ${x - 3.5},${y}`}
                    fill={d.colorHex}
                    stroke="#05080f"
                    strokeWidth="0.8"
                    opacity="0.9"
                  />
                  <text
                    x={x + 5}
                    y={y + 2.5}
                    fill="#f0abfc"
                    fontSize="6.5"
                    fontFamily="monospace"
                  >
                    {d.name.slice(0, 14)}
                  </text>
                </g>
              );
            })}

        {/* Visible Planets & Moon */}
        {planets
          .filter((p) => p.isAboveHorizon)
          .map((p) => {
            const [x, y] = polarToSvg(p.azimuthDeg, p.altitudeDeg);
            return (
              <g
                key={p.id}
                onClick={() => onSelectObject?.(p.id, 'solar_system')}
                className="cursor-pointer"
              >
                <title>
                  {p.name}: Alt {p.altitudeDeg}°, Az {p.azimuthDeg}° {p.compassDir}
                </title>
                <circle cx={x} cy={y} r="4.2" fill="#fbbf24" stroke="#05080f" strokeWidth="1" />
                <text
                  x={x + 6}
                  y={y + 3}
                  fill="#fde68a"
                  fontSize="8.5"
                  fontFamily="monospace"
                  fontWeight="bold"
                >
                  {p.name}
                </text>
              </g>
            );
          })}
      </svg>
    </div>
  );
};
