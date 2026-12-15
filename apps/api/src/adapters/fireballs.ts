import { z } from 'zod';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

export interface FireballEvent {
  id: string;
  dateUtc: string;
  latDeg: number;
  lonDeg: number;
  altKm?: number;
  velocityKmS?: number;
  impactEnergyKt: number;
  source: string;
}

const CneosFireballResponseSchema = z.object({
  fields: z.array(z.string()),
  data: z.array(z.array(z.union([z.string(), z.null()]))),
});

export const BASELINE_FIREBALLS: FireballEvent[] = [
  {
    id: 'fb-2024-05-18-iberia',
    dateUtc: '2024-05-18 22:46:50',
    latDeg: 40.9,
    lonDeg: -7.1,
    altKm: 54.0,
    velocityKmS: 44.8,
    impactEnergyKt: 0.42,
    source: 'NASA JPL CNEOS (Curated Historic Archive)',
  },
  {
    id: 'fb-2018-12-18-bering',
    dateUtc: '2018-12-18 23:48:20',
    latDeg: 56.9,
    lonDeg: 172.4,
    altKm: 25.6,
    velocityKmS: 32.0,
    impactEnergyKt: 173.0,
    source: 'NASA JPL CNEOS (Curated Historic Archive)',
  },
  {
    id: 'fb-2013-02-15-chelyabinsk',
    dateUtc: '2013-02-15 03:20:33',
    latDeg: 54.8,
    lonDeg: 61.1,
    altKm: 23.3,
    velocityKmS: 18.6,
    impactEnergyKt: 440.0,
    source: 'NASA JPL CNEOS (Curated Historic Archive)',
  },
  {
    id: 'fb-2023-02-13-normandy',
    dateUtc: '2023-02-13 02:59:21',
    latDeg: 49.8,
    lonDeg: 0.4,
    altKm: 28.0,
    velocityKmS: 14.0,
    impactEnergyKt: 0.08,
    source: 'NASA JPL CNEOS (Curated Historic Archive)',
  },
];

function parseSignedCoord(val: string | null | undefined, dir: string | null | undefined): number | null {
  if (!val || !dir) return null;
  const num = Number.parseFloat(val);
  if (!Number.isFinite(num)) return null;
  const d = dir.trim().toUpperCase();
  return d === 'S' || d === 'W' ? -num : num;
}

/**
 * Queries NASA/JPL CNEOS Fireball & Bolide API for recent atmospheric meteoroid detections.
 */
export async function fetchCneosFireballs(
  timeoutMs = 5000,
  fetchImpl?: typeof fetch,
  allowUpstream = true,
): Promise<FireballEvent[]> {
  if (!allowUpstream) {
    return BASELINE_FIREBALLS;
  }
  const url = 'https://ssd-api.jpl.nasa.gov/fireball.api?limit=20&req-loc=true';
  try {
    const res = await fetchWithTimeoutAndRetry(url, { timeoutMs, maxRetries: 0, fetchImpl });
    if (!res.ok) return BASELINE_FIREBALLS;
    const parsed = CneosFireballResponseSchema.safeParse(await res.json());
    if (!parsed.success) return BASELINE_FIREBALLS;

    const { fields, data } = parsed.data;
    const idx = {
      date: fields.indexOf('date'),
      lat: fields.indexOf('lat'),
      latDir: fields.indexOf('lat-dir'),
      lon: fields.indexOf('lon'),
      lonDir: fields.indexOf('lon-dir'),
      alt: fields.indexOf('alt'),
      vel: fields.indexOf('vel'),
      energy: fields.indexOf('impact-e'),
    };

    const items: FireballEvent[] = [];
    for (const row of data) {
      const dateUtc = idx.date >= 0 ? (row[idx.date] ?? '') : '';
      const latDeg = idx.lat >= 0 && idx.latDir >= 0 ? parseSignedCoord(row[idx.lat], row[idx.latDir]) : null;
      const lonDeg = idx.lon >= 0 && idx.lonDir >= 0 ? parseSignedCoord(row[idx.lon], row[idx.lonDir]) : null;
      if (!dateUtc || latDeg === null || lonDeg === null) continue;

      const altKm = idx.alt >= 0 && row[idx.alt] ? Number.parseFloat(row[idx.alt] as string) : undefined;
      const velocityKmS = idx.vel >= 0 && row[idx.vel] ? Number.parseFloat(row[idx.vel] as string) : undefined;
      const impactKt = idx.energy >= 0 && row[idx.energy] ? Number.parseFloat(row[idx.energy] as string) : 0.05;

      items.push({
        id: `cneos-fb-${dateUtc.replace(/[^0-9]/g, '').slice(0, 14)}`,
        dateUtc,
        latDeg: Number(latDeg.toFixed(2)),
        lonDeg: Number(lonDeg.toFixed(2)),
        altKm: Number.isFinite(altKm) ? altKm : undefined,
        velocityKmS: Number.isFinite(velocityKmS) ? velocityKmS : undefined,
        impactEnergyKt: Number.isFinite(impactKt) ? impactKt : 0.05,
        source: 'NASA JPL CNEOS Fireball API',
      });
    }

    return items.length > 0 ? items : BASELINE_FIREBALLS;
  } catch {
    return BASELINE_FIREBALLS;
  }
}
