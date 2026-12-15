import { z } from 'zod';
import { J2000_JD, type KeplerianElements } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const SbdbResponseSchema = z.object({
  orbit: z
    .object({
      epoch: z.string().optional(),
      elements: z
        .array(
          z.object({
            name: z.string(),
            value: z.string().nullable().optional(),
          }),
        )
        .default([]),
    })
    .optional(),
});

export interface SbdbCacheHooks {
  get: (key: string) => KeplerianElements | null;
  set: (key: string, elements: KeplerianElements, ttlMs: number) => void;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60_000;

export async function fetchSbdbKeplerElements(
  designation: string,
  timeoutMs: number,
  fetchImpl?: typeof fetch,
  cache?: SbdbCacheHooks,
): Promise<KeplerianElements | null> {
  const cleanDes = designation.replace(/[()]/g, '').trim();
  if (!cleanDes) return null;

  const cacheKey = `sbdb:${cleanDes.toLowerCase()}`;
  const cached = cache?.get(cacheKey);
  if (cached) return cached;

  const url = `https://ssd-api.jpl.nasa.gov/sbdb.api?sstr=${encodeURIComponent(cleanDes)}`;
  try {
    const res = await fetchWithTimeoutAndRetry(url, {
      timeoutMs: Math.min(timeoutMs, 3500),
      maxRetries: 0,
      fetchImpl,
    });
    if (!res.ok) return null;

    const parsed = SbdbResponseSchema.safeParse(await res.json());
    if (!parsed.success || !parsed.data.orbit) return null;

    const byName = new Map<string, number>();
    for (const el of parsed.data.orbit.elements) {
      if (!el.value) continue;
      const num = Number.parseFloat(el.value);
      if (Number.isFinite(num)) byName.set(el.name, num);
    }

    const a = byName.get('a');
    const e = byName.get('e');
    const i = byName.get('i') ?? 0;
    const om = byName.get('om') ?? 0;
    const w = byName.get('w') ?? 0;
    const ma = byName.get('ma') ?? 0;
    const per = byName.get('per');
    const epochJd = parsed.data.orbit.epoch
      ? Number.parseFloat(parsed.data.orbit.epoch) || J2000_JD
      : J2000_JD;

    if (!a || a <= 0 || e === undefined || e < 0 || e >= 0.9999 || !per || per <= 0) {
      return null;
    }

    const kepler: KeplerianElements = {
      semiMajorAxisAu: Number(a.toFixed(5)),
      eccentricity: Number(e.toFixed(5)),
      inclinationDeg: Number(i.toFixed(3)),
      ascendingNodeDeg: Number(om.toFixed(3)),
      argPeriapsisDeg: Number(w.toFixed(3)),
      meanAnomalyDeg: Number(ma.toFixed(3)),
      epochJd,
      orbitalPeriodDays: Number(per.toFixed(2)),
    };

    cache?.set(cacheKey, kepler, SEVEN_DAYS_MS);
    return kepler;
  } catch {
    return null;
  }
}
