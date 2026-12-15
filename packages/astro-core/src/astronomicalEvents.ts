import * as Astronomy from 'astronomy-engine';
import { propagateKeplerianAu } from './kepler.js';
import type { AstronomicalEvent, CityAlmanac, SatellitePassWindow, SpaceObject } from './schemas.js';

const QUARTER_NAMES = ['New Moon', 'First Quarter', 'Full Moon', 'Last Quarter'];

interface MeteorShowerDef {
  id: string;
  name: string;
  month: number; // 1-12
  day: number;
  zhr: number;
  radiantDecDeg: number;
  parentBody: string;
}

const MAJOR_METEOR_SHOWERS: MeteorShowerDef[] = [
  { id: 'quadrantids', name: 'Quadrantids Meteor Shower', month: 1, day: 3, zhr: 80, radiantDecDeg: 49, parentBody: '2003 EH1' },
  { id: 'lyrids', name: 'Lyrids Meteor Shower', month: 4, day: 22, zhr: 18, radiantDecDeg: 34, parentBody: 'C/1861 G1 Thatcher' },
  { id: 'eta-aquariids', name: 'Eta Aquariids Meteor Shower', month: 5, day: 6, zhr: 50, radiantDecDeg: -1, parentBody: '1P/Halley' },
  { id: 'perseids', name: 'Perseids Meteor Shower', month: 8, day: 12, zhr: 100, radiantDecDeg: 58, parentBody: '109P/Swift-Tuttle' },
  { id: 'orionids', name: 'Orionids Meteor Shower', month: 10, day: 21, zhr: 20, radiantDecDeg: 16, parentBody: '1P/Halley' },
  { id: 'leonids', name: 'Leonids Meteor Shower', month: 11, day: 17, zhr: 15, radiantDecDeg: 22, parentBody: '55P/Tempel-Tuttle' },
  { id: 'geminids', name: 'Geminids Meteor Shower', month: 12, day: 14, zhr: 120, radiantDecDeg: 33, parentBody: '3200 Phaethon' },
  { id: 'ursids', name: 'Ursids Meteor Shower', month: 12, day: 22, zhr: 10, radiantDecDeg: 76, parentBody: '8P/Tuttle' },
];

function moonPhaseLabel(phaseDeg: number): string {
  if (phaseDeg < 22.5 || phaseDeg >= 337.5) return 'New Moon';
  if (phaseDeg < 67.5) return 'Waxing Crescent';
  if (phaseDeg < 112.5) return 'First Quarter';
  if (phaseDeg < 157.5) return 'Waxing Gibbous';
  if (phaseDeg < 202.5) return 'Full Moon';
  if (phaseDeg < 247.5) return 'Waning Gibbous';
  if (phaseDeg < 292.5) return 'Last Quarter';
  return 'Waning Crescent';
}

