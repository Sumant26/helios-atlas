import type { SpaceObject } from './schemas.js';
import { BASELINE_SPACE_OBJECTS } from './catalogs/baseline.js';
import { resolveObjectHeliocentricAu } from './kepler.js';
import { propagateTleAt } from './sgp4.js';
import { AU_IN_KM, formatLightTimeFromKm } from './time.js';

const PC_TO_LY = 3.26156;

export interface ObjectComparisonSnapshot {
  objectA: SpaceObject;
  objectB: SpaceObject;
  speedKmSA: number | null;
  speedKmSB: number | null;
  distanceSunAuA: number | null;
  distanceSunAuB: number | null;
  distanceEarthLyA: number | null;
  distanceEarthLyB: number | null;
  separationKm: number | null;
  separationAu: number | null;
  separationPc: number | null;
  separationMpc: number | null;
  separationLy: number | null;
  lightTimeBetween: string | null;
  voyagerTravelDays: number | null;
  parkerTravelDays: number | null;
  massRatioAOverB: number | null;
  radiusRatioAOverB: number | null;
}

const BASELINE_LOOKUP = new Map(BASELINE_SPACE_OBJECTS.map((o) => [o.id, o]));

function formatCosmicYears(years: number): string {
  if (!Number.isFinite(years) || years < 0) return '—';
  if (years >= 1e9) return `${(years / 1e9).toFixed(2)} Gyr`;
  if (years >= 1e6) return `${(years / 1e6).toFixed(2)} Myr`;
  if (years >= 1e3) return `${(years / 1e3).toFixed(2)} kyr`;
  return `${years.toFixed(2)} yr`;
}

function resolveDeepSpacePc(obj: SpaceObject): { xPc: number; yPc: number; zPc: number; distPc: number } | null {
  if (obj.id === 'sol' || obj.id === 'gal-milky-way') {
    return { xPc: 0, yPc: 0, zPc: 0, distPc: 0 };
  }
  if (obj.position?.unit === 'pc') {
    const { x, y, z } = obj.position;
    return { xPc: x, yPc: y, zPc: z, distPc: Math.hypot(x, y, z) };
  }
  if (obj.position?.unit === 'mpc') {
    const x = obj.position.x * 1_000_000;
    const y = obj.position.y * 1_000_000;
    const z = obj.position.z * 1_000_000;
    return { xPc: x, yPc: y, zPc: z, distPc: Math.hypot(x, y, z) };
  }
  if (obj.scale === 'solar_system') {
    return { xPc: 0, yPc: 0, zPc: 0, distPc: 0 };
  }
  return null;
}

export function compareSpaceObjects(
  objA: SpaceObject,
  objB: SpaceObject,
  timestampMs: number,
): ObjectComparisonSnapshot {
  const lookup = new Map(BASELINE_LOOKUP);
  lookup.set(objA.id, objA);
  lookup.set(objB.id, objB);
  const posA = resolveObjectHeliocentricAu(objA, lookup, timestampMs);
  const posB = resolveObjectHeliocentricAu(objB, lookup, timestampMs);

  const satA = objA.tle ? propagateTleAt(objA.tle, timestampMs) : null;
  const satB = objB.tle ? propagateTleAt(objB.tle, timestampMs) : null;

  const speedKmSA = satA?.speedKmS ?? posA?.speedKmS ?? null;
  const speedKmSB = satB?.speedKmS ?? posB?.speedKmS ?? null;

  let separationKm: number | null = null;
  let separationAu: number | null = null;
  let separationPc: number | null = null;
  let separationMpc: number | null = null;
  let separationLy: number | null = null;
  let lightTimeBetween: string | null = null;
  let voyagerTravelDays: number | null = null;
  let parkerTravelDays: number | null = null;

  const deepA = resolveDeepSpacePc(objA);
  const deepB = resolveDeepSpacePc(objB);

  const isDeepComparison =
    objA.scale === 'interstellar' ||
    objA.scale === 'extragalactic' ||
    objB.scale === 'interstellar' ||
    objB.scale === 'extragalactic';

  if (posA && posB && !isDeepComparison) {
    separationAu = Math.hypot(posA.xAu - posB.xAu, posA.yAu - posB.yAu, posA.zAu - posB.zAu);
    separationKm = separationAu * AU_IN_KM;
    lightTimeBetween = formatLightTimeFromKm(separationKm);
    voyagerTravelDays = separationKm / (17 * 86_400);
    parkerTravelDays = separationKm / (191 * 86_400);
  } else if (satA && satB) {
    separationKm = Math.hypot(satA.xKm - satB.xKm, satA.yKm - satB.yKm, satA.zKm - satB.zKm);
    lightTimeBetween = formatLightTimeFromKm(separationKm);
  } else if (isDeepComparison && deepA && deepB) {
    separationPc = Math.hypot(
      deepA.xPc - deepB.xPc,
      deepA.yPc - deepB.yPc,
      deepA.zPc - deepB.zPc,
    );
    separationMpc = separationPc >= 100_000 ? separationPc / 1_000_000 : null;
    separationLy = separationPc * PC_TO_LY;
    lightTimeBetween = formatCosmicYears(separationLy);
  }

  const massRatioAOverB =
    objA.massKg && objB.massKg ? objA.massKg / objB.massKg : null;
  const radiusRatioAOverB =
    objA.radiusKm && objB.radiusKm ? objA.radiusKm / objB.radiusKm : null;

  return {
    objectA: objA,
    objectB: objB,
    speedKmSA,
    speedKmSB,
    distanceSunAuA: posA?.distanceSunAu ?? null,
    distanceSunAuB: posB?.distanceSunAu ?? null,
    distanceEarthLyA: deepA ? deepA.distPc * PC_TO_LY : null,
    distanceEarthLyB: deepB ? deepB.distPc * PC_TO_LY : null,
    separationKm,
    separationAu,
    separationPc,
    separationMpc,
    separationLy,
    lightTimeBetween,
    voyagerTravelDays,
    parkerTravelDays,
    massRatioAOverB,
    radiusRatioAOverB,
  };
}

