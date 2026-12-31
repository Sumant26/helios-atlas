import * as Astronomy from 'astronomy-engine';
import { resolveObjectHeliocentricAu } from './kepler.js';
import { propagateTleAt } from './sgp4.js';
import type { KeplerianElements, TleData } from './schemas.js';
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
    { name: 'Hadley–Apennine (Apollo 15)', agency: 'NASA', year: 1971, latDeg: 26.13, lonDeg: 3.63, notes: 'First lunar roving vehicle J-mission gorge' },
    { name: 'Mons Rümker (Chang’e 5)', agency: 'CNSA', year: 2020, latDeg: 43.06, lonDeg: -51.92, notes: 'Young 2-billion-year mare sample return site' },
    { name: 'Tycho Crater Central Peak', agency: 'Lunar Feature', year: 1968, latDeg: -43.31, lonDeg: -11.36, notes: 'Surveyor 7 bright rayed impact highland' },
  ],
  'planet-mars': [
    { name: 'Jezero Crater (Perseverance)', agency: 'NASA', year: 2021, latDeg: 18.38, lonDeg: 77.58, notes: 'Ancient lake delta & Ingenuity' },
    { name: 'Gale Crater (Curiosity)', agency: 'NASA', year: 2012, latDeg: -5.4, lonDeg: 137.8, notes: 'Aeolis Mons sedimentary clay strata' },
    { name: 'Elysium Planitia (InSight)', agency: 'NASA', year: 2018, latDeg: 4.5, lonDeg: 135.62, notes: 'Seismic marsquake observatory site' },
    { name: 'Utopia Planitia (Zhurong)', agency: 'CNSA', year: 2021, latDeg: 25.1, lonDeg: 109.9, notes: 'Tianwen-1 northern lowlands rover' },
    { name: 'Chryse Planitia (Viking 1)', agency: 'NASA', year: 1976, latDeg: 22.27, lonDeg: -47.95, notes: 'First successful long-duration Mars surface lander' },
    { name: 'Meridiani Planum (Opportunity)', agency: 'NASA', year: 2004, latDeg: -1.95, lonDeg: -5.53, notes: 'Hematite-rich sulfate evaporite plains' },
    { name: 'Olympus Mons Caldera', agency: 'Martian Feature', year: 1971, latDeg: 18.65, lonDeg: -133.8, notes: '21.9 km tallest shield volcano in Solar System' },
    { name: 'Valles Marineris (Coprates)', agency: 'Martian Feature', year: 1971, latDeg: -13.9, lonDeg: -59.2, notes: '4,000 km tectonic canyon system' },
  ],
  'planet-mercury': [
    { name: 'Caloris Basin Plain', agency: 'NASA MESSENGER', year: 2008, latDeg: 30.5, lonDeg: -170.2, notes: '1,550 km giant multi-ring impact basin' },
    { name: 'Hokusai Crater Rays', agency: 'NASA MESSENGER', year: 2011, latDeg: 57.8, lonDeg: 16.8, notes: 'Young rayed northern crater' },
    { name: 'MESSENGER Impact Site', agency: 'NASA', year: 2015, latDeg: 54.4, lonDeg: -149.9, notes: 'End-of-mission spacecraft impact crater' },
  ],
  'planet-venus': [
    { name: 'Venera 13 Landing Site', agency: 'USSR', year: 1982, latDeg: -7.5, lonDeg: 303.0, notes: 'Color basaltic surface panorama (90 bar)' },
    { name: 'Venera 14 Landing Site', agency: 'USSR', year: 1982, latDeg: -13.25, lonDeg: 310.0, notes: 'Tholeiitic basalt plains east of Phoebe Regio' },
    { name: 'Maxwell Montes Peak', agency: 'NASA Magellan', year: 1978, latDeg: 65.2, lonDeg: 3.3, notes: '11 km highest massif on Venus' },
  ],
  'moon-titan': [
    { name: 'Adiri (ESA Huygens Site)', agency: 'ESA/NASA', year: 2005, latDeg: -10.2, lonDeg: 167.6, notes: 'Farthest robotic landing in Solar System' },
    { name: 'Kraken Mare Shore', agency: 'NASA Cassini', year: 2007, latDeg: 68.0, lonDeg: 50.0, notes: 'Largest liquid hydrocarbon sea on Titan' },
  ],
  'planet-earth': [
    { name: 'Satish Dhawan Space Centre (SHAR)', agency: 'ISRO', year: 1971, latDeg: 13.72, lonDeg: 80.23, notes: 'Chandrayaan & Aditya-L1 launch complex' },
    { name: 'Kennedy Space Center (LC-39A)', agency: 'NASA', year: 1967, latDeg: 28.61, lonDeg: -80.6, notes: 'Apollo, Shuttle & Artemis launchpad' },
    { name: 'Guiana Space Centre (Kourou)', agency: 'ESA', year: 1968, latDeg: 5.24, lonDeg: -52.77, notes: 'JWST Ariane 5 equatorial spaceport' },
    { name: 'Baikonur Cosmodrome (Site 1)', agency: 'Roscosmos', year: 1957, latDeg: 45.92, lonDeg: 63.34, notes: 'Sputnik, Vostok 1, and Soyuz crew pad' },
    { name: 'Mauna Kea Observatories', agency: 'WMKO / Subaru / Gemini', year: 1967, latDeg: 19.82, lonDeg: -155.47, notes: '4,207 m premier astronomical summit' },
  ],
  'planet-jupiter': [
    { name: 'Great Red Spot Anticyclone', agency: 'Galileo / Juno', year: 1665, latDeg: -22.0, lonDeg: 0.0, notes: '16,350 km storm larger than Earth' },
  ],
  'planet-saturn': [
    { name: 'North Polar Hexagon', agency: 'Voyager / Cassini', year: 1981, latDeg: 78.0, lonDeg: 0.0, notes: '30,000 km standing Rossby wave jet' },
  ],
  'dwarf-ceres': [
    { name: 'Occator Crater (Cerealia Facula)', agency: 'NASA Dawn', year: 2015, latDeg: 19.82, lonDeg: -120.7, notes: 'Bright sodium-carbonate cryovolcanic salt dome' },
    { name: 'Ahuna Mons Ice Dome', agency: 'NASA Dawn', year: 2015, latDeg: -10.5, lonDeg: -43.8, notes: '4 km high solitary cryovolcanic mountain' },
  ],
  'dwarf-pluto': [
    { name: 'Sputnik Planitia (Tombaugh Regio)', agency: 'NASA New Horizons', year: 2015, latDeg: 25.0, lonDeg: 175.0, notes: 'Convecting nitrogen-ice glacier heart' },
    { name: 'Cthulhu Macula Ridge', agency: 'NASA New Horizons', year: 2015, latDeg: -8.0, lonDeg: 90.0, notes: 'Dark reddish tholin equatorial highlands' },
  ],
  'moon-io': [
    { name: 'Loki Patera Lava Lake', agency: 'NASA Galileo / Juno', year: 1979, latDeg: 13.0, lonDeg: 52.0, notes: '200 km active overturning silicate magma lake' },
    { name: 'Pele Eruptive Plume', agency: 'NASA Voyager / Galileo', year: 1979, latDeg: -18.7, lonDeg: 105.0, notes: '300 km sulfur-dioxide volcanic plume & red ring' },
  ],
  'moon-europa': [
    { name: 'Conamara Chaos', agency: 'NASA Galileo', year: 1998, latDeg: 9.7, lonDeg: 88.0, notes: 'Refrozen icy plates drifted above subsurface ocean' },
  ],
  'moon-enceladus': [
    { name: 'Damascus Sulcus Tiger Stripes', agency: 'NASA Cassini', year: 2005, latDeg: -80.5, lonDeg: 70.0, notes: 'Cryovolcanic geysers venting ocean plumes' },
  ],
  'neo-bennu': [
    { name: 'Nightingale Crater (OSIRIS-REx)', agency: 'NASA', year: 2020, latDeg: 56.0, lonDeg: 42.0, notes: 'Fresh carbon-rich sample collection crater' },
  ],
  'ast-ryugu': [
    { name: 'Sciori Crater (Hayabusa2)', agency: 'JAXA', year: 2019, latDeg: 23.0, lonDeg: 303.0, notes: 'Artificial SCI impact crater & sample site' },
  ],
  'comet-67p': [
    { name: 'Agilkia Landing Site (Philae)', agency: 'ESA', year: 2014, latDeg: 12.0, lonDeg: 25.0, notes: 'Historic first soft comet touchdown site' },
  ],
};

