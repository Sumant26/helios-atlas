import type { SpaceObject } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const CELESTRAK_STATIONS_TLE_URL =
  'https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle';
const CELESTRAK_SCIENCE_TLE_URL =
  'https://celestrak.org/NORAD/elements/gp.php?GROUP=science&FORMAT=tle';
const CELESTRAK_RESOURCE_TLE_URL =
  'https://celestrak.org/NORAD/elements/gp.php?GROUP=resource&FORMAT=tle';
const CELESTRAK_WEATHER_TLE_URL =
  'https://celestrak.org/NORAD/elements/gp.php?GROUP=weather&FORMAT=tle';

export function inferAgencyFromName(name: string): string {
  const upper = name.toUpperCase();
  if (upper.includes('ISS') || upper.includes('ZARYA')) return 'International';
  if (upper.includes('CSS') || upper.includes('TIANGONG') || upper.includes('GAOFEN') || upper.includes('SHENZHOU')) {
    return 'CNSA';
  }
  if (
    upper.includes('CARTOSAT') ||
    upper.includes('OCEANSAT') ||
    upper.includes('RESOURCESAT') ||
    upper.includes('ASTROSAT') ||
    upper.includes('XPOSAT') ||
    upper.includes('RISAT') ||
    upper.includes('EOS-0') ||
    upper.includes('IRNSS') ||
    upper.includes('NVS-') ||
    upper.includes('GSAT') ||
    upper.includes('INSAT') ||
    upper.includes('ADITYA') ||
    upper.includes('CHANDRAYAAN') ||
    upper.includes('NISAR') ||
    upper.includes('SARAL') ||
    upper.includes('SCATSAT')
  ) {
    return 'ISRO';
  }
  if (
    upper.includes('SENTINEL') ||
    upper.includes('CRYOSAT') ||
    upper.includes('METOP') ||
    upper.includes('SWARM') ||
    upper.includes('ENVISAT') ||
    upper.includes('GALILEO') ||
    upper.includes('AEOLUS') ||
    upper.includes('SMOS')
  ) {
    return 'ESA';
  }
  if (
    upper.includes('ALOS') ||
    upper.includes('GOSAT') ||
    upper.includes('HIMAWARI') ||
    upper.includes('XRISM') ||
    upper.includes('GCOM') ||
    upper.includes('MICHIBIKI')
  ) {
    return 'JAXA';
  }
  if (upper.includes('RADARSAT') || upper.includes('SCISAT') || upper.includes('NEOSSAT')) {
    return 'CSA';
  }
  if (upper.includes('DANURI') || upper.includes('KPLO') || upper.includes('KOMPSAT')) {
    return 'KASA';
  }
  if (upper.includes('KHALIFASAT') || upper.includes('MBZ-SAT')) {
    return 'MBRSC';
  }
  if (upper.includes('METEOR') || upper.includes('RESURS') || upper.includes('SOYUZ') || upper.includes('PROGRESS') || upper.includes('ELEKTRO')) {
    return 'Roscosmos';
  }
  if (upper.includes('STARLINK') || upper.includes('DRAGON')) return 'SpaceX';
  if (upper.includes('NOAA') || upper.includes('GOES') || upper.includes('JPSS') || upper.includes('SUOMI')) {
    return 'NOAA/NASA';
  }
  if (upper.includes('HST') || upper.includes('TERRA') || upper.includes('AQUA') || upper.includes('LANDSAT') || upper.includes('AURA')) {
    return 'NASA';
  }
  return 'International';
}

