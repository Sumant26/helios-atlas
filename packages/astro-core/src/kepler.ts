import type { KeplerianElements, TrajectoryPoint } from './schemas.js';
import { AU_IN_KM, degToRad, MS_PER_DAY, msToJulianDate, normalizeAngleRad } from './time.js';

const GAUSS_K_SQ_AU3_DAY2 = 0.01720209895 * 0.01720209895;

export interface PropagatedAuState {
  xAu: number;
  yAu: number;
  zAu: number;
  vxAuPerDay: number;
  vyAuPerDay: number;
  vzAuPerDay: number;
  distanceSunAu: number;
  speedKmS: number;
}

/**
 * Solves Kepler's equation M = E - e * sin(E) using Newton-Raphson with safe
 * bounds for moderate-to-high eccentricities.
 */
export function solveEccentricAnomaly(meanAnomalyRad: number, eccentricity: number): number {
  const M = normalizeAngleRad(meanAnomalyRad);
  if (eccentricity === 0) return M;

  let E = eccentricity < 0.8 ? M : Math.PI;
  for (let i = 0; i < 40; i++) {
    const f = E - eccentricity * Math.sin(E) - M;
    const fp = 1 - eccentricity * Math.cos(E);
    const delta = f / fp;
    E -= delta;
    if (Math.abs(delta) < 1e-12) {
      return E;
    }
  }
  return E;
}

export function propagateKeplerianAu(
  elements: KeplerianElements,
  timestampMs: number,
): PropagatedAuState {
  const jd = msToJulianDate(timestampMs);
  const dtDays = jd - elements.epochJd;
  const nDegPerDay = elements.meanMotionDegPerDay ?? 360 / elements.orbitalPeriodDays;

  const M = degToRad(elements.meanAnomalyDeg + nDegPerDay * dtDays);
  const e = elements.eccentricity;
  const a = elements.semiMajorAxisAu;
  const E = solveEccentricAnomaly(M, e);

  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const sqrtOneMinusESq = Math.sqrt(Math.max(0, 1 - e * e));

  // Orbital plane coordinates (AU)
  const xOrb = a * (cosE - e);
  const yOrb = a * sqrtOneMinusESq * sinE;
  const r = Math.hypot(xOrb, yOrb);

  // Orbital plane velocities (AU/day)
  const nRadPerDay = degToRad(nDegPerDay);
  const edot = r > 1e-12 ? (nRadPerDay * a) / r : 0;
  const vxOrb = -a * sinE * edot;
  const vyOrb = a * sqrtOneMinusESq * cosE * edot;

  const omega = degToRad(elements.argPeriapsisDeg);
  const Omega = degToRad(elements.ascendingNodeDeg);
  const inc = degToRad(elements.inclinationDeg);

  const cosO = Math.cos(Omega);
  const sinO = Math.sin(Omega);
  const cosw = Math.cos(omega);
  const sinw = Math.sin(omega);
  const cosi = Math.cos(inc);
  const sini = Math.sin(inc);

  const px = cosO * cosw - sinO * sinw * cosi;
  const py = sinO * cosw + cosO * sinw * cosi;
  const pz = sinw * sini;

  const qx = -cosO * sinw - sinO * cosw * cosi;
  const qy = -sinO * sinw + cosO * cosw * cosi;
  const qz = cosw * sini;

  const xAu = px * xOrb + qx * yOrb;
  const yAu = py * xOrb + qy * yOrb;
  const zAu = pz * xOrb + qz * yOrb;

  const vxAuPerDay = px * vxOrb + qx * vyOrb;
  const vyAuPerDay = py * vxOrb + qy * vyOrb;
  const vzAuPerDay = pz * vxOrb + qz * vyOrb;

  const speedAuPerDay = Math.hypot(vxAuPerDay, vyAuPerDay, vzAuPerDay);
  const speedKmS = (speedAuPerDay * AU_IN_KM) / 86_400;

  return {
    xAu,
    yAu,
    zAu,
    vxAuPerDay,
    vyAuPerDay,
    vzAuPerDay,
    distanceSunAu: r,
    speedKmS,
  };
}