export interface WorldSurfaceEnvironment {
  rotationPeriodHours: number;
  gravityMs2: number;
  gravityEarthG: number;
  radiusKm: number;
  massLabel: string;
  meanSolarDistanceAu: number;
  solarConstantWm2: number;
  axialTiltDeg: number;
  poleRaDeg: number;
  poleDecDeg: number;
  surfacePressure: string;
  atmosphereComposition: string;
  avgTempK: string;
  skyNote: string;
  realSurfaceImageUrl?: string;
}

export const PLANETARY_SURFACE_ENVIRONMENTS: Record<string, WorldSurfaceEnvironment> = {
  'planet-earth': {
    rotationPeriodHours: 23.9345,
    gravityMs2: 9.81,
    gravityEarthG: 1.0,
    radiusKm: 6371,
    massLabel: '5.972 × 10²⁴ kg',
    meanSolarDistanceAu: 1.0,
    solarConstantWm2: 1361,
    axialTiltDeg: 23.44,
    poleRaDeg: 0.0,
    poleDecDeg: 90.0,
    surfacePressure: '1.013 bar',
    atmosphereComposition: '78% N₂, 21% O₂, 0.9% Ar',
    avgTempK: '288 K (+15 °C)',
    skyNote: 'Rayleigh sapphire sky & tropospheric water vapor',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/iss065e000285/iss065e000285~medium.jpg',
  },
  'moon-luna': {
    rotationPeriodHours: 655.728,
    gravityMs2: 1.62,
    gravityEarthG: 0.165,
    radiusKm: 1737.4,
    massLabel: '7.342 × 10²² kg',
    meanSolarDistanceAu: 1.0,
    solarConstantWm2: 1361,
    axialTiltDeg: 6.68,
    poleRaDeg: 270.0,
    poleDecDeg: 66.54,
    surfacePressure: '< 10⁻¹⁴ bar (Exosphere)',
    atmosphereComposition: 'Trace Ar, He, Ne',
    avgTempK: '220 K (-53 °C)',
    skyNote: 'Airless vacuum; stars and 1.9° Earth shine at solar noon',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/as11-40-5903/as11-40-5903~medium.jpg',
  },
  'planet-mars': {
    rotationPeriodHours: 24.6229,
    gravityMs2: 3.72,
    gravityEarthG: 0.379,
    radiusKm: 3389.5,
    massLabel: '6.417 × 10²³ kg',
    meanSolarDistanceAu: 1.524,
    solarConstantWm2: 586,
    axialTiltDeg: 25.19,
    poleRaDeg: 317.68,
    poleDecDeg: 52.89,
    surfacePressure: '0.006 bar',
    atmosphereComposition: '95.3% CO₂, 2.6% N₂, 1.9% Ar',
    avgTempK: '210 K (-63 °C)',
    skyNote: 'Butterscotch iron-oxide dust scattering with blue sunsets',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA24420/PIA24420~medium.jpg',
  },
  'planet-mercury': {
    rotationPeriodHours: 1407.6,
    gravityMs2: 3.7,
    gravityEarthG: 0.377,
    radiusKm: 2439.7,
    massLabel: '3.301 × 10²³ kg',
    meanSolarDistanceAu: 0.387,
    solarConstantWm2: 9083,
    axialTiltDeg: 0.034,
    poleRaDeg: 281.01,
    poleDecDeg: 61.45,
    surfacePressure: '< 10⁻¹⁴ bar (Exosphere)',
    atmosphereComposition: 'Sputtered O₂, Na, H₂, He',
    avgTempK: '440 K (+167 °C)',
    skyNote: 'Hard vacuum sky with a blazing ~1.4° Sun',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA15162/PIA15162~medium.jpg',
  },
  'planet-venus': {
    rotationPeriodHours: -5832.5,
    gravityMs2: 8.87,
    gravityEarthG: 0.904,
    radiusKm: 6051.8,
    massLabel: '4.867 × 10²⁴ kg',
    meanSolarDistanceAu: 0.723,
    solarConstantWm2: 2601,
    axialTiltDeg: 177.36,
    poleRaDeg: 272.76,
    poleDecDeg: 67.16,
    surfacePressure: '92.0 bar',
    atmosphereComposition: '96.5% CO₂, 3.5% N₂, H₂SO₄ clouds',
    avgTempK: '737 K (+464 °C)',
    skyNote: 'Supercritical amber CO₂ haze diffusing direct sunlight',
    realSurfaceImageUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/c7/Venera_13_color_surface.jpg/640px-Venera_13_color_surface.jpg',
  },
  'planet-jupiter': {
    rotationPeriodHours: 9.925,
    gravityMs2: 24.79,
    gravityEarthG: 2.528,
    radiusKm: 69911,
    massLabel: '1.898 × 10²⁷ kg',
    meanSolarDistanceAu: 5.204,
    solarConstantWm2: 50.3,
    axialTiltDeg: 3.13,
    poleRaDeg: 268.06,
    poleDecDeg: 64.5,
    surfacePressure: '1.0 bar Cloud Deck',
    atmosphereComposition: '89.8% H₂, 10.2% He, NH₃ clouds',
    avgTempK: '165 K (-108 °C)',
    skyNote: 'Ammonia-cloud deck orbited by bright Galilean moons',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA22946/PIA22946~medium.jpg',
  },
  'planet-saturn': {
    rotationPeriodHours: 10.656,
    gravityMs2: 10.44,
    gravityEarthG: 1.065,
    radiusKm: 58232,
    massLabel: '5.683 × 10²⁶ kg',
    meanSolarDistanceAu: 9.583,
    solarConstantWm2: 14.8,
    axialTiltDeg: 26.73,
    poleRaDeg: 40.59,
    poleDecDeg: 83.54,
    surfacePressure: '1.0 bar Cloud Deck',
    atmosphereComposition: '96.3% H₂, 3.25% He, CH₄',
    avgTempK: '134 K (-139 °C)',
    skyNote: 'Golden ammonia haze arched across the sky by icy rings',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA17172/PIA17172~medium.jpg',
  },
  'planet-uranus': {
    rotationPeriodHours: -17.24,
    gravityMs2: 8.69,
    gravityEarthG: 0.886,
    radiusKm: 25362,
    massLabel: '8.681 × 10²⁵ kg',
    meanSolarDistanceAu: 19.22,
    solarConstantWm2: 3.69,
    axialTiltDeg: 97.77,
    poleRaDeg: 257.31,
    poleDecDeg: -15.18,
    surfacePressure: '1.0 bar Cloud Deck',
    atmosphereComposition: '82.5% H₂, 15.2% He, 2.3% CH₄',
    avgTempK: '76 K (-197 °C)',
    skyNote: 'Cyan methane haze under extreme 98° seasonal tilt',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA18182/PIA18182~medium.jpg',
  },
  'planet-neptune': {
    rotationPeriodHours: 16.11,
    gravityMs2: 11.15,
    gravityEarthG: 1.137,
    radiusKm: 24622,
    massLabel: '1.024 × 10²⁶ kg',
    meanSolarDistanceAu: 30.11,
    solarConstantWm2: 1.5,
    axialTiltDeg: 28.32,
    poleRaDeg: 299.3,
    poleDecDeg: 42.95,
    surfacePressure: '1.0 bar Cloud Deck',
    atmosphereComposition: '80% H₂, 19% He, 1.5% CH₄',
    avgTempK: '72 K (-201 °C)',
    skyNote: 'Cobalt methane troposphere beneath a tiny 0.018° Sun',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA01492/PIA01492~medium.jpg',
  },
  'moon-titan': {
    rotationPeriodHours: 382.68,
    gravityMs2: 1.352,
    gravityEarthG: 0.138,
    radiusKm: 2574.7,
    massLabel: '1.345 × 10²³ kg',
    meanSolarDistanceAu: 9.583,
    solarConstantWm2: 14.8,
    axialTiltDeg: 0.3,
    poleRaDeg: 39.48,
    poleDecDeg: 83.43,
    surfacePressure: '1.45 bar',
    atmosphereComposition: '94.2% N₂, 5.65% CH₄, H₂',
    avgTempK: '94 K (-179 °C)',
    skyNote: 'Dense orange organic tholin photochemical haze over methane dunes',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA07232/PIA07232~medium.jpg',
  },
  'dwarf-pluto': {
    rotationPeriodHours: -153.29,
    gravityMs2: 0.62,
    gravityEarthG: 0.063,
    radiusKm: 1188.3,
    massLabel: '1.303 × 10²² kg',
    meanSolarDistanceAu: 39.48,
    solarConstantWm2: 0.87,
    axialTiltDeg: 122.53,
    poleRaDeg: 132.99,
    poleDecDeg: -6.16,
    surfacePressure: '10⁻⁵ bar',
    atmosphereComposition: '99% N₂, 0.25% CH₄, 0.05% CO',
    avgTempK: '44 K (-229 °C)',
    skyNote: 'Cryogenic N₂-ice horizon illuminated by a bright star-like Sun',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA19952/PIA19952~medium.jpg',
  },
  'dwarf-ceres': {
    rotationPeriodHours: 9.074,
    gravityMs2: 0.28,
    gravityEarthG: 0.029,
    radiusKm: 469.7,
    massLabel: '9.383 × 10²⁰ kg',
    meanSolarDistanceAu: 2.77,
    solarConstantWm2: 177,
    axialTiltDeg: 4.0,
    poleRaDeg: 291.42,
    poleDecDeg: 66.76,
    surfacePressure: 'Vacuum (Transient H₂O)',
    atmosphereComposition: 'Transient water-vapor plumes',
    avgTempK: '168 K (-105 °C)',
    skyNote: 'Airless Main Belt dwarf planet horizon',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA20350/PIA20350~medium.jpg',
  },
  'moon-io': {
    rotationPeriodHours: 42.459,
    gravityMs2: 1.796,
    gravityEarthG: 0.183,
    radiusKm: 1821.6,
    massLabel: '8.932 × 10²² kg',
    meanSolarDistanceAu: 5.204,
    solarConstantWm2: 50.3,
    axialTiltDeg: 0.05,
    poleRaDeg: 268.05,
    poleDecDeg: 64.5,
    surfacePressure: '~10⁻⁹ bar',
    atmosphereComposition: '90%+ SO₂ volcanic plumes',
    avgTempK: '110 K (-163 °C)',
    skyNote: 'Airless sulfur sky dominated by a ~19° banded Jupiter',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA02308/PIA02308~medium.jpg',
  },
  'moon-europa': {
    rotationPeriodHours: 85.228,
    gravityMs2: 1.315,
    gravityEarthG: 0.134,
    radiusKm: 1560.8,
    massLabel: '4.799 × 10²² kg',
    meanSolarDistanceAu: 5.204,
    solarConstantWm2: 50.3,
    axialTiltDeg: 0.47,
    poleRaDeg: 268.08,
    poleDecDeg: 64.51,
    surfacePressure: '~10⁻¹² bar',
    atmosphereComposition: 'Radiolytic O₂ exosphere',
    avgTempK: '102 K (-171 °C)',
    skyNote: 'Fractured water-ice crust beneath an ~11.8° Jupiter',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA19048/PIA19048~medium.jpg',
  },
  'moon-enceladus': {
    rotationPeriodHours: 32.885,
    gravityMs2: 0.113,
    gravityEarthG: 0.0115,
    radiusKm: 252.1,
    massLabel: '1.08 × 10²⁰ kg',
    meanSolarDistanceAu: 9.583,
    solarConstantWm2: 14.8,
    axialTiltDeg: 0.02,
    poleRaDeg: 40.66,
    poleDecDeg: 83.52,
    surfacePressure: 'Cryo-Plume Trace',
    atmosphereComposition: '91% H₂O, 4% N₂, 3.2% CO₂, 1.7% CH₄',
    avgTempK: '75 K (-198 °C)',
    skyNote: 'Fresh snow-ice horizon under an ~28° ringed Saturn',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA17202/PIA17202~medium.jpg',
  },
  'moon-phobos': {
    rotationPeriodHours: 7.654,
    gravityMs2: 0.0057,
    gravityEarthG: 0.00058,
    radiusKm: 11.27,
    massLabel: '1.066 × 10¹⁶ kg',
    meanSolarDistanceAu: 1.524,
    solarConstantWm2: 586,
    axialTiltDeg: 1.09,
    poleRaDeg: 317.68,
    poleDecDeg: 52.9,
    surfacePressure: 'Vacuum',
    atmosphereComposition: 'None',
    avgTempK: '233 K (-40 °C)',
    skyNote: 'Grooved carbonaceous regolith under a ~41° red Mars',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA10368/PIA10368~medium.jpg',
  },
  'moon-deimos': {
    rotationPeriodHours: 30.312,
    gravityMs2: 0.003,
    gravityEarthG: 0.0003,
    radiusKm: 6.2,
    massLabel: '1.476 × 10¹⁵ kg',
    meanSolarDistanceAu: 1.524,
    solarConstantWm2: 586,
    axialTiltDeg: 0.93,
    poleRaDeg: 316.65,
    poleDecDeg: 53.52,
    surfacePressure: 'Vacuum',
    atmosphereComposition: 'None',
    avgTempK: '233 K (-40 °C)',
    skyNote: 'Airless cratered horizon with a ~16.6° disk of Mars',
    realSurfaceImageUrl: 'https://images-assets.nasa.gov/image/PIA11826/PIA11826~medium.jpg',
  },
};

