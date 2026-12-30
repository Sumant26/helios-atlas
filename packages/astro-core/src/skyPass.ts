import * as satellite from 'satellite.js';
import * as Astronomy from 'astronomy-engine';
import type {
  ConstellationSkyStatus,
  DeepSkyDomeTarget,
  PlanetSkyStatus,
  PolarConstellationProjection,
  SatellitePassWindow,
  SpaceObject,
} from './schemas.js';
import { CONSTELLATION_DEFINITIONS } from './catalogs/constellations.js';
import { degToRad, radToDeg } from './time.js';

export interface SatelliteCurrentLook {
  satelliteId: string;
  satelliteName: string;
  noradId: number;
  elevationDeg: number;
  azimuthDeg: number;
  compassDir: string;
  rangeKm: number;
  altitudeKm: number;
  speedKmS: number;
  isAboveHorizon: boolean;
}

export function azimuthToCompass(azDeg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((azDeg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx] ?? 'N';
}

function isSatelliteSunlit(posEciKm: { x: number; y: number; z: number }, date: Date): boolean {
  const observer = new Astronomy.Observer(0, 0, 0);
  const sunEqu = Astronomy.Equator(Astronomy.Body.Sun, date, observer, false, false);
  const ra = (sunEqu.ra * Math.PI) / 12;
  const dec = (sunEqu.dec * Math.PI) / 180;
  const sx = Math.cos(dec) * Math.cos(ra);
  const sy = Math.cos(dec) * Math.sin(ra);
  const sz = Math.sin(dec);

  const proj = posEciKm.x * sx + posEciKm.y * sy + posEciKm.z * sz;
  if (proj >= 0) return true; // Sun-facing hemisphere

  const perpSq =
    posEciKm.x * posEciKm.x +
    posEciKm.y * posEciKm.y +
    posEciKm.z * posEciKm.z -
    proj * proj;
  const earthRadiusKm = 6371;
  return perpSq > earthRadiusKm * earthRadiusKm;
}

export function isSatelliteSunlitAt(
  posEciKm: { x: number; y: number; z: number },
  timestampMs: number,
): boolean {
  return isSatelliteSunlit(posEciKm, new Date(timestampMs));
}

function getObserverSunAltitudeDeg(latDeg: number, lonDeg: number, date: Date): number {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  const equ = Astronomy.Equator(Astronomy.Body.Sun, date, observer, true, true);
  const hor = Astronomy.Horizon(date, observer, equ.ra, equ.dec, 'normal');
  return hor.altitude;
}

function getSatelliteLookAt(
  satrec: satellite.SatRec,
  observerGd: satellite.GeodeticLocation,
  timestampMs: number,
): {
  elevationDeg: number;
  azimuthDeg: number;
  rangeKm: number;
  altitudeKm: number;
  speedKmS: number;
  posEciKm: { x: number; y: number; z: number };
} | null {
  const date = new Date(timestampMs);
  const posVel = satellite.propagate(satrec, date);
  if (!posVel.position || typeof posVel.position === 'boolean') return null;

  const gmst = satellite.gstime(date);
  const posEcf = satellite.eciToEcf(posVel.position, gmst);
  const look = satellite.ecfToLookAngles(observerGd, posEcf);
  const geo = satellite.eciToGeodetic(posVel.position, gmst);

  const elevationDeg = radToDeg(look.elevation);
  const azimuthDeg = ((radToDeg(look.azimuth) % 360) + 360) % 360;
  if (Number.isNaN(elevationDeg) || Number.isNaN(azimuthDeg)) return null;

  const speedKmS =
    posVel.velocity && typeof posVel.velocity !== 'boolean'
      ? Math.hypot(posVel.velocity.x, posVel.velocity.y, posVel.velocity.z)
      : 7.66;

  return {
    elevationDeg,
    azimuthDeg,
    rangeKm: look.rangeSat,
    altitudeKm: geo.height,
    speedKmS,
    posEciKm: posVel.position,
  };
}

export function computeSatelliteSkyReport(
  satellites: SpaceObject[],
  latDeg: number,
  lonDeg: number,
  startTimeMs: number,
  hoursAhead = 24,
  minPeakElevationDeg = 10,
): {
  currentLooks: SatelliteCurrentLook[];
  upcomingPasses: SatellitePassWindow[];
} {
  const observerGd: satellite.GeodeticLocation = {
    longitude: satellite.degreesToRadians(lonDeg),
    latitude: satellite.degreesToRadians(latDeg),
    height: 0.05,
  };

  const currentLooks: SatelliteCurrentLook[] = [];
  const upcomingPasses: SatellitePassWindow[] = [];

  const stepMs = 60_000;
  const totalSteps = Math.max(1, Math.round((hoursAhead * 3600_000) / stepMs));

  for (const sat of satellites) {
    if (!sat.tle) continue;
    let satrec: satellite.SatRec;
    try {
      satrec = satellite.twoline2satrec(sat.tle.line1, sat.tle.line2);
    } catch {
      continue;
    }

    const nowLook = getSatelliteLookAt(satrec, observerGd, startTimeMs);
    if (nowLook) {
      currentLooks.push({
        satelliteId: sat.id,
        satelliteName: sat.name,
        noradId: sat.tle.noradId,
        elevationDeg: Number(nowLook.elevationDeg.toFixed(1)),
        azimuthDeg: Number(nowLook.azimuthDeg.toFixed(1)),
        compassDir: azimuthToCompass(nowLook.azimuthDeg),
        rangeKm: Number(nowLook.rangeKm.toFixed(1)),
        altitudeKm: Number(nowLook.altitudeKm.toFixed(1)),
        speedKmS: Number(nowLook.speedKmS.toFixed(2)),
        isAboveHorizon: nowLook.elevationDeg > 0,
      });
    }

    let inPass = false;
    let aosMs = startTimeMs;
    let aosAz = 0;
    let maxEl = -90;
    let maxElAz = 0;
    let maxElMs = startTimeMs;
    let minRange = Infinity;
    let peakSunlit = false;
    let lastAz = 0;

    for (let s = 0; s <= totalSteps; s++) {
      const ts = startTimeMs + s * stepMs;
      const look = getSatelliteLookAt(satrec, observerGd, ts);
      if (!look) continue;

      if (look.elevationDeg > 0) {
        if (!inPass) {
          inPass = true;
          aosMs = ts;
          aosAz = look.azimuthDeg;
          maxEl = look.elevationDeg;
          maxElAz = look.azimuthDeg;
          maxElMs = ts;
          minRange = look.rangeKm;
          peakSunlit = isSatelliteSunlit(look.posEciKm, new Date(ts));
        }
        if (look.elevationDeg > maxEl) {
          maxEl = look.elevationDeg;
          maxElAz = look.azimuthDeg;
          maxElMs = ts;
          peakSunlit = isSatelliteSunlit(look.posEciKm, new Date(ts));
        }
        if (look.rangeKm < minRange) {
          minRange = look.rangeKm;
        }
        lastAz = look.azimuthDeg;
      } else if (inPass) {
        inPass = false;
        if (maxEl >= minPeakElevationDeg && upcomingPasses.length < 40) {
          const sunAlt = getObserverSunAltitudeDeg(latDeg, lonDeg, new Date(maxElMs));
          const visibilityCondition: SatellitePassWindow['visibilityCondition'] =
            sunAlt > -4
              ? 'daylight_pass'
              : peakSunlit
                ? 'visible_dark_sky'
                : 'eclipsed_shadow';
          const visibilityLabel =
            visibilityCondition === 'visible_dark_sky'
              ? 'Naked-Eye Visible (Sunlit in Dark Sky)'
              : visibilityCondition === 'daylight_pass'
                ? 'Daylight Pass (Sun Above Horizon)'
                : 'Eclipsed (In Earth Shadow)';

          upcomingPasses.push({
            satelliteId: sat.id,
            satelliteName: sat.name,
            noradId: sat.tle.noradId,
            aosIso: new Date(aosMs).toISOString(),
            maxElIso: new Date(maxElMs).toISOString(),
            losIso: new Date(ts).toISOString(),
            maxElevationDeg: Number(maxEl.toFixed(1)),
            aosAzimuthDeg: Number(aosAz.toFixed(0)),
            losAzimuthDeg: Number(lastAz.toFixed(0)),
            aosCompass: azimuthToCompass(aosAz),
            maxElCompass: azimuthToCompass(maxElAz),
            losCompass: azimuthToCompass(lastAz),
            minRangeKm: Number(minRange.toFixed(0)),
            visibilityCondition,
            visibilityLabel,
            durationSec: Math.round((ts - aosMs) / 1000),
          });
        }
      }
    }
  }

  upcomingPasses.sort((a, b) => Date.parse(a.aosIso) - Date.parse(b.aosIso));
  return { currentLooks, upcomingPasses };
}

const SKY_BODIES: Array<{ id: string; name: string; body: Astronomy.Body }> = [
  { id: 'moon', name: 'Moon', body: Astronomy.Body.Moon },
  { id: 'planet-mercury', name: 'Mercury', body: Astronomy.Body.Mercury },
  { id: 'planet-venus', name: 'Venus', body: Astronomy.Body.Venus },
  { id: 'planet-mars', name: 'Mars', body: Astronomy.Body.Mars },
  { id: 'planet-jupiter', name: 'Jupiter', body: Astronomy.Body.Jupiter },
  { id: 'planet-saturn', name: 'Saturn', body: Astronomy.Body.Saturn },
];

export function getBrightPlanetsSkyStatus(
  latDeg: number,
  lonDeg: number,
  timestampMs: number,
): PlanetSkyStatus[] {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  const date = new Date(timestampMs);
  const results: PlanetSkyStatus[] = [];

  for (const item of SKY_BODIES) {
    const equ = Astronomy.Equator(item.body, date, observer, true, true);
    const hor = Astronomy.Horizon(date, observer, equ.ra, equ.dec, 'normal');
    const illum = Astronomy.Illumination(item.body, date);
    const rise = Astronomy.SearchRiseSet(item.body, observer, 1, date, 1);
    const set = Astronomy.SearchRiseSet(item.body, observer, -1, date, 1);

    results.push({
      id: item.id,
      name: item.name,
      altitudeDeg: Number(hor.altitude.toFixed(1)),
      azimuthDeg: Number(hor.azimuth.toFixed(1)),
      compassDir: azimuthToCompass(hor.azimuth),
      isAboveHorizon: hor.altitude > 0,
      magnitude: Number(illum.mag.toFixed(2)),
      nextRiseIso: rise ? rise.date.toISOString() : null,
      nextSetIso: set ? set.date.toISOString() : null,
    });
  }

  return results;
}

export interface SkyArcSample {
  timestampMs: number;
  elevationDeg: number;
  azimuthDeg: number;
}

export function sampleSatellitePassArc(
  tle: { noradId: number; line1: string; line2: string; epochIso: string },
  latDeg: number,
  lonDeg: number,
  aosIso: string,
  losIso: string,
  steps = 24,
): SkyArcSample[] {
  let satrec: satellite.SatRec;
  try {
    satrec = satellite.twoline2satrec(tle.line1, tle.line2);
  } catch {
    return [];
  }

  const observerGd: satellite.GeodeticLocation = {
    longitude: satellite.degreesToRadians(lonDeg),
    latitude: satellite.degreesToRadians(latDeg),
    height: 0.05,
  };

  const startMs = Date.parse(aosIso);
  const endMs = Date.parse(losIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];

  const samples: SkyArcSample[] = [];
  for (let i = 0; i <= steps; i++) {
    const ts = startMs + ((endMs - startMs) * i) / steps;
    const look = getSatelliteLookAt(satrec, observerGd, ts);
    if (look && look.elevationDeg >= -1) {
      samples.push({
        timestampMs: ts,
        elevationDeg: Number(Math.max(0, look.elevationDeg).toFixed(1)),
        azimuthDeg: Number(look.azimuthDeg.toFixed(1)),
      });
    }
  }
  return samples;
}

export function estimateBortleLimitingMag(
  bortleClass = 5,
  moonIlluminationPct = 0,
): number {
  const clampedBortle = Math.max(1, Math.min(9, bortleClass));
  const lunarPenalty = (Math.max(0, Math.min(100, moonIlluminationPct)) / 100) * 0.7;
  return Number(Math.max(2.0, 7.6 - (clampedBortle - 1) * 0.48 - lunarPenalty).toFixed(2));
}

function formatUtcHhMm(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16) + ' UTC';
}

