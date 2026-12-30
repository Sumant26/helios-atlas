import * as Astronomy from 'astronomy-engine';
import { propagateTleAt } from './sgp4.js';
import type { TleData } from './schemas.js';
import { degToRad, radToDeg } from './time.js';

const EARTH_RADIUS_KM = 6371.0;
const AU_IN_KM_E = 149_597_870.7;

export interface SubsolarPoint {
  latDeg: number;
  lonDeg: number;
}

export function computeSubsolarPoint(timestampMs: number): SubsolarPoint {
  const date = new Date(timestampMs);
  const sunPos = Astronomy.SunPosition(date);
  const gmstHours = Astronomy.SiderealTime(date);
  // Apparent equatorial RA/Dec of the Sun from geocentric ecliptic coordinates
  const observer = new Astronomy.Observer(0, 0, 0);
  const equ = Astronomy.Equator(Astronomy.Body.Sun, date, observer, true, false);
  void sunPos;
  const ghaDeg = (gmstHours * 15 - equ.ra * 15 + 540) % 360 - 180;
  return {
    latDeg: equ.dec,
    lonDeg: -ghaDeg > 180 ? -ghaDeg - 360 : -ghaDeg < -180 ? -ghaDeg + 360 : -ghaDeg,
  };
}

/**
 * Computes the night-side solar terminator polygon ring [lon, lat] across [-180, 180].
 */
export function buildTerminatorPolygon(timestampMs: number, stepDeg = 5): Array<[number, number]> {
  const sub = computeSubsolarPoint(timestampMs);
  const latSunRad = degToRad(sub.latDeg);
  const tanLatSun = Math.tan(latSunRad);

  const ring: Array<[number, number]> = [];
  const winterPoleLat = sub.latDeg >= 0 ? -85 : 85;

  for (let lon = -180; lon <= 180; lon += stepDeg) {
    const haRad = degToRad(lon - sub.lonDeg);
    let termLatDeg: number;
    if (Math.abs(tanLatSun) < 1e-6) {
      termLatDeg = Math.cos(haRad) >= 0 ? -85 : 85;
    } else {
      const termLatRad = Math.atan(-Math.cos(haRad) / tanLatSun);
      termLatDeg = Math.max(-85, Math.min(85, radToDeg(termLatRad)));
    }
    ring.push([lon, termLatDeg]);
  }

  ring.push([180, winterPoleLat]);
  ring.push([-180, winterPoleLat]);
  ring.push(ring[0] ?? [-180, 0]);
  return ring;
}

/**
 * Computes the Earth horizon visibility footprint circle [lon, lat] for a satellite at altKm.
 */
export function buildSatelliteFootprintCircle(
  latDeg: number,
  lonDeg: number,
  altKm: number,
  segments = 64,
): Array<[number, number]> {
  const safeAlt = Math.max(50, altKm);
  const rho = Math.acos(EARTH_RADIUS_KM / (EARTH_RADIUS_KM + safeAlt));
  const lat1 = degToRad(latDeg);
  const lon1 = degToRad(lonDeg);
  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinRho = Math.sin(rho);
  const cosRho = Math.cos(rho);

  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= segments; i++) {
    const brng = (2 * Math.PI * i) / segments;
    const lat2 = Math.asin(sinLat1 * cosRho + cosLat1 * sinRho * Math.cos(brng));
    const lon2 =
      lon1 + Math.atan2(Math.sin(brng) * sinRho * cosLat1, cosRho - sinLat1 * Math.sin(lat2));
    let lon2Deg = radToDeg(lon2);
    if (lon2Deg > 180) lon2Deg -= 360;
    if (lon2Deg < -180) lon2Deg += 360;
    pts.push([lon2Deg, radToDeg(lat2)]);
  }
  return pts;
}

export interface AuroraOvalSummary {
  kpIndex: number;
  activityLevel: 'Quiet' | 'Unsettled' | 'Active' | 'Geomagnetic Storm' | 'Severe Storm';
  equatorwardBoundaryDeg: number;
  northernRing: Array<[number, number]>;
  southernRing: Array<[number, number]>;
}

/**
 * Generates empirical Northern and Southern geomagnetic auroral oval boundary rings for a given Kp index.
 */