export function getWorldRotationHours(bodyId: string): number {
  return PLANETARY_SURFACE_ENVIRONMENTS[bodyId]?.rotationPeriodHours ?? 24.0;
}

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
  category: string;
  isStar: boolean;
  ecfUnit: [number, number, number];
  azimuthDeg: number;
  altitudeDeg: number;
  magnitude: number;
  distanceKm: number;
  distanceAu: number;
  lightTimeSec: number;
  angularDiameterDeg: number;
  illuminationPct: number;
  radiusKm: number;
  colorHex?: string;
}

export interface HorizonObserverBasis {
  eye: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  north: [number, number, number];
  east: [number, number, number];
}

export interface WorldHorizonSkyReport {
  bodyId: string;
  solarAltitudeDeg: number;
  solarAzimuthDeg: number;
  solarDistanceAu: number;
  solarConstantWm2: number;
  solarEcfUnit: [number, number, number];
  bodies: HorizonSkyBody[];
  observerBasis?: HorizonObserverBasis;
  spinRad?: number;
}

export interface HorizonCatalogBodyRef {
  id: string;
  name: string;
  category: string;
  scale: string;
  parentId?: string;
  radiusKm?: number;
  colorHex?: string;
  kepler?: KeplerianElements;
  position?: { x: number; y: number; z: number; unit: string };
  metrics?: Record<string, string | number | boolean>;
}