export function getCityConstellationsStatus(
  latDeg: number,
  lonDeg: number,
  timestampMs: number,
  bortleClass = 5,
  moonIlluminationPct = 25,
): ConstellationSkyStatus[] {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  const date = new Date(timestampMs);
  const gmstHours = Astronomy.SiderealTime(date);
  const lstHours = (((gmstHours + lonDeg / 15) % 24) + 24) % 24;
  const limitingMag = estimateBortleLimitingMag(bortleClass, moonIlluminationPct);
  const latRad = degToRad(latDeg);

  return CONSTELLATION_DEFINITIONS.map((c) => {
    const hor = Astronomy.Horizon(date, observer, c.raDeg / 15, c.decDeg, 'normal');
    const alt = Number(hor.altitude.toFixed(1));
    const isAboveHorizon = alt > 5;
    const raHours = c.raDeg / 15;
    const decRad = degToRad(c.decDeg);

    // Circumpolar & never-rises boundaries for observer latitude
    const isCircumpolar =
      (latDeg > 0 && c.decDeg > 90 - latDeg) || (latDeg < 0 && c.decDeg < -90 - latDeg);
    const neverRises =
      (latDeg > 0 && c.decDeg < -(90 - latDeg)) || (latDeg < 0 && c.decDeg > 90 + latDeg);

    let riseSetSummary = 'Transit timing unavailable';
    const transitDeltaSiderealHours = (((raHours - lstHours) % 24) + 24) % 24;
    const transitMs = timestampMs + transitDeltaSiderealHours * 0.99726957 * 3_600_000;

    if (isCircumpolar) {
      riseSetSummary = `Circumpolar — peaks ${formatUtcHhMm(transitMs)}`;
    } else if (neverRises) {
      riseSetSummary = `Never rises at ${latDeg.toFixed(1)}° latitude`;
    } else {
      const cosH0 =
        (Math.sin(degToRad(5)) - Math.sin(latRad) * Math.sin(decRad)) /
        (Math.max(1e-6, Math.cos(latRad)) * Math.max(1e-6, Math.cos(decRad)));
      if (cosH0 <= -1) {
        riseSetSummary = `Above 5° all night — peaks ${formatUtcHhMm(transitMs)}`;
      } else if (cosH0 >= 1) {
        riseSetSummary = `Never clears 5° horizon at ${latDeg.toFixed(1)}° lat`;
      } else {
        const halfArcHours = radToDeg(Math.acos(cosH0)) / 15;
        const riseSidDelta = (((raHours - halfArcHours - lstHours) % 24) + 24) % 24;
        const setSidDelta = (((raHours + halfArcHours - lstHours) % 24) + 24) % 24;
        const riseMs = timestampMs + riseSidDelta * 0.99726957 * 3_600_000;
        const setMs = timestampMs + setSidDelta * 0.99726957 * 3_600_000;
        riseSetSummary = isAboveHorizon
          ? `Sets ~${formatUtcHhMm(setMs)} • Peaks ${formatUtcHhMm(transitMs)}`
          : `Rises ~${formatUtcHhMm(riseMs)} • Peaks ${formatUtcHhMm(transitMs)}`;
      }
    }

    const canSeeNakedEye = isAboveHorizon && c.brightestStarMag <= limitingMag;
    const visibilityRating: ConstellationSkyStatus['visibilityRating'] =
      alt >= 40
        ? 'Optimal Overhead'
        : alt >= 15
          ? 'Clearly Visible'
          : alt > 5
            ? 'Low on Horizon'
            : 'Below Horizon';

    return {
      id: c.id,
      name: `${c.name} (${c.latinTitle})`,
      latinTitle: c.latinTitle,
      abbreviation: c.abbreviation,
      altitudeDeg: alt,
      azimuthDeg: Number(hor.azimuth.toFixed(1)),
      compassDir: azimuthToCompass(hor.azimuth),
      isAboveHorizon,
      canSeeNakedEye,
      visibilityRating,
      isCircumpolar,
      neverRises,
      riseSetSummary,
      distancePc: c.distancePc,
      areaSqDeg: c.areaSqDeg,
      brightestStar: c.brightestStar,
      brightestStarMag: c.brightestStarMag,
      bestMonth: c.bestMonth,
      hemisphere: c.hemisphere,
      deepSkyHighlights: c.deepSkyHighlights,
      mythology: c.mythology,
      imageUrl: c.imageUrl,
      colorHex: c.colorHex,
    };
  }).sort((a, b) => b.altitudeDeg - a.altitudeDeg);
}

