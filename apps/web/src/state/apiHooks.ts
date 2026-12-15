import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AstronautInSpace,
  AstronomicalEvent,
  CapturedPhoto,
  CityAlmanac,
  CloseApproachEvent,
  ConstellationSkyStatus,
  DeepSkyDomeTarget,
  DsnLink,
  DsnSnapshot,
  IngestionRun,
  LaunchEvent,
  MediaItem,
  ObservationLogEntry,
  ObservingConditions,
  PlanetSkyStatus,
  PolarConstellationProjection,
  SatelliteDopplerTelemetry,
  SatellitePassWindow,
  SolarLiveTelemetry,
  SpaceObject,
  SpaceWeatherEvent,
  TelescopePointing,
  TrajectoryResponse,
  TwilightFlareWindow,
} from '@helios/astro-core';
import { useUiStore } from './uiStore.js';

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    throw new Error(`API ${res.status}: ${res.statusText}`);
  }
  return (await res.json()) as T;
}

export function useAllSpaceObjects() {
  return useQuery({
    queryKey: ['objects', 'all'],
    queryFn: () =>
      fetchJson<{ items: SpaceObject[]; total: number }>('/api/v1/objects?limit=2000'),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

export function useRemoteSearch(query: string) {
  return useQuery({
    queryKey: ['objects', 'search', query],
    queryFn: () =>
      fetchJson<{ items: SpaceObject[]; total: number }>(
        `/api/v1/objects?q=${encodeURIComponent(query)}&limit=40`,
      ),
    enabled: query.trim().length >= 2,
    staleTime: 30_000,
  });
}

export function useObjectDossier(id: string | null) {
  return useQuery({
    queryKey: ['object', id],
    queryFn: () =>
      fetchJson<{ object: SpaceObject; activeDsnLinks: DsnLink[] }>(
        `/api/v1/objects/${encodeURIComponent(id as string)}`,
      ),
    enabled: Boolean(id),
    staleTime: 30_000,
  });
}

export function useObjectTrajectory(id: string | null) {
  return useQuery({
    queryKey: ['trajectory', id],
    queryFn: () =>
      fetchJson<TrajectoryResponse>(
        `/api/v1/objects/${encodeURIComponent(id as string)}/trajectory`,
      ),
    enabled: Boolean(id),
    staleTime: 5 * 60_000,
  });
}

export function useObjectMedia(id: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['media', id],
    queryFn: () =>
      fetchJson<{ items: MediaItem[]; cached: boolean; degraded?: boolean }>(
        `/api/v1/objects/${encodeURIComponent(id as string)}/media`,
      ),
    enabled: Boolean(id) && enabled,
    staleTime: 30 * 60_000,
  });
}

export function useObjectCaptures(id: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['captures', id],
    queryFn: () =>
      fetchJson<{ items: CapturedPhoto[]; cached: boolean; degraded?: boolean }>(
        `/api/v1/objects/${encodeURIComponent(id as string)}/captures`,
      ),
    enabled: Boolean(id) && enabled,
    staleTime: 30 * 60_000,
  });
}

export function useCapturedGallery(enabled: boolean) {
  return useQuery({
    queryKey: ['gallery'],
    queryFn: () => fetchJson<{ items: CapturedPhoto[]; total: number }>('/api/v1/gallery'),
    enabled,
    staleTime: 30 * 60_000,
  });
}

export function useDsnSnapshot() {
  return useQuery({
    queryKey: ['dsn'],
    queryFn: () => fetchJson<DsnSnapshot>('/api/v1/dsn'),
    staleTime: 45_000,
  });
}

export function useSpaceWeather() {
  return useQuery({
    queryKey: ['weather'],
    queryFn: () => fetchJson<{ items: SpaceWeatherEvent[] }>('/api/v1/weather'),
    staleTime: 60_000,
  });
}

