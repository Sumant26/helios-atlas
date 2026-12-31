import React, { useEffect, useState } from 'react';
import {
  CONSTELLATION_DEFINITIONS,
  type ConstellationDefinition,
  type MediaItem,
  type SpaceObject,
} from '@helios/astro-core';
import { SpaceEngineShaderPreview } from '../visualization/SpaceEngineShaderPreview.js';

interface ObjectVisualCardProps {
  object: SpaceObject;
  mediaItems: MediaItem[];
  isLoadingMedia: boolean;
  onOpenGallery?: () => void;
}

const ProceduralSpaceVisual: React.FC<{ object: SpaceObject }> = ({ object }) => {
  const accent = object.colorHex;
  const id = object.id.toLowerCase();
  const isRinged = id === 'planet-saturn' || id === 'planet-uranus';

  return (
    <svg
      viewBox="0 0 320 150"
      className="h-44 w-full bg-black"
      aria-label={`Visual representation of ${object.name}`}
    >
      <defs>
        <radialGradient id={`glow-${object.id}`} cx="40%" cy="35%" r="60%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.85" />
          <stop offset="45%" stopColor={accent} stopOpacity="0.95" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.95" />
        </radialGradient>
        <radialGradient id={`halo-${object.id}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={accent} stopOpacity="0.32" />
          <stop offset="100%" stopColor={accent} stopOpacity="0" />
        </radialGradient>
      </defs>

      <line x1="0" y1="75" x2="320" y2="75" stroke="#18181b" strokeWidth="0.6" />
      <line x1="160" y1="0" x2="160" y2="150" stroke="#18181b" strokeWidth="0.6" />
      <circle cx="160" cy="75" r="68" fill={`url(#halo-${object.id})`} />

      {(object.category === 'planet' ||
        object.category === 'dwarf_planet' ||
        object.category === 'moon' ||
        object.category === 'exoplanet' ||
        object.category === 'star') && (
        <g>
          <circle cx="160" cy="75" r="38" fill={`url(#glow-${object.id})`} />
          {isRinged && (
            <ellipse
              cx="160"
              cy="75"
              rx="68"
              ry="16"
              fill="none"
              stroke={accent}
              strokeWidth="4"
              opacity="0.65"
              transform="rotate(-14 160 75)"
            />
          )}
        </g>
      )}

      {(object.category === 'spacecraft' || object.category === 'satellite') && (
        <g transform="translate(160 75)">
          {id === 'probe-jwst' ? (
            <>
              {/* 5-Layer Kite Kapton Sunshield Membranes */}
              {[0, 1, 2, 3, 4].map((layer) => {
                const dy = 12 - layer * 4;
                const sc = 1 - layer * 0.05;
                return (
                  <polygon
                    key={layer}
                    points={`${(-105 * sc).toFixed(1)},${dy + 12} ${(0).toFixed(1)},${dy + 34} ${(105 * sc).toFixed(1)},${dy + 8} ${(18 * sc).toFixed(1)},${dy - 8}`}
                    fill={layer === 0 ? '#a855f7' : layer % 2 === 1 ? '#e2e8f0' : '#cbd5e1'}
                    fillOpacity={layer === 0 ? 0.35 : 0.72}
                    stroke="#f1f5f9"
                    strokeWidth="0.7"
                  />
                );
              })}
              {/* Optical Backplane & 18 Segmented Gold Hex Tiles */}
              <polygon
                points="0,-46 18,-36 18,-14 0,-4 -18,-14 -18,-36"
                fill="#090d16"
                stroke="#475569"
                strokeWidth="1.2"
              />
              {(
                [
                  [0, -35],
                  [8.5, -30],
                  [8.5, -20],
                  [0, -15],
                  [-8.5, -20],
                  [-8.5, -30],
                  [0, -45],
                  [17, -35],
                  [17, -25],
                  [17, -15],
                  [0, -5],
                  [-17, -15],
                  [-17, -25],
                  [-17, -35],
                  [8.5, -40],
                  [-8.5, -40],
                  [8.5, -10],
                  [-8.5, -10],
                ] as Array<[number, number]>
              ).map(([hx, hy], idx) => (
                <polygon
                  key={idx}
                  points={`${hx},${hy - 4.2} ${hx + 3.6},${hy - 2.1} ${hx + 3.6},${hy + 2.1} ${hx},${hy + 4.2} ${hx - 3.6},${hy + 2.1} ${hx - 3.6},${hy - 2.1}`}
                  fill="#f59e0b"
                  stroke="#fef08a"
                  strokeWidth="0.65"
                />
              ))}
              <circle cx="0" cy="-25" r="3.4" fill="#020617" stroke="#94a3b8" strokeWidth="0.7" />
              <line x1="0" y1="-45" x2="38" y2="-22" stroke="#cbd5e1" strokeWidth="1.4" />
              <line x1="-15" y1="-12" x2="38" y2="-22" stroke="#cbd5e1" strokeWidth="1.4" />
              <line x1="15" y1="-12" x2="38" y2="-22" stroke="#cbd5e1" strokeWidth="1.4" />
              <circle cx="38" cy="-22" r="3.5" fill="#e2e8f0" />
            </>
          ) : id === 'sat-iss' || id === 'sat-tiangong' ? (
            <>
              <rect x="-118" y="-3" width="236" height="6" fill="#94a3b8" />
              <circle cx="-42" cy="0" r="5" fill="#eab308" />
              <circle cx="42" cy="0" r="5" fill="#eab308" />
              {[-106, -84, 84, 106].map((wx) => (
                <g key={wx}>
                  <line x1={wx} y1="-52" x2={wx} y2="52" stroke="#cbd5e1" strokeWidth="1.1" />
                  <rect x={wx - 9} y="-50" width="18" height="44" fill="#1e3a8a" stroke="#60a5fa" strokeWidth="0.8" />
                  <rect x={wx - 6} y="-46" width="12" height="22" fill="#92400e" stroke="#f59e0b" strokeWidth="0.5" opacity="0.7" />
                  <rect x={wx - 9} y="6" width="18" height="44" fill="#1e3a8a" stroke="#60a5fa" strokeWidth="0.8" />
                </g>
              ))}
              {/* Louvered Radiators */}
              {[-52, -34, 34, 52].map((rx) => (
                <rect key={rx} x={rx - 5} y="8" width="10" height="28" fill="#f1f5f9" stroke="#94a3b8" strokeWidth="0.6" />
              ))}
              {/* Pressurized Spine & Perpendicular Modules + Docked Crew Craft */}
              <rect x="-10" y="-36" width="20" height="72" rx="4" fill="#e2e8f0" stroke="#94a3b8" />
              <rect x="-36" y="-13" width="72" height="14" rx="3" fill="#cbd5e1" stroke="#94a3b8" />
              <polygon points="-5,-36 5,-36 3,-47 -3,-47" fill="#f8fafc" stroke="#64748b" strokeWidth="0.7" />
              <circle cx="0" cy="-4" r="4" fill="#eab308" />
            </>
          ) : id === 'sat-hst' || /xrism|chandra|xmm|spitzer|astrosat|euclid/i.test(id) ? (
            <>
              <rect x="-16" y="-44" width="32" height="86" rx="4" fill="#cbd5e1" stroke="#e2e8f0" />
              <ellipse cx="0" cy="-44" rx="16" ry="5" fill="#0f172a" stroke="#94a3b8" />
              <polygon points="-16,-44 16,-44 22,-58 -10,-58" fill="#94a3b8" />
              <rect x="-78" y="-12" width="58" height="24" fill="#1e3a8a" stroke="#60a5fa" />
              <rect x="20" y="-12" width="58" height="24" fill="#1e3a8a" stroke="#60a5fa" />
            </>
          ) : id === 'probe-juno' ? (
            <>
              <circle cx="0" cy="0" r="14" fill="#eab308" stroke="#fef08a" />
              <ellipse cx="0" cy="0" rx="10" ry="10" fill="#e2e8f0" />
              {[0, 120, 240].map((deg) => (
                <rect
                  key={deg}
                  x="16"
                  y="-9"
                  width="68"
                  height="18"
                  fill="#1e3a8a"
                  stroke="#60a5fa"
                  transform={`rotate(${deg})`}
                />
              ))}
            </>
          ) : id === 'probe-psp' || /solar-orbiter/i.test(id) ? (
            <>
              <polygon points="-38,-18 38,-18 46,-8 46,6 -46,6 -46,-8" fill="#1e293b" stroke="#94a3b8" />
              <rect x="-18" y="6" width="36" height="28" fill="#eab308" stroke="#fef08a" />
              <line x1="-22" y1="-18" x2="-58" y2="-42" stroke="#cbd5e1" strokeWidth="1.4" />
              <line x1="22" y1="-18" x2="58" y2="-42" stroke="#cbd5e1" strokeWidth="1.4" />
            </>
          ) : /voyager|cassini|new-horizons|pioneer|rosetta/i.test(id) ? (
            <>
              <ellipse cx="0" cy="-14" rx="34" ry="16" fill="#f1f5f9" stroke="#cbd5e1" />
              <line x1="0" y1="-14" x2="0" y2="-36" stroke="#94a3b8" strokeWidth="1.8" />
              <rect x="-14" y="2" width="28" height="20" fill="#eab308" stroke="#fef08a" />
              <line x1="14" y1="12" x2="78" y2="26" stroke="#475569" strokeWidth="4" />
              <line x1="-14" y1="8" x2="-88" y2="-4" stroke="#94a3b8" strokeWidth="1.6" />
            </>
          ) : /nisar|eos-04|radarsat|alos|sentinel-1|aditya/i.test(id) ? (
            <>
              <rect x="-24" y="-12" width="28" height="26" fill="#eab308" stroke="#fef08a" />
              <rect x="-22" y="-48" width="22" height="32" fill="#1e3a8a" stroke="#60a5fa" />
              <rect x="-22" y="18" width="22" height="32" fill="#1e3a8a" stroke="#60a5fa" />
              <line x1="4" y1="0" x2="46" y2="-10" stroke="#94a3b8" strokeWidth="2.4" />
              <ellipse cx="56" cy="-10" rx="22" ry="30" fill="none" stroke="#facc15" strokeWidth="3" />
              <ellipse cx="56" cy="-10" rx="19" ry="27" fill="#eab308" opacity="0.22" />
            </>
          ) : (
            <>
              <rect x="-74" y="-14" width="48" height="28" rx="1" fill="#1d4ed8" stroke="#38bdf8" />
              <rect x="26" y="-14" width="48" height="28" rx="1" fill="#1d4ed8" stroke="#38bdf8" />
              <rect x="-18" y="-16" width="36" height="32" rx="2" fill="#eab308" stroke="#fef08a" />
              <ellipse cx="0" cy="-24" rx="14" ry="5" fill="#e2e8f0" />
              <line x1="0" y1="-16" x2="0" y2="-24" stroke="#cbd5e1" strokeWidth="1.5" />
            </>
          )}
        </g>
      )}

      {(object.category === 'asteroid' || object.category === 'comet') && (
        <g transform="translate(160 75)">
          {object.category === 'comet' && (
            <>
              <path d="M 8 -4 L 128 -44 L 126 -18 L 8 4 Z" fill="#38bdf8" opacity="0.32" />
              <path d="M 8 -2 L 122 -12 L 116 26 L 8 10 Z" fill="#fde68a" opacity="0.24" />
              <circle cx="0" cy="0" r="24" fill="#bae6fd" opacity="0.22" />
            </>
          )}
          <path
            d="M -30 -8 L -14 -24 L 14 -22 L 32 -4 L 24 18 L -4 25 L -26 15 Z"
            fill={`url(#glow-${object.id})`}
            stroke={accent}
            strokeWidth="1"
          />
          <circle cx="-8" cy="-4" r="6" fill="#000000" opacity="0.28" />
          <circle cx="10" cy="7" r="4" fill="#000000" opacity="0.24" />
        </g>
      )}

      {(object.category === 'galaxy' || object.category === 'deep_sky') && (
        <g transform="translate(160 75) rotate(-18)">
          <ellipse cx="0" cy="0" rx="64" ry="22" fill={accent} opacity="0.24" />
          <ellipse cx="0" cy="0" rx="42" ry="13" fill={accent} opacity="0.45" />
          <circle cx="0" cy="0" r="10" fill="#fff7ed" opacity="0.9" />
        </g>
      )}
    </svg>
  );
};

type OpticsPresetId = 'none' | 'binoc' | 'telephoto' | 'newton' | 'custom';

interface SensorSpec {
  id: 'ff' | 'apsc' | 'm43';
  label: string;
  widthMm: number;
  heightMm: number;
}

const SENSOR_PRESETS: SensorSpec[] = [
  { id: 'ff', label: 'Full Frame (36×24)', widthMm: 36, heightMm: 24 },
  { id: 'apsc', label: 'APS-C (23.5×15.6)', widthMm: 23.5, heightMm: 15.6 },
  { id: 'm43', label: 'M4/3 (17.3×13)', widthMm: 17.3, heightMm: 13 },
];

const OPTICS_PRESETS: Array<{ id: OpticsPresetId; label: string; fovDeg: number }> = [
  { id: 'none', label: 'No FOV', fovDeg: 0 },
  { id: 'binoc', label: '10×50 (6.5°)', fovDeg: 6.5 },
  { id: 'telephoto', label: '250mm (5.2°)', fovDeg: 5.2 },
  { id: 'newton', label: '8" Scope (1.4°)', fovDeg: 1.4 },
  { id: 'custom', label: 'Sensor/Mosaic', fovDeg: 0 },
];

const ConstellationStarChart: React.FC<{
  constellation: ConstellationDefinition;
  fovPreset: OpticsPresetId;
  customWdeg: number;
  customHdeg: number;
  mosaic2x2: boolean;
}> = ({ constellation, fovPreset, customWdeg, customHdeg, mosaic2x2 }) => {
  const { stars, edges, colorHex, name, abbreviation } = constellation;
  // Normalize RA (wrapping around 0/360 smoothly by measuring signed delta from centroid) & Dec
  const cosDec = Math.max(0.25, Math.cos((constellation.decDeg * Math.PI) / 180));
  const projected = stars.map((s) => {
    let dRa = s.raDeg - constellation.raDeg;
    if (dRa > 180) dRa -= 360;
    if (dRa < -180) dRa += 360;
    // Astronomical sky view: East (+RA) on left
    const xRaw = -dRa * cosDec;
    const yRaw = -(s.decDeg - constellation.decDeg);
    return { ...s, xRaw, yRaw };
  });

  const xs = projected.map((p) => p.xRaw);
  const ys = projected.map((p) => p.yRaw);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY, 6);

  const scaleToSvg = (p: { xRaw: number; yRaw: number }) => {
    const cx = 160;
    const cy = 75;
    const normX = ((p.xRaw - (minX + maxX) / 2) / span) * 180 + cx;
    const normY = ((p.yRaw - (minY + maxY) / 2) / span) * 100 + cy;
    return { x: normX, y: normY };
  };

  const pts = projected.map((p) => ({ ...p, ...scaleToSvg(p) }));
  const preset = OPTICS_PRESETS.find((p) => p.id === fovPreset);
  const fovRadiusPx = preset && preset.fovDeg > 0 ? Math.max(4, ((preset.fovDeg / 2) / span) * 180) : 0;
  const rectWpx = Math.max(12, Math.min(240, (customWdeg / span) * 180));
  const rectHpx = Math.max(9, Math.min(120, (customHdeg / span) * 100));

  return (
    <svg
      viewBox="0 0 320 150"
      className="h-44 w-full bg-black"
      data-testid="constellation-star-chart"
      aria-label={`Star chart stick pattern for ${name}`}
    >
      <line x1="0" y1="75" x2="320" y2="75" stroke="#18181b" strokeWidth="0.6" />
      <line x1="160" y1="0" x2="160" y2="150" stroke="#18181b" strokeWidth="0.6" />
      <text x="10" y="16" fill="#64748b" fontSize="8" fontFamily="monospace">
        IAU {abbreviation.toUpperCase()} // RA {constellation.raDeg.toFixed(1)}° DEC{' '}
        {constellation.decDeg.toFixed(1)}°
      </text>

      {edges.map(([aIdx, bIdx], idx) => {
        const a = pts[aIdx];
        const b = pts[bIdx];
        if (!a || !b) return null;
        return (
          <line
            key={`${aIdx}-${bIdx}-${idx}`}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={colorHex}
            strokeOpacity="0.65"
            strokeWidth="1.2"
          />
        );
      })}

      {pts.map((p) => {
        const r = Math.max(1.8, 4.4 - p.mag * 0.7);
        return (
          <g key={p.name}>
            <circle cx={p.x} cy={p.y} r={r + 2.5} fill={colorHex} opacity="0.2" />
            <circle cx={p.x} cy={p.y} r={r} fill="#f8fafc" />
            <text x={p.x + 5} y={p.y - 4} fill="#cbd5e1" fontSize="7.5" fontFamily="monospace">
              {p.name}
            </text>
          </g>
        );
      })}

      {fovPreset === 'custom' && (
        <g data-testid="telescope-fov-reticle">
          {mosaic2x2 ? (
            <g data-testid="mosaic-2x2-tiles">
              {(
                [
                  [-0.45, -0.45],
                  [0.45, -0.45],
                  [-0.45, 0.45],
                  [0.45, 0.45],
                ] as Array<[number, number]>
              ).map(([ox, oy], idx) => (
                <rect
                  key={idx}
                  x={160 + ox * rectWpx - rectWpx / 2}
                  y={75 + oy * rectHpx - rectHpx / 2}
                  width={rectWpx}
                  height={rectHpx}
                  fill="rgba(34, 211, 238, 0.06)"
                  stroke="#22d3ee"
                  strokeWidth="0.9"
                  strokeDasharray="3 2"
                />
              ))}
            </g>
          ) : (
            <rect
              x={160 - rectWpx / 2}
              y={75 - rectHpx / 2}
              width={rectWpx}
              height={rectHpx}
              fill="rgba(52, 211, 153, 0.07)"
              stroke="#34d399"
              strokeWidth="1"
              strokeDasharray="3 2"
            />
          )}
          <text x="160" y="142" textAnchor="middle" fill="#34d399" fontSize="7.5" fontFamily="monospace">
            SENSOR FOV: {customWdeg.toFixed(1)}° × {customHdeg.toFixed(1)}°
            {mosaic2x2 ? ' (2×2 MOSAIC)' : ''}
          </text>
        </g>
      )}

      {fovRadiusPx > 0 && preset && fovPreset !== 'custom' && (
        <g data-testid="telescope-fov-reticle">
          <circle
            cx="160"
            cy="75"
            r={fovRadiusPx}
            fill="rgba(52, 211, 153, 0.06)"
            stroke="#34d399"
            strokeWidth="1"
            strokeDasharray="3 2"
          />
          <text x="160" y="142" textAnchor="middle" fill="#34d399" fontSize="7.5" fontFamily="monospace">
            OPTICS FOV: {preset.label}
          </text>
        </g>
      )}
    </svg>
  );
};

type SurveyBandId = 'auto' | 'dss2' | '2mass' | 'galex' | 'panstarrs';

const SURVEY_BANDS: Array<{ id: SurveyBandId; label: string; hips?: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'dss2', label: 'DSS2 Opt', hips: 'CDS/P/DSS2/color' },
  { id: '2mass', label: '2MASS IR', hips: 'CDS/P/2MASS/color' },
  { id: 'galex', label: 'GALEX UV', hips: 'CDS/P/GALEXGR6_7/NUV' },
  { id: 'panstarrs', label: 'Pan-STARRS', hips: 'CDS/P/PanSTARRS/DR1/color-z-zg-g' },
];