export interface IcsEventInput {
  uid: string;
  title: string;
  startIso: string;
  durationMin: number;
  description: string;
  location?: string;
}

function formatIcsEventLines(input: IcsEventInput): string[] {
  const startMs = Date.parse(input.startIso);
  const safeStartMs = Number.isFinite(startMs) ? startMs : Date.now();
  const endMs = safeStartMs + Math.max(1, input.durationMin) * 60_000;
  const fmt = (ms: number) =>
    new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const escape = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

  const lines = [
    'BEGIN:VEVENT',
    `UID:${input.uid.replace(/[^a-zA-Z0-9._@-]/g, '')}@helios-atlas`,
    `DTSTAMP:${fmt(Date.now())}`,
    `DTSTART:${fmt(safeStartMs)}`,
    `DTEND:${fmt(endMs)}`,
    `SUMMARY:${escape(input.title)}`,
    `DESCRIPTION:${escape(input.description)}`,
  ];
  if (input.location) {
    lines.push(`LOCATION:${escape(input.location)}`);
  }
  lines.push('END:VEVENT');
  return lines;
}

/**
 * Generates an RFC 5545 iCalendar (.ics) event payload for sky passes and celestial alerts.
 */
export function buildIcsCalendarEvent(input: IcsEventInput): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Helios Atlas//Space Observatory//EN',
    ...formatIcsEventLines(input),
    'END:VCALENDAR',
  ].join('\r\n');
}

