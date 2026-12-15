import * as satellite from 'satellite.js';
import type { TleData, TrajectoryPoint } from './schemas.js';

export interface PropagatedSatelliteState {
  lonDeg: number;
  latDeg: number;
  altKm: number;
  xKm: number;
  yKm: number;
  zKm: number;
  speedKmS: number;
}

export function propagateTleAt(
  tle: TleData,
  timestampMs: number,
): PropagatedSatelliteState | null {
  try {
    const satrec = satellite.twoline2satrec(tle.line1, tle.line2);
    const date = new Date(timestampMs);
    const posVel = satellite.propagate(satrec, date);
    if (!posVel.position || typeof posVel.position === 'boolean') {
      return null;
    }
    const gmst = satellite.gstime(date);
    const geodetic = satellite.eciToGeodetic(posVel.position, gmst);
    const lonDeg = satellite.degreesLong(geodetic.longitude);
    const latDeg = satellite.degreesLat(geodetic.latitude);
    const altKm = geodetic.height;

    const vel =
      posVel.velocity && typeof posVel.velocity !== 'boolean'
        ? Math.hypot(posVel.velocity.x, posVel.velocity.y, posVel.velocity.z)
        : 7.66;

    if (Number.isNaN(lonDeg) || Number.isNaN(latDeg) || Number.isNaN(altKm)) {
      return null;
    }

    return {
      lonDeg,
      latDeg,
      altKm,
      xKm: posVel.position.x,
      yKm: posVel.position.y,
      zKm: posVel.position.z,
      speedKmS: vel,
    };
  } catch {
    return null;
  }
}

export function sampleSatelliteOrbit(
  tle: TleData,
  centerTimestampMs: number,
  minutesBefore = 48,
  minutesAfter = 48,
  stepMinutes = 1.5,
): TrajectoryPoint[] {
  const points: TrajectoryPoint[] = [];
  for (let m = -minutesBefore; m <= minutesAfter; m += stepMinutes) {
    const ts = centerTimestampMs + m * 60_000;
    const state = propagateTleAt(tle, ts);
    if (state) {
      points.push({
        timestampMs: ts,
        x: state.xKm,
        y: state.yKm,
        z: state.zKm,
        lonDeg: state.lonDeg,
        latDeg: state.latDeg,
        altKm: state.altKm,
      });
    }
  }
  return points;
}
