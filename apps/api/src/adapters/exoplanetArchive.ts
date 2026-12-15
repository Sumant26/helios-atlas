import {
  J2000_JD,
  SpaceObjectSchema,
  equatorialToCartesian,
  type SpaceObject,
} from '@helios/astro-core';
import { z } from 'zod';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const ExoRowSchema = z.object({
  pl_name: z.string(),
  hostname: z.string(),
  sy_dist: z.number().nullable().optional(),
  ra: z.number().nullable().optional(),
  dec: z.number().nullable().optional(),
  pl_orbper: z.number().nullable().optional(),
  pl_orbsmax: z.number().nullable().optional(),
  pl_orbeccen: z.number().nullable().optional(),
  pl_orbincl: z.number().nullable().optional(),
  pl_rade: z.number().nullable().optional(),
  pl_bmasse: z.number().nullable().optional(),
  pl_eqt: z.number().nullable().optional(),
  disc_year: z.number().nullable().optional(),
  discoverymethod: z.string().nullable().optional(),
});

function sanitizeTapTerm(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9 _.-]/g, '').trim().slice(0, 64);
}

function slugifyId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}

/**
 * Queries NASA Exoplanet Archive (TAP pscomppars table) on demand for matching
 * exoplanets or multi-planet host solar systems.
 */
export async function searchNasaExoplanetArchive(
  query: string,
  timeoutMs = 7000,
  fetchImpl?: typeof fetch,
): Promise<SpaceObject[]> {
  const term = sanitizeTapTerm(query);
  if (term.length < 2) return [];

  const upper = term.toUpperCase();
  const adql = `SELECT TOP 15 pl_name, hostname, sy_dist, ra, dec, pl_orbper, pl_orbsmax, pl_orbeccen, pl_orbincl, pl_rade, pl_bmasse, pl_eqt, disc_year, discoverymethod FROM pscomppars WHERE UPPER(pl_name) LIKE '%${upper}%' OR UPPER(hostname) LIKE '%${upper}%' ORDER BY pl_orbsmax ASC`;
  const url = `https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=${encodeURIComponent(adql)}&format=json`;

  try {
    const res = await fetchWithTimeoutAndRetry(url, {
      timeoutMs,
      maxRetries: 0,
      fetchImpl,
    });
    if (!res.ok) return [];
    const payload = (await res.json()) as unknown;
    if (!Array.isArray(payload)) return [];

    const nowIso = new Date().toISOString();
    const mapped: SpaceObject[] = [];
    for (const raw of payload) {
      const parsed = ExoRowSchema.safeParse(raw);
      if (!parsed.success) continue;
      const r = parsed.data;
      const distPc = typeof r.sy_dist === 'number' && r.sy_dist > 0 ? r.sy_dist : 100;
      const raDeg = typeof r.ra === 'number' ? r.ra : 0;
      const decDeg = typeof r.dec === 'number' ? r.dec : 0;
      const semiMajor =
        typeof r.pl_orbsmax === 'number' && r.pl_orbsmax > 0 ? r.pl_orbsmax : null;
      const periodDays =
        typeof r.pl_orbper === 'number' && r.pl_orbper > 0 ? r.pl_orbper : null;
      const ecc =
        typeof r.pl_orbeccen === 'number' && r.pl_orbeccen >= 0 && r.pl_orbeccen < 0.9999
          ? r.pl_orbeccen
          : 0.02;
      const incl =
        typeof r.pl_orbincl === 'number' && r.pl_orbincl >= -180 && r.pl_orbincl <= 180
          ? r.pl_orbincl
          : 88.5;

      const kepler =
        semiMajor && periodDays
          ? {
              semiMajorAxisAu: semiMajor,
              eccentricity: ecc,
              inclinationDeg: incl,
              ascendingNodeDeg: 0,
              argPeriapsisDeg: 0,
              meanAnomalyDeg: (mapped.length * 73) % 360,
              epochJd: J2000_JD,
              orbitalPeriodDays: periodDays,
            }
          : undefined;

      const obj = SpaceObjectSchema.parse({
        id: `tap-exo-${slugifyId(r.pl_name)}`,
        name: r.pl_name,
        designation: `Host: ${r.hostname}`,
        category: 'exoplanet',
        scale: 'interstellar',
        epistemicClass: kepler ? 'propagated_orbit' : 'archive_catalog',
        source: 'NASA Exoplanet Archive (Live TAP)',
        sourceUrl: 'https://exoplanetarchive.ipac.caltech.edu/',
        summary: `Confirmed exoplanet orbiting ${r.hostname} (~${Math.round(distPc * 3.26156).toLocaleString()} ly)${r.discoverymethod ? `, detected via ${r.discoverymethod}` : ''}${r.disc_year ? ` (${r.disc_year})` : ''}.`,
        colorHex:
          typeof r.pl_eqt === 'number' && r.pl_eqt >= 180 && r.pl_eqt <= 320
            ? '#34d399'
            : '#38bdf8',
        distancePc: distPc,
        raDeg,
        decDeg,
        position: { ...equatorialToCartesian(raDeg, decDeg, distPc), unit: 'pc' },
        ...(kepler ? { kepler } : {}),
        metrics: {
          hostname: r.hostname,
          distanceLy: Number((distPc * 3.26156).toFixed(1)),
          ...(semiMajor ? { semiMajorAxisAu: semiMajor } : {}),
          ...(periodDays ? { orbitalPeriodDays: Number(periodDays.toFixed(2)) } : {}),
          ...(typeof r.pl_rade === 'number' ? { radiusEarth: Number(r.pl_rade.toFixed(2)) } : {}),
          ...(typeof r.pl_bmasse === 'number'
            ? { massEarth: Number(r.pl_bmasse.toFixed(2)) }
            : {}),
          ...(typeof r.pl_eqt === 'number' ? { equilibriumTempK: Math.round(r.pl_eqt) } : {}),
        },
        updatedAtIso: nowIso,
      });
      mapped.push(obj);
    }
    return mapped;
  } catch {
    return [];
  }
}