export function computeAuroraOvalRings(kpIndex = 3, segments = 72): AuroraOvalSummary {
  const safeKp = Math.max(0, Math.min(9, kpIndex));
  const eqLat = Math.max(40, Math.min(69, 67.5 - safeKp * 2.5));

  // Geomagnetic north pole roughly at 80.7°N, -72.7°E (offset makes oval dip lower over North America)
  const buildOvalRing = (sign: 1 | -1): Array<[number, number]> => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= segments; i++) {
      const lon = -180 + (360 * i) / segments;
      const offsetDeg = sign > 0 ? 4.2 * Math.cos(degToRad(lon + 75)) : -2.8 * Math.cos(degToRad(lon - 110));
      const lat = sign * Math.max(36, Math.min(82, eqLat - offsetDeg));
      pts.push([Number(lon.toFixed(2)), Number(lat.toFixed(2))]);
    }
    return pts;
  };

  const activityLevel: AuroraOvalSummary['activityLevel'] =
    safeKp >= 7
      ? 'Severe Storm'
      : safeKp >= 5
        ? 'Geomagnetic Storm'
        : safeKp >= 4
          ? 'Active'
          : safeKp >= 3
            ? 'Unsettled'
            : 'Quiet';

  return {
    kpIndex: Number(safeKp.toFixed(1)),
    activityLevel,
    equatorwardBoundaryDeg: Number(eqLat.toFixed(1)),
    northernRing: buildOvalRing(1),
    southernRing: buildOvalRing(-1),
  };
}

export interface GlobalSolarEclipseShadow {
  kind: string;
  peakTimeIso: string;
  peakLatDeg: number;
  peakLonDeg: number;
  liveLatDeg: number;
  liveLonDeg: number;
  isLiveWindow: boolean;
  eclipsePath: Array<[number, number]>;
  umbraRing: Array<[number, number]>;
  penumbraRing: Array<[number, number]>;
  lunarEclipseIso: string;
  lunarEclipseKind: string;
}

function projectSunMoonAxisOnEarth(date: Date): { latDeg: number; lonDeg: number } | null {
  const s = Astronomy.GeoVector(Astronomy.Body.Sun, date, true);
  const m = Astronomy.GeoVector(Astronomy.Body.Moon, date, true);
  // Unit ray from Moon away from Sun (anti-solar direction toward Earth)
  const dx = m.x - s.x;
  const dy = m.y - s.y;
  const dz = m.z - s.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-12) return null;
  const ux = dx / len;
  const uy = dy / len;
  const uz = dz / len;

  const rEarthAu = EARTH_RADIUS_KM / AU_IN_KM_E;
  const b = m.x * ux + m.y * uy + m.z * uz;
  const c = m.x * m.x + m.y * m.y + m.z * m.z - rEarthAu * rEarthAu;
  const disc = b * b - c;
  if (disc < 0) return null;

  const t = -b - Math.sqrt(disc);
  if (t <= 0) return null;
  const px = m.x + t * ux;
  const py = m.y + t * uy;
  const pz = m.z + t * uz;
  const pr = Math.hypot(px, py, pz);
  const latDeg = radToDeg(Math.asin(Math.max(-1, Math.min(1, pz / pr))));
  const raHours = (((Math.atan2(py, px) * 12) / Math.PI) % 24 + 24) % 24;
  const gmstHours = Astronomy.SiderealTime(date);
  let lonDeg = (((raHours - gmstHours) * 15) % 360 + 540) % 360 - 180;
  if (lonDeg > 180) lonDeg -= 360;
  return { latDeg, lonDeg };
}

/**
 * Generates surface cap rings around a terrestrial lat/lon center at angular radius km.
 */
function buildSurfaceCapRing(
  centerLatDeg: number,
  centerLonDeg: number,
  radiusKm: number,
  segments = 48,
): Array<[number, number]> {
  const rho = radiusKm / EARTH_RADIUS_KM;
  const lat1 = degToRad(centerLatDeg);
  const lon1 = degToRad(centerLonDeg);
  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinRho = Math.sin(rho);
  const cosRho = Math.cos(rho);

  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= segments; i++) {
    const b = (2 * Math.PI * i) / segments;
    const lat2 = Math.asin(sinLat1 * cosRho + cosLat1 * sinRho * Math.cos(b));
    const lon2 =
      lon1 + Math.atan2(Math.sin(b) * sinRho * cosLat1, cosRho - sinLat1 * Math.sin(lat2));
    let lon2Deg = radToDeg(lon2);
    if (lon2Deg > 180) lon2Deg -= 360;
    if (lon2Deg < -180) lon2Deg += 360;
    pts.push([Number(lon2Deg.toFixed(2)), Number(radToDeg(lat2).toFixed(2))]);
  }
  return pts;
}

