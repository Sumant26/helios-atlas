import { z } from 'zod';
import type { AstronautInSpace, LaunchEvent } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const Ll2LaunchResponseSchema = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      net: z.string(),
      status: z.object({ name: z.string() }).optional(),
      launch_service_provider: z.object({ name: z.string() }).nullable().optional(),
      rocket: z
        .object({
          configuration: z
            .object({ full_name: z.string().optional(), name: z.string().optional() })
            .optional(),
        })
        .nullable()
        .optional(),
      mission: z
        .object({
          name: z.string().optional(),
          description: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
      pad: z
        .object({
          name: z.string().optional(),
          location: z.object({ name: z.string().optional() }).nullable().optional(),
        })
        .nullable()
        .optional(),
      image: z.string().url().nullable().optional(),
    }),
  ),
});

const Ll2AstronautResponseSchema = z.object({
  results: z.array(
    z.object({
      id: z.number().int(),
      name: z.string(),
      nationality: z.string().nullable().optional(),
      date_of_birth: z.string().nullable().optional(),
      bio: z.string().nullable().optional(),
      twitter: z.string().nullable().optional(),
      instagram: z.string().nullable().optional(),
      wiki: z.string().nullable().optional(),
      agency: z
        .object({ abbrev: z.string().optional(), name: z.string().optional() })
        .nullable()
        .optional(),
      profile_image_thumbnail: z.string().url().nullable().optional(),
      profile_image: z.string().url().nullable().optional(),
      status: z.object({ name: z.string() }).optional(),
      flights_count: z.number().nullable().optional(),
      spacewalks_count: z.number().nullable().optional(),
      time_in_space: z.string().nullable().optional(),
      first_flight: z.string().nullable().optional(),
      in_space: z.boolean().optional(),
    }),
  ),
});

export async function fetchUpcomingLaunches(
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<LaunchEvent[]> {
  const prodUrl = 'https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=20&mode=normal';
  const devUrl = 'https://lldev.thespacedevs.com/2.2.0/launch/upcoming/?limit=20&mode=normal';
  let res = await fetchWithTimeoutAndRetry(prodUrl, { timeoutMs, fetchImpl });
  if (res.status === 429) {
    res = await fetchWithTimeoutAndRetry(devUrl, { timeoutMs, maxRetries: 0, fetchImpl });
  }
  if (!res.ok) {
    throw new Error(`Launch Library 2 launches HTTP ${res.status}`);
  }

  const parsed = Ll2LaunchResponseSchema.parse(await res.json());
  const globalLaunches = mapLl2Launches(parsed);

  // Also query ISRO specifically so ISRO manifests appear even when outside the top-20 global slots
  try {
    const isroUrl =
      'https://ll.thespacedevs.com/2.2.0/launch/upcoming/?search=ISRO&limit=5&mode=normal';
    const isroRes = await fetchWithTimeoutAndRetry(isroUrl, {
      timeoutMs,
      maxRetries: 0,
      fetchImpl,
    });
    if (isroRes.ok) {
      const isroParsed = Ll2LaunchResponseSchema.parse(await isroRes.json());
      const byId = new Map(globalLaunches.map((l) => [l.id, l]));
      for (const l of mapLl2Launches(isroParsed)) {
        if (!byId.has(l.id)) byId.set(l.id, l);
      }
      return Array.from(byId.values()).sort(
        (a, b) => Date.parse(a.netIso) - Date.parse(b.netIso),
      );
    }
  } catch {
    // Non-fatal: baseline ISRO launches will still be merged by scheduler/endpoint
  }

  return globalLaunches;
}

function mapLl2Launches(parsed: z.infer<typeof Ll2LaunchResponseSchema>): LaunchEvent[] {
  return parsed.results.map((r) => ({
    id: `ll2-${r.id}`,
    name: r.name,
    provider: r.launch_service_provider?.name ?? 'Spaceflight Provider',
    rocket: r.rocket?.configuration?.full_name ?? r.rocket?.configuration?.name ?? 'Launch Vehicle',
    missionName: r.mission?.name ?? r.name,
    missionDescription:
      r.mission?.description?.slice(0, 260) ?? 'Orbital / spaceflight mission tracked via Launch Library 2.',
    padName: r.pad?.name ?? 'Launch Complex',
    locationName: r.pad?.location?.name ?? 'Spaceport',
    netIso: r.net,
    statusName: r.status?.name ?? 'Scheduled',
    imageUrl: r.image ?? undefined,
    source: 'The Space Devs (Launch Library 2)',
  }));
}

function safeHttpUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    return undefined;
  } catch {
    return undefined;
  }
}