export interface SatelliteCurrentLookItem {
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

export interface SkyAuroraSummary {
  kpIndex: number;
  activityLevel: string;
  equatorwardBoundaryDeg: number;
  visibleFromCity: boolean;
  viewingLabel: string;
}

export interface SkyReportResponse {
  observer: { latDeg: number; lonDeg: number };
  generatedAtIso: string;
  bortleClass?: number;
  limitingMag?: number;
  conditions?: ObservingConditions;
  aurora?: SkyAuroraSummary;
  satellites: SatelliteCurrentLookItem[];
  upcomingPasses: SatellitePassWindow[];
  issNow: SatelliteCurrentLookItem | null;
  issPasses: SatellitePassWindow[];
  dopplerChannels?: SatelliteDopplerTelemetry[];
  twilightTrainWindows?: TwilightFlareWindow[];
  planets: PlanetSkyStatus[];
  almanac: CityAlmanac;
  events: AstronomicalEvent[];
  constellations?: ConstellationSkyStatus[];
  polarConstellations?: PolarConstellationProjection[];
  deepSkyTargets?: DeepSkyDomeTarget[];
}

export interface CityLookupItem {
  name: string;
  country: string;
  admin1?: string;
  latDeg: number;
  lonDeg: number;
  source: string;
}

export function useTelescopePointing() {
  return useQuery({
    queryKey: ['telescopes-pointing'],
    queryFn: () => fetchJson<{ items: TelescopePointing[]; total: number }>('/api/v1/telescopes/pointing'),
    staleTime: 10 * 60_000,
  });
}

export function useSolarLive(enabled = true) {
  return useQuery({
    queryKey: ['solar-live'],
    queryFn: () => fetchJson<SolarLiveTelemetry>('/api/v1/solar/live'),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useObservationLogs() {
  return useQuery({
    queryKey: ['logbook'],
    queryFn: () => fetchJson<{ items: ObservationLogEntry[]; total: number }>('/api/v1/logbook'),
    staleTime: 30_000,
  });
}

export function useCreateObservationLog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      cityLabel: string;
      objectId?: string;
      objectName: string;
      category: string;
      optics: string;
      seeingRating: number;
      notes: string;
    }) =>
      fetchJson<{ entry: ObservationLogEntry }>('/api/v1/logbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['logbook'] });
    },
  });
}