const DEFAULT_RADIUS_KM: Record<string, number> = {
  sol: 696_340,
  'planet-mercury': 2439.7,
  'planet-venus': 6051.8,
  'planet-earth': 6371.0,
  'moon-luna': 1737.4,
  'planet-mars': 3389.5,
  'moon-phobos': 11.27,
  'moon-deimos': 6.2,
  'dwarf-ceres': 469.7,
  'planet-jupiter': 69911,
  'moon-io': 1821.6,
  'moon-europa': 1560.8,
  'moon-ganymede': 2634.1,
  'moon-callisto': 2410.3,
  'planet-saturn': 58232,
  'moon-enceladus': 252.1,
  'moon-titan': 2574.7,
  'planet-uranus': 25362,
  'planet-neptune': 24622,
  'moon-triton': 1353.4,
  'dwarf-pluto': 1188.3,
};

const ABS_MAG_H0: Record<string, number> = {
  'planet-mercury': -0.61,
  'planet-venus': -4.38,
  'planet-earth': -3.86,
  'moon-luna': 0.21,
  'planet-mars': -1.6,
  'moon-phobos': 11.8,
  'moon-deimos': 12.89,
  'dwarf-ceres': 3.34,
  'planet-jupiter': -9.4,
  'moon-io': -1.68,
  'moon-europa': -1.41,
  'moon-ganymede': -2.09,
  'moon-callisto': -1.05,
  'planet-saturn': -8.91,
  'moon-titan': -1.28,
  'moon-enceladus': 2.1,
  'planet-uranus': -7.11,
  'planet-neptune': -6.94,
  'moon-triton': -1.24,
  'dwarf-pluto': -0.45,
};