/**
 * Bundles multiple observing session targets into a single multi-event .ics calendar.
 */
export function buildMultiEventIcsCalendar(inputs: IcsEventInput[]): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Helios Atlas//Nightly Observing Plan//EN',
    ...inputs.flatMap(formatIcsEventLines),
    'END:VCALENDAR',
  ].join('\r\n');
}

export function computePolarConstellationsDome(
  latDeg: number,
  lonDeg: number,
  timestampMs: number,
): PolarConstellationProjection[] {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  const date = new Date(timestampMs);

  const result: PolarConstellationProjection[] = [];
  for (const con of CONSTELLATION_DEFINITIONS) {
    const projectedStars = con.stars.map((s) => {
      const hor = Astronomy.Horizon(date, observer, s.raDeg / 15, s.decDeg, 'normal');
      return {
        name: s.name,
        mag: s.mag,
        altitudeDeg: Number(hor.altitude.toFixed(1)),
        azimuthDeg: Number(hor.azimuth.toFixed(1)),
      };
    });
    if (projectedStars.some((s) => s.altitudeDeg > 0)) {
      result.push({
        id: con.id,
        name: con.name,
        abbreviation: con.abbreviation,
        colorHex: con.colorHex,
        stars: projectedStars,
        edges: con.edges,
      });
    }
  }
  return result;
}

