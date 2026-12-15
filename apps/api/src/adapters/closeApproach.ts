import { z } from 'zod';
import { AU_IN_KM, LUNAR_DISTANCE_KM, type CloseApproachEvent } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const CadResponseSchema = z.object({
  fields: z.array(z.string()),
  data: z.array(z.array(z.union([z.string(), z.number(), z.null()]))).default([]),
});

export async function fetchJplCloseApproaches(
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<CloseApproachEvent[]> {
  const url =
    'https://ssd-api.jpl.nasa.gov/cad.api?dist-max=20LD&date-min=now&date-max=%2B60&sort=dist&limit=25';
  const res = await fetchWithTimeoutAndRetry(url, { timeoutMs, fetchImpl });
  if (!res.ok) {
    throw new Error(`JPL CAD HTTP ${res.status}`);
  }

  const raw = CadResponseSchema.parse(await res.json());
  const idx = new Map<string, number>();
  raw.fields.forEach((f, i) => idx.set(f, i));

  const events: CloseApproachEvent[] = [];
  for (const row of raw.data) {
    const des = String(row[idx.get('des') ?? 0] ?? 'Unknown');
    const cd = String(row[idx.get('cd') ?? 3] ?? new Date().toISOString());
    const distAu = Number(row[idx.get('dist') ?? 4]);
    const vRel = Number(row[idx.get('v_rel') ?? 7]);
    const hMag = Number(row[idx.get('h') ?? 10]);

    if (!Number.isFinite(distAu)) continue;
    const distKm = distAu * AU_IN_KM;
    const distLd = distKm / LUNAR_DISTANCE_KM;
    const estDiamKm = Number.isFinite(hMag) ? Math.pow(10, 3.1236 - 0.2 * hMag) * 0.13 : undefined;
    const slug = des.toLowerCase().replace(/[^a-z0-9]+/g, '-');

    events.push({
      id: `cad-${slug}-${cd.slice(0, 10)}`,
      objectId: `neo-${slug}`,
      designation: des,
      name: des,
      approachIso: cd.includes('T') ? cd : cd.replace(' ', 'T') + ':00Z',
      missDistanceLd: Number(distLd.toFixed(2)),
      missDistanceKm: Math.round(distKm),
      relativeVelocityKmS: Number.isFinite(vRel) ? Number(vRel.toFixed(2)) : 0,
      estimatedDiameterKm: estDiamKm ? Number(estDiamKm.toFixed(3)) : undefined,
      hazardous: distLd < 19.5 && (estDiamKm ?? 0) >= 0.14,
      source: 'NASA JPL CNEOS CAD API',
    });
  }

  return events;
}