const SURVEY_FOV_OPTIONS = [0.1, 0.25, 0.5, 1.5] as const;

export const ObjectVisualCard: React.FC<ObjectVisualCardProps> = ({
  object,
  mediaItems,
  isLoadingMedia,
  onOpenGallery,
}) => {
  const candidates: Array<{ url: string; title: string }> = [];
  for (const m of mediaItems) {
    if (!candidates.some((c) => c.url === m.thumbUrl)) {
      candidates.push({ url: m.thumbUrl, title: m.title });
    }
  }
  if (object.imageUrl && !candidates.some((c) => c.url === object.imageUrl)) {
    candidates.push({ url: object.imageUrl, title: `${object.name} — NASA / Archive Imagery` });
    candidates.push({
      url: `/api/v1/proxy/image?url=${encodeURIComponent(object.imageUrl)}`,
      title: `${object.name} — Verified Archive Imagery`,
    });
  }
  if (object.raDeg !== undefined && object.decDeg !== undefined) {
    const fov = object.category === 'constellation' ? 3.5 : object.category === 'galaxy' ? 0.35 : 0.25;
    const dssUrl = `https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=${encodeURIComponent('CDS/P/DSS2/color')}&ra=${object.raDeg.toFixed(5)}&dec=${object.decDeg.toFixed(5)}&fov=${fov}&width=640&height=360&format=jpg`;
    if (!candidates.some((c) => c.url === dssUrl)) {
      candidates.push({ url: dssUrl, title: `${object.name} — DSS2 Optical Sky Survey` });
    }
  }

  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const [showStarChart, setShowStarChart] = useState(false);
  const [preferShader, setPreferShader] = useState(false);
  const [fovPreset, setFovPreset] = useState<OpticsPresetId>('binoc');
  const [focalMm, setFocalMm] = useState(200);
  const [sensorId, setSensorId] = useState<SensorSpec['id']>('apsc');
  const [mosaic2x2, setMosaic2x2] = useState(false);
  const [surveyBand, setSurveyBand] = useState<SurveyBandId>('auto');
  const [surveyFov, setSurveyFov] = useState<number>(0.25);

  useEffect(() => {
    setFailedUrls([]);
    setShowStarChart(false);
    setPreferShader(false);
    setSurveyBand('auto');
    setSurveyFov(object.category === 'constellation' ? 1.5 : 0.25);
  }, [object.id, object.category]);

  const customSurveyUrl =
    surveyBand !== 'auto' &&
    object.raDeg !== undefined &&
    object.decDeg !== undefined
      ? (() => {
          const band = SURVEY_BANDS.find((b) => b.id === surveyBand);
          if (!band?.hips) return null;
          return `https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=${encodeURIComponent(band.hips)}&ra=${object.raDeg.toFixed(5)}&dec=${object.decDeg.toFixed(5)}&fov=${surveyFov}&width=640&height=360&format=jpg`;
        })()
      : null;

  const active =
    customSurveyUrl && !failedUrls.includes(customSurveyUrl)
      ? {
          url: customSurveyUrl,
          title: `${object.name} — ${SURVEY_BANDS.find((b) => b.id === surveyBand)?.label ?? 'Survey'} (${surveyFov}° FOV)`,
        }
      : candidates.find((c) => !failedUrls.includes(c.url));
  const constellationDef =
    object.category === 'constellation'
      ? CONSTELLATION_DEFINITIONS.find((c) => c.id === object.id)
      : undefined;
  const supportsSensorCalc =
    Boolean(constellationDef) || object.category === 'galaxy' || object.category === 'deep_sky';

  const sensor = SENSOR_PRESETS.find((s) => s.id === sensorId) ?? SENSOR_PRESETS[1] ?? SENSOR_PRESETS[0];
  const safeFocal = Math.max(14, Math.min(5000, focalMm || 200));
  const customWdeg = sensor ? (2 * Math.atan(sensor.widthMm / (2 * safeFocal)) * 180) / Math.PI : 6.7;
  const customHdeg = sensor ? (2 * Math.atan(sensor.heightMm / (2 * safeFocal)) * 180) / Math.PI : 4.5;

  return (
    <div className="telemetry-panel relative overflow-hidden bg-black" data-testid="object-visual-preview">
      <div className="relative">
        {constellationDef && (showStarChart || !active) ? (
          <ConstellationStarChart
            constellation={constellationDef}
            fovPreset={fovPreset}
            customWdeg={customWdeg}
            customHdeg={customHdeg}
            mosaic2x2={mosaic2x2}
          />
        ) : active && !preferShader ? (
          <img
            src={active.url}
            alt={active.title}
            referrerPolicy="no-referrer"
            onError={() => setFailedUrls((prev) => [...prev, active.url])}
            className="h-44 w-full bg-black object-cover"
          />
        ) : object.category === 'spacecraft' ||
          object.category === 'satellite' ||
          object.category === 'asteroid' ||
          object.category === 'comet' ? (
          <ProceduralSpaceVisual object={object} />
        ) : (
          <SpaceEngineShaderPreview object={object} />
        )}

        {supportsSensorCalc && !constellationDef && fovPreset === 'custom' && (
          <div
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
            data-testid="photo-sensor-reticle"
          >
            <div
              className={`grid ${mosaic2x2 ? 'grid-cols-2 gap-0.5' : 'grid-cols-1'} border border-cyan-400/75 bg-cyan-500/10 p-0.5`}
              style={{ width: mosaic2x2 ? '112px' : '74px', height: mosaic2x2 ? '78px' : '50px' }}
            >
              {Array.from({ length: mosaic2x2 ? 4 : 1 }).map((_, idx) => (
                <div key={idx} className="border border-emerald-400/70" />
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 bg-[#050608] px-2.5 py-1.5 font-mono text-[10px]">
        <span className="truncate text-slate-300">
          {constellationDef && (showStarChart || !active)
            ? `${constellationDef.name.toUpperCase()} // STICK PATTERN & BRIGHT STARS`
            : active
              ? active.title
              : isLoadingMedia
                ? 'QUERYING NASA ARCHIVE...'
                : `${object.name.toUpperCase()} // INSTRUMENT PREVIEW`}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {constellationDef && active && (
            <button
              type="button"
              onClick={() => setShowStarChart((v) => !v)}
              className="border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[9px] text-amber-300 hover:bg-amber-500/20"
            >
              {showStarChart ? 'PHOTO' : 'STAR MAP'}
            </button>
          )}
          {mediaItems.length > 1 && onOpenGallery && (
            <button
              type="button"
              onClick={onOpenGallery}
              className="border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-[9px] text-cyan-300 hover:bg-cyan-500/20"
            >
              GALLERY ({mediaItems.length})
            </button>
          )}
          {!constellationDef &&
            active &&
            object.category !== 'spacecraft' &&
            object.category !== 'satellite' &&
            object.category !== 'asteroid' &&
            object.category !== 'comet' && (
              <button
                type="button"
                data-testid="visual-render-mode-toggle"
                onClick={() => setPreferShader((v) => !v)}
                className={`border px-1.5 py-0.5 text-[9px] transition ${
                  preferShader
                    ? 'border-fuchsia-400/60 bg-fuchsia-500/20 text-fuchsia-200'
                    : 'border-slate-700 bg-black text-slate-300 hover:text-white'
                }`}
              >
                {preferShader ? 'NASA PHOTO' : '3D SHADER'}
              </button>
            )}
          <span className="border border-slate-700 bg-black px-1.5 py-0.5 text-[9px] uppercase text-cyan-300">
            {active && !preferShader
              ? active.url.includes('alasky.cds.unistra.fr')
                ? 'SKY SURVEY'
                : active.url.includes('wikimedia.org')
                  ? 'ARCHIVE PHOTO'
                  : 'NASA IMAGE'
              : object.category === 'spacecraft' ||
                  object.category === 'satellite' ||
                  object.category === 'asteroid' ||
                  object.category === 'comet'
                ? 'SIM'
                : 'GLSL SHADER'}
          </span>
        </div>
      </div>

      {/* Real Hardware, Orbital & Physical Telemetry Metadata Strip */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-800/70 bg-[#03050a] px-2.5 py-1.5 font-mono text-[9px] text-slate-400">
        {object.agency && (
          <span>
            AGENCY: <strong className="text-cyan-300">{object.agency}</strong>
          </span>
        )}
        {object.launchDateIso && (
          <span>
            LAUNCH: <strong className="text-slate-200">{object.launchDateIso}</strong>
          </span>
        )}
        {typeof object.massKg === 'number' && object.massKg > 0 && (
          <span>
            MASS:{' '}
            <strong className="text-slate-200">
              {object.massKg >= 1e9
                ? `${object.massKg.toExponential(2)} kg`
                : `${object.massKg.toLocaleString()} kg`}
            </strong>
          </span>
        )}
        {typeof object.radiusKm === 'number' && object.radiusKm > 0 && (
          <span>
            RADIUS: <strong className="text-slate-200">{object.radiusKm.toLocaleString()} km</strong>
          </span>
        )}
        {typeof object.metrics.instruments === 'string' && (
          <span className="truncate">
            INSTRUMENTS: <strong className="text-amber-200">{object.metrics.instruments}</strong>
          </span>
        )}
        {typeof object.metrics.payloads === 'string' && (
          <span className="truncate">
            PAYLOADS: <strong className="text-amber-200">{object.metrics.payloads}</strong>
          </span>
        )}
      </div>

      {supportsSensorCalc && object.raDeg !== undefined && object.decDeg !== undefined && (
        <div
          className="space-y-1 border-t border-slate-800/70 bg-[#04060b] px-2.5 py-1.5 font-mono text-[9px]"
          data-testid="multiband-hips-controls"
        >
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-slate-500 uppercase">Band:</span>
            {SURVEY_BANDS.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  setSurveyBand(b.id);
                  if (constellationDef && b.id !== 'auto') setShowStarChart(false);
                }}
                className={`border px-1.5 py-0.5 transition ${
                  surveyBand === b.id
                    ? 'border-cyan-500/50 bg-cyan-500/20 text-cyan-200'
                    : 'border-slate-800 bg-black text-slate-400 hover:text-white'
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>
          {surveyBand !== 'auto' && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-slate-500 uppercase">Survey FOV:</span>
              {SURVEY_FOV_OPTIONS.map((fov) => (
                <button
                  key={fov}
                  type="button"
                  onClick={() => setSurveyFov(fov)}
                  className={`border px-1.5 py-0.5 transition ${
                    surveyFov === fov
                      ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                      : 'border-slate-800 bg-black text-slate-400 hover:text-white'
                  }`}
                >
                  {fov}°
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {supportsSensorCalc && (constellationDef ? showStarChart || !active : true) && (
        <div
          className="space-y-1.5 border-t border-slate-800/70 bg-[#04060b] px-2.5 py-1.5 font-mono text-[9px]"
          data-testid="fov-selector-strip"
        >
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-slate-500 uppercase">Optics FOV:</span>
            {OPTICS_PRESETS.filter((p) => constellationDef || p.id === 'none' || p.id === 'custom').map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setFovPreset(p.id)}
                className={`border px-1.5 py-0.5 transition ${
                  fovPreset === p.id
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-800 bg-black text-slate-400 hover:text-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {fovPreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[9px]" data-testid="sensor-framing-controls">
              <label className="flex items-center gap-1 text-slate-400">
                <span>Focal:</span>
                <input
                  type="number"
                  min={14}
                  max={5000}
                  value={focalMm}
                  onChange={(e) => setFocalMm(Number(e.target.value) || 200)}
                  aria-label="Focal length mm"
                  className="w-14 border border-slate-700 bg-black px-1 py-0.5 text-cyan-300 outline-none"
                />
                <span>mm</span>
              </label>
              <select
                aria-label="Sensor size"
                value={sensorId}
                onChange={(e) => setSensorId(e.target.value as SensorSpec['id'])}
                className="border border-slate-700 bg-black px-1 py-0.5 text-slate-200 outline-none"
              >
                {SENSOR_PRESETS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setMosaic2x2((v) => !v)}
                className={`border px-1.5 py-0.5 ${
                  mosaic2x2
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                    : 'border-slate-800 bg-black text-slate-400'
                }`}
              >
                2×2 MOSAIC
              </button>
              <span className="text-emerald-300 tabular-nums">
                {customWdeg.toFixed(1)}°×{customHdeg.toFixed(1)}°
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