export function computeCityAstronomicalEvents(
  latDeg: number,
  lonDeg: number,
  startTimeMs: number,
  issPasses: SatellitePassWindow[] = [],
): { almanac: CityAlmanac; events: AstronomicalEvent[] } {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 50);
  const nowDate = new Date(startTimeMs);

  const sunrise = Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, 1, nowDate, 1);
  const sunset = Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, -1, nowDate, 1);
  const dusk = Astronomy.SearchAltitude(Astronomy.Body.Sun, observer, -1, nowDate, 1, -18);
  const dawn = Astronomy.SearchAltitude(Astronomy.Body.Sun, observer, 1, nowDate, 1, -18);
  const moonIllum = Astronomy.Illumination(Astronomy.Body.Moon, nowDate);
  const moonAngle = Astronomy.MoonPhase(nowDate);

  const almanac: CityAlmanac = {
    sunriseIso: sunrise ? sunrise.date.toISOString() : null,
    sunsetIso: sunset ? sunset.date.toISOString() : null,
    astronomicalDuskIso: dusk ? dusk.date.toISOString() : null,
    astronomicalDawnIso: dawn ? dawn.date.toISOString() : null,
    moonIlluminationPct: Number((moonIllum.phase_fraction * 100).toFixed(1)),
    moonPhaseName: moonPhaseLabel(moonAngle),
  };

  const events: AstronomicalEvent[] = [];

  // 1. Tonight's Astronomical Dark Sky Window
  if (dusk) {
    events.push({
      id: 'evt-astro-twilight',
      type: 'twilight',
      title: 'Astronomical Dark Sky Window Begins',
      dateIso: dusk.date.toISOString(),
      visibilityFromCity: 'Sun reaches -18° below horizon',
      isVisibleFromCity: true,
      details: dawn
        ? `Optimal deep-sky viewing window until astronomical dawn at ${dawn.date.toISOString().slice(11, 16)} UTC.`
        : 'Deep-sky dark window begins.',
      source: 'Astronomy Engine (Local Horizon)',
    });
  }

  // 2. Upcoming Moon Quarters (next ~30 days)
  let mq = Astronomy.SearchMoonQuarter(nowDate);
  for (let i = 0; i < 4; i++) {
    const qName = QUARTER_NAMES[mq.quarter] ?? 'Moon Phase';
    events.push({
      id: `evt-moon-q-${i}-${mq.quarter}`,
      type: 'moon_phase',
      title: `${qName}`,
      dateIso: mq.time.date.toISOString(),
      visibilityFromCity:
        mq.quarter === 0
          ? 'Best dark-sky night (0% lunar glare)'
          : mq.quarter === 2
            ? 'Visible all night (100% illuminated)'
            : 'Visible half the night',
      isVisibleFromCity: true,
      details: `Lunar quarter phase calculated for Earth observer.`,
      source: 'Astronomy Engine',
    });
    mq = Astronomy.NextMoonQuarter(mq);
  }

  // 3. Bright ISS Passes Over City
  for (const pass of issPasses.filter((p) => p.satelliteId === 'sat-iss').slice(0, 3)) {
    events.push({
      id: `evt-iss-${pass.aosIso}`,
      type: 'iss_pass',
      title: `ISS Overhead Pass (${pass.maxElevationDeg}° Peak)`,
      dateIso: pass.aosIso,
      visibilityFromCity: pass.visibilityLabel ?? 'Overhead pass',
      isVisibleFromCity: pass.visibilityCondition === 'visible_dark_sky',
      details: `Rises ${pass.aosCompass ?? ''} (${pass.aosAzimuthDeg}°), peaks ${pass.maxElevationDeg}° ${pass.maxElCompass ?? ''} (${pass.minRangeKm ?? '?'} km range), sets ${pass.losCompass ?? ''}.`,
      source: 'SGP4 / CelesTrak',
    });
  }

  // 4. Planetary Max Elongation (Mercury / Venus) & Oppositions (Mars / Jupiter / Saturn) within 90 days
  const horizonLimitMs = startTimeMs + 90 * 86_400_000;
  for (const body of [Astronomy.Body.Mercury, Astronomy.Body.Venus]) {
    const elong = Astronomy.SearchMaxElongation(body, nowDate);
    if (elong.time.date.getTime() <= horizonLimitMs) {
      events.push({
        id: `evt-elong-${String(body)}`,
        type: 'planetary',
        title: `${String(body)} Greatest ${elong.visibility === 'evening' ? 'Evening' : 'Morning'} Elongation (${elong.elongation.toFixed(1)}°)`,
        dateIso: elong.time.date.toISOString(),
        visibilityFromCity:
          elong.visibility === 'evening' ? 'Best seen after sunset' : 'Best seen before sunrise',
        isVisibleFromCity: true,
        details: `Maximum angular separation from the Sun (${elong.elongation.toFixed(1)}°).`,
        source: 'Astronomy Engine',
      });
    }
  }

  for (const body of [Astronomy.Body.Mars, Astronomy.Body.Jupiter, Astronomy.Body.Saturn]) {
    const opp = Astronomy.SearchRelativeLongitude(body, 0, nowDate);
    if (opp.date.getTime() <= startTimeMs + 365 * 86_400_000) {
      events.push({
        id: `evt-opp-${String(body)}`,
        type: 'planetary',
        title: `${String(body)} Opposition (Closest & Brightest)`,
        dateIso: opp.date.toISOString(),
        visibilityFromCity: 'Visible all night (rises at sunset)',
        isVisibleFromCity: true,
        details: `${String(body)} sits directly opposite the Sun in Earth sky.`,
        source: 'Astronomy Engine',
      });
    }
  }

  // 4b. Moon–Planet Close Conjunctions (within next 45 days, < 5.5° separation)
  const rad = Math.PI / 180;
  for (const body of [
    Astronomy.Body.Venus,
    Astronomy.Body.Mars,
    Astronomy.Body.Jupiter,
    Astronomy.Body.Saturn,
  ]) {
    let bestSep = 999;
    let bestDate: Date | null = null;
    for (let h = 0; h <= 45 * 24; h += 12) {
      const sampleDate = new Date(startTimeMs + h * 3_600_000);
      const eqM = Astronomy.Equator(Astronomy.Body.Moon, sampleDate, observer, true, false);
      const eqP = Astronomy.Equator(body, sampleDate, observer, true, false);
      const ra1 = eqM.ra * 15 * rad;
      const ra2 = eqP.ra * 15 * rad;
      const d1 = eqM.dec * rad;
      const d2 = eqP.dec * rad;
      const cosSep = Math.max(
        -1,
        Math.min(1, Math.sin(d1) * Math.sin(d2) + Math.cos(d1) * Math.cos(d2) * Math.cos(ra1 - ra2)),
      );
      const sepDeg = Math.acos(cosSep) / rad;
      if (sepDeg < bestSep) {
        bestSep = sepDeg;
        bestDate = sampleDate;
      }
    }
    if (bestDate && bestSep <= 5.5) {
      events.push({
        id: `evt-conj-moon-${String(body)}`,
        type: 'conjunction',
        title: `Moon–${String(body)} Close Conjunction (${bestSep.toFixed(1)}°)`,
        dateIso: bestDate.toISOString(),
        visibilityFromCity: `Binocular pairing (${bestSep.toFixed(1)}° apart)`,
        isVisibleFromCity: true,
        details: `Moon and ${String(body)} pass within ${bestSep.toFixed(1)}° in the sky — ideal for wide-field & naked-eye viewing.`,
        source: 'Astronomy Engine',
      });
    }
  }

  // 5. Next Local Solar & Lunar Eclipses
  const solarEc = Astronomy.SearchLocalSolarEclipse(nowDate, observer);
  events.push({
    id: 'evt-local-solar-eclipse',
    type: 'eclipse',
    title: `Next Local Solar Eclipse (${solarEc.kind})`,
    dateIso: solarEc.peak.time.date.toISOString(),
    visibilityFromCity: `Visible locally (${Math.round(solarEc.obscuration * 100)}% obscuration)`,
    isVisibleFromCity: true,
    details: `Local peak altitude ${solarEc.peak.altitude.toFixed(1)}° at maximum eclipse.`,
    source: 'Astronomy Engine (Local Raycast)',
  });

  const lunarEc = Astronomy.SearchLunarEclipse(nowDate);
  const lunPeakObs = Astronomy.Horizon(
    lunarEc.peak.date,
    observer,
    Astronomy.Equator(Astronomy.Body.Moon, lunarEc.peak.date, observer, true, true).ra,
    Astronomy.Equator(Astronomy.Body.Moon, lunarEc.peak.date, observer, true, true).dec,
    'normal',
  );
  events.push({
    id: 'evt-lunar-eclipse',
    type: 'eclipse',
    title: `Next Lunar Eclipse (${lunarEc.kind})`,
    dateIso: lunarEc.peak.date.toISOString(),
    visibilityFromCity:
      lunPeakObs.altitude > 0
        ? `Visible from city (Moon at ${lunPeakObs.altitude.toFixed(1)}° alt)`
        : 'Below local horizon at peak',
    isVisibleFromCity: lunPeakObs.altitude > 0,
    details: `Lunar eclipse peak (${lunarEc.kind}).`,
    source: 'Astronomy Engine',
  });

  // 6. Active / Upcoming Meteor Showers within +/- 45 days
  const year = nowDate.getUTCFullYear();
  for (const shower of MAJOR_METEOR_SHOWERS) {
    const candidates = [
      Date.UTC(year, shower.month - 1, shower.day, 3, 0, 0),
      Date.UTC(year + 1, shower.month - 1, shower.day, 3, 0, 0),
    ];
    for (const peakMs of candidates) {
      const deltaDays = (peakMs - startTimeMs) / 86_400_000;
      if (deltaDays >= -3 && deltaDays <= 45) {
        const maxRadiantAlt = 90 - Math.abs(latDeg - shower.radiantDecDeg);
        const visibleFromCity = maxRadiantAlt > 15;
        events.push({
          id: `evt-meteor-${shower.id}-${new Date(peakMs).getUTCFullYear()}`,
          type: 'meteor_shower',
          title: `${shower.name} (ZHR ~${shower.zhr}/hr)`,
          dateIso: new Date(peakMs).toISOString(),
          visibilityFromCity: visibleFromCity
            ? `Radiant reaches ~${maxRadiantAlt.toFixed(0)}° altitude`
            : 'Low radiant from your latitude',
          isVisibleFromCity: visibleFromCity,
          details: `Parent body: ${shower.parentBody}. Peak rate ~${shower.zhr} meteors/hr under dark skies.`,
          source: 'IMO / NASA Meteor Watch Calendar',
        });
      }
    }
  }

  events.sort((a, b) => Date.parse(a.dateIso) - Date.parse(b.dateIso));
  return { almanac, events };
}

