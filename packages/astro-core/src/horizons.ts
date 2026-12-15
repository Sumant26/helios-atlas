import type { TrajectoryPoint } from './schemas.js';
import { julianDateToMs } from './time.js';

/**
 * Parses NASA JPL Horizons CSV/ASCII vector table block between $$SOE and $$EOE.
 * Expects OUT_UNITS='AU-D' and CSV_FORMAT='YES' (columns: JDTDB, Calendar Date, X, Y, Z, VX, VY, VZ).
 */
export function parseHorizonsVectors(rawText: string): TrajectoryPoint[] {
  const soeIdx = rawText.indexOf('$$SOE');
  const eoeIdx = rawText.indexOf('$$EOE');
  if (soeIdx === -1 || eoeIdx === -1 || eoeIdx <= soeIdx) {
    return [];
  }

  const block = rawText.slice(soeIdx + 5, eoeIdx).trim();
  const lines = block.split(/\r?\n/);
  const points: TrajectoryPoint[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cols = trimmed.split(',').map((c) => c.trim());
    if (cols.length < 8) continue;

    const jd = Number(cols[0]);
    const x = Number(cols[2]);
    const y = Number(cols[3]);
    const z = Number(cols[4]);
    const vx = Number(cols[5]);
    const vy = Number(cols[6]);
    const vz = Number(cols[7]);

    if ([jd, x, y, z].some((n) => !Number.isFinite(n))) {
      continue;
    }

    points.push({
      timestampMs: julianDateToMs(jd),
      x,
      y,
      z,
      vx: Number.isFinite(vx) ? vx : undefined,
      vy: Number.isFinite(vy) ? vy : undefined,
      vz: Number.isFinite(vz) ? vz : undefined,
    });
  }

  return points.sort((a, b) => a.timestampMs - b.timestampMs);
}

export function interpolateTrajectory(
  points: TrajectoryPoint[],
  timestampMs: number,
): TrajectoryPoint | null {
  if (points.length === 0) return null;
  if (points.length === 1) return points[0] ?? null;

  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;
  if (timestampMs <= first.timestampMs) return first;
  if (timestampMs >= last.timestampMs) return last;

  let lo = 0;
  let hi = points.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    const midPt = points[mid];
    if (midPt && midPt.timestampMs <= timestampMs) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const p0 = points[lo];
  const p1 = points[hi];
  if (!p0 || !p1) return null;

  const span = p1.timestampMs - p0.timestampMs;
  const alpha = span > 0 ? (timestampMs - p0.timestampMs) / span : 0;

  return {
    timestampMs,
    x: p0.x + (p1.x - p0.x) * alpha,
    y: p0.y + (p1.y - p0.y) * alpha,
    z: p0.z + (p1.z - p0.z) * alpha,
    vx:
      p0.vx !== undefined && p1.vx !== undefined ? p0.vx + (p1.vx - p0.vx) * alpha : p0.vx,
    vy:
      p0.vy !== undefined && p1.vy !== undefined ? p0.vy + (p1.vy - p0.vy) * alpha : p0.vy,
    vz:
      p0.vz !== undefined && p1.vz !== undefined ? p0.vz + (p1.vz - p0.vz) * alpha : p0.vz,
  };
}
