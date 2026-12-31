import { describe, expect, it } from 'vitest';
import {
  BASELINE_SPACE_OBJECTS,
  BASELINE_TELESCOPE_POINTINGS,
  CONSTELLATION_DEFINITIONS,
  CONSTELLATION_OBJECTS,
  CURATED_CAPTURED_PHOTOS,
  J2000_JD,
  buildCloseFlybyEncounterPath,
  buildEclipticPlanePoints,
  buildGalacticPlanePoints,
  buildIcsCalendarEvent,
  buildMultiEventIcsCalendar,
  buildSatelliteFootprintCircle,
  buildTerminatorPolygon,
  compareSpaceObjects,
  computeAuroraOvalRings,
  computeCityAstronomicalEvents,
  computeCosmologySnapshot,
  computeDeepSkyDomeTargets,
  computeHohmannTransfer,
  computePorkchopGrid,
  computeMeridianFlipCountdown,
  computePlanetaryEventsCalendar,
  computePolarConstellationsDome,
  computePolarisHourAngleClock,
  computeCometVisibilityCurve,
  computeEclipticDomeArc,
  computeEquatorialDomeArc,
  computeGmstRad,
  computeHorizonSkyBodies,
  computeWorldHorizonSkyBodies,
  computeSatelliteDoppler,
  computeSatelliteSkyReport,
  computeSolarEclipseShadowInfo,
  computeSubsolarPoint,
  computeTargetAltitudeCurve,
  computeTwilightFlareWindows,
  estimateBortleLimitingMag,
  equatorialToEcfUnit,
  getActiveMeteorShowers,
  getBrightPlanetsSkyStatus,
  getCityConstellationsStatus,
  interpolateFlybyPositionLd,
  interpolateTrajectory,
  isSatelliteSunlitAt,
  julianDateToMs,
  msToJulianDate,
  parseHorizonsVectors,
  PLANETARY_INTERIOR_STRUCTURES,
  PLANETARY_SURFACE_LANDMARKS,
  getBodyInteriorProfile,
  propagateKeplerianAu,
  propagateTleAt,
  queryTonightSkyPlanner,
  resolveObjectHeliocentricAu,
  sampleKeplerOrbitAu,
  sampleSatelliteGroundTrack,
  sampleSatelliteOrbit,
  sampleSatellitePassArc,
  solveEccentricAnomaly,
  SOLAR_SYSTEM_MOONS,
} from '../src/index.js';