/**
 * Computes the next global solar + lunar eclipse metadata, transcontinental shadow track,
 * and Time-Scrubber animated umbra & penumbra shadow footprints on Earth.
 */
export function computeSolarEclipseShadowInfo(timestampMs: number): GlobalSolarEclipseShadow {
  // Look slightly back so scrubbing right across a peak keeps tracking that eclipse smoothly
  const lookbackDate = new Date(timestampMs - 3 * 3_600_000);
  const ec = Astronomy.SearchGlobalSolarEclipse(lookbackDate);
  const peakMs = ec.peak.date.getTime();
  const peakLat = typeof ec.latitude === 'number' && Number.isFinite(ec.latitude) ? ec.latitude : 0;
  const peakLon =
    typeof ec.longitude === 'number' && Number.isFinite(ec.longitude) ? ec.longitude : 0;

  const eclipsePath: Array<[number, number]> = [];
  for (let offsetMin = -110; offsetMin <= 110; offsetMin += 10) {
    const sampleHit = projectSunMoonAxisOnEarth(new Date(peakMs + offsetMin * 60_000));
    if (sampleHit) {
      eclipsePath.push([Number(sampleHit.lonDeg.toFixed(2)), Number(sampleHit.latDeg.toFixed(2))]);
    }
  }
  if (eclipsePath.length === 0) {
    eclipsePath.push([Number(peakLon.toFixed(2)), Number(peakLat.toFixed(2))]);
  }

  const isLiveWindow = Math.abs(timestampMs - peakMs) <= 2.5 * 3_600_000;
  const liveHit = isLiveWindow ? projectSunMoonAxisOnEarth(new Date(timestampMs)) : null;
  const liveLat = liveHit ? liveHit.latDeg : peakLat;
  const liveLon = liveHit ? liveHit.lonDeg : peakLon;

  const lunar = Astronomy.SearchLunarEclipse(lookbackDate);

  return {
    kind: String(ec.kind),
    peakTimeIso: ec.peak.date.toISOString(),
    peakLatDeg: Number(peakLat.toFixed(2)),
    peakLonDeg: Number(peakLon.toFixed(2)),
    liveLatDeg: Number(liveLat.toFixed(2)),
    liveLonDeg: Number(liveLon.toFixed(2)),
    isLiveWindow,
    eclipsePath,
    umbraRing: buildSurfaceCapRing(liveLat, liveLon, 240, 48),
    penumbraRing: buildSurfaceCapRing(liveLat, liveLon, 2600, 64),
    lunarEclipseIso: lunar.peak.date.toISOString(),
    lunarEclipseKind: String(lunar.kind),
  };
}

/**
 * Generates points along the Earth's 23.439 deg J2000 Ecliptic circle in Equatorial Cartesian coords.
 */
export function buildEclipticPlanePoints(
  radius = 120,
  segments = 96,
): Array<{ x: number; y: number; z: number }> {
  const eps = degToRad(23.439291);
  const cosE = Math.cos(eps);
  const sinE = Math.sin(eps);
  const pts: Array<{ x: number; y: number; z: number }> = [];
  for (let i = 0; i <= segments; i++) {
    const l = (2 * Math.PI * i) / segments;
    const x = radius * Math.cos(l);
    const y = radius * Math.sin(l) * cosE;
    const z = radius * Math.sin(l) * sinE;
    pts.push({ x, y, z });
  }
  return pts;
}

/**
 * Generates points along the Milky Way Galactic Equator transformed into J2000 Equatorial Cartesian coordinates.
 */
export function buildGalacticPlanePoints(
  radius = 100,
  segments = 96,
): Array<{ x: number; y: number; z: number }> {
  // J2000 Galactic North Pole: RA = 192.85948 deg, Dec = 27.12825 deg
  const alphaG = degToRad(192.85948);
  const deltaG = degToRad(27.12825);
  // Unit normal to galactic plane
  const nz = Math.sin(deltaG);
  const nx = Math.cos(deltaG) * Math.cos(alphaG);
  const ny = Math.cos(deltaG) * Math.sin(alphaG);

  // Two orthonormal basis vectors spanning galactic plane
  const ux = -Math.sin(alphaG);
  const uy = Math.cos(alphaG);
  const uz = 0;

  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;

  const pts: Array<{ x: number; y: number; z: number }> = [];
  for (let i = 0; i <= segments; i++) {
    const phi = (2 * Math.PI * i) / segments;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);
    pts.push({
      x: radius * (ux * cosP + vx * sinP),
      y: radius * (uy * cosP + vy * sinP),
      z: radius * (uz * cosP + vz * sinP),
    });
  }
  return pts;
}