export interface CometMagnitudeSample {
  dayOffset: number;
  dateIso: string;
  rSunAu: number;
  deltaEarthAu: number;
  magV: number;
}

/**
 * Computes a 90-day heliocentric/geocentric apparent visual magnitude light curve
 * m_v = H0 + 5 log10(Delta) + 2.5 n log10(r) for any Keplerian comet.
 */
export function computeCometVisibilityCurve(
  comet: SpaceObject,
  startMs = Date.now(),
  days = 90,
  stepDays = 5,
): CometMagnitudeSample[] {
  if (!comet.kepler) return [];
  // Calibrate baseline H0 roughly from comet ID/nucleus size so bright comets scale sensibly
  const h0 =
    comet.id === 'comet-halebopp'
      ? -0.8
      : comet.id === 'comet-tsuchinshan-atlas'
        ? 4.2
        : comet.id === 'comet-halley'
          ? 5.5
          : comet.id === 'comet-neowise'
            ? 5.9
            : comet.id === 'comet-encke'
              ? 10.2
              : 11.4;
  const nSlope = 3.2;

  const out: CometMagnitudeSample[] = [];
  for (let d = 0; d <= days; d += stepDays) {
    const tMs = startMs + d * 86_400_000;
    const date = new Date(tMs);
    const cAu = propagateKeplerianAu(comet.kepler, tMs);
    const earth = Astronomy.HelioVector(Astronomy.Body.Earth, date);
    const rSunAu = Math.max(0.05, cAu.distanceSunAu);
    const deltaEarthAu = Math.max(
      0.01,
      Math.hypot(cAu.xAu - earth.x, cAu.yAu - earth.y, cAu.zAu - earth.z),
    );
    const magV = h0 + 5 * Math.log10(deltaEarthAu) + 2.5 * nSlope * Math.log10(rSunAu);
    out.push({
      dayOffset: d,
      dateIso: date.toISOString().slice(0, 10),
      rSunAu: Number(rSunAu.toFixed(3)),
      deltaEarthAu: Number(deltaEarthAu.toFixed(3)),
      magV: Number(magV.toFixed(2)),
    });
  }
  return out;
}