const HORIZON_SKY_CATALOG: Array<{
  id: string;
  name: string;
  body: Astronomy.Body;
  magFallback: number;
  colorHex: string;
}> = [
  { id: 'sol', name: 'Sun', body: Astronomy.Body.Sun, magFallback: -26.74, colorHex: '#fde047' },
  { id: 'moon-luna', name: 'Moon', body: Astronomy.Body.Moon, magFallback: -12.0, colorHex: '#e2e8f0' },
  { id: 'planet-mercury', name: 'Mercury', body: Astronomy.Body.Mercury, magFallback: -0.4, colorHex: '#a8a29e' },
  { id: 'planet-venus', name: 'Venus', body: Astronomy.Body.Venus, magFallback: -4.1, colorHex: '#fde68a' },
  { id: 'planet-mars', name: 'Mars', body: Astronomy.Body.Mars, magFallback: 0.4, colorHex: '#f97316' },
  { id: 'planet-jupiter', name: 'Jupiter', body: Astronomy.Body.Jupiter, magFallback: -2.2, colorHex: '#fed7aa' },
  { id: 'planet-saturn', name: 'Saturn', body: Astronomy.Body.Saturn, magFallback: 0.6, colorHex: '#fde047' },
  { id: 'planet-uranus', name: 'Uranus', body: Astronomy.Body.Uranus, magFallback: 5.7, colorHex: '#67e8f9' },
  { id: 'planet-neptune', name: 'Neptune', body: Astronomy.Body.Neptune, magFallback: 7.8, colorHex: '#60a5fa' },
];