export function parseTleText(raw: string, groupLabel: string, limit = 30): SpaceObject[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);

  const nowIso = new Date().toISOString();
  const objects: SpaceObject[] = [];

  for (let i = 0; i + 2 < lines.length && objects.length < limit; i += 3) {
    const nameLine = lines[i]?.trim();
    const line1 = lines[i + 1]?.trim();
    const line2 = lines[i + 2]?.trim();

    if (!nameLine || !line1?.startsWith('1 ') || !line2?.startsWith('2 ')) {
      continue;
    }

    const noradId = Number.parseInt(line1.slice(2, 7).trim(), 10);
    if (!Number.isFinite(noradId) || noradId <= 0) continue;

    const incDeg = Number.parseFloat(line2.slice(8, 16).trim());
    const meanMotion = Number.parseFloat(line2.slice(52, 63).trim());
    const periodMin = Number.isFinite(meanMotion) && meanMotion > 0 ? 1440 / meanMotion : 95;
    const agency = inferAgencyFromName(nameLine);

    objects.push({
      id: `sat-${noradId}`,
      name: nameLine,
      designation: `NORAD ${noradId}`,
      category: 'satellite',
      scale: 'earth_orbit',
      epistemicClass: 'propagated_orbit',
      source: `CelesTrak (${groupLabel})`,
      agency,
      sourceUrl: 'https://celestrak.org/',
      summary: `${agency} Earth-orbiting spacecraft (${groupLabel}) tracked via NORAD GP two-line elements.`,
      noradId,
      colorHex:
        noradId === 25544
          ? '#38bdf8'
          : agency === 'ISRO'
            ? '#fb923c'
            : agency === 'ESA'
              ? '#60a5fa'
              : agency === 'JAXA'
                ? '#e879f9'
                : agency === 'CNSA'
                  ? '#f59e0b'
                  : '#34d399',
      missionStatus: 'In Earth Orbit',
      tle: {
        noradId,
        line1,
        line2,
        epochIso: nowIso,
      },
      metrics: {
        agency,
        inclinationDeg: Number.isFinite(incDeg) ? Number(incDeg.toFixed(2)) : 0,
        orbitalPeriodMin: Number(periodMin.toFixed(1)),
      },
      updatedAtIso: nowIso,
    });
  }

  return objects;
}

export async function fetchCelestrakSatellites(
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<SpaceObject[]> {
  const results: SpaceObject[] = [];
  const groups: Array<{ url: string; label: string; limit: number }> = [
    { url: CELESTRAK_STATIONS_TLE_URL, label: 'stations', limit: 15 },
    { url: CELESTRAK_SCIENCE_TLE_URL, label: 'science', limit: 15 },
    { url: CELESTRAK_RESOURCE_TLE_URL, label: 'resource', limit: 15 },
    { url: CELESTRAK_WEATHER_TLE_URL, label: 'weather', limit: 15 },
  ];

  const settled = await Promise.allSettled(
    groups.map(async (g) => {
      const res = await fetchWithTimeoutAndRetry(g.url, { timeoutMs, fetchImpl });
      if (!res.ok) {
        throw new Error(`CelesTrak HTTP ${res.status} for ${g.label}`);
      }
      const text = await res.text();
      return parseTleText(text, g.label, g.limit);
    }),
  );

  let fulfilledCount = 0;
  let lastError: unknown = null;
  for (const entry of settled) {
    if (entry.status === 'fulfilled') {
      fulfilledCount += 1;
      results.push(...entry.value);
    } else {
      lastError = entry.reason;
    }
  }

  if (fulfilledCount === 0 && lastError) {
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  const deduped = new Map<string, SpaceObject>();
  for (const obj of results) {
    if (!deduped.has(obj.id)) {
      deduped.set(obj.id, obj);
    }
  }
  return Array.from(deduped.values());
}

export const ON_DEMAND_CONSTELLATION_GROUPS: Record<
  string,
  { url: string; label: string; limit: number }
> = {
  'gps-ops': {
    url: 'https://celestrak.org/NORAD/elements/gp.php?GROUP=gps-ops&FORMAT=tle',
    label: 'GPS Constellation',
    limit: 32,
  },
  galileo: {
    url: 'https://celestrak.org/NORAD/elements/gp.php?GROUP=galileo&FORMAT=tle',
    label: 'ESA Galileo GNSS',
    limit: 30,
  },
  starlink: {
    url: 'https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle',
    label: 'SpaceX Starlink Shell',
    limit: 40,
  },
  amateur: {
    url: 'https://celestrak.org/NORAD/elements/gp.php?GROUP=amateur&FORMAT=tle',
    label: 'Amateur Radio Satellites',
    limit: 30,
  },
};

export async function fetchCelestrakConstellationGroup(
  groupId: string,
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<SpaceObject[]> {
  const spec = ON_DEMAND_CONSTELLATION_GROUPS[groupId];
  if (!spec) {
    throw new Error(`Unsupported constellation group: ${groupId}`);
  }
  const res = await fetchWithTimeoutAndRetry(spec.url, { timeoutMs, fetchImpl });
  if (!res.ok) {
    throw new Error(`CelesTrak HTTP ${res.status} for ${groupId}`);
  }
  const text = await res.text();
  return parseTleText(text, spec.label, spec.limit);
}
