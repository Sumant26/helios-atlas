import {
  SpaceObjectSchema,
  equatorialToCartesian,
  type ObjectCategory,
  type SpaceObject,
  type UniverseScale,
} from '@helios/astro-core';
import { z } from 'zod';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const SimbadTapSchema = z.object({
  data: z.array(z.array(z.unknown())),
  metadata: z.array(z.object({ name: z.string() })).optional(),
});

function sanitizeSimbadTerm(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9 _+-]/g, '').trim().slice(0, 64);
}

function slugifySimbadId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}

function classifySimbadType(otype: string): {
  category: ObjectCategory;
  scale: UniverseScale;
  colorHex: string;
} {
  const code = otype.trim().toUpperCase();
  if (
    code === 'G' ||
    code === 'GIG' ||
    code === 'GIC' ||
    code === 'BIC' ||
    code === 'QSO' ||
    code === 'AGN' ||
    code === 'SY1' ||
    code === 'SY2' ||
    code === 'LIN' ||
    code === 'SBG' ||
    code === 'GRG' ||
    code === 'CLG' ||
    code === 'PCG' ||
    code.includes('GAL') ||
    code.includes('QSO')
  ) {
    return { category: 'galaxy', scale: 'extragalactic', colorHex: '#c084fc' };
  }
  if (
    code.includes('NEB') ||
    code === 'PN' ||
    code === 'SNR' ||
    code === 'HII' ||
    code === 'OPC' ||
    code === 'GLC' ||
    code === 'CL*' ||
    code === 'MOC' ||
    code === 'BH'
  ) {
    return { category: 'deep_sky', scale: 'interstellar', colorHex: '#f472b6' };
  }
  return { category: 'star', scale: 'interstellar', colorHex: '#93c5fd' };
}

/**
 * Queries CDS SIMBAD TAP service by object identifier (e.g. "NGC 1365", "Abell 2744",
 * "M 87", "Betelgeuse") to dynamically import galaxies, clusters, stars & nebulae.
 */
export async function searchSimbadObjects(
  query: string,
  timeoutMs = 7000,
  fetchImpl?: typeof fetch,
): Promise<SpaceObject[]> {
  const term = sanitizeSimbadTerm(query);
  if (term.length < 2) return [];

  const upper = term.toUpperCase();
  const adql = `SELECT TOP 12 b.main_id, b.otype_txt, b.ra, b.dec, b.rvz_redshift, b.plx_value, b.sp_type FROM basic AS b JOIN ident AS i ON i.oidref = b.oid WHERE UPPER(i.id) LIKE '%${upper}%' AND b.ra IS NOT NULL AND b.dec IS NOT NULL`;
  const url = `https://simbad.cds.unistra.fr/simbad/sim-tap/sync?request=doQuery&lang=adql&format=json&query=${encodeURIComponent(adql)}`;

  try {
    const res = await fetchWithTimeoutAndRetry(url, {
      timeoutMs,
      maxRetries: 0,
      fetchImpl,
    });
    if (!res.ok) return [];
    const parsed = SimbadTapSchema.safeParse(await res.json());
    if (!parsed.success) return [];

    const seenMain = new Set<string>();
    const results: SpaceObject[] = [];
    const nowIso = new Date().toISOString();

    for (const row of parsed.data.data) {
      const mainId = typeof row[0] === 'string' ? row[0].replace(/\s+/g, ' ').trim() : '';
      if (!mainId || seenMain.has(mainId)) continue;
      seenMain.add(mainId);

      const otype = typeof row[1] === 'string' ? row[1] : '*';
      const raDeg = typeof row[2] === 'number' ? row[2] : null;
      const decDeg = typeof row[3] === 'number' ? row[3] : null;
      if (raDeg === null || decDeg === null) continue;

      const redshiftZ = typeof row[4] === 'number' ? row[4] : null;
      const plxMas = typeof row[5] === 'number' ? row[5] : null;
      const spType = typeof row[6] === 'string' && row[6].trim() ? row[6].trim() : null;

      const { category, scale, colorHex } = classifySimbadType(otype);

      let distancePc = scale === 'extragalactic' ? 25_000_000 : 250;
      if (plxMas !== null && plxMas > 0.05) {
        distancePc = Math.round(1000 / plxMas);
      } else if (redshiftZ !== null && redshiftZ > 0.0004) {
        // Luminosity distance approx D ≈ (z * c / H0) Mpc
        const mpc = (redshiftZ * 299_792.458) / 70;
        distancePc = Math.round(mpc * 1_000_000);
      }

      const position =
        scale === 'extragalactic'
          ? {
              ...equatorialToCartesian(raDeg, decDeg, Math.max(0.05, distancePc / 1_000_000)),
              unit: 'mpc' as const,
            }
          : { ...equatorialToCartesian(raDeg, decDeg, Math.max(1, distancePc)), unit: 'pc' as const };

      const obj = SpaceObjectSchema.parse({
        id: `simbad-${slugifySimbadId(mainId)}`,
        name: mainId,
        designation: `SIMBAD ${otype}`,
        category,
        scale,
        epistemicClass: 'archive_catalog',
        source: 'CDS SIMBAD TAP (Live Archive)',
        sourceUrl: `https://simbad.cds.unistra.fr/simbad/sim-id?Ident=${encodeURIComponent(mainId)}`,
        summary: `Astronomical catalog entry imported live from CDS SIMBAD (${otype})${redshiftZ !== null ? ` at redshift z=${redshiftZ.toFixed(4)}` : ''}${spType ? `, spectral class ${spType}` : ''}.`,
        colorHex,
        distancePc,
        raDeg,
        decDeg,
        position,
        metrics: {
          simbadType: otype,
          ...(redshiftZ !== null ? { redshift: Number(redshiftZ.toFixed(5)) } : {}),
          ...(plxMas !== null ? { parallaxMas: Number(plxMas.toFixed(3)) } : {}),
          ...(spType ? { spectralType: spType } : {}),
        },
        updatedAtIso: nowIso,
      });
      results.push(obj);
    }

    return results;
  } catch {
    return [];
  }
}