export interface GroundTrackSample {
  timestampMs: number;
  latDeg: number;
  lonDeg: number;
  altKm: number;
}

/**
 * Computes sub-satellite nadir ground-track coordinates across [-minutesBefore, +minutesAfter]
 * from a NORAD TLE for both 3D Earth surface projection and 2D Mercator pass maps.
 */
export function sampleSatelliteGroundTrack(
  tle: TleData,
  centerMs = Date.now(),
  minutesBefore = 25,
  minutesAfter = 65,
  stepMinutes = 2,
): GroundTrackSample[] {
  const safeStep = Math.max(0.5, stepMinutes);
  const out: GroundTrackSample[] = [];
  for (let m = -minutesBefore; m <= minutesAfter; m += safeStep) {
    const tMs = centerMs + m * 60_000;
    const st = propagateTleAt(tle, tMs);
    if (!st) continue;
    out.push({
      timestampMs: tMs,
      latDeg: Number(st.latDeg.toFixed(3)),
      lonDeg: Number(st.lonDeg.toFixed(3)),
      altKm: Number(st.altKm.toFixed(1)),
    });
  }
  return out;
}

export interface SurfaceLandmark {
  name: string;
  agency: string;
  year: number;
  latDeg: number;
  lonDeg: number;
  notes: string;
}

export const PLANETARY_SURFACE_LANDMARKS: Record<string, SurfaceLandmark[]> = {
  'moon-luna': [
    { name: 'Tranquility Base (Apollo 11)', agency: 'NASA', year: 1969, latDeg: 0.67, lonDeg: 23.47, notes: 'First crewed lunar landing' },
    { name: 'Shiv Shakti Point (Chandrayaan-3)', agency: 'ISRO', year: 2023, latDeg: -69.37, lonDeg: 32.32, notes: 'First southern high-latitude soft landing' },
    { name: 'Von Kármán Crater (Chang’e 4)', agency: 'CNSA', year: 2019, latDeg: -45.46, lonDeg: 177.59, notes: 'First far-side lunar landing' },
  ],
  'planet-mars': [
    { name: 'Jezero Crater (Perseverance)', agency: 'NASA', year: 2021, latDeg: 18.38, lonDeg: 77.58, notes: 'Ancient lake delta & Ingenuity' },
    { name: 'Gale Crater (Curiosity)', agency: 'NASA', year: 2012, latDeg: -5.4, lonDeg: 137.8, notes: 'Aeolis Mons sedimentary clay strata' },
    { name: 'Utopia Planitia (Zhurong)', agency: 'CNSA', year: 2021, latDeg: 25.1, lonDeg: 109.9, notes: 'Tianwen-1 northern lowlands rover' },
  ],
  'planet-venus': [
    { name: 'Venera 13 Landing Site', agency: 'USSR', year: 1982, latDeg: -7.5, lonDeg: 303.0, notes: 'Color basaltic surface panorama (90 bar)' },
    { name: 'Maxwell Montes Peak', agency: 'Radar Feature', year: 1978, latDeg: 65.2, lonDeg: 3.3, notes: '11 km highest massif on Venus' },
  ],
  'moon-titan': [
    { name: 'Adiri (ESA Huygens Site)', agency: 'ESA/NASA', year: 2005, latDeg: -10.2, lonDeg: 167.6, notes: 'Farthest robotic landing in Solar System' },
  ],
  'planet-earth': [
    { name: 'Satish Dhawan Space Centre (SHAR)', agency: 'ISRO', year: 1971, latDeg: 13.72, lonDeg: 80.23, notes: 'Chandrayaan & Aditya-L1 launch complex' },
    { name: 'Kennedy Space Center (LC-39A)', agency: 'NASA', year: 1967, latDeg: 28.61, lonDeg: -80.6, notes: 'Apollo, Shuttle & Artemis launchpad' },
    { name: 'Guiana Space Centre (Kourou)', agency: 'ESA', year: 1968, latDeg: 5.24, lonDeg: -52.77, notes: 'JWST Ariane 5 equatorial spaceport' },
  ],
  'planet-jupiter': [
    { name: 'Great Red Spot Anticyclone', agency: 'Feature', year: 1665, latDeg: -22.0, lonDeg: 0.0, notes: '16,350 km storm larger than Earth' },
  ],
  'planet-saturn': [
    { name: 'North Polar Hexagon', agency: 'Feature', year: 1981, latDeg: 78.0, lonDeg: 0.0, notes: '30,000 km standing Rossby wave jet' },
  ],
};

