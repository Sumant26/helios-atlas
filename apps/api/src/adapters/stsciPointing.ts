import { z } from 'zod';
import {
  BASELINE_TELESCOPE_POINTINGS,
  type TelescopePointing,
} from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const MastTapSchema = z.object({
  data: z.array(z.array(z.unknown())),
});

export function resolveCurrentTelescopePointings(nowMs = Date.now()): TelescopePointing[] {
  // Rotate smoothly through curated STScI active programs on an hourly cadence so JWST & HST
  // always display active observing targets even offline or behind rate limits.
  const hourBucket = Math.floor(nowMs / 3_600_000);
  const jwstPool = BASELINE_TELESCOPE_POINTINGS.filter((p) => p.telescopeId === 'probe-jwst');
  const hstPool = BASELINE_TELESCOPE_POINTINGS.filter((p) => p.telescopeId === 'sat-hst');

  const out: TelescopePointing[] = [];
  const jwst = jwstPool[hourBucket % Math.max(1, jwstPool.length)];
  const hst = hstPool[hourBucket % Math.max(1, hstPool.length)];

  if (jwst) {
    out.push({
      ...jwst,
      startedAtIso: new Date(hourBucket * 3_600_000).toISOString(),
    });
  }
  if (hst) {
    out.push({
      ...hst,
      startedAtIso: new Date(hourBucket * 3_600_000 + 900_000).toISOString(),
    });
  }
  return out;
}

function mjdToIso(mjd: number): string {
  const unixMs = (mjd - 40587) * 86_400_000;
  return Number.isFinite(unixMs) ? new Date(unixMs).toISOString() : new Date().toISOString();
}

/**
 * Fetches latest JWST and HST CAOM observation pointings from STScI MAST VO-TAP
 * with graceful fallback to curated baseline programs.
 */
export async function fetchLiveTelescopePointings(
  nowMs = Date.now(),
  timeoutMs = 5000,
  fetchImpl?: typeof fetch,
  allowUpstream = true,
): Promise<TelescopePointing[]> {
  const baseline = resolveCurrentTelescopePointings(nowMs);
  if (!allowUpstream) {
    return baseline;
  }

  const queryOne = async (mission: 'JWST' | 'HST'): Promise<TelescopePointing | null> => {
    const adql = `SELECT TOP 1 target_name, s_ra, s_dec, instrument_name, proposal_id, obs_title, t_max FROM dbo.CaomObservation WHERE obs_collection = '${mission}' AND t_max > 60300 AND s_ra IS NOT NULL AND s_dec IS NOT NULL AND target_name IS NOT NULL ORDER BY t_max DESC`;
    const url = `https://mast.stsci.edu/vo-tap/api/v0/tap/sync?request=doQuery&lang=adql&format=json&query=${encodeURIComponent(adql)}`;
    const res = await fetchWithTimeoutAndRetry(url, { timeoutMs, maxRetries: 0, fetchImpl });
    if (!res.ok) return null;
    const parsed = MastTapSchema.safeParse(await res.json());
    if (!parsed.success || parsed.data.data.length === 0) return null;
    const row = parsed.data.data[0];
    if (!row) return null;

    const targetName = typeof row[0] === 'string' && row[0].trim() ? row[0].trim() : null;
    const raDeg = typeof row[1] === 'number' ? row[1] : null;
    const decDeg = typeof row[2] === 'number' ? row[2] : null;
    const instrument = typeof row[3] === 'string' && row[3].trim() ? row[3].trim() : mission === 'JWST' ? 'NIRCam' : 'WFC3';
    const propId = row[4] !== null && row[4] !== undefined ? String(row[4]) : 'GO';
    const obsTitle =
      typeof row[5] === 'string' && row[5].trim()
        ? row[5].trim()
        : `${mission} Program ${propId}`;
    const tMaxMjd = typeof row[6] === 'number' ? row[6] : null;

    if (!targetName || raDeg === null || decDeg === null) return null;
    const normalizedRa = ((raDeg % 360) + 360) % 360;
    const clampedDec = Math.max(-90, Math.min(90, decDeg));

    return {
      telescopeId: mission === 'JWST' ? 'probe-jwst' : 'sat-hst',
      telescopeName:
        mission === 'JWST' ? 'James Webb Space Telescope' : 'Hubble Space Telescope',
      instrument,
      targetName,
      targetCategory: 'Live MAST Observation',
      constellation: 'All-Sky J2000',
      raDeg: Number(normalizedRa.toFixed(4)),
      decDeg: Number(clampedDec.toFixed(4)),
      distanceLabel: 'J2000 Sky Target',
      programTitle: `${mission} Prop #${propId}: ${obsTitle}`.slice(0, 120),
      startedAtIso: tMaxMjd ? mjdToIso(tMaxMjd) : new Date(nowMs).toISOString(),
      scale: 'interstellar',
      source: 'STScI MAST Live VO-TAP',
    };
  };

  try {
    const [jwstLive, hstLive] = await Promise.all([
      queryOne('JWST').catch(() => null),
      queryOne('HST').catch(() => null),
    ]);
    const jwstFinal = jwstLive ?? baseline.find((p) => p.telescopeId === 'probe-jwst');
    const hstFinal = hstLive ?? baseline.find((p) => p.telescopeId === 'sat-hst');
    return [jwstFinal, hstFinal].filter((p): p is TelescopePointing => Boolean(p));
  } catch {
    return baseline;
  }
}