export interface HohmannTransferPlan {
  originId: string;
  originName: string;
  targetId: string;
  targetName: string;
  originAu: number;
  targetAu: number;
  semiMajorTransferAu: number;
  eccentricity: number;
  deltaV1KmS: number;
  deltaV2KmS: number;
  totalDeltaVKmS: number;
  transferDays: number;
  synodicDays: number | null;
  optimalPhaseDeg: number;
  currentPhaseDeg: number;
  nextWindowDays: number | null;
  nextWindowIso: string | null;
  pointsAu: Array<{ x: number; y: number; z: number }>;
}

const MU_SUN_KM3_S2 = 1.32712440018e11;

/**
 * Computes a coplanar heliocentric Hohmann transfer orbit, delta-v budget, launch window,
 * and 3D transfer arc geometry between two Solar System bodies with Keplerian elements.
 */
export function computeHohmannTransfer(
  origin: SpaceObject,
  target: SpaceObject,
  timestampMs = Date.now(),
): HohmannTransferPlan | null {
  if (
    origin.scale !== 'solar_system' ||
    target.scale !== 'solar_system' ||
    !origin.kepler ||
    !target.kepler ||
    origin.id === target.id ||
    origin.category === 'moon' ||
    target.category === 'moon'
  ) {
    return null;
  }

  const r1 = origin.kepler.semiMajorAxisAu;
  const r2 = target.kepler.semiMajorAxisAu;
  if (Math.abs(r1 - r2) < 0.05) return null;

  const r1Km = r1 * AU_IN_KM;
  const r2Km = r2 * AU_IN_KM;
  const aTransKm = (r1Km + r2Km) / 2;
  const aTransAu = (r1 + r2) / 2;

  const v1Circ = Math.sqrt(MU_SUN_KM3_S2 / r1Km);
  const v2Circ = Math.sqrt(MU_SUN_KM3_S2 / r2Km);
  const vTransPeri = Math.sqrt(MU_SUN_KM3_S2 * (2 / r1Km - 1 / aTransKm));
  const vTransApo = Math.sqrt(MU_SUN_KM3_S2 * (2 / r2Km - 1 / aTransKm));

  const dv1 = Math.abs(vTransPeri - v1Circ);
  const dv2 = Math.abs(v2Circ - vTransApo);
  const totalDv = dv1 + dv2;

  const transferSec = Math.PI * Math.sqrt(Math.pow(aTransKm, 3) / MU_SUN_KM3_S2);
  const transferDays = transferSec / 86_400;

  const p1 = origin.kepler.orbitalPeriodDays;
  const p2 = target.kepler.orbitalPeriodDays;
  const synodicDays = Math.abs(p1 - p2) > 0.1 ? Math.abs((p1 * p2) / (p1 - p2)) : null;

  const st1 = resolveObjectHeliocentricAu(origin, BASELINE_LOOKUP, timestampMs);
  const st2 = resolveObjectHeliocentricAu(target, BASELINE_LOOKUP, timestampMs);
  if (!st1 || !st2) return null;
  const ang1 = Math.atan2(st1.yAu, st1.xAu);
  const ang2 = Math.atan2(st2.yAu, st2.xAu);
  const normDeg = (d: number) => ((d % 360) + 360) % 360;
  const currentPhaseDeg = normDeg(((ang2 - ang1) * 180) / Math.PI);

  // Required target lead angle at departure
  const targetSweepDeg = (transferDays / p2) * 360;
  const optimalPhaseDeg = normDeg(180 - targetSweepDeg);

  let nextWindowDays: number | null = null;
  let nextWindowIso: string | null = null;
  if (synodicDays) {
    const rate1 = 360 / p1;
    const rate2 = 360 / p2;
    const relRate = rate2 - rate1; // deg/day of (ang2 - ang1)
    const diff = normDeg(optimalPhaseDeg - currentPhaseDeg);
    if (Math.abs(relRate) > 1e-6) {
      nextWindowDays = relRate > 0 ? diff / relRate : (360 - diff) / -relRate;
      nextWindowIso = new Date(timestampMs + nextWindowDays * 86_400_000).toISOString();
    }
  }

  // Generate 3D elliptical transfer arc starting from origin's current longitude
  const eccentricity = Math.abs(r2 - r1) / (r1 + r2);
  const pointsAu: Array<{ x: number; y: number; z: number }> = [];
  const outbound = r2 > r1;
  const incMeanRad =
    ((origin.kepler.inclinationDeg + target.kepler.inclinationDeg) / 2) * (Math.PI / 180);

  for (let i = 0; i <= 64; i++) {
    const nu = (Math.PI * i) / 64; // 0 .. pi
    const r = (aTransAu * (1 - eccentricity * eccentricity)) / (1 + eccentricity * Math.cos(outbound ? nu : Math.PI - nu));
    const phi = ang1 + nu;
    pointsAu.push({
      x: r * Math.cos(phi),
      y: r * Math.sin(phi),
      z: r * Math.sin(nu) * Math.sin(incMeanRad) * 0.65,
    });
  }

  return {
    originId: origin.id,
    originName: origin.name,
    targetId: target.id,
    targetName: target.name,
    originAu: Number(r1.toFixed(3)),
    targetAu: Number(r2.toFixed(3)),
    semiMajorTransferAu: Number(aTransAu.toFixed(3)),
    eccentricity: Number(eccentricity.toFixed(3)),
    deltaV1KmS: Number(dv1.toFixed(2)),
    deltaV2KmS: Number(dv2.toFixed(2)),
    totalDeltaVKmS: Number(totalDv.toFixed(2)),
    transferDays: Number(transferDays.toFixed(1)),
    synodicDays: synodicDays ? Number(synodicDays.toFixed(1)) : null,
    optimalPhaseDeg: Number(optimalPhaseDeg.toFixed(1)),
    currentPhaseDeg: Number(currentPhaseDeg.toFixed(1)),
    nextWindowDays: nextWindowDays !== null ? Number(nextWindowDays.toFixed(1)) : null,
    nextWindowIso,
    pointsAu,
  };
}