const OBLIQUITY_RAD = degToRad(23.439291);
const COS_OBL = Math.cos(OBLIQUITY_RAD);
const SIN_OBL = Math.sin(OBLIQUITY_RAD);

function eclipticAuToEqjAu(x: number, y: number, z: number): [number, number, number] {
  return [x, y * COS_OBL - z * SIN_OBL, y * SIN_OBL + z * COS_OBL];
}

function getEqjHelioAu(
  id: string,
  date: Date,
  timestampMs: number,
  lookupById?: Map<string, HorizonCatalogBodyRef>,
): [number, number, number] | null {
  if (id === 'sol') return [0, 0, 0];
  const astroBodyMap: Record<string, Astronomy.Body> = {
    'planet-mercury': Astronomy.Body.Mercury,
    'planet-venus': Astronomy.Body.Venus,
    'planet-earth': Astronomy.Body.Earth,
    'planet-mars': Astronomy.Body.Mars,
    'planet-jupiter': Astronomy.Body.Jupiter,
    'planet-saturn': Astronomy.Body.Saturn,
    'planet-uranus': Astronomy.Body.Uranus,
    'planet-neptune': Astronomy.Body.Neptune,
    'dwarf-pluto': Astronomy.Body.Pluto,
  };
  const b = astroBodyMap[id];
  if (b !== undefined) {
    const hv = Astronomy.HelioVector(b, date);
    return [hv.x, hv.y, hv.z];
  }
  if (id === 'moon-luna') {
    const eh = Astronomy.HelioVector(Astronomy.Body.Earth, date);
    const gm = Astronomy.GeoVector(Astronomy.Body.Moon, date, true);
    return [eh.x + gm.x, eh.y + gm.y, eh.z + gm.z];
  }
  const entry = lookupById?.get(id);
  if (!entry || !lookupById) return null;
  const parentBody = entry.parentId ? astroBodyMap[entry.parentId] : undefined;
  if (parentBody !== undefined && entry.kepler) {
    // Combine true AstronomyEngine host position with true planetocentric moon offset
    const parentHv = Astronomy.HelioVector(parentBody, date);
    const localState = resolveObjectHeliocentricAu({ ...entry, parentId: undefined }, lookupById, timestampMs);
    if (!localState) return null;
    const eqLocal = eclipticAuToEqjAu(localState.xAu, localState.yAu, localState.zAu);
    return [parentHv.x + eqLocal[0], parentHv.y + eqLocal[1], parentHv.z + eqLocal[2]];
  }
  const st = resolveObjectHeliocentricAu(entry, lookupById, timestampMs);
  if (!st) return null;
  return eclipticAuToEqjAu(st.xAu, st.yAu, st.zAu);
}

/**
 * Computes real topocentric azimuth/altitude, distance, light-time, angular diameter,
 * illumination, and Earth-Fixed 3D sky directions for the Sun, Moon, and bright planets
 * seen from `(latDeg, lonDeg)` on Earth at `timestampMs`.
 */
export function computeHorizonSkyBodies(
  latDeg: number,
  lonDeg: number,
  timestampMs: number,
): {
  solarAltitudeDeg: number;
  solarAzimuthDeg: number;
  solarDistanceAu: number;
  solarConstantWm2: number;
  solarEcfUnit: [number, number, number];
  bodies: HorizonSkyBody[];
} {
  const date = new Date(timestampMs);
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  const bodies: HorizonSkyBody[] = [];
  let solarAltitudeDeg = -45;
  let solarAzimuthDeg = 0;
  let solarDistanceAu = 1.0;
  let solarEcfUnit: [number, number, number] = [1, 0, 0];

  for (const item of HORIZON_SKY_CATALOG) {
    const equ = Astronomy.Equator(item.body, date, observer, true, true);
    const hor = Astronomy.Horizon(date, observer, equ.ra, equ.dec, 'normal');
    const ecfUnit = equatorialToEcfUnit(equ.ra * 15, equ.dec, timestampMs);
    const geoVec = Astronomy.GeoVector(item.body, date, true);
    const distAu = Math.max(1e-6, Math.hypot(geoVec.x, geoVec.y, geoVec.z));
    const distKm = distAu * AU_IN_KM_E;
    const radiusKm = DEFAULT_RADIUS_KM[item.id] ?? 1000;
    const angularDiameterDeg = 2 * radToDeg(Math.atan2(radiusKm, distKm));

    let mag = item.magFallback;
    let illumPct = 100;
    if (item.body !== Astronomy.Body.Sun) {
      try {
        const ill = Astronomy.Illumination(item.body, date);
        mag = ill.mag;
        illumPct = ill.phase_fraction * 100;
      } catch {
        mag = item.magFallback;
      }
    } else {
      solarAltitudeDeg = hor.altitude;
      solarAzimuthDeg = hor.azimuth;
      solarDistanceAu = distAu;
      solarEcfUnit = ecfUnit;
    }

    bodies.push({
      id: item.id,
      name: item.name,
      category: item.id === 'sol' ? 'star' : item.id === 'moon-luna' ? 'moon' : 'planet',
      isStar: item.body === Astronomy.Body.Sun,
      ecfUnit,
      azimuthDeg: Number(hor.azimuth.toFixed(1)),
      altitudeDeg: Number(hor.altitude.toFixed(1)),
      magnitude: Number(mag.toFixed(2)),
      distanceKm: Math.round(distKm),
      distanceAu: Number(distAu.toFixed(6)),
      lightTimeSec: Number((distKm / 299_792.458).toFixed(2)),
      angularDiameterDeg: Number(angularDiameterDeg.toFixed(5)),
      illuminationPct: Number(illumPct.toFixed(1)),
      radiusKm,
      colorHex: item.colorHex,
    });
  }

  const solarConstantWm2 = Number((1361 / (solarDistanceAu * solarDistanceAu)).toFixed(1));
  return {
    solarAltitudeDeg,
    solarAzimuthDeg: Number(solarAzimuthDeg.toFixed(1)),
    solarDistanceAu: Number(solarDistanceAu.toFixed(4)),
    solarConstantWm2,
    solarEcfUnit,
    bodies,
  };
}

