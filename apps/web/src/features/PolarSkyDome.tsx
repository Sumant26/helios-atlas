import React, { useMemo, useState } from 'react';
import {
  computeEclipticDomeArc,
  computeEquatorialDomeArc,
  type DeepSkyDomeTarget,
  type PlanetSkyStatus,
  type PolarConstellationProjection,
  type SkyCoordinateDomeSample,
  type SkyArcSample,
  type UniverseScale,
} from '@helios/astro-core';

interface PolarSkyDomeProps {
  planets: PlanetSkyStatus[];
  constellations?: PolarConstellationProjection[];
  deepSkyTargets?: DeepSkyDomeTarget[];
  selectedPassLabel?: string;
  selectedArc?: SkyArcSample[];
  latDeg?: number;
  lonDeg?: number;
  timestampMs?: number;
  onSelectObject?: (objectId: string, scale?: UniverseScale) => void;
}

function buildHorizonArcPath(samples: SkyCoordinateDomeSample[]): string {
  const segs: string[] = [];
  let penDown = false;
  for (const pt of samples) {
    if (pt.altitudeDeg < 0) {
      penDown = false;
      continue;
    }
    const [x, y] = polarToSvg(pt.azimuthDeg, pt.altitudeDeg);
    segs.push(`${penDown ? 'L' : 'M'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    penDown = true;
  }
  return segs.join(' ');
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
  latDeg = 12.97,
  lonDeg = 77.59,
  timestampMs,
  onSelectObject,
}) => {
  const [showConstellations, setShowConstellations] = useState(true);
  const [showDeepSky, setShowDeepSky] = useState(true);
  const [showEcliptic, setShowEcliptic] = useState(true);
  const [showEquatorial, setShowEquatorial] = useState(false);
  const [brightStarsOnly, setBrightStarsOnly] = useState(false);
  const [defaultTs] = useState(() => Date.now());
  const activeTs = timestampMs ?? defaultTs;
  const hourBucketTs = Math.floor(activeTs / 300_000) * 300_000;

  const eclipticPath = useMemo(
    () =>
      showEcliptic
        ? buildHorizonArcPath(computeEclipticDomeArc(latDeg, lonDeg, hourBucketTs, 72))
        : '',
    [showEcliptic, latDeg, lonDeg, hourBucketTs],
  );
  const equatorialPath = useMemo(
    () =>
      showEquatorial
        ? buildHorizonArcPath(computeEquatorialDomeArc(latDeg, lonDeg, hourBucketTs, 0, 72))
        : '',
    [showEquatorial, latDeg, lonDeg, hourBucketTs],
  );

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

      <div
        data-testid="dome-grid-controls"
        className="mb-2 flex flex-wrap items-center gap-1 font-mono text-[9px]"
      >
        <button
          type="button"
          onClick={() => setShowEcliptic((v) => !v)}
          className={`border px-1.5 py-0.5 transition ${
            showEcliptic
              ? 'border-amber-400/50 bg-amber-500/15 text-amber-300'
              : 'border-slate-800 bg-black text-slate-500'
          }`}
        >
          ECLIPTIC
        </button>
        <button
          type="button"
          onClick={() => setShowEquatorial((v) => !v)}
          className={`border px-1.5 py-0.5 transition ${
            showEquatorial
              ? 'border-sky-400/50 bg-sky-500/15 text-sky-300'
              : 'border-slate-800 bg-black text-slate-500'
          }`}
        >
          EQUATOR
        </button>
        <button
          type="button"
          onClick={() => setBrightStarsOnly((v) => !v)}
          className={`border px-1.5 py-0.5 transition ${
            brightStarsOnly
              ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
              : 'border-slate-800 bg-black text-slate-500'
          }`}
        >
          {brightStarsOnly ? 'STARS MAG ≤ 2.5' : 'ALL STARS'}
        </button>
      </div>

      <svg viewBox="0 0 260 260" className="mx-auto h-60 w-60" aria-label="Polar Sky Dome Radar">
        <circle cx="130" cy="130" r="104" fill="#03050a" stroke="#1e293b" strokeWidth="1" />
        <circle cx="130" cy="130" r="69.3" fill="none" stroke="#1e293b" strokeDasharray="2 3" />
        <circle cx="130" cy="130" r="34.6" fill="none" stroke="#1e293b" strokeDasharray="2 3" />

        <line x1="26" y1="130" x2="234" y2="130" stroke="#1e293b" strokeWidth="1" />
        <line x1="130" y1="26" x2="130" y2="234" stroke="#1e293b" strokeWidth="1" />

        {/* Celestial Ecliptic & Equator Coordinate Arcs */}
        {eclipticPath && (
          <path
            data-testid="dome-ecliptic-arc"
            d={eclipticPath}
            fill="none"
            stroke="#fbbf24"
            strokeOpacity="0.55"
            strokeWidth="1.2"
            strokeDasharray="4 2"
          />
        )}
        {equatorialPath && (
          <path
            data-testid="dome-equatorial-arc"
            d={equatorialPath}
            fill="none"
            stroke="#38bdf8"
            strokeOpacity="0.48"
            strokeWidth="1.1"
            strokeDasharray="2 3"
          />
        )}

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
                {visiblePts
                  .filter((st) => !brightStarsOnly || st.mag <= 2.5)
                  .map((st) => (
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