export interface FlybyEncounterPoint {
  timestampMs: number;
  x: number;
  y: number;
  z: number;
}

export interface CloseFlybyEncounterPath {
  missDistanceLd: number;
  perigeeKm: number;
  velocityKmS: number;
  approachMs: number;
  pointsLd: FlybyEncounterPoint[];
}

const LUNAR_DISTANCE_KM = 384_400;

/**
 * Generates a 6-hour (±3h) hyperbolic Earth-Moon close-flyby encounter arc
 * centered on `approachIso` in Lunar Distance (LD) coordinates.
 */
export function buildCloseFlybyEncounterPath(
  missDistanceLd: number,
  velocityKmS: number,
  approachIso: string,
): CloseFlybyEncounterPath {
  const approachMs = Date.parse(approachIso) || Date.now();
  const safeMissLd = Math.max(0.02, missDistanceLd);
  const perigeeKm = Math.round(safeMissLd * LUNAR_DISTANCE_KM);
  const velLdPerSec = Math.max(0.5, velocityKmS) / LUNAR_DISTANCE_KM;
  const halfSpanSec = 3 * 3600;
  const pointsLd: FlybyEncounterPoint[] = [];

  for (let i = 0; i <= 48; i++) {
    const frac = i / 48;
    const dtSec = -halfSpanSec + frac * halfSpanSec * 2;
    const x = dtSec * velLdPerSec;
    // Slight hyperbolic gravitational deflection curve passing through (0, safeMissLd, z)
    const bend = 0.08 * safeMissLd * (1 - Math.exp(-Math.abs(x) / Math.max(safeMissLd, 0.2)));
    const y = safeMissLd - bend;
    const z = x * 0.18;
    pointsLd.push({
      timestampMs: approachMs + dtSec * 1000,
      x,
      y,
      z,
    });
  }

  return {
    missDistanceLd: safeMissLd,
    perigeeKm,
    velocityKmS,
    approachMs,
    pointsLd,
  };
}