export interface PolarisClockInfo {
  lstHhMm: string;
  polarisHourAngleHours: number;
  clockPositionLabel: string;
  clockAngleDeg: number;
}

/**
 * Computes Local Sidereal Time and Polaris polar-scope hour angle clock position (UTC timestamp).
 */
export function computePolarisHourAngleClock(lonDeg: number, timestampMs: number): PolarisClockInfo {
  const gmstHours = Astronomy.SiderealTime(new Date(timestampMs));
  const lstHours = (((gmstHours + lonDeg / 15) % 24) + 24) % 24;
  const h = Math.floor(lstHours);
  const m = Math.floor((lstHours - h) * 60);
  const lstHhMm = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

  // Polaris J2000 RA = 2.5303 h
  const haHours = (((lstHours - 2.5303) % 24) + 24) % 24;
  // Counter-clockwise clock analogy (0h HA = 12:00 top of polar scope)
  const clockHours = (((12 - haHours / 2) % 12) + 12) % 12;
  const ch = Math.floor(clockHours) === 0 ? 12 : Math.floor(clockHours);
  const cm = Math.round((clockHours - Math.floor(clockHours)) * 60) % 60;
  const clockPositionLabel = `${String(ch).padStart(2, '0')}:${String(cm).padStart(2, '0')}`;
  const clockAngleDeg = Number(((clockHours / 12) * 360).toFixed(1));

  return {
    lstHhMm,
    polarisHourAngleHours: Number(haHours.toFixed(2)),
    clockPositionLabel,
    clockAngleDeg,
  };
}

