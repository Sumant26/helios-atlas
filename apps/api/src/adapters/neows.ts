import { z } from 'zod';
import { J2000_JD, type SpaceObject } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';
import { fetchSbdbKeplerElements, type SbdbCacheHooks } from './sbdb.js';

const NeoWsResponseSchema = z.object({
  near_earth_objects: z.record(
    z.string(),
    z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        is_potentially_hazardous_asteroid: z.boolean(),
        estimated_diameter: z.object({
          kilometers: z.object({
            estimated_diameter_min: z.number(),
            estimated_diameter_max: z.number(),
          }),
        }),
        close_approach_data: z
          .array(
            z.object({
              close_approach_date_full: z.string().optional(),
              close_approach_date: z.string(),
              relative_velocity: z.object({
                kilometers_per_second: z.string(),
              }),
              miss_distance: z.object({
                lunar: z.string(),
                kilometers: z.string(),
              }),
            }),
          )
          .default([]),
      }),
    ),
  ),
});

export async function fetchNeoWsAsteroids(
  apiKey: string,
  timeoutMs: number,
  fetchImpl?: typeof fetch,
  sbdbCache?: SbdbCacheHooks,
): Promise<SpaceObject[]> {
  const start = new Date().toISOString().slice(0, 10);
  const url = `https://api.nasa.gov/neo/rest/v1/feed?start_date=${start}&end_date=${start}&api_key=${encodeURIComponent(apiKey)}`;
  const res = await fetchWithTimeoutAndRetry(url, { timeoutMs, fetchImpl });
  if (!res.ok) {
    throw new Error(`NASA NeoWs HTTP ${res.status}`);
  }

  const raw = NeoWsResponseSchema.parse(await res.json());
  const nowIso = new Date().toISOString();
  const rawList = Object.values(raw.near_earth_objects).flatMap((list) => list.slice(0, 18));

  // Enrich top 6 NEOs with true JPL SBDB orbital elements concurrently (graceful fallback)
  const sbdbTargets = rawList.slice(0, 6);
  const sbdbResults = await Promise.allSettled(
    sbdbTargets.map((neo) =>
      fetchSbdbKeplerElements(neo.name, timeoutMs, fetchImpl, sbdbCache),
    ),
  );
  const sbdbById = new Map<string, NonNullable<SpaceObject['kepler']>>();
  sbdbTargets.forEach((neo, idx) => {
    const r = sbdbResults[idx];
    if (r?.status === 'fulfilled' && r.value) {
      sbdbById.set(neo.id, r.value);
    }
  });

  const objects: SpaceObject[] = [];

  for (const neo of rawList) {
    const ca = neo.close_approach_data[0];
    const missLd = ca ? Number.parseFloat(ca.miss_distance.lunar) : undefined;
    const velKmS = ca ? Number.parseFloat(ca.relative_velocity.kilometers_per_second) : undefined;
    const diamMaxKm = neo.estimated_diameter.kilometers.estimated_diameter_max;
    const diamMinKm = neo.estimated_diameter.kilometers.estimated_diameter_min;
    const avgDiamKm = (diamMinKm + diamMaxKm) / 2;

    const hashPhase =
      (neo.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 360) || 45;
    const semiMajor = 1.05 + (hashPhase % 120) / 200;
    const sbdbKepler = sbdbById.get(neo.id);

    objects.push({
      id: `neo-${neo.id}`,
      name: neo.name.replace(/[()]/g, ''),
      designation: `NEO ${neo.id}`,
      category: 'asteroid',
      scale: 'solar_system',
      epistemicClass: sbdbKepler ? 'propagated_orbit' : 'live_telemetry',
      source: sbdbKepler ? 'NASA NeoWs + JPL SBDB' : 'NASA NeoWs Close-Approach Feed',
      sourceUrl: 'https://cneos.jpl.nasa.gov/',
      summary: `Near-Earth asteroid tracked via NASA NeoWs making a close approach on ${ca?.close_approach_date ?? start}.`,
      colorHex: neo.is_potentially_hazardous_asteroid ? '#ef4444' : '#fb923c',
      radiusKm: Math.max(0.01, avgDiamKm / 2),
      hazardous: neo.is_potentially_hazardous_asteroid,
      missDistanceLd: Number.isFinite(missLd) ? Number(missLd?.toFixed(2)) : undefined,
      closeApproachIso: ca?.close_approach_date,
      kepler: sbdbKepler ?? {
        semiMajorAxisAu: Number(semiMajor.toFixed(3)),
        eccentricity: 0.18,
        inclinationDeg: 4.5,
        ascendingNodeDeg: hashPhase,
        argPeriapsisDeg: (hashPhase * 2) % 360,
        meanAnomalyDeg: hashPhase,
        epochJd: J2000_JD,
        orbitalPeriodDays: Number((Math.pow(semiMajor, 1.5) * 365.25).toFixed(1)),
      },
      metrics: {
        diameterKm: Number(avgDiamKm.toFixed(3)),
        missDistanceLd: Number.isFinite(missLd) ? Number(missLd?.toFixed(2)) : 'N/A',
        relativeSpeedKmS: Number.isFinite(velKmS) ? Number(velKmS?.toFixed(2)) : 'N/A',
        hazardous: neo.is_potentially_hazardous_asteroid,
        orbitalSource: sbdbKepler ? 'JPL SBDB' : 'NeoWs Nominal',
      },
      updatedAtIso: nowIso,
    });
  }

  return objects;
}