export interface MeteorShowerStatus {
  id: string;
  name: string;
  peakDateIso: string;
  zhr: number;
  parentBody: string;
  daysFromPeak: number;
  radiantAltMaxDeg: number;
  activeNow: boolean;
}

export function getActiveMeteorShowers(
  latDeg: number,
  timestampMs = Date.now(),
): MeteorShowerStatus[] {
  const year = new Date(timestampMs).getUTCFullYear();
  const results: MeteorShowerStatus[] = [];
  for (const shower of MAJOR_METEOR_SHOWERS) {
    let bestPeak = Date.UTC(year, shower.month - 1, shower.day, 3, 0, 0);
    let bestDiffDays = (bestPeak - timestampMs) / 86_400_000;
    for (const candidateYear of [year - 1, year + 1]) {
      const p = Date.UTC(candidateYear, shower.month - 1, shower.day, 3, 0, 0);
      const diff = (p - timestampMs) / 86_400_000;
      if (Math.abs(diff) < Math.abs(bestDiffDays)) {
        bestPeak = p;
        bestDiffDays = diff;
      }
    }
    const maxAlt = Math.max(0, 90 - Math.abs(latDeg - shower.radiantDecDeg));
    results.push({
      id: shower.id,
      name: shower.name,
      peakDateIso: new Date(bestPeak).toISOString().slice(0, 10),
      zhr: shower.zhr,
      parentBody: shower.parentBody,
      daysFromPeak: Number(bestDiffDays.toFixed(1)),
      radiantAltMaxDeg: Math.round(maxAlt),
      activeNow: Math.abs(bestDiffDays) <= 8,
    });
  }
  return results.sort((a, b) => Math.abs(a.daysFromPeak) - Math.abs(b.daysFromPeak));
}