export function computeMeridianFlipCountdown(
  raDeg: number,
  lonDeg: number,
  timestampMs: number,
): { minutesToMeridian: number; statusLabel: string } {
  const gmstHours = Astronomy.SiderealTime(new Date(timestampMs));
  const lstHours = (((gmstHours + lonDeg / 15) % 24) + 24) % 24;
  const raHours = raDeg / 15;
  let deltaH = raHours - lstHours;
  if (deltaH < -12) deltaH += 24;
  if (deltaH > 12) deltaH -= 24;
  const minutes = Math.round(deltaH * 60 * 0.99726957);
  return {
    minutesToMeridian: minutes,
    statusLabel:
      Math.abs(minutes) <= 5
        ? 'At Meridian Now (Flip)'
        : minutes > 0
          ? `Meridian in ${Math.floor(minutes / 60)}h ${minutes % 60}m`
          : `Passed Meridian ${Math.floor(Math.abs(minutes) / 60)}h ${Math.abs(minutes) % 60}m ago`,
  };
}

export interface SatelliteDopplerTelemetry {
  satelliteId: string;
  satelliteName: string;
  baseFreqMhz: number;
  tunedFreqMhz: number;
  dopplerShiftKhz: number;
  radialVelKmS: number;
  phase: 'Approaching (Blueshift)' | 'Closest Approach' | 'Receding (Redshift)';
  elevationDeg: number;
  isAboveHorizon: boolean;
}

const SPEED_OF_LIGHT_KM_S = 299_792.458;

export const DEFAULT_RADIO_CHANNELS: Record<string, number> = {
  'sat-iss': 145.8,
  'sat-tiangong': 437.55,
  'sat-noaa20': 137.1,
  'sat-terra': 1707.0,
  'sat-hst': 2255.5,
};

/**
 * Computes instantaneous Doppler frequency shift from SGP4 range-rate vector over observer city.
 */