export function interpolateFlybyPositionLd(
  geometry: CloseFlybyEncounterPath,
  timestampMs: number,
): { x: number; y: number; z: number } {
  const pts = geometry.pointsLd;
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (!first || !last) return { x: 0, y: geometry.missDistanceLd, z: 0 };
  if (timestampMs <= first.timestampMs) return { x: first.x, y: first.y, z: first.z };
  if (timestampMs >= last.timestampMs) return { x: last.x, y: last.y, z: last.z };

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) continue;
    if (timestampMs >= a.timestampMs && timestampMs <= b.timestampMs) {
      const span = b.timestampMs - a.timestampMs;
      const t = span > 0 ? (timestampMs - a.timestampMs) / span : 0;
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
      };
    }
  }
  return { x: last.x, y: last.y, z: last.z };
}

export interface CosmologySnapshot {
  distanceMly: number;
  lookbackLabel: string;
  hubbleRecessionKmS: number;
  redshiftZ: number;
}

const H0_KM_S_PER_MPC = 70.0;
const SPEED_OF_LIGHT_KM_S = 299_792.458;

/**
 * Computes lookback time, Hubble recession velocity (v = H0 * d), and approximate
 * cosmological redshift z for extragalactic objects.
 */
export function computeCosmologySnapshot(
  distancePc: number,
  explicitRedshiftZ?: number,
): CosmologySnapshot {
  const distanceMpc = Math.max(0, distancePc) / 1_000_000;
  const distanceMly = distanceMpc * 3.26156;
  const approxZ =
    explicitRedshiftZ !== undefined
      ? explicitRedshiftZ
      : (H0_KM_S_PER_MPC * distanceMpc) / SPEED_OF_LIGHT_KM_S;
  const hubbleRecessionKmS =
    explicitRedshiftZ !== undefined && explicitRedshiftZ > 0.2
      ? SPEED_OF_LIGHT_KM_S *
        ((Math.pow(1 + explicitRedshiftZ, 2) - 1) / (Math.pow(1 + explicitRedshiftZ, 2) + 1))
      : H0_KM_S_PER_MPC * distanceMpc;

  // Approximate lookback time in Gyr for high-z (flat LCDM rough scaling) vs Myr for local
  const lookbackMly =
    explicitRedshiftZ !== undefined && explicitRedshiftZ >= 0.5
      ? Math.min(13_400, (explicitRedshiftZ / (1 + explicitRedshiftZ)) * 15_500)
      : distanceMly;

  const lookbackLabel =
    lookbackMly >= 1000
      ? `${(lookbackMly / 1000).toFixed(2)} Gyr ago`
      : lookbackMly >= 1
        ? `${lookbackMly.toFixed(1)} Myr ago`
        : `${(lookbackMly * 1000).toFixed(0)} kyr ago`;

  return {
    distanceMly: Number(distanceMly.toFixed(2)),
    lookbackLabel,
    hubbleRecessionKmS: Math.round(hubbleRecessionKmS),
    redshiftZ: Number(approxZ.toFixed(4)),
  };
}

export interface PorkchopCell {
  row: number;
  col: number;
  depDayOffset: number;
  tofDays: number;
  departureIso: string;
  arrivalIso: string;
  deltaVKmS: number;
  c3Km2S2: number;
}