/**
 * Computes astronomically accurate topocentric sky directions, real physical distances (km/AU),
 * true angular diameters, apparent magnitudes, and illumination seen from ANY Solar System world
 * at surface coordinates `(latDeg, lonDeg)` using J2000 Equatorial + IAU pole orientation.
 */
export function computeWorldHorizonSkyBodies(
  bodyId: string,
  latDeg: number,
  lonDeg: number,
  timestampMs: number,
  catalogObjects: HorizonCatalogBodyRef[] = [],
): WorldHorizonSkyReport {
  if (bodyId === 'planet-earth') {
    const earthRep = computeHorizonSkyBodies(latDeg, lonDeg, timestampMs);
    return {
      bodyId,
      ...earthRep,
    };
  }

  const date = new Date(timestampMs);
  const lookupById = new Map<string, HorizonCatalogBodyRef>();
  for (const o of catalogObjects) lookupById.set(o.id, o);

  const env = PLANETARY_SURFACE_ENVIRONMENTS[bodyId];
  const hostRadiusKm = lookupById.get(bodyId)?.radiusKm ?? DEFAULT_RADIUS_KM[bodyId] ?? 1800;
  const poleRa = degToRad(env?.poleRaDeg ?? 270.0);
  const poleDec = degToRad(env?.poleDecDeg ?? 66.5);
  const rotHours = getWorldRotationHours(bodyId);
  // Continuous sidereal rotation around the body's IAU north pole since J2000
  const hoursSinceJ2000 = (timestampMs - Date.UTC(2000, 0, 1, 12, 0, 0)) / 3_600_000;
  const spinRad = ((hoursSinceJ2000 / rotHours) * Math.PI * 2) % (Math.PI * 2);

  // Orthonormal IAU body frame in J2000 Equatorial (EQJ) coordinates
  const zAxis: [number, number, number] = [
    Math.cos(poleDec) * Math.cos(poleRa),
    Math.cos(poleDec) * Math.sin(poleRa),
    Math.sin(poleDec),
  ];
  const refVec: [number, number, number] = Math.abs(zAxis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const cross = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const norm = (v: [number, number, number]): [number, number, number] => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const xAxis = norm(cross(refVec, zAxis));
  const yAxis = norm(cross(zAxis, xAxis));

  const latR = degToRad(latDeg);
  const lonR = degToRad(lonDeg) + spinRad;
  const cLat = Math.cos(latR);
  const sLat = Math.sin(latR);
  const cLon = Math.cos(lonR);
  const sLon = Math.sin(lonR);

  const up: [number, number, number] = norm([
    (xAxis[0] * cLon + yAxis[0] * sLon) * cLat + zAxis[0] * sLat,
    (xAxis[1] * cLon + yAxis[1] * sLon) * cLat + zAxis[1] * sLat,
    (xAxis[2] * cLon + yAxis[2] * sLon) * cLat + zAxis[2] * sLat,
  ]);
  const east: [number, number, number] = norm([
    -xAxis[0] * sLon + yAxis[0] * cLon,
    -xAxis[1] * sLon + yAxis[1] * cLon,
    -xAxis[2] * sLon + yAxis[2] * cLon,
  ]);
  const north: [number, number, number] = norm(cross(up, east));

  const hostHelio = getEqjHelioAu(bodyId, date, timestampMs, lookupById) ?? [1.5, 0, 0];
  const observerOffsetAu = hostRadiusKm / AU_IN_KM_E;
  const obsPosAu: [number, number, number] = [
    hostHelio[0] + up[0] * observerOffsetAu,
    hostHelio[1] + up[1] * observerOffsetAu,
    hostHelio[2] + up[2] * observerOffsetAu,
  ];
  const solarDistanceAu = Math.max(0.01, Math.hypot(hostHelio[0], hostHelio[1], hostHelio[2]));
  const solarConstantWm2 = Number((1361 / (solarDistanceAu * solarDistanceAu)).toFixed(1));

  // Target candidate list: Sun, major planets, Luna, sister moons/parent around same planet, Pluto/Ceres
  const hostObj = lookupById.get(bodyId);
  const rootParentId = hostObj?.parentId;
  const targetIds = new Set<string>([
    'sol',
    'planet-mercury',
    'planet-venus',
    'planet-earth',
    'moon-luna',
    'planet-mars',
    'planet-jupiter',
    'planet-saturn',
    'planet-uranus',
    'planet-neptune',
    'dwarf-pluto',
    'dwarf-ceres',
  ]);
  for (const o of catalogObjects) {
    if (o.id === rootParentId) targetIds.add(o.id);
    if (o.category === 'moon' && (o.parentId === bodyId || (rootParentId && o.parentId === rootParentId))) {
      targetIds.add(o.id);
    }
  }
  targetIds.delete(bodyId);

  const bodies: HorizonSkyBody[] = [];
  let solarAltitudeDeg = -45;
  let solarAzimuthDeg = 0;
  let solarEcfUnit: [number, number, number] = [1, 0, 0];

  for (const tid of targetIds) {
    const tHelio = getEqjHelioAu(tid, date, timestampMs, lookupById);
    if (!tHelio) continue;
    const dx = tHelio[0] - obsPosAu[0];
    const dy = tHelio[1] - obsPosAu[1];
    const dz = tHelio[2] - obsPosAu[2];
    const distAu = Math.max(1e-8, Math.hypot(dx, dy, dz));
    const dirUnit: [number, number, number] = [dx / distAu, dy / distAu, dz / distAu];
    const distKm = distAu * AU_IN_KM_E;

    const uDot = dirUnit[0] * up[0] + dirUnit[1] * up[1] + dirUnit[2] * up[2];
    const nDot = dirUnit[0] * north[0] + dirUnit[1] * north[1] + dirUnit[2] * north[2];
    const eDot = dirUnit[0] * east[0] + dirUnit[1] * east[1] + dirUnit[2] * east[2];
    const altDeg = radToDeg(Math.asin(Math.max(-1, Math.min(1, uDot))));
    const azDeg = ((radToDeg(Math.atan2(eDot, nDot)) % 360) + 360) % 360;

    const tEntry = lookupById.get(tid);
    const tRadiusKm = tEntry?.radiusKm ?? DEFAULT_RADIUS_KM[tid] ?? 1000;
    const angularDiameterDeg = 2 * radToDeg(Math.atan2(tRadiusKm, distKm));

    let mag = 0;
    let illumPct = 100;
    if (tid === 'sol') {
      mag = Number((-26.74 + 5 * Math.log10(distAu)).toFixed(2));
      solarAltitudeDeg = altDeg;
      solarAzimuthDeg = azDeg;
      solarEcfUnit = dirUnit;
    } else {
      const rSunAu = Math.max(0.05, Math.hypot(tHelio[0], tHelio[1], tHelio[2]));
      // Phase angle alpha between Sun-Target vector and Observer-Target vector
      const cosAlpha =
        (tHelio[0] * (tHelio[0] - obsPosAu[0]) +
          tHelio[1] * (tHelio[1] - obsPosAu[1]) +
          tHelio[2] * (tHelio[2] - obsPosAu[2])) /
        (rSunAu * distAu);
      const alphaDeg = radToDeg(Math.acos(Math.max(-1, Math.min(1, cosAlpha))));
      illumPct = 50 * (1 + Math.cos(degToRad(alphaDeg)));
      const h0 = ABS_MAG_H0[tid] ?? 0;
      mag = h0 + 5 * Math.log10(rSunAu * distAu) + 0.028 * alphaDeg;
    }

    const skyRef = HORIZON_SKY_CATALOG.find((h) => h.id === tid);
    bodies.push({
      id: tid,
      name: tEntry?.name ?? skyRef?.name ?? tid,
      category: tEntry?.category ?? (tid === 'sol' ? 'star' : tid.startsWith('moon-') ? 'moon' : 'planet'),
      isStar: tid === 'sol',
      ecfUnit: dirUnit,
      azimuthDeg: Number(azDeg.toFixed(1)),
      altitudeDeg: Number(altDeg.toFixed(1)),
      magnitude: Number(mag.toFixed(2)),
      distanceKm: Math.round(distKm),
      distanceAu: Number(distAu.toFixed(6)),
      lightTimeSec: Number((distKm / 299_792.458).toFixed(2)),
      angularDiameterDeg: Number(angularDiameterDeg.toFixed(5)),
      illuminationPct: Number(illumPct.toFixed(1)),
      radiusKm: tRadiusKm,
      colorHex: tEntry?.colorHex ?? skyRef?.colorHex,
    });
  }

  return {
    bodyId,
    solarAltitudeDeg: Number(solarAltitudeDeg.toFixed(1)),
    solarAzimuthDeg: Number(solarAzimuthDeg.toFixed(1)),
    solarDistanceAu: Number(solarDistanceAu.toFixed(4)),
    solarConstantWm2,
    solarEcfUnit,
    bodies: bodies.sort((a, b) => b.altitudeDeg - a.altitudeDeg),
    observerBasis: {
      eye: [0, 0, 0],
      target: [north[0] * 140, north[1] * 140, north[2] * 140],
      up,
      north,
      east,
    },
    spinRad,
  };
}