export function computeSatelliteDoppler(
  sat: SpaceObject,
  latDeg: number,
  lonDeg: number,
  timestampMs: number,
  baseFreqMhz?: number,
): SatelliteDopplerTelemetry | null {
  if (!sat.tle) return null;
  let satrec: satellite.SatRec;
  try {
    satrec = satellite.twoline2satrec(sat.tle.line1, sat.tle.line2);
  } catch {
    return null;
  }

  const observerGd: satellite.GeodeticLocation = {
    longitude: satellite.degreesToRadians(lonDeg),
    latitude: satellite.degreesToRadians(latDeg),
    height: 0.05,
  };

  const lookPrev = getSatelliteLookAt(satrec, observerGd, timestampMs - 500);
  const lookNow = getSatelliteLookAt(satrec, observerGd, timestampMs);
  const lookNext = getSatelliteLookAt(satrec, observerGd, timestampMs + 500);
  if (!lookPrev || !lookNow || !lookNext) return null;

  const freqMhz = baseFreqMhz ?? DEFAULT_RADIO_CHANNELS[sat.id] ?? 145.8;
  const radialVelKmS = lookNext.rangeKm - lookPrev.rangeKm; // delta over 1.0 sec
  const dopplerShiftKhz = -(radialVelKmS / SPEED_OF_LIGHT_KM_S) * freqMhz * 1000;
  const tunedFreqMhz = freqMhz + dopplerShiftKhz / 1000;

  const phase: SatelliteDopplerTelemetry['phase'] =
    radialVelKmS < -0.15
      ? 'Approaching (Blueshift)'
      : radialVelKmS > 0.15
        ? 'Receding (Redshift)'
        : 'Closest Approach';

  return {
    satelliteId: sat.id,
    satelliteName: sat.name,
    baseFreqMhz: freqMhz,
    tunedFreqMhz: Number(tunedFreqMhz.toFixed(6)),
    dopplerShiftKhz: Number(dopplerShiftKhz.toFixed(3)),
    radialVelKmS: Number(radialVelKmS.toFixed(3)),
    phase,
    elevationDeg: Number(lookNow.elevationDeg.toFixed(1)),
    isAboveHorizon: lookNow.elevationDeg > 0,
  };
}

export interface AltitudeCurvePoint {
  hourLabel: string;
  offsetHours: number;
  altitudeDeg: number;
  azimuthDeg: number;
  compassDir: string;
}

const BODY_BY_ID: Record<string, Astronomy.Body> = {
  moon: Astronomy.Body.Moon,
  'moon-luna': Astronomy.Body.Moon,
  'planet-mercury': Astronomy.Body.Mercury,
  'planet-venus': Astronomy.Body.Venus,
  'planet-mars': Astronomy.Body.Mars,
  'planet-jupiter': Astronomy.Body.Jupiter,
  'planet-saturn': Astronomy.Body.Saturn,
};

/**
 * Samples hourly altitude and azimuth from 18:00 to 06:00 local solar time over the observer city.
 */
export function computeTargetAltitudeCurve(
  target: { id: string; raDeg?: number; decDeg?: number },
  latDeg: number,
  lonDeg: number,
  referenceMs: number,
): AltitudeCurvePoint[] {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  // Determine today's UTC midnight then anchor 18:00 local solar time (offset by -lonDeg/15 UTC hours)
  const d0 = new Date(referenceMs);
  const utcMidnightMs = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate(), 0, 0, 0);
  const localSolarStartMs = utcMidnightMs + (18 - lonDeg / 15) * 3_600_000;
  const solarBody = BODY_BY_ID[target.id];

  const pts: AltitudeCurvePoint[] = [];
  for (let h = 0; h <= 12; h++) {
    const sampleDate = new Date(localSolarStartMs + h * 3_600_000);
    let raHours = (target.raDeg ?? 0) / 15;
    let decDeg = target.decDeg ?? 0;
    if (solarBody) {
      const equ = Astronomy.Equator(solarBody, sampleDate, observer, true, true);
      raHours = equ.ra;
      decDeg = equ.dec;
    }
    const hor = Astronomy.Horizon(sampleDate, observer, raHours, decDeg, 'normal');
    const localHour = (18 + h) % 24;
    pts.push({
      hourLabel: `${String(localHour).padStart(2, '0')}:00`,
      offsetHours: h,
      altitudeDeg: Number(hor.altitude.toFixed(1)),
      azimuthDeg: Number(hor.azimuth.toFixed(1)),
      compassDir: azimuthToCompass(hor.azimuth),
    });
  }
  return pts;
}

/**
 * Projects Messier, deep-sky nebulae/clusters, and extragalactic targets onto
 * the observer's local horizontal Alt/Az sky dome.
 */
