import { z } from 'zod';
import { equatorialToCartesian, J2000_JD, type SpaceObject } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const ExoplanetRowSchema = z.object({
  pl_name: z.string(),
  hostname: z.string(),
  pl_orbper: z.number().nullable().optional(),
  pl_orbsmax: z.number().nullable().optional(),
  pl_orbeccen: z.number().nullable().optional(),
  pl_rade: z.number().nullable().optional(),
  pl_bmasse: z.number().nullable().optional(),
  pl_eqt: z.number().nullable().optional(),
  ra: z.number().nullable().optional(),
  dec: z.number().nullable().optional(),
  sy_dist: z.number().nullable().optional(),
});

const ExoplanetResponseSchema = z.array(ExoplanetRowSchema);

export async function fetchExoplanets(
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<SpaceObject[]> {
  const query =
    'select top 60 pl_name,hostname,pl_orbper,pl_orbsmax,pl_orbeccen,pl_rade,pl_bmasse,pl_eqt,ra,dec,sy_dist ' +
    'from pscomppars where sy_dist is not null and pl_orbsmax is not null and pl_orbper is not null ' +
    'order by sy_dist asc';

  const url = `https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=${encodeURIComponent(query)}&format=json`;
  const res = await fetchWithTimeoutAndRetry(url, { timeoutMs, fetchImpl });
  if (!res.ok) {
    throw new Error(`NASA Exoplanet Archive HTTP ${res.status}`);
  }

  const rows = ExoplanetResponseSchema.parse(await res.json());
  const nowIso = new Date().toISOString();
  const objects: SpaceObject[] = [];

  for (const row of rows) {
    if (
      row.ra === null ||
      row.ra === undefined ||
      row.dec === null ||
      row.dec === undefined ||
      row.sy_dist === null ||
      row.sy_dist === undefined ||
      !row.pl_orbsmax ||
      !row.pl_orbper
    ) {
      continue;
    }

    const slug = row.pl_name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const pos = equatorialToCartesian(row.ra, row.dec, row.sy_dist);
    const ecc =
      row.pl_orbeccen !== null && row.pl_orbeccen !== undefined
        ? Math.min(0.95, Math.max(0, row.pl_orbeccen))
        : 0.03;

    objects.push({
      id: `exo-${slug}`,
      name: row.pl_name,
      designation: `Host: ${row.hostname}`,
      category: 'exoplanet',
      scale: 'interstellar',
      epistemicClass: 'propagated_orbit',
      source: 'NASA Exoplanet Archive (pscomppars)',
      sourceUrl: 'https://exoplanetarchive.ipac.caltech.edu/',
      summary: `Confirmed exoplanet orbiting ${row.hostname} at ${(row.sy_dist * 3.26156).toFixed(1)} light-years from Earth.`,
      colorHex: '#34d399',
      distancePc: row.sy_dist,
      raDeg: row.ra,
      decDeg: row.dec,
      position: { ...pos, unit: 'pc' },
      kepler: {
        semiMajorAxisAu: row.pl_orbsmax,
        eccentricity: ecc,
        inclinationDeg: 15,
        ascendingNodeDeg: row.ra % 360,
        argPeriapsisDeg: 45,
        meanAnomalyDeg: (row.ra * 3) % 360,
        epochJd: J2000_JD,
        orbitalPeriodDays: row.pl_orbper,
      },
      metrics: {
        distanceLy: Number((row.sy_dist * 3.26156).toFixed(2)),
        orbitalPeriodDays: Number(row.pl_orbper.toFixed(2)),
        radiusEarth: row.pl_rade ?? 'N/A',
        equilibriumTempK: row.pl_eqt ?? 'N/A',
      },
      updatedAtIso: nowIso,
    });
  }

  return objects;
}