export interface PorkchopGridResult {
  originId: string;
  originName: string;
  targetId: string;
  targetName: string;
  cols: number;
  rows: number;
  minDeltaVKmS: number;
  maxDeltaVKmS: number;
  bestCell: PorkchopCell;
  cells: PorkchopCell[];
}

/**
 * Computes a 2D departure-date × time-of-flight interplanetary Δv porkchop grid
 * combining coplanar Hohmann energy, departure/arrival phase alignment, and TOF sensitivity.
 */
export function computePorkchopGrid(
  origin: SpaceObject,
  target: SpaceObject,
  startMs = Date.now(),
  cols = 14,
  rows = 10,
  spanDays = 840,
): PorkchopGridResult | null {
  const baseTransfer = computeHohmannTransfer(origin, target, startMs);
  if (!baseTransfer || !origin.kepler || !target.kepler) return null;

  const r1Km = baseTransfer.originAu * AU_IN_KM;
  const r2Km = baseTransfer.targetAu * AU_IN_KM;
  const minTofDays = Math.max(45, Math.round(baseTransfer.transferDays * 0.6));
  const maxTofDays = Math.max(minTofDays + 60, Math.round(baseTransfer.transferDays * 1.45));

  const cells: PorkchopCell[] = [];
  let minDv = Infinity;
  let maxDv = 0;
  let bestCell: PorkchopCell | null = null;

  for (let c = 0; c < cols; c++) {
    const depDays = Math.round((c / Math.max(1, cols - 1)) * spanDays);
    const depMs = startMs + depDays * 86_400_000;
    const p1 = resolveObjectHeliocentricAu(origin, BASELINE_LOOKUP, depMs);
    if (!p1) continue;
    const theta1 = Math.atan2(p1.yAu, p1.xAu);

    for (let r = 0; r < rows; r++) {
      const tofDays = Math.round(
        minTofDays + (r / Math.max(1, rows - 1)) * (maxTofDays - minTofDays),
      );
      const arrMs = depMs + tofDays * 86_400_000;
      const p2 = resolveObjectHeliocentricAu(target, BASELINE_LOOKUP, arrMs);
      if (!p2) continue;

      const theta2 = Math.atan2(p2.yAu, p2.xAu);
      let transferSweep = (theta2 - theta1) % (2 * Math.PI);
      if (transferSweep < 0) transferSweep += 2 * Math.PI;
      // Ideal Type-I/II minimum-energy ballistic intercept sweep is near pi rad (180 deg)
      const angleErrorRad = Math.abs(transferSweep - Math.PI);
      const tofRatioErr = Math.abs(tofDays - baseTransfer.transferDays) / Math.max(30, baseTransfer.transferDays);

      const vCirc1 = Math.sqrt(MU_SUN_KM3_S2 / r1Km);
      const vCirc2 = Math.sqrt(MU_SUN_KM3_S2 / r2Km);
      const meanV = (vCirc1 + vCirc2) * 0.5;

      // Excess Δv penalty from non-180° geometry + off-Hohmann flight time
      const phasePenaltyKmS = meanV * Math.sin(angleErrorRad * 0.5) * 0.88;
      const tofPenaltyKmS = baseTransfer.totalDeltaVKmS * tofRatioErr * 0.55;
      const deltaVKmS = Number((baseTransfer.totalDeltaVKmS + phasePenaltyKmS + tofPenaltyKmS).toFixed(2));
      const vInfApprox = Math.max(0.5, baseTransfer.deltaV1KmS + phasePenaltyKmS * 0.65);
      const c3Km2S2 = Number((vInfApprox * vInfApprox).toFixed(1));

      const cell: PorkchopCell = {
        row: r,
        col: c,
        depDayOffset: depDays,
        tofDays,
        departureIso: new Date(depMs).toISOString().slice(0, 10),
        arrivalIso: new Date(arrMs).toISOString().slice(0, 10),
        deltaVKmS,
        c3Km2S2,
      };
      cells.push(cell);
      if (deltaVKmS < minDv) {
        minDv = deltaVKmS;
        bestCell = cell;
      }
      if (deltaVKmS > maxDv) maxDv = deltaVKmS;
    }
  }

  if (!bestCell || cells.length === 0) return null;
  return {
    originId: origin.id,
    originName: origin.name,
    targetId: target.id,
    targetName: target.name,
    cols,
    rows,
    minDeltaVKmS: minDv,
    maxDeltaVKmS: maxDv,
    bestCell,
    cells,
  };
}