describe('@helios/astro-core astrodynamics', () => {
  it('converts between Unix ms and Julian Date accurately at J2000', () => {
    const j2000Ms = julianDateToMs(J2000_JD);
    expect(new Date(j2000Ms).toISOString()).toBe('2000-01-01T12:00:00.000Z');
    expect(msToJulianDate(j2000Ms)).toBeCloseTo(J2000_JD, 10);
  });

  it('solves Kepler equation to sub-picoradian precision', () => {
    const M = 1.234567;
    const e = 0.65;
    const E = solveEccentricAnomaly(M, e);
    const residual = E - e * Math.sin(E) - M;
    expect(Math.abs(residual)).toBeLessThan(1e-11);
  });

  it('propagates Earth J2000 elements to ~1 AU and ~29.8 km/s', () => {
    const earth = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'planet-earth');
    if (!earth?.kepler) throw new Error('Missing Earth baseline kepler elements');
    const state = propagateKeplerianAu(earth.kepler, julianDateToMs(J2000_JD));
    expect(state.distanceSunAu).toBeGreaterThan(0.98);
    expect(state.distanceSunAu).toBeLessThan(1.02);
    expect(state.speedKmS).toBeGreaterThan(29);
    expect(state.speedKmS).toBeLessThan(31);
  });

  it('samples a full closed Keplerian orbit path', () => {
    const mars = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'planet-mars');
    if (!mars?.kepler) throw new Error('Missing Mars baseline kepler elements');
    const pts = sampleKeplerOrbitAu(mars.kepler, Date.now(), 64);
    expect(pts).toHaveLength(65);
    const p0 = pts[0];
    const pLast = pts[64];
    if (!p0 || !pLast) throw new Error('Expected boundary orbit points');
    expect(Math.hypot(p0.x - pLast.x, p0.y - pLast.y)).toBeLessThan(1e-3);
  });

  it('propagates ISS TLE via SGP4 and samples ground track', () => {
    const iss = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'sat-iss');
    if (!iss?.tle) throw new Error('Missing ISS baseline TLE');
    const t = Date.parse(iss.tle.epochIso);
    const sat = propagateTleAt(iss.tle, t);
    if (!sat) throw new Error('Expected valid SGP4 state for ISS');
    expect(sat.altKm).toBeGreaterThan(350);
    expect(sat.altKm).toBeLessThan(480);
    expect(sat.speedKmS).toBeGreaterThan(7.3);
    expect(sat.speedKmS).toBeLessThan(7.9);

    const track = sampleSatelliteOrbit(iss.tle, t, 20, 20, 5);
    expect(track.length).toBe(9);
  });

  it('parses NASA JPL Horizons vector output and interpolates smoothly', () => {
    const sample = `
$$SOE
2460000.500000000, A.D. 2023-Feb-25 00:00:00.0000,  1.000000E+00,  0.000000E+00,  0.000000E+00,  0.000000E+00,  1.720000E-02,  0.000000E+00,
2460002.500000000, A.D. 2023-Feb-27 00:00:00.0000,  2.000000E+00,  1.000000E+00,  0.000000E+00,  0.000000E+00,  1.720000E-02,  0.000000E+00,
$$EOE
`;
    const points = parseHorizonsVectors(sample);
    expect(points).toHaveLength(2);
    const first = points[0];
    const second = points[1];
    if (!first || !second) throw new Error('Expected 2 Horizons points');

    const midTs = (first.timestampMs + second.timestampMs) / 2;
    const interp = interpolateTrajectory(points, midTs);
    if (!interp) throw new Error('Expected interpolated point');
    expect(interp.x).toBeCloseTo(1.5, 6);
    expect(interp.y).toBeCloseTo(0.5, 6);
  });

  it('computes bright planet sky positions and satellite pass predictions', () => {
    const sats = BASELINE_SPACE_OBJECTS.filter((o) => o.tle);
    const now = Date.parse('2026-12-11T12:00:00Z');
    const sky = computeSatelliteSkyReport(sats, 12.9716, 77.5946, now, 24, 10);
    expect(sky.currentLooks.length).toBeGreaterThanOrEqual(4);
    expect(sky.upcomingPasses.length).toBeGreaterThan(0);

    const planets = getBrightPlanetsSkyStatus(12.9716, 77.5946, now);
    expect(planets).toHaveLength(6);
    expect(planets.some((p) => p.name === 'Jupiter')).toBe(true);
  });

  it('compares two space objects with live separation and travel times', () => {
    const earth = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'planet-earth');
    const mars = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'planet-mars');
    if (!earth || !mars) throw new Error('Missing Earth or Mars baseline');

    const cmp = compareSpaceObjects(earth, mars, julianDateToMs(J2000_JD));
    expect(cmp.separationAu).not.toBeNull();
    expect(cmp.separationAu ?? 0).toBeGreaterThan(0.3);
    expect(cmp.separationAu ?? 0).toBeLessThan(2.7);
    expect(cmp.lightTimeBetween).toBeTruthy();
    expect(cmp.massRatioAOverB).toBeGreaterThan(8);
  });

  it('computes Earth solar terminator, satellite horizon footprint, and pass arc', () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    const sub = computeSubsolarPoint(now);
    expect(sub.latDeg).toBeGreaterThan(-24);
    expect(sub.latDeg).toBeLessThan(24);

    const term = buildTerminatorPolygon(now, 10);
    expect(term.length).toBeGreaterThan(20);

    const cone = buildSatelliteFootprintCircle(12.97, 77.59, 420, 32);
    expect(cone).toHaveLength(33);

    const iss = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'sat-iss');
    if (!iss?.tle) throw new Error('Missing ISS TLE');
    const sky = computeSatelliteSkyReport([iss], 12.9716, 77.5946, now, 24, 10);
    const firstPass = sky.upcomingPasses[0];
    if (firstPass) {
      const arc = sampleSatellitePassArc(
        iss.tle,
        12.9716,
        77.5946,
        firstPass.aosIso,
        firstPass.losIso,
        12,
      );
      expect(arc.length).toBeGreaterThan(2);
    }
  });

  it('computes city astronomical events, ISS visibility details, and multi-agency catalog', () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    const sats = BASELINE_SPACE_OBJECTS.filter((o) => o.tle);
    const sky = computeSatelliteSkyReport(sats, 12.9716, 77.5946, now, 48, 10);
    const firstPass = sky.upcomingPasses[0];
    expect(firstPass?.visibilityCondition).toBeDefined();
    expect(firstPass?.minRangeKm).toBeGreaterThan(300);

    const { almanac, events } = computeCityAstronomicalEvents(
      12.9716,
      77.5946,
      now,
      sky.upcomingPasses,
    );
    expect(almanac.moonIlluminationPct).toBeGreaterThanOrEqual(0);
    expect(events.some((e) => e.type === 'moon_phase')).toBe(true);
    expect(events.some((e) => e.type === 'planetary')).toBe(true);

    const agencies = new Set(BASELINE_SPACE_OBJECTS.map((o) => o.agency).filter(Boolean));
    expect(agencies.has('ISRO')).toBe(true);
    expect(agencies.has('ESA')).toBe(true);
    expect(agencies.has('JAXA')).toBe(true);
    expect(agencies.has('CNSA')).toBe(true);
    expect(agencies.has('Roscosmos')).toBe(true);

    // Every major agency has captured science photos
    const photoAgencies = CURATED_CAPTURED_PHOTOS.map((p) => p.agency.toUpperCase());
    for (const ag of ['NASA', 'ISRO', 'ESA', 'JAXA', 'CNSA', 'ROSCOSMOS']) {
      expect(photoAgencies.some((pa) => pa.includes(ag))).toBe(true);
    }

    // Verify expanded ISRO missions, dwarf planets, exoplanets, and galaxies
    const isroObjects = BASELINE_SPACE_OBJECTS.filter((o) => o.agency === 'ISRO');
    expect(isroObjects.length).toBeGreaterThanOrEqual(7);
    expect(BASELINE_SPACE_OBJECTS.some((o) => o.id === 'dwarf-pluto')).toBe(true);
    expect(BASELINE_SPACE_OBJECTS.some((o) => o.id === 'exo-k2-18b')).toBe(true);
    expect(BASELINE_SPACE_OBJECTS.some((o) => o.id === 'gal-m51')).toBe(true);

    // Verify expanded 24 constellation catalog, Bortle visibility, Aurora ovals & ICS export
    expect(CONSTELLATION_DEFINITIONS).toHaveLength(24);
    expect(CONSTELLATION_OBJECTS).toHaveLength(24);
    const orion = CONSTELLATION_OBJECTS.find((o) => o.id === 'con-orion');
    expect(orion?.category).toBe('constellation');
    expect(orion?.imageUrl).toContain('nasa.gov');

    expect(estimateBortleLimitingMag(2, 0)).toBeGreaterThan(estimateBortleLimitingMag(8, 50));

    const cityConstellations = getCityConstellationsStatus(59.33, 18.06, now, 5, 25);
    expect(cityConstellations).toHaveLength(24);
    expect(cityConstellations.some((c) => c.id === 'con-orion')).toBe(true);
    expect(cityConstellations.find((c) => c.id === 'con-draco')?.isCircumpolar).toBe(true);
    for (const c of cityConstellations) {
      expect(c.azimuthDeg).toBeGreaterThanOrEqual(0);
      expect(c.azimuthDeg).toBeLessThanOrEqual(360);
      expect(c.brightestStar.length).toBeGreaterThan(2);
      expect(c.imageUrl).toContain('https://');
      expect(c.riseSetSummary.length).toBeGreaterThan(5);
    }

    const stormAurora = computeAuroraOvalRings(6.2);
    expect(stormAurora.activityLevel).toBe('Geomagnetic Storm');
    expect(stormAurora.equatorwardBoundaryDeg).toBeLessThan(55);
    expect(stormAurora.northernRing).toHaveLength(73);

    const ics = buildIcsCalendarEvent({
      uid: 'iss-test-pass',
      title: 'ISS Pass 65 deg',
      startIso: '2026-12-11T18:30:00Z',
      durationMin: 6,
      description: 'Bright evening pass',
      location: 'Bengaluru',
    });
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('SUMMARY:ISS Pass 65 deg');
    expect(ics).toContain('END:VEVENT');

    // Verify Polar Planetarium Dome constellation projection
    const domeCons = computePolarConstellationsDome(59.33, 18.06, now);
    expect(domeCons.length).toBeGreaterThan(5);
    expect(domeCons.some((c) => c.stars.some((s) => s.altitudeDeg > 0))).toBe(true);

    // Verify Hohmann Transfer Earth -> Mars (~5.6 km/s, ~259 days)
    const earth = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'planet-earth');
    const mars = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'planet-mars');
    if (!earth || !mars) throw new Error('Missing Earth/Mars');
    const transfer = computeHohmannTransfer(earth, mars, now);
    if (!transfer) throw new Error('Expected valid Hohmann transfer');
    expect(transfer.totalDeltaVKmS).toBeGreaterThan(5.0);
    expect(transfer.totalDeltaVKmS).toBeLessThan(6.5);
    expect(transfer.transferDays).toBeGreaterThan(240);
    expect(transfer.transferDays).toBeLessThan(280);
    expect(transfer.pointsAu).toHaveLength(65);
    expect(BASELINE_TELESCOPE_POINTINGS.some((p) => p.telescopeId === 'probe-jwst')).toBe(true);

    // Verify Global Solar Eclipse shadow, Milky Way Galactic Plane, Polaris Clock & Close Flyby
    const eclipse = computeSolarEclipseShadowInfo(now);
    expect(eclipse.umbraRing).toHaveLength(49);
    expect(eclipse.penumbraRing).toHaveLength(65);
    expect(eclipse.eclipsePath.length).toBeGreaterThanOrEqual(1);
    expect(eclipse.lunarEclipseKind.length).toBeGreaterThan(2);

    const mw = buildGalacticPlanePoints(120, 48);
    expect(mw).toHaveLength(49);
    const ecLine = buildEclipticPlanePoints(120, 48);
    expect(ecLine).toHaveLength(49);

    const clock = computePolarisHourAngleClock(77.5946, now);
    expect(clock.lstHhMm).toMatch(/^\d{2}:\d{2}$/);
    expect(clock.clockPositionLabel).toMatch(/^\d{2}:\d{2}$/);

    const meridian = computeMeridianFlipCountdown(83.5, 77.5946, now);
    expect(meridian.statusLabel.length).toBeGreaterThan(5);

    const flyby = buildCloseFlybyEncounterPath(0.1, 7.4, '2029-04-13T21:46:00Z');
    expect(flyby.pointsLd).toHaveLength(49);
    expect(flyby.perigeeKm).toBe(38440);
    const liveFlybyPt = interpolateFlybyPositionLd(flyby, Date.parse('2029-04-13T21:46:00Z'));
    expect(Math.hypot(liveFlybyPt.x, liveFlybyPt.y, liveFlybyPt.z)).toBeCloseTo(0.1, 1);

    // Verify Satellite Radio Doppler Shift, Sunlit check, Altitude Curve, & NL Sky Planner
    const issObj = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'sat-iss');
    if (!issObj) throw new Error('Missing ISS');
    const doppler = computeSatelliteDoppler(issObj, 12.9716, 77.5946, now, 145.8);
    expect(doppler?.tunedFreqMhz).toBeGreaterThan(145.7);
    expect(doppler?.tunedFreqMhz).toBeLessThan(145.9);
    expect(typeof isSatelliteSunlitAt({ x: 6800, y: 0, z: 0 }, now)).toBe('boolean');

    const curve = computeTargetAltitudeCurve(
      { id: 'con-orion', raDeg: 83.5, decDeg: 2.0 },
      12.9716,
      77.5946,
      now,
    );
    expect(curve).toHaveLength(13);
    expect(curve[0]?.hourLabel).toBe('18:00');
    expect(curve[12]?.hourLabel).toBe('06:00');

    const nlRes = queryTonightSkyPlanner(
      'best targets > 20° east after 10 PM',
      BASELINE_SPACE_OBJECTS,
      12.9716,
      77.5946,
      now,
    );
    expect(nlRes.timeDesc).toBe('22:00 Local');
    expect(nlRes.matches.length).toBeGreaterThan(0);

    const flareWindows = computeTwilightFlareWindows([
      {
        satelliteId: 'sat-iss',
        satelliteName: 'ISS',
        noradId: 25544,
        aosIso: '2026-12-11T19:10:00Z',
        maxElIso: '2026-12-11T19:13:00Z',
        losIso: '2026-12-11T19:16:00Z',
        maxElevationDeg: 58,
        aosAzimuthDeg: 220,
        losAzimuthDeg: 40,
        aosCompass: 'SW',
        losCompass: 'NE',
        visibilityCondition: 'visible_dark_sky',
        durationSec: 360,
      },
    ]);
    expect(flareWindows).toHaveLength(1);
    expect(flareWindows[0]?.flareType).toBe('Station Flare Window');
  });

  it('resolves moon heliocentric positions and separations via parentId composition', () => {
    expect(SOLAR_SYSTEM_MOONS.length).toBeGreaterThanOrEqual(14);
    const byId = new Map(BASELINE_SPACE_OBJECTS.map((o) => [o.id, o]));
    const earth = byId.get('planet-earth');
    const luna = byId.get('moon-luna');
    const europa = byId.get('moon-europa');
    if (!earth || !luna || !europa) throw new Error('Missing moon or host planet');

    const now = julianDateToMs(J2000_JD);
    const lunaState = resolveObjectHeliocentricAu(luna, byId, now);
    expect(lunaState).not.toBeNull();
    expect(lunaState?.distanceSunAu ?? 0).toBeGreaterThan(0.95);
    expect(lunaState?.distanceSunAu ?? 0).toBeLessThan(1.05);
    expect(lunaState?.speedKmS ?? 0).toBeGreaterThan(0.9);
    expect(lunaState?.speedKmS ?? 0).toBeLessThan(1.2);

    const europaState = resolveObjectHeliocentricAu(europa, byId, now);
    expect(europaState?.distanceSunAu ?? 0).toBeGreaterThan(4.8);
    expect(europaState?.distanceSunAu ?? 0).toBeLessThan(5.6);

    const cmp = compareSpaceObjects(earth, luna, now);
    expect(cmp.separationKm ?? 0).toBeGreaterThan(350_000);
    expect(cmp.separationKm ?? 0).toBeLessThan(420_000);
    expect(byId.get('ast-psyche')).toBeDefined();
    expect(byId.get('dwarf-sedna')).toBeDefined();
    expect(byId.get('interstellar-oumuamua')).toBeDefined();

    // Interstellar & extragalactic comparisons
    const sol = byId.get('sol');
    const proxima = byId.get('star-proxima');
    const milkyWay = byId.get('gal-milky-way');
    const andromeda = byId.get('gal-m31');
    if (!sol || !proxima || !milkyWay || !andromeda) throw new Error('Missing deep space benchmarks');

    const starCmp = compareSpaceObjects(sol, proxima, now);
    expect(starCmp.separationPc ?? 0).toBeCloseTo(1.302, 2);
    expect(starCmp.separationLy ?? 0).toBeCloseTo(4.246, 1);
    expect(starCmp.lightTimeBetween).toContain('yr');

    const galCmp = compareSpaceObjects(milkyWay, andromeda, now);
    expect(galCmp.separationMpc ?? 0).toBeCloseTo(0.778, 2);
    expect(galCmp.lightTimeBetween).toContain('Myr');

    // Deep sky dome projection & expanded multi-agency ISRO / global missions
    const dsoDome = computeDeepSkyDomeTargets(12.9716, 77.5946, now, BASELINE_SPACE_OBJECTS);
    expect(dsoDome.length).toBeGreaterThanOrEqual(5);
    expect(byId.get('sat-xposat')?.agency).toBe('ISRO');
    expect(byId.get('sat-nisar')?.agency).toBe('ISRO');
    expect(byId.get('probe-hope-mars')?.agency).toBe('MBRSC');
    expect(byId.get('probe-danuri')?.agency).toBe('KASA');
    expect(byId.get('probe-bepicolombo')?.agency).toBe('ESA');

    // Extragalactic cosmology snapshot & multi-event night queue ICS export
    const m87 = byId.get('gal-m87');
    expect(m87?.distancePc).toBeGreaterThan(10_000_000);
    const m87Cosmo = computeCosmologySnapshot(m87?.distancePc ?? 16_400_000);
    expect(m87Cosmo.distanceMly).toBeGreaterThan(50);
    expect(m87Cosmo.lookbackLabel).toContain('Myr ago');
    expect(m87Cosmo.hubbleRecessionKmS).toBeGreaterThan(1000);

    const tonCosmo = computeCosmologySnapshot(5_600_000_000, 2.219);
    expect(tonCosmo.redshiftZ).toBeCloseTo(2.219, 3);
    expect(tonCosmo.lookbackLabel).toContain('Gyr ago');

    const multiIcs = buildMultiEventIcsCalendar([
      {
        uid: 'q-1',
        title: 'Observe Orion',
        description: 'M42 Nebula',
        location: 'Bengaluru',
        startIso: '2026-12-12T16:00:00Z',
        durationMin: 30,
      },
      {
        uid: 'q-2',
        title: 'Observe Andromeda',
        description: 'M31 Core',
        location: 'Bengaluru',
        startIso: '2026-12-12T16:30:00Z',
        durationMin: 30,
      },
    ]);
    expect(multiIcs.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(multiIcs).toContain('SUMMARY:Observe Orion');
    expect(multiIcs).toContain('SUMMARY:Observe Andromeda');

    // Expanded moons, minor worlds, comets & full 7-planet TRAPPIST-1 system
    expect(SOLAR_SYSTEM_MOONS.length).toBeGreaterThanOrEqual(25);
    const ids = new Set(BASELINE_SPACE_OBJECTS.map((o) => o.id));
    expect(ids.size).toBe(BASELINE_SPACE_OBJECTS.length);
    for (const reqId of [
      'moon-iapetus',
      'moon-nereid',
      'dwarf-arrokoth',
      'dwarf-orcus',
      'ast-ryugu',
      'ast-didymos',
      'comet-67p',
      'comet-halebopp',
      'star-trappist1',
      'exo-trappist-1c',
      'exo-trappist-1g',
      'exo-trappist-1h',
    ]) {
      expect(ids.has(reqId)).toBe(true);
    }
    const iapetus = byId.get('moon-iapetus');
    if (!iapetus) throw new Error('Missing Iapetus');
    expect(iapetus.parentId).toBe('planet-saturn');
    expect(resolveObjectHeliocentricAu(iapetus, byId, now)).not.toBeNull();

    // Ground tracks, planetary landmarks, comet visibility curves, meteor showers & opposition calendar
    const iss = byId.get('sat-iss');
    if (!iss?.tle) throw new Error('Missing ISS TLE');
    const gt = sampleSatelliteGroundTrack(iss.tle, now, 10, 20, 5);
    expect(gt.length).toBeGreaterThanOrEqual(6);
    expect(PLANETARY_SURFACE_LANDMARKS['moon-luna']?.length).toBeGreaterThanOrEqual(3);

    const halley = byId.get('comet-halley');
    if (!halley) throw new Error('Missing Halley');
    const cometCurve = computeCometVisibilityCurve(halley, now, 60, 15);
    expect(cometCurve).toHaveLength(5);
    expect(cometCurve[0]?.rSunAu).toBeGreaterThan(10);

    const showers = getActiveMeteorShowers(12.97, Date.UTC(2026, 11, 12));
    expect(showers[0]?.id).toBe('geminids');
    expect(showers[0]?.activeNow).toBe(true);

    const cal = computePlanetaryEventsCalendar(now, 365);
    expect(cal.length).toBeGreaterThanOrEqual(3);

    const porkchopEarth = byId.get('planet-earth');
    const porkchopMars = byId.get('planet-mars');
    if (!porkchopEarth || !porkchopMars) throw new Error('Missing Earth or Mars');
    const porkchop = computePorkchopGrid(porkchopEarth, porkchopMars, now, 14, 10, 840);
    expect(porkchop).not.toBeNull();
    expect(porkchop?.cells).toHaveLength(140);
    expect(porkchop?.bestCell.deltaVKmS).toBe(porkchop?.minDeltaVKmS);
    expect(porkchop?.bestCell.deltaVKmS).toBeGreaterThan(3);
    expect(porkchop?.bestCell.c3Km2S2).toBeGreaterThan(0);

    expect(PLANETARY_INTERIOR_STRUCTURES['planet-earth']?.layers).toHaveLength(5);
    expect(PLANETARY_INTERIOR_STRUCTURES.sol?.layers).toHaveLength(4);
    const trappistE = byId.get('exo-trappist-1e');
    if (!trappistE) throw new Error('Missing TRAPPIST-1 e');
    expect(getBodyInteriorProfile(trappistE)?.layers.length).toBeGreaterThanOrEqual(2);

    const eclipticArc = computeEclipticDomeArc(12.97, 77.59, now, 36);
    const eqArc = computeEquatorialDomeArc(12.97, 77.59, now, 0, 36);
    expect(eclipticArc).toHaveLength(37);
    expect(eqArc).toHaveLength(37);

    const gmst = computeGmstRad(now);
    expect(gmst).toBeGreaterThanOrEqual(0);
    expect(gmst).toBeLessThan(Math.PI * 2);
    const ecfStar = equatorialToEcfUnit(101.287, -16.716, now);
    expect(Math.hypot(ecfStar[0], ecfStar[1], ecfStar[2])).toBeCloseTo(1, 5);
    const hor = computeHorizonSkyBodies(12.97, 77.59, now);
    expect(hor.bodies.length).toBe(9);
    const moonFromEarth = hor.bodies.find((b) => b.id === 'moon-luna');
    const jupFromEarth = hor.bodies.find((b) => b.id === 'planet-jupiter');
    expect(moonFromEarth).toBeDefined();
    expect(jupFromEarth).toBeDefined();
    expect(moonFromEarth?.angularDiameterDeg).toBeGreaterThan(0.45);
    expect(moonFromEarth?.angularDiameterDeg).toBeLessThan(0.6);
    // Jupiter must appear tiny (~30-50 arcsec < 0.02°), never close or huge
    expect(jupFromEarth?.angularDiameterDeg).toBeLessThan(0.02);

    // Off-world true-AU sky accuracy: Mars (Gale Crater) & Moon (Tranquility Base)
    const marsSky = computeWorldHorizonSkyBodies(
      'planet-mars',
      -5.4,
      137.8,
      now,
      BASELINE_SPACE_OBJECTS,
    );
    const marsSun = marsSky.bodies.find((b) => b.id === 'sol');
    const marsJup = marsSky.bodies.find((b) => b.id === 'planet-jupiter');
    const marsPhobos = marsSky.bodies.find((b) => b.id === 'moon-phobos');
    expect(marsSky.solarDistanceAu).toBeGreaterThan(1.38);
    expect(marsSky.solarDistanceAu).toBeLessThan(1.67);
    expect(marsSun?.angularDiameterDeg).toBeGreaterThan(0.3);
    expect(marsSun?.angularDiameterDeg).toBeLessThan(0.42);
    expect(marsJup?.angularDiameterDeg).toBeLessThan(0.02);
    expect(marsPhobos?.distanceKm).toBeGreaterThan(5000);
    expect(marsPhobos?.distanceKm).toBeLessThan(14000);
    expect(marsPhobos?.angularDiameterDeg).toBeGreaterThan(0.08);
    expect(marsPhobos?.angularDiameterDeg).toBeLessThan(0.3);

    const lunaSky = computeWorldHorizonSkyBodies(
      'moon-luna',
      0.67,
      23.47,
      now,
      BASELINE_SPACE_OBJECTS,
    );
    const earthFromLuna = lunaSky.bodies.find((b) => b.id === 'planet-earth');
    expect(earthFromLuna?.angularDiameterDeg).toBeGreaterThan(1.7);
    expect(earthFromLuna?.angularDiameterDeg).toBeLessThan(2.1);
  });
});