export interface PlanetaryCalendarItem {
  id: string;
  body: string;
  kind: 'Opposition' | 'Elongation' | 'Planetary Conjunction';
  title: string;
  dateIso: string;
  details: string;
}

/**
 * Computes planetary oppositions, greatest elongations, and bright planet-planet close conjunctions.
 */
export function computePlanetaryEventsCalendar(
  startMs = Date.now(),
  horizonDays = 365,
): PlanetaryCalendarItem[] {
  const nowDate = new Date(startMs);
  const observer = new Astronomy.Observer(0, 0, 0);
  const items: PlanetaryCalendarItem[] = [];

  for (const body of [Astronomy.Body.Mercury, Astronomy.Body.Venus]) {
    const elong = Astronomy.SearchMaxElongation(body, nowDate);
    if (elong.time.date.getTime() <= startMs + horizonDays * 86_400_000) {
      items.push({
        id: `cal-elong-${String(body)}-${elong.time.date.toISOString().slice(0, 10)}`,
        body: String(body),
        kind: 'Elongation',
        title: `${String(body)} Greatest ${elong.visibility === 'evening' ? 'Evening' : 'Morning'} Elongation (${elong.elongation.toFixed(1)}°)`,
        dateIso: elong.time.date.toISOString(),
        details: `Solar elongation ${elong.elongation.toFixed(1)}° (${elong.visibility} sky).`,
      });
    }
  }

  for (const body of [Astronomy.Body.Mars, Astronomy.Body.Jupiter, Astronomy.Body.Saturn]) {
    const opp = Astronomy.SearchRelativeLongitude(body, 0, nowDate);
    if (opp.date.getTime() <= startMs + horizonDays * 86_400_000) {
      items.push({
        id: `cal-opp-${String(body)}-${opp.date.toISOString().slice(0, 10)}`,
        body: String(body),
        kind: 'Opposition',
        title: `${String(body)} Opposition (Peak Brightness)`,
        dateIso: opp.date.toISOString(),
        details: `${String(body)} aligns opposite the Sun — visible from sunset to sunrise.`,
      });
    }
  }

  const pairs: Array<[Astronomy.Body, Astronomy.Body]> = [
    [Astronomy.Body.Venus, Astronomy.Body.Jupiter],
    [Astronomy.Body.Venus, Astronomy.Body.Saturn],
    [Astronomy.Body.Venus, Astronomy.Body.Mars],
    [Astronomy.Body.Mars, Astronomy.Body.Jupiter],
    [Astronomy.Body.Jupiter, Astronomy.Body.Saturn],
  ];
  const rad = Math.PI / 180;
  for (const [b1, b2] of pairs) {
    let minSep = 999;
    let minDate: Date | null = null;
    for (let d = 0; d <= Math.min(240, horizonDays); d += 2) {
      const sample = new Date(startMs + d * 86_400_000);
      const e1 = Astronomy.Equator(b1, sample, observer, true, false);
      const e2 = Astronomy.Equator(b2, sample, observer, true, false);
      const cosS = Math.max(
        -1,
        Math.min(
          1,
          Math.sin(e1.dec * rad) * Math.sin(e2.dec * rad) +
            Math.cos(e1.dec * rad) * Math.cos(e2.dec * rad) * Math.cos((e1.ra - e2.ra) * 15 * rad),
        ),
      );
      const sep = Math.acos(cosS) / rad;
      if (sep < minSep) {
        minSep = sep;
        minDate = sample;
      }
    }
    if (minDate && minSep <= 6.0) {
      items.push({
        id: `cal-conj-${String(b1)}-${String(b2)}`,
        body: `${String(b1)} & ${String(b2)}`,
        kind: 'Planetary Conjunction',
        title: `${String(b1)}–${String(b2)} Appulse (${minSep.toFixed(1)}°)`,
        dateIso: minDate.toISOString(),
        details: `${String(b1)} and ${String(b2)} pass within ${minSep.toFixed(1)}° in Earth’s sky.`,
      });
    }
  }

  return items.sort((a, b) => Date.parse(a.dateIso) - Date.parse(b.dateIso));
}