function extractSocialHandle(raw?: string | null): string | undefined {
  const url = safeHttpUrl(raw);
  if (!url) return undefined;
  try {
    const pathname = new URL(url).pathname.replace(/^\/+|\/+$/g, '');
    const segment = pathname.split('/')[0];
    if (!segment) return undefined;
    return `@${segment.replace(/^@/, '')}`;
  } catch {
    return undefined;
  }
}

function formatIsoDuration(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const match = raw.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/i);
  if (!match) return raw;
  const days = match[1] ? Number.parseInt(match[1], 10) : 0;
  const hours = match[2] ? Number.parseInt(match[2], 10) : 0;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h`;
  return raw;
}

interface VerifiedSocialOverride {
  twitterHandle?: string;
  twitterUrl?: string;
  instagramHandle?: string;
  instagramUrl?: string;
  wikiUrl?: string;
}

const VERIFIED_PERSONAL_HANDLES: Record<string, VerifiedSocialOverride> = {
  'jessica watkins': {
    twitterHandle: '@astro_watkins',
    twitterUrl: 'https://x.com/astro_watkins',
    instagramHandle: '@astro_watkins',
    instagramUrl: 'https://www.instagram.com/astro_watkins/',
    wikiUrl: 'https://en.wikipedia.org/wiki/Jessica_Watkins',
  },
  'joshua kutryk': {
    twitterHandle: '@Astro_Kutryk',
    twitterUrl: 'https://x.com/Astro_Kutryk',
    instagramHandle: '@astro_kutryk',
    instagramUrl: 'https://www.instagram.com/astro_kutryk/',
    wikiUrl: 'https://en.wikipedia.org/wiki/Joshua_Kutryk',
  },
  'anil menon': {
    twitterHandle: '@Astro_Menon',
    twitterUrl: 'https://x.com/Astro_Menon',
    instagramHandle: '@astro_anil',
    instagramUrl: 'https://www.instagram.com/astro_anil/',
    wikiUrl: 'https://en.wikipedia.org/wiki/Anil_Menon_(astronaut)',
  },
  starman: {
    twitterHandle: '@Tesla_Starman',
    twitterUrl: 'https://x.com/Tesla_Starman',
    instagramHandle: '@starman_by_spacex',
    instagramUrl: 'https://www.instagram.com/starman_by_spacex/',
  },
};

const AGENCY_CHANNELS: Array<{
  match: (agency: string) => boolean;
  channels: Array<{ label: string; handle: string; url: string }>;
}> = [
  {
    match: (ag) => ag.includes('NASA'),
    channels: [
      { label: 'NASA Astronauts (X)', handle: '@NASA_Astronauts', url: 'https://x.com/NASA_Astronauts' },
      { label: 'ISS Updates (X)', handle: '@Space_Station', url: 'https://x.com/Space_Station' },
      { label: 'ISS (Instagram)', handle: '@iss', url: 'https://www.instagram.com/iss/' },
    ],
  },
  {
    match: (ag) => ag.includes('ISRO'),
    channels: [
      { label: 'ISRO Official (X)', handle: '@isro', url: 'https://x.com/isro' },
      { label: 'ISRO (Instagram)', handle: '@isro.dos', url: 'https://www.instagram.com/isro.dos/' },
    ],
  },
  {
    match: (ag) => ag.includes('ESA'),
    channels: [
      { label: 'ESA Astronauts (X)', handle: '@ESA_EAC', url: 'https://x.com/ESA_EAC' },
      { label: 'ESA (Instagram)', handle: '@europeanspaceagency', url: 'https://www.instagram.com/europeanspaceagency/' },
    ],
  },
  {
    match: (ag) => ag.includes('CSA'),
    channels: [
      { label: 'CSA Official (X)', handle: '@csa_asc', url: 'https://x.com/csa_asc' },
      { label: 'CSA (Instagram)', handle: '@canadianspaceagency', url: 'https://www.instagram.com/canadianspaceagency/' },
    ],
  },
  {
    match: (ag) => ag.includes('RFSA') || ag.includes('ROSCOSMOS'),
    channels: [
      { label: 'Roscosmos (Telegram)', handle: 't.me/roscosmos_gk', url: 'https://t.me/roscosmos_gk' },
      { label: 'Roscosmos (VK)', handle: 'vk.com/roscosmos', url: 'https://vk.com/roscosmos' },
    ],
  },
  {
    match: (ag) => ag.includes('CNSA') || ag.includes('CMSA'),
    channels: [
      { label: 'CMSA / Tiangong Portal', handle: 'cmse.gov.cn', url: 'https://www.cmse.gov.cn/' },
    ],
  },
  {
    match: (ag) => ag.includes('JAXA'),
    channels: [
      { label: 'JAXA (X)', handle: '@JAXA_en', url: 'https://x.com/JAXA_en' },
    ],
  },
  {
    match: (ag) => ag.includes('SPX') || ag.includes('SPACEX'),
    channels: [
      { label: 'SpaceX (X)', handle: '@SpaceX', url: 'https://x.com/SpaceX' },
    ],
  },
];

function inferStationCraft(agencyAbbrev: string, name: string, inSpace: boolean): string {
  const upperName = name.toUpperCase();
  const upperAg = agencyAbbrev.toUpperCase();
  if (upperName.includes('STARMAN')) return 'Falcon Heavy / Tesla Roadster';
  if (!inSpace) return `${agencyAbbrev} Active Astronaut Corps`;
  if (upperAg.includes('CNSA') || upperAg.includes('CMSA')) return 'Tiangong Space Station';
  if (
    upperAg.includes('NASA') ||
    upperAg.includes('ESA') ||
    upperAg.includes('CSA') ||
    upperAg.includes('JAXA') ||
    upperAg.includes('RFSA') ||
    upperAg.includes('ROSCOSMOS')
  ) {
    return 'International Space Station (ISS)';
  }
  return 'Low Earth Orbit Spacecraft';
}

export function enrichAstronautProfile(astro: AstronautInSpace): AstronautInSpace {
  const key = astro.name.toLowerCase().trim();
  const override = VERIFIED_PERSONAL_HANDLES[key];
  const upperAgency = `${astro.agency} ${astro.agencyFullName ?? ''}`.toUpperCase();
  const matchedAgency = AGENCY_CHANNELS.find((entry) => entry.match(upperAgency));
  const inferredCraft =
    astro.craft === 'Low Earth Orbit Spacecraft'
      ? inferStationCraft(astro.agency, astro.name, astro.inSpace ?? true)
      : astro.craft;

  return {
    ...astro,
    craft: inferredCraft,
    twitterUrl: astro.twitterUrl ?? override?.twitterUrl,
    twitterHandle: astro.twitterHandle ?? override?.twitterHandle,
    instagramUrl: astro.instagramUrl ?? override?.instagramUrl,
    instagramHandle: astro.instagramHandle ?? override?.instagramHandle,
    wikiUrl: astro.wikiUrl ?? override?.wikiUrl,
    agencyChannels:
      astro.agencyChannels && astro.agencyChannels.length > 0
        ? astro.agencyChannels
        : matchedAgency?.channels,
  };
}

function mapLl2Astronauts(
  parsed: z.infer<typeof Ll2AstronautResponseSchema>,
  inSpaceFlag: boolean,
): AstronautInSpace[] {
  return parsed.results
    .filter(
      (a) =>
        (!a.status?.name || a.status.name.toLowerCase() === 'active') &&
        a.name.toLowerCase() !== 'laika',
    )
    .map((a) => {
      const twitterUrl = safeHttpUrl(a.twitter);
      const instagramUrl = safeHttpUrl(a.instagram);
      const wikiUrl = safeHttpUrl(a.wiki);
      const agencyAbbrev = a.agency?.abbrev ?? a.agency?.name ?? 'Space Agency';
      return enrichAstronautProfile({
        id: `ll2-astro-${a.id}`,
        name: a.name,
        agency: agencyAbbrev,
        agencyFullName: a.agency?.name ?? undefined,
        nationality: a.nationality ?? 'International',
        craft: inferStationCraft(agencyAbbrev, a.name, inSpaceFlag),
        role: inSpaceFlag ? a.status?.name ?? 'Active in Orbit' : 'Active Flight Roster',
        inSpace: inSpaceFlag,
        statusLabel: inSpaceFlag ? 'In Orbit Now' : a.status?.name ?? 'Active Corps',
        dateOfBirth: a.date_of_birth ?? undefined,
        firstFlightIso: a.first_flight ?? undefined,
        flightsCount:
          typeof a.flights_count === 'number' && a.flights_count >= 0
            ? Math.round(a.flights_count)
            : undefined,
        spacewalksCount:
          typeof a.spacewalks_count === 'number' && a.spacewalks_count >= 0
            ? Math.round(a.spacewalks_count)
            : undefined,
        timeInSpace: formatIsoDuration(a.time_in_space),
        bio: a.bio?.trim() || undefined,
        wikiUrl,
        twitterUrl,
        instagramUrl,
        twitterHandle: extractSocialHandle(twitterUrl),
        instagramHandle: extractSocialHandle(instagramUrl),
        profileImageUrl: a.profile_image_thumbnail ?? a.profile_image ?? undefined,
        source: 'The Space Devs (Launch Library 2)',
      });
    });
}

export async function fetchAstronautsInSpace(
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<AstronautInSpace[]> {
  const prodUrl = 'https://ll.thespacedevs.com/2.2.0/astronaut/?in_space=true&status=1&limit=24';
  const devUrl = 'https://lldev.thespacedevs.com/2.2.0/astronaut/?in_space=true&status=1&limit=24';
  let res = await fetchWithTimeoutAndRetry(prodUrl, { timeoutMs, fetchImpl });
  if (res.status === 429) {
    res = await fetchWithTimeoutAndRetry(devUrl, { timeoutMs, maxRetries: 0, fetchImpl });
  }
  if (!res.ok) {
    throw new Error(`Launch Library 2 astronauts HTTP ${res.status}`);
  }

  const parsed = Ll2AstronautResponseSchema.parse(await res.json());
  return mapLl2Astronauts(parsed, true);
}

export async function fetchActiveAstronautRoster(
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<AstronautInSpace[]> {
  const prodUrl =
    'https://ll.thespacedevs.com/2.2.0/astronaut/?status=1&in_space=false&limit=24&ordering=-flights_count';
  const devUrl =
    'https://lldev.thespacedevs.com/2.2.0/astronaut/?status=1&in_space=false&limit=24&ordering=-flights_count';
  try {
    let res = await fetchWithTimeoutAndRetry(prodUrl, { timeoutMs, maxRetries: 0, fetchImpl });
    if (res.status === 429) {
      res = await fetchWithTimeoutAndRetry(devUrl, { timeoutMs, maxRetries: 0, fetchImpl });
    }
    if (!res.ok) return [];
    const parsed = Ll2AstronautResponseSchema.parse(await res.json());
    return mapLl2Astronauts(parsed, false);
  } catch {
    return [];
  }
}
