import { z } from 'zod';
import {
  parseHorizonsVectors,
  type TrajectoryPoint,
  type TrajectoryResponse,
} from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const HorizonsJsonSchema = z.object({
  result: z.string(),
});

export async function fetchHorizonsTrajectory(
  objectId: string,
  horizonsCommand: string,
  centerTimeMs: number,
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<TrajectoryResponse> {
  const start = new Date(centerTimeMs - 90 * 86_400_000).toISOString().slice(0, 10);
  const stop = new Date(centerTimeMs + 90 * 86_400_000).toISOString().slice(0, 10);

  const params = new URLSearchParams({
    format: 'json',
    COMMAND: `'${horizonsCommand}'`,
    OBJ_DATA: 'NO',
    MAKE_EPHEM: 'YES',
    EPHEM_TYPE: 'VECTORS',
    CENTER: "'500@10'",
    START_TIME: `'${start}'`,
    STOP_TIME: `'${stop}'`,
    STEP_SIZE: "'2 d'",
    OUT_UNITS: "'AU-D'",
    CSV_FORMAT: "'YES'",
  });

  const url = `https://ssd.jpl.nasa.gov/api/horizons.api?${params.toString()}`;
  const res = await fetchWithTimeoutAndRetry(url, { timeoutMs, fetchImpl });
  if (!res.ok) {
    throw new Error(`JPL Horizons HTTP ${res.status}`);
  }

  const payload = HorizonsJsonSchema.parse(await res.json());
  const points: TrajectoryPoint[] = parseHorizonsVectors(payload.result);
  if (points.length === 0) {
    throw new Error(`JPL Horizons returned 0 trajectory points for ${horizonsCommand}`);
  }

  return {
    objectId,
    unit: 'au',
    frame: 'Heliocentric Ecliptic J2000',
    source: `NASA JPL Horizons (${horizonsCommand})`,
    epistemicClass: 'live_telemetry',
    generatedAtIso: new Date().toISOString(),
    points,
  };
}
