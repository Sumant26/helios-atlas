export const MS_PER_DAY = 86_400_000;
export const UNIX_EPOCH_JD = 2_440_587.5;
export const J2000_JD = 2_451_545.0;
export const AU_IN_KM = 149_597_870.7;
export const LIGHT_SPEED_KM_S = 299_792.458;
export const LUNAR_DISTANCE_KM = 384_400;
export const PARSEC_IN_LY = 3.26156;

export function msToJulianDate(timestampMs: number): number {
  return timestampMs / MS_PER_DAY + UNIX_EPOCH_JD;
}

export function julianDateToMs(jd: number): number {
  return (jd - UNIX_EPOCH_JD) * MS_PER_DAY;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function normalizeAngleRad(rad: number): number {
  const twoPi = Math.PI * 2;
  const wrapped = rad % twoPi;
  return wrapped < 0 ? wrapped + twoPi : wrapped;
}

export function formatLightTimeFromKm(distanceKm: number): string {
  const seconds = Math.abs(distanceKm) / LIGHT_SPEED_KM_S;
  if (seconds < 60) {
    return `${seconds.toFixed(2)} s`;
  }
  const minutes = seconds / 60;
  if (minutes < 60) {
    return `${minutes.toFixed(1)} min`;
  }
  const hours = minutes / 60;
  if (hours < 48) {
    return `${hours.toFixed(2)} hr`;
  }
  return `${(hours / 24).toFixed(2)} light-days`;
}
