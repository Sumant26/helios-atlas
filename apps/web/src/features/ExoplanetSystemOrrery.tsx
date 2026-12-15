import React, { useMemo } from 'react';
import { propagateKeplerianAu, type SpaceObject } from '@helios/astro-core';
import { useUiStore } from '../state/uiStore.js';

interface ExoplanetSystemOrreryProps {
  object: SpaceObject;
  objects: SpaceObject[];
  simTimeMs: number;
  onSelectObject: (id: string, scale?: SpaceObject['scale']) => void;
}

function mapExoAuToSvgRadius(aAu: number): number {
  return 16 + Math.log10(1 + aAu * 38) * 34;
}

export const ExoplanetSystemOrrery: React.FC<ExoplanetSystemOrreryProps> = ({
  object,
  objects,
  simTimeMs,
  onSelectObject,
}) => {
  const enterSolarSystem = useUiStore((s) => s.enterSolarSystem);
  const siblings = useMemo(() => {
    const hostPrefix = object.designation?.startsWith('Host: ')
      ? object.designation.slice(6).trim().toLowerCase()
      : null;

    return objects
      .filter((o) => {
        if (o.category !== 'exoplanet' || !o.kepler) return false;
        if (o.id === object.id) return true;
        if (object.parentId && o.parentId === object.parentId) return true;
        if (hostPrefix && o.designation?.toLowerCase() === `host: ${hostPrefix}`) return true;
        if (
          object.raDeg !== undefined &&
          object.decDeg !== undefined &&
          o.raDeg !== undefined &&
          o.decDeg !== undefined &&
          Math.abs(object.raDeg - o.raDeg) < 0.01 &&
          Math.abs(object.decDeg - o.decDeg) < 0.01
        ) {
          return true;
        }
        return false;
      })
      .sort((a, b) => (a.kepler?.semiMajorAxisAu ?? 0) - (b.kepler?.semiMajorAxisAu ?? 0));
  }, [object, objects]);

  if (siblings.length === 0) return null;

  const maxAu = Math.max(...siblings.map((s) => s.kepler?.semiMajorAxisAu ?? 0.05), 0.05);
  const maxR = mapExoAuToSvgRadius(maxAu);
  const scale = maxR > 54 ? 54 / maxR : 1;
  const hostStarId =
    object.parentId ??
    objects.find(
      (o) =>
        o.category === 'star' &&
        object.raDeg !== undefined &&
        o.raDeg !== undefined &&
        Math.abs(o.raDeg - object.raDeg) < 0.01 &&
        object.decDeg !== undefined &&
        o.decDeg !== undefined &&
        Math.abs(o.decDeg - object.decDeg) < 0.01,
    )?.id ??
    object.id;

  // Habitable zone heuristic band centered around ~250K equilibrium sibling or inner/outer bracket
  const hzCenterAu =
    siblings.find((s) => {
      const t = s.metrics.equilibriumTempK;
      return typeof t === 'number' && t >= 200 && t <= 310;
    })?.kepler?.semiMajorAxisAu ?? object.kepler?.semiMajorAxisAu ?? 0.05;
  const hzRadius = mapExoAuToSvgRadius(hzCenterAu) * scale;

  return (
    <div
      className="border border-slate-800 bg-[#04070d] p-2.5 font-mono text-[10px]"
      data-testid="exoplanet-host-orrery"
    >
      <div className="flex items-center justify-between gap-1.5 border-b border-slate-800 pb-1.5">
        <span className="font-bold text-emerald-300 uppercase">
          Host-Star Orbital System ({siblings.length}{' '}
          {siblings.length === 1 ? 'World' : 'Worlds'})
        </span>
        <button
          type="button"
          data-testid="open-3d-exo-system-btn"
          onClick={() => enterSolarSystem(hostStarId)}
          className="border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[9px] text-emerald-200 hover:bg-emerald-500/25"
        >
          3D SYSTEM &rarr;
        </button>
      </div>

      <svg
        viewBox="0 0 240 130"
        className="mt-2 h-32 w-full bg-black"
        aria-label={`Exoplanet orbital system around ${object.name}`}
      >
        {/* Habitable Zone Band */}
        <circle
          cx="120"
          cy="65"
          r={hzRadius}
          fill="none"
          stroke="#10b981"
          strokeOpacity="0.16"
          strokeWidth="8"
        />

        {/* Host Star */}
        <circle cx="120" cy="65" r="5" fill="#fde047" />
        <circle cx="120" cy="65" r="9" fill="#fde047" opacity="0.2" />

        {siblings.map((sib) => {
          if (!sib.kepler) return null;
          const r = mapExoAuToSvgRadius(sib.kepler.semiMajorAxisAu) * scale;
          const st = propagateKeplerianAu(sib.kepler, simTimeMs);
          const angle = Math.atan2(st.yAu, st.xAu);
          const px = 120 + Math.cos(angle) * r;
          const py = 65 + Math.sin(angle) * r * 0.72;
          const isCurrent = sib.id === object.id;

          return (
            <g
              key={sib.id}
              onClick={() => onSelectObject(sib.id, sib.scale)}
              className="cursor-pointer"
            >
              <ellipse
                cx="120"
                cy="65"
                rx={r}
                ry={r * 0.72}
                fill="none"
                stroke={isCurrent ? sib.colorHex : '#334155'}
                strokeWidth={isCurrent ? 1.4 : 0.8}
                strokeDasharray={isCurrent ? undefined : '2 2'}
              />
              <circle
                cx={px}
                cy={py}
                r={isCurrent ? 4.2 : 2.8}
                fill={sib.colorHex}
                stroke="#020617"
                strokeWidth="0.8"
              />
              <text
                x={px + 5}
                y={py + 2.5}
                fill={isCurrent ? '#f8fafc' : '#94a3b8'}
                fontSize="6.5"
              >
                {sib.name.split(' ').slice(-1)[0]}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="mt-1.5 flex flex-wrap gap-1">
        {siblings.map((sib) => (
          <button
            key={sib.id}
            type="button"
            onClick={() => onSelectObject(sib.id, sib.scale)}
            className={`border px-1.5 py-0.5 text-[9px] transition ${
              sib.id === object.id
                ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-800 bg-black text-slate-400 hover:text-white'
            }`}
          >
            {sib.name} ({sib.kepler?.semiMajorAxisAu.toFixed(3)} AU)
          </button>
        ))}
      </div>
    </div>
  );
};
