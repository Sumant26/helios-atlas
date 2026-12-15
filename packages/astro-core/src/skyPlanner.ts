import * as Astronomy from 'astronomy-engine';
import type { SpaceObject, UniverseScale } from './schemas.js';
import { azimuthToCompass } from './skyPass.js';

export interface SkyPlannerMatch {
  id: string;
  name: string;
  category: string;
  scale: UniverseScale;
  altitudeDeg: number;
  azimuthDeg: number;
  compassDir: string;
  magnitude?: number;
  reason: string;
}

const COMPASS_TARGET_AZ: Record<string, number> = {
  north: 0,
  n: 0,
  northeast: 45,
  ne: 45,
  east: 90,
  eastern: 90,
  e: 90,
  southeast: 135,
  se: 135,
  south: 180,
  southern: 180,
  s: 180,
  southwest: 225,
  sw: 225,
  west: 270,
  western: 270,
  w: 270,
  northwest: 315,
  nw: 315,
};

const SOLAR_BODIES: Record<string, Astronomy.Body> = {
  moon: Astronomy.Body.Moon,
  'planet-mercury': Astronomy.Body.Mercury,
  'planet-venus': Astronomy.Body.Venus,
  'planet-mars': Astronomy.Body.Mars,
  'planet-jupiter': Astronomy.Body.Jupiter,
  'planet-saturn': Astronomy.Body.Saturn,
};

function shortestAzDeltaDeg(a: number, b: number): number {
  const diff = Math.abs(((a - b + 540) % 360) - 180);
  return diff;
}

function resolveTargetTimeMs(queryLower: string, lonDeg: number, nowMs: number): {
  timestampMs: number;
  timeDesc: string;
} {
  // Check explicit local hours like "10 pm", "22:00", "midnight", "3 am"
  if (queryLower.includes('midnight')) {
    const d0 = new Date(nowMs);
    const utcMid = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate() + 1, 0, 0, 0);
    return { timestampMs: utcMid - (lonDeg / 15) * 3_600_000, timeDesc: 'Local Midnight' };
  }
  const pmMatch = queryLower.match(/\b(\d{1,2})\s*(?::00)?\s*(pm|am)\b/);
  if (pmMatch && pmMatch[1] && pmMatch[2]) {
    let hr = Number.parseInt(pmMatch[1], 10) % 12;
    if (pmMatch[2] === 'pm') hr += 12;
    const d0 = new Date(nowMs);
    const utcDay = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate(), 0, 0, 0);
    return {
      timestampMs: utcDay + (hr - lonDeg / 15) * 3_600_000,
      timeDesc: `${hr}:00 Local`,
    };
  }
  const h24Match = queryLower.match(/\b([01]?\d|2[0-3]):(\d{2})\b/);
  if (h24Match && h24Match[1] && h24Match[2]) {
    const hr = Number.parseInt(h24Match[1], 10) + Number.parseInt(h24Match[2], 10) / 60;
    const d0 = new Date(nowMs);
    const utcDay = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate(), 0, 0, 0);
    return {
      timestampMs: utcDay + (hr - lonDeg / 15) * 3_600_000,
      timeDesc: `${h24Match[1]}:${h24Match[2]} Local`,
    };
  }
  return { timestampMs: nowMs, timeDesc: 'Right Now' };
}

/**
 * Deterministic natural-language sky target planner over the catalog + observer horizon.
 * Supports queries like "best targets > 35° east after 10 PM" or "bright galaxies overhead".
 */
export function queryTonightSkyPlanner(
  query: string,
  objects: SpaceObject[],
  latDeg: number,
  lonDeg: number,
  nowMs = Date.now(),
): { timeDesc: string; matches: SkyPlannerMatch[] } {
  const q = query.trim().toLowerCase();
  const { timestampMs, timeDesc } = resolveTargetTimeMs(q, lonDeg, nowMs);
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  const date = new Date(timestampMs);

  // Parse minimum elevation constraint
  let minAltDeg = 15;
  const altMatch = q.match(/(?:>|>=|above|over)\s*(\d{1,2})\s*(?:°|deg)?/);
  if (altMatch && altMatch[1]) {
    minAltDeg = Math.max(0, Math.min(85, Number.parseInt(altMatch[1], 10)));
  } else if (q.includes('overhead') || q.includes('zenith')) {
    minAltDeg = 45;
  }

  // Parse compass azimuth constraint
  let targetAzDeg: number | null = null;
  for (const [token, az] of Object.entries(COMPASS_TARGET_AZ)) {
    if (new RegExp(`\\b${token}\\b`).test(q)) {
      targetAzDeg = az;
      break;
    }
  }

  // Parse optional category filter
  const wantGalaxies = q.includes('galax');
  const wantNebulae = q.includes('nebula') || q.includes('deep');
  const wantConstellations = q.includes('constellation');
  const wantPlanets = q.includes('planet');
  const wantStars = q.includes('star');
  const hasCatFilter = wantGalaxies || wantNebulae || wantConstellations || wantPlanets || wantStars;

  const matches: SkyPlannerMatch[] = [];

  for (const obj of objects) {
    const solarBody = SOLAR_BODIES[obj.id];
    const hasEquatorial = obj.raDeg !== undefined && obj.decDeg !== undefined;
    if (!solarBody && !hasEquatorial) continue;

    if (hasCatFilter) {
      const cat = obj.category;
      const ok =
        (wantGalaxies && cat === 'galaxy') ||
        (wantNebulae && (cat === 'deep_sky' || cat === 'galaxy' || cat === 'constellation')) ||
        (wantConstellations && cat === 'constellation') ||
        (wantPlanets && cat === 'planet') ||
        (wantStars && cat === 'star');
      if (!ok) continue;
    }

    let raHours = (obj.raDeg ?? 0) / 15;
    let decDeg = obj.decDeg ?? 0;
    let mag = obj.magnitude;
    if (solarBody) {
      const equ = Astronomy.Equator(solarBody, date, observer, true, true);
      raHours = equ.ra;
      decDeg = equ.dec;
      mag = Number(Astronomy.Illumination(solarBody, date).mag.toFixed(2));
    }

    const hor = Astronomy.Horizon(date, observer, raHours, decDeg, 'normal');
    if (hor.altitude < minAltDeg) continue;

    if (targetAzDeg !== null && shortestAzDeltaDeg(hor.azimuth, targetAzDeg) > 65) {
      continue;
    }

    const compassDir = azimuthToCompass(hor.azimuth);
    const parts = [`${hor.altitude.toFixed(1)}° alt ${compassDir} at ${timeDesc}`];
    if (mag !== undefined) parts.push(`${mag} mag`);

    matches.push({
      id: obj.id,
      name: obj.name,
      category: obj.category,
      scale: obj.scale,
      altitudeDeg: Number(hor.altitude.toFixed(1)),
      azimuthDeg: Number(hor.azimuth.toFixed(1)),
      compassDir,
      magnitude: mag,
      reason: parts.join(' • '),
    });
  }

  matches.sort((a, b) => {
    const magScoreA = a.magnitude !== undefined ? -a.magnitude : -4;
    const magScoreB = b.magnitude !== undefined ? -b.magnitude : -4;
    return b.altitudeDeg * 0.6 + magScoreB * 4 - (a.altitudeDeg * 0.6 + magScoreA * 4);
  });

  return { timeDesc, matches: matches.slice(0, 12) };
}