/** Greenwich Mean Sidereal Time in radians at `timestampMs`. */
export function computeGmstRad(timestampMs: number): number {
  const gmstHours = Astronomy.SiderealTime(new Date(timestampMs));
  return degToRad((gmstHours * 15) % 360);
}

/**
 * Converts J2000/apparent Equatorial (RA deg, Dec deg) to an Earth-Fixed (ITRF/geodetic)
 * 3D unit vector [x, y, z] aligned with geoToEarth3d (lon = raDeg - gmstDeg).
 */
export function equatorialToEcfUnit(
  raDeg: number,
  decDeg: number,
  timestampMs: number,
): [number, number, number] {
  const gmstRad = computeGmstRad(timestampMs);
  const lonRad = degToRad(raDeg) - gmstRad;
  const latRad = degToRad(decDeg);
  const cosLat = Math.cos(latRad);
  return [cosLat * Math.cos(lonRad), cosLat * Math.sin(lonRad), Math.sin(latRad)];
}

export interface HorizonSkyBody {
  id: string;
  name: string;
  isStar: boolean;
  ecfUnit: [number, number, number];
  azimuthDeg: number;
  altitudeDeg: number;
  magnitude: number;
}

const HORIZON_SKY_CATALOG: Array<{ id: string; name: string; body: Astronomy.Body; magFallback: number }> = [
  { id: 'sol', name: 'Sun', body: Astronomy.Body.Sun, magFallback: -26.7 },
  { id: 'moon-luna', name: 'Moon', body: Astronomy.Body.Moon, magFallback: -12.0 },
  { id: 'planet-mercury', name: 'Mercury', body: Astronomy.Body.Mercury, magFallback: -0.4 },
  { id: 'planet-venus', name: 'Venus', body: Astronomy.Body.Venus, magFallback: -4.1 },
  { id: 'planet-mars', name: 'Mars', body: Astronomy.Body.Mars, magFallback: 0.4 },
  { id: 'planet-jupiter', name: 'Jupiter', body: Astronomy.Body.Jupiter, magFallback: -2.2 },
  { id: 'planet-saturn', name: 'Saturn', body: Astronomy.Body.Saturn, magFallback: 0.6 },
  { id: 'planet-uranus', name: 'Uranus', body: Astronomy.Body.Uranus, magFallback: 5.7 },
  { id: 'planet-neptune', name: 'Neptune', body: Astronomy.Body.Neptune, magFallback: 7.8 },
];

/**
 * Computes real topocentric azimuth/altitude and Earth-Fixed 3D sky directions
 * for the Sun, Moon, and bright planets seen from `(latDeg, lonDeg)` at `timestampMs`.
 */
export function computeHorizonSkyBodies(
  latDeg: number,
  lonDeg: number,
  timestampMs: number,
): {
  solarAltitudeDeg: number;
  solarEcfUnit: [number, number, number];
  bodies: HorizonSkyBody[];
} {
  const date = new Date(timestampMs);
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  const bodies: HorizonSkyBody[] = [];
  let solarAltitudeDeg = -45;
  let solarEcfUnit: [number, number, number] = [1, 0, 0];

  for (const item of HORIZON_SKY_CATALOG) {
    const equ = Astronomy.Equator(item.body, date, observer, true, true);
    const hor = Astronomy.Horizon(date, observer, equ.ra, equ.dec, 'normal');
    const ecfUnit = equatorialToEcfUnit(equ.ra * 15, equ.dec, timestampMs);
    let mag = item.magFallback;
    if (item.body !== Astronomy.Body.Sun) {
      try {
        mag = Astronomy.Illumination(item.body, date).mag;
      } catch {
        mag = item.magFallback;
      }
    } else {
      solarAltitudeDeg = hor.altitude;
      solarEcfUnit = ecfUnit;
    }

    bodies.push({
      id: item.id,
      name: item.name,
      isStar: item.body === Astronomy.Body.Sun,
      ecfUnit,
      azimuthDeg: Number(hor.azimuth.toFixed(1)),
      altitudeDeg: Number(hor.altitude.toFixed(1)),
      magnitude: Number(mag.toFixed(2)),
    });
  }

  return { solarAltitudeDeg, solarEcfUnit, bodies };
}