export function useDeleteObservationLog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      fetchJson<{ deleted: boolean }>(`/api/v1/logbook/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['logbook'] });
    },
  });
}

export function useCityLookup(query: string) {
  return useQuery({
    queryKey: ['geocode', query],
    queryFn: () =>
      fetchJson<{ items: CityLookupItem[] }>(
        `/api/v1/geocode?q=${encodeURIComponent(query)}`,
      ),
    enabled: query.trim().length >= 2,
    staleTime: 60 * 60_000,
  });
}

export function useSkyReport(latDeg: number, lonDeg: number, enabled: boolean, bortle = 5) {
  return useQuery({
    queryKey: ['sky', latDeg.toFixed(3), lonDeg.toFixed(3), bortle],
    queryFn: () =>
      fetchJson<SkyReportResponse>(`/api/v1/sky?lat=${latDeg}&lon=${lonDeg}&bortle=${bortle}`),
    enabled,
    staleTime: 30_000,
    refetchInterval: enabled ? 60_000 : false,
  });
}

export function useLaunchesAndCrew(enabled: boolean) {
  return useQuery({
    queryKey: ['launches'],
    queryFn: () =>
      fetchJson<{
        launches: LaunchEvent[];
        astronauts: AstronautInSpace[];
        astronautRoster?: AstronautInSpace[];
        cached: boolean;
        degraded?: boolean;
        source: string;
      }>('/api/v1/launches'),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useCloseApproaches(enabled: boolean) {
  return useQuery({
    queryKey: ['close-approaches'],
    queryFn: () =>
      fetchJson<{ items: CloseApproachEvent[]; cached: boolean; total: number }>(
        '/api/v1/close-approaches',
      ),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export interface IngestionHealthPayload {
  catalogCount: number;
  sseSubscribers: number;
  hasPersonalNasaKey?: boolean;
  requiresAdminToken?: boolean;
  circuitBreakers: Array<{
    name: string;
    state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
    failures: number;
    lastFailureAtIso: string | null;
    openedUntilIso: string | null;
  }>;
  quotaBudgets?: Array<{
    provider: string;
    callsInWindow: number;
    maxCallsPerWindow: number;
    windowMinutes: number;
    upstreamRemainingHeader: number | null;
    blockedUntilIso: string | null;
    cacheHitsSaved: number;
  }>;
  runs: IngestionRun[];
  metrics: {
    counters: Record<string, number>;
    averagesMs: Record<string, number>;
  };
}

export function useIngestionHealth(enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'ingestion'],
    queryFn: () => fetchJson<IngestionHealthPayload>('/api/v1/admin/ingestion'),
    enabled,
    refetchInterval: enabled ? 10_000 : false,
  });
}

export function useTriggerIngestionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: string | { job: string; adminToken?: string }) => {
      const job = typeof input === 'string' ? input : input.job;
      const token = typeof input === 'string' ? undefined : input.adminToken?.trim();
      return fetchJson<{ job: string; status: string; recordsUpserted: number }>(
        `/api/v1/admin/ingestion/${encodeURIComponent(job)}`,
        {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        },
      );
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'ingestion'] });
      void qc.invalidateQueries({ queryKey: ['objects'] });
      void qc.invalidateQueries({ queryKey: ['dsn'] });
      void qc.invalidateQueries({ queryKey: ['weather'] });
    },
  });
}

export function useTelemetryStream() {
  const qc = useQueryClient();
  const setSseConnected = useUiStore((s) => s.setSseConnected);

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/v1/stream');

    es.onopen = () => {
      setSseConnected(true);
    };

    es.addEventListener('dsn_update', (ev) => {
      try {
        const snapshot = JSON.parse((ev as MessageEvent<string>).data) as DsnSnapshot;
        qc.setQueryData(['dsn'], snapshot);
      } catch {
        // Ignore malformed SSE payload
      }
    });

    es.addEventListener('weather_update', (ev) => {
      try {
        const items = JSON.parse((ev as MessageEvent<string>).data) as SpaceWeatherEvent[];
        qc.setQueryData(['weather'], { items });
      } catch {
        // Ignore malformed SSE payload
      }
    });

    es.addEventListener('ingestion_complete', () => {
      void qc.invalidateQueries({ queryKey: ['objects'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'ingestion'] });
    });

    es.onerror = () => {
      setSseConnected(false);
    };

    return () => {
      setSseConnected(false);
      es.close();
    };
  }, [qc, setSseConnected]);
}

export interface ApodItem {
  date: string;
  title: string;
  explanation: string;
  imageUrl: string;
  hdUrl?: string;
  mediaType: string;
  copyright?: string;
  source: string;
  cached?: boolean;
}

export function useNasaApod(enabled = true) {
  return useQuery({
    queryKey: ['apod'],
    queryFn: () => fetchJson<ApodItem>('/api/v1/apod'),
    enabled,
    staleTime: 60 * 60_000,
  });
}

export function useSatelliteConstellation(group: string) {
  return useQuery({
    queryKey: ['sat-constellation', group],
    queryFn: () =>
      fetchJson<{ group: string; items: SpaceObject[]; cached: boolean }>(
        `/api/v1/satellites/constellation/${encodeURIComponent(group)}`,
      ),
    enabled: group !== 'none',
    staleTime: 30 * 60_000,
  });
}

export function useArchiveSearch(query: string, enabled: boolean) {
  return useQuery({
    queryKey: ['archive-search', query.trim().toLowerCase()],
    queryFn: () =>
      fetchJson<{ items: SpaceObject[]; total: number; cached: boolean }>(
        `/api/v1/archives/search?q=${encodeURIComponent(query.trim())}&archive=all`,
      ),
    enabled: enabled && query.trim().length >= 2,
    staleTime: 10 * 60_000,
  });
}

export interface FireballEvent {
  id: string;
  dateUtc: string;
  latDeg: number;
  lonDeg: number;
  altKm?: number;
  velocityKmS?: number;
  impactEnergyKt: number;
  source: string;
}

export function useFireballs(enabled = true) {
  return useQuery({
    queryKey: ['cneos-fireballs'],
    queryFn: () =>
      fetchJson<{ items: FireballEvent[]; total: number; cached: boolean }>('/api/v1/fireballs'),
    enabled,
    staleTime: 60 * 60_000,
  });
}