export function sampleKeplerOrbitAu(
  elements: KeplerianElements,
  centerTimestampMs: number,
  segments = 128,
): TrajectoryPoint[] {
  const periodMs = elements.orbitalPeriodDays * MS_PER_DAY;
  const halfSpan = periodMs / 2;
  const points: TrajectoryPoint[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = centerTimestampMs - halfSpan + (periodMs * i) / segments;
    const state = propagateKeplerianAu(elements, t);
    points.push({
      timestampMs: t,
      x: state.xAu,
      y: state.yAu,
      z: state.zAu,
      vx: state.vxAuPerDay,
      vy: state.vyAuPerDay,
      vz: state.vzAuPerDay,
    });
  }
  return points;
}

export function equatorialToCartesian(
  raDeg: number,
  decDeg: number,
  distance: number,
): { x: number; y: number; z: number } {
  const ra = degToRad(raDeg);
  const dec = degToRad(decDeg);
  const cosDec = Math.cos(dec);
  return {
    x: distance * cosDec * Math.cos(ra),
    y: distance * cosDec * Math.sin(ra),
    z: distance * Math.sin(dec),
  };
}

export function visVivaSpeedKmS(rAu: number, aAu: number): number {
  const vSqAu2Day2 = GAUSS_K_SQ_AU3_DAY2 * (2 / Math.max(rAu, 1e-9) - 1 / aAu);
  if (vSqAu2Day2 <= 0) return 0;
  return (Math.sqrt(vSqAu2Day2) * AU_IN_KM) / 86_400;
}

export interface ResolvedHeliocentricState {
  xAu: number;
  yAu: number;
  zAu: number;
  distanceSunAu: number;
  speedKmS: number | null;
  parentDistanceKm?: number;
}

/**
 * Resolves an object's heliocentric AU position at `timestampMs`, automatically
 * composing planetocentric moon orbits onto their `parentId` host planet.
 */
export function resolveObjectHeliocentricAu(
  obj: {
    id: string;
    category: string;
    scale: string;
    parentId?: string;
    kepler?: KeplerianElements;
    position?: { x: number; y: number; z: number; unit: string };
    metrics?: Record<string, string | number | boolean>;
  },
  lookupById: Map<string, {
    id: string;
    category: string;
    scale: string;
    parentId?: string;
    kepler?: KeplerianElements;
    position?: { x: number; y: number; z: number; unit: string };
    metrics?: Record<string, string | number | boolean>;
  }>,
  timestampMs: number,
): ResolvedHeliocentricState | null {
  if (obj.id === 'sol') {
    return { xAu: 0, yAu: 0, zAu: 0, distanceSunAu: 0, speedKmS: 0 };
  }

  if (obj.category === 'moon' && obj.parentId && obj.kepler) {
    const local = propagateKeplerianAu(obj.kepler, timestampMs);
    const parent = lookupById.get(obj.parentId);
    const parentState = parent ? resolveObjectHeliocentricAu(parent, lookupById, timestampMs) : null;
    if (!parentState) {
      return {
        xAu: local.xAu,
        yAu: local.yAu,
        zAu: local.zAu,
        distanceSunAu: local.distanceSunAu,
        speedKmS: local.speedKmS,
        parentDistanceKm: local.distanceSunAu * AU_IN_KM,
      };
    }
    const xAu = parentState.xAu + local.xAu;
    const yAu = parentState.yAu + local.yAu;
    const zAu = parentState.zAu + local.zAu;
    return {
      xAu,
      yAu,
      zAu,
      distanceSunAu: Math.hypot(xAu, yAu, zAu),
      speedKmS: local.speedKmS,
      parentDistanceKm: local.distanceSunAu * AU_IN_KM,
    };
  }

  if (obj.kepler && obj.scale === 'solar_system') {
    const st = propagateKeplerianAu(obj.kepler, timestampMs);
    return {
      xAu: st.xAu,
      yAu: st.yAu,
      zAu: st.zAu,
      distanceSunAu: st.distanceSunAu,
      speedKmS: st.speedKmS,
    };
  }

  if (obj.position && obj.position.unit === 'au') {
    const r = Math.hypot(obj.position.x, obj.position.y, obj.position.z);
    const speedMetric =
      obj.metrics && typeof obj.metrics.speedKmS === 'number' ? obj.metrics.speedKmS : null;
    return {
      xAu: obj.position.x,
      yAu: obj.position.y,
      zAu: obj.position.z,
      distanceSunAu: r,
      speedKmS: speedMetric,
    };
  }

  return null;
}