export function computeDeepSkyDomeTargets(
  latDeg: number,
  lonDeg: number,
  timestampMs: number,
  objects: SpaceObject[],
): DeepSkyDomeTarget[] {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  const date = new Date(timestampMs);
  const targets: DeepSkyDomeTarget[] = [];

  for (const obj of objects) {
    if (
      (obj.category !== 'deep_sky' && obj.category !== 'galaxy') ||
      obj.raDeg === undefined ||
      obj.decDeg === undefined
    ) {
      continue;
    }
    const hor = Astronomy.Horizon(date, observer, obj.raDeg / 15, obj.decDeg, 'normal');
    targets.push({
      id: obj.id,
      name: obj.name.replace(/\s*\(.*?\)\s*/g, ''),
      category: obj.category,
      scale: obj.scale,
      altitudeDeg: Number(hor.altitude.toFixed(1)),
      azimuthDeg: Number(hor.azimuth.toFixed(1)),
      compassDir: azimuthToCompass(hor.azimuth),
      magnitude: obj.magnitude,
      colorHex: obj.colorHex,
      isAboveHorizon: hor.altitude > 2,
    });
  }

  return targets.sort((a, b) => b.altitudeDeg - a.altitudeDeg);
}

export interface TwilightFlareWindow {
  satelliteName: string;
  aosIso: string;
  maxElevationDeg: number;
  directionLabel: string;
  flareType: 'Twilight Bright Pass' | 'Station Flare Window';
}

export function computeTwilightFlareWindows(
  passes: SatellitePassWindow[],
): TwilightFlareWindow[] {
  return passes
    .filter((p) => p.visibilityCondition === 'visible_dark_sky' && p.maxElevationDeg >= 20)
    .slice(0, 6)
    .map((p) => ({
      satelliteName: p.satelliteName,
      aosIso: p.aosIso,
      maxElevationDeg: p.maxElevationDeg,
      directionLabel: `${p.aosCompass ?? ''} → ${p.losCompass ?? ''}`,
      flareType: p.maxElevationDeg >= 45 ? 'Station Flare Window' : 'Twilight Bright Pass',
    }));
}

export interface SkyCoordinateDomeSample {
  azimuthDeg: number;
  altitudeDeg: number;
}

/**
 * Projects the Ecliptic Plane (太阳 apparent path & zodiac belt) onto the observer's local horizon dome.
 */
export function computeEclipticDomeArc(
  latDeg: number,
  lonDeg: number,
  timestampMs: number,
  samples = 72,
): SkyCoordinateDomeSample[] {
  const date = new Date(timestampMs);
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  const epsRad = degToRad(23.439291);
  const pts: SkyCoordinateDomeSample[] = [];
  for (let i = 0; i <= samples; i++) {
    const lambdaRad = (Math.PI * 2 * i) / samples;
    const raRad = Math.atan2(Math.sin(lambdaRad) * Math.cos(epsRad), Math.cos(lambdaRad));
    const decRad = Math.asin(Math.sin(lambdaRad) * Math.sin(epsRad));
    const raHours = (((radToDeg(raRad) / 15) % 24) + 24) % 24;
    const decDeg = radToDeg(decRad);
    const hor = Astronomy.Horizon(date, observer, raHours, decDeg, 'normal');
    pts.push({
      azimuthDeg: Number(hor.azimuth.toFixed(2)),
      altitudeDeg: Number(hor.altitude.toFixed(2)),
    });
  }
  return pts;
}

/**
 * Projects a constant-declination circle (default: 0° Celestial Equator) onto the local sky dome.
 */
export function computeEquatorialDomeArc(
  latDeg: number,
  lonDeg: number,
  timestampMs: number,
  decDeg = 0,
  samples = 72,
): SkyCoordinateDomeSample[] {
  const date = new Date(timestampMs);
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  const pts: SkyCoordinateDomeSample[] = [];
  for (let i = 0; i <= samples; i++) {
    const raHours = (24 * i) / samples;
    const hor = Astronomy.Horizon(date, observer, raHours, decDeg, 'normal');
    pts.push({
      azimuthDeg: Number(hor.azimuth.toFixed(2)),
      altitudeDeg: Number(hor.altitude.toFixed(2)),
    });
  }
  return pts;
}
