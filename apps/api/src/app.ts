import { Hono } from 'hono';
import { z } from 'zod';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { streamSSE } from 'hono/streaming';
import {
  BASELINE_ASTRONAUTS,
  BASELINE_CLOSE_APPROACHES,
  BASELINE_LAUNCHES,
  CAPTURE_QUERY_BY_OBJECT_ID,
  CURATED_CAPTURED_PHOTOS,
  MULTI_AGENCY_ASTRONAUTS,
  ObjectCategorySchema,
  ObservationLogEntrySchema,
  UniverseScaleSchema,
  computeAuroraOvalRings,
  computeCityAstronomicalEvents,
  computeDeepSkyDomeTargets,
  computePolarConstellationsDome,
  computeSatelliteDoppler,
  computeSatelliteSkyReport,
  computeTwilightFlareWindows,
  estimateBortleLimitingMag,
  getBrightPlanetsSkyStatus,
  getCityConstellationsStatus,
  sampleKeplerOrbitAu,
  sampleSatelliteOrbit,
  type AstronautInSpace,
  type CapturedPhoto,
  type CloseApproachEvent,
  type LaunchEvent,
  type MediaItem,
  type ObservingConditions,
  type SatelliteDopplerTelemetry,
  type SolarLiveTelemetry,
  type SpaceObject,
  type TrajectoryResponse,
} from '@helios/astro-core';
import type { AppConfig } from './config.js';
import type { CatalogRepository } from './db/repository.js';
import type { EventBus } from './events/eventBus.js';
import type { StructuredLogger } from './observability/logger.js';
import type { MetricsRegistry } from './observability/metrics.js';
import type { IngestionJobName, IngestionScheduler } from './ingestion/scheduler.js';
import type { UpstreamQuotaManager } from './resilience/quotaManager.js';
import { fetchHorizonsTrajectory } from './adapters/horizons.js';
import { fetchNasaMedia } from './adapters/nasaMedia.js';
import { buildHipsSkyCutoutMedia } from './adapters/hipsMedia.js';
import { fetchCneosFireballs, type FireballEvent } from './adapters/fireballs.js';
import { buildSatelliteMediaQuery, fetchWikimediaMedia } from './adapters/wikimediaMedia.js';
import { fetchNasaApod } from './adapters/apod.js';
import { searchNasaExoplanetArchive } from './adapters/exoplanetArchive.js';
import { searchSimbadObjects } from './adapters/simbad.js';
import {
  ON_DEMAND_CONSTELLATION_GROUPS,
  fetchCelestrakConstellationGroup,
} from './adapters/celestrak.js';
import { enrichAstronautProfile } from './adapters/launchLibrary.js';
import { fetchObservingConditions } from './adapters/skyWeather.js';
import { fetchSolarLiveTelemetry } from './adapters/solarLive.js';
import { fetchLiveTelescopePointings } from './adapters/stsciPointing.js';
import { lookupCities, type GeocodedCity } from './adapters/geocode.js';
import { requestContextMiddleware } from './middleware/requestContext.js';
import { fetchWithTimeoutAndRetry } from './resilience/circuitBreaker.js';
import { createRateLimiter } from './middleware/rateLimiter.js';

export interface AppDependencies {
  config: AppConfig;
  repo: CatalogRepository;
  scheduler: IngestionScheduler;
  eventBus: EventBus;
  logger: StructuredLogger;
  metrics: MetricsRegistry;
  quota?: UpstreamQuotaManager;
  fetchImpl?: typeof fetch;
}

const VALID_JOBS: ReadonlySet<string> = new Set([
  'celestrak',
  'neows',
  'exoplanets',
  'dsn',
  'donki',
  'launches',
  'close_approaches',
]);

export function createApp(deps: AppDependencies): Hono {
  const app = new Hono();

  const proxyImageCache = new Map<string, { contentType: string; data: ArrayBuffer }>();
  const ALLOWED_IMAGE_PROXY_HOSTS = new Set([
    'images-assets.nasa.gov',
    'upload.wikimedia.org',
    'commons.wikimedia.org',
    'gibs.earthdata.nasa.gov',
    'alasky.cds.unistra.fr',
    'alaskybis.cds.unistra.fr',
    'sdo.gsfc.nasa.gov',
    'apod.nasa.gov',
    'thespacedevs-prod.nyc3.digitaloceanspaces.com',
  ]);

  const BODY_TEXTURE_SEARCH: Record<string, string> = {
    'planet-mars': 'Mars Viking MDIM21 ClrMosaic global 1024',
    'moon-luna': 'LROC WAC global moon cylindrical map',
    'planet-mercury': 'Mercury MESSENGER MDIS global map cylindrical',
    'planet-venus': 'Venus Magellan radar global cylindrical map',
    'planet-jupiter': 'Jupiter Cassini global cylindrical map',
    'planet-saturn': 'Saturn map cylindrical Cassini',
    'planet-uranus': 'Solarsystemscope texture 2k uranus',
    'planet-neptune': 'Solarsystemscope texture 2k neptune',
    'dwarf-pluto': 'Pluto New Horizons global cylindrical map',
    'dwarf-ceres': 'Ceres Dawn HAMO global cylindrical map',
    'moon-io': 'Io Galileo global cylindrical map',
    'moon-europa': 'Europa Galileo Voyager global map',
    'moon-ganymede': 'Ganymede Galileo global cylindrical map',
    'moon-callisto': 'Callisto Galileo global cylindrical map',
    'moon-titan': 'Titan Cassini ISS global map',
    'moon-enceladus': 'Enceladus Cassini global map',
    'moon-phobos': 'Phobos Viking Mars Express global map',
    'moon-deimos': 'Deimos Viking orbiter global mosaic',
    'moon-triton': 'Triton Voyager 2 global cylindrical map',
    'moon-mimas': 'Mimas Cassini global cylindrical map',
    'moon-rhea': 'Rhea Cassini global cylindrical map',
    'dwarf-eris': 'Eris Keck Hubble plutoid illustration',
    'dwarf-haumea': 'Haumea ring system fast rotator',
    'dwarf-makemake': 'Makemake Kuiper belt dwarf planet',
  };

  const allowedOrigins = deps.config.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (allowedOrigins.length === 0) return origin || '*';
        return allowedOrigins.includes(origin) ? origin : null;
      },
    }),
  );
  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: [
          "'self'",
          'https://images-assets.nasa.gov',
          'https://sdo.gsfc.nasa.gov',
          'https://apod.nasa.gov',
          'https://upload.wikimedia.org',
          'https://alasky.cds.unistra.fr',
          'https://alaskybis.cds.unistra.fr',
          'https://gibs.earthdata.nasa.gov',
          'https://thespacedevs-prod.nyc3.digitaloceanspaces.com',
          'https://thespacedevs-dev.nyc3.digitaloceanspaces.com',
          'data:',
          'blob:',
        ],
        connectSrc: ["'self'"],
        workerSrc: ["'self'", 'blob:'],
        frameAncestors: ["'none'"],
      },
    }),
  );
  app.use('*', compress());
  app.use('*', requestContextMiddleware(deps.logger, deps.metrics));
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: deps.config.JSON_BODY_LIMIT_BYTES,
      onError: (c) =>
        c.json({ error: 'payload_too_large', message: 'Request body exceeds allowed size' }, 413),
    }),
  );
  app.use(
    '/api/*',
    createRateLimiter(deps.config.RATE_LIMIT_MAX_REQUESTS, deps.config.RATE_LIMIT_WINDOW_MS, {
      trustProxy: deps.config.TRUST_PROXY,
    }),
  );

  // Liveness & Readiness Probes
  app.get('/health', (c) => {
    return c.json({
      status: 'ok',
      service: 'helios-api',
      uptimeSec: Math.round(process.uptime()),
      timestampIso: new Date().toISOString(),
    });
  });

  app.get('/ready', (c) => {
    const objectCount = deps.repo.countObjects();
    const ready = objectCount > 0;
    return c.json(
      {
        status: ready ? 'ready' : 'not_ready',
        catalogObjects: objectCount,
      },
      ready ? 200 : 503,
    );
  });

  app.get('/metrics', (c) => {
    c.header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    return c.text(deps.metrics.toPrometheusText());
  });

  // Catalog Search & Listing
  app.get('/api/v1/objects', (c) => {
    const q = c.req.query('q');
    const scaleRaw = c.req.query('scale');
    const categoryRaw = c.req.query('category');
    const limitRaw = c.req.query('limit');
    const offsetRaw = c.req.query('offset');

    const scale = scaleRaw ? UniverseScaleSchema.safeParse(scaleRaw) : undefined;
    if (scale && !scale.success) {
      return c.json({ error: 'invalid_scale', message: 'Unsupported scale parameter' }, 400);
    }

    const category = categoryRaw ? ObjectCategorySchema.safeParse(categoryRaw) : undefined;
    if (category && !category.success) {
      return c.json({ error: 'invalid_category', message: 'Unsupported category parameter' }, 400);
    }

    const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 250;
    const offset = offsetRaw ? Number.parseInt(offsetRaw, 10) : 0;

    const result = deps.repo.queryObjects({
      q,
      scale: scale?.data,
      category: category?.data,
      limit: Number.isFinite(limit) ? limit : 250,
      offset: Number.isFinite(offset) ? offset : 0,
    });

    c.header('Cache-Control', 'public, max-age=15');
    return c.json({
      items: result.items,
      total: result.total,
      limit,
      offset,
    });
  });

  // Live External Archive Discovery (CDS SIMBAD TAP + NASA Exoplanet Archive TAP)
  app.get('/api/v1/archives/search', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    const archive = c.req.query('archive') ?? 'all';
    if (q.length < 2) {
      return c.json({ items: [], total: 0, cached: false });
    }
    if (archive !== 'all' && archive !== 'exoplanets' && archive !== 'simbad') {
      return c.json({ error: 'invalid_archive', message: 'Use all, exoplanets, or simbad' }, 400);
    }

    const cacheKey = `archive:${archive}:${q.toLowerCase()}`;
    const cached = deps.repo.getApiCache<Array<{ id: string }>>(cacheKey, false);
    if (cached) {
      c.header('X-Cache', 'HIT');
      return c.json({ items: cached.data, total: cached.data.length, cached: true });
    }

    const tasks: Array<Promise<SpaceObject[]>> = [];
    if (archive === 'all' || archive === 'exoplanets') {
      tasks.push(searchNasaExoplanetArchive(q, deps.config.UPSTREAM_TIMEOUT_MS, deps.fetchImpl));
    }
    if (archive === 'all' || archive === 'simbad') {
      tasks.push(searchSimbadObjects(q, deps.config.UPSTREAM_TIMEOUT_MS, deps.fetchImpl));
    }

    const batches = await Promise.all(tasks);
    const deduped = new Map<string, SpaceObject>();
    for (const batch of batches) {
      for (const obj of batch) {
        if (!deduped.has(obj.id)) deduped.set(obj.id, obj);
      }
    }
    const items = Array.from(deduped.values());
    if (items.length > 0) {
      deps.repo.upsertSpaceObjects(items, false);
    }
    deps.repo.setApiCache(cacheKey, items, 6 * 60 * 60_000);
    c.header('X-Cache', 'MISS');
    return c.json({ items, total: items.length, cached: false });
  });

  // Single Object Dossier
  app.get('/api/v1/objects/:id', (c) => {
    const obj = deps.repo.getObjectById(c.req.param('id'));
    if (!obj) {
      return c.json({ error: 'not_found', message: 'Space object not found' }, 404);
    }

    const dsn = deps.repo.getLatestDsnSnapshot();
    const dsnCode = typeof obj.metrics.dsnCode === 'string' ? obj.metrics.dsnCode : undefined;
    const activeLinks = dsnCode
      ? dsn.links.filter((l) => l.targetCode.toUpperCase() === dsnCode.toUpperCase())
      : [];

    return c.json({
      object: obj,
      activeDsnLinks: activeLinks,
    });
  });

  // Object Trajectory (Horizons -> SGP4 -> Keplerian fallback)
  app.get('/api/v1/objects/:id/trajectory', async (c) => {
    const id = c.req.param('id');
    const obj = deps.repo.getObjectById(id);
    if (!obj) {
      return c.json({ error: 'not_found', message: 'Space object not found' }, 404);
    }

    const timeParam = c.req.query('timeMs');
    const centerTimeMs = timeParam ? Number.parseInt(timeParam, 10) || Date.now() : Date.now();

    // 1. Earth satellites: compute crisp SGP4 pass locally
    if (obj.tle) {
      const points = sampleSatelliteOrbit(obj.tle, centerTimeMs, 48, 48, 2);
      const response: TrajectoryResponse = {
        objectId: obj.id,
        unit: 'km',
        frame: 'ECI / Geodetic WGS84',
        source: obj.source,
        epistemicClass: 'propagated_orbit',
        generatedAtIso: new Date().toISOString(),
        points,
      };
      return c.json(response);
    }

    // 2. Active probes with Horizons ID: try cached/single-flight JPL Horizons ephemeris (SWR)
    if (obj.horizonsId) {
      const cached = deps.repo.getCachedTrajectory(obj.id, false);
      if (cached) {
        deps.metrics.inc('cache_hits_total', { cache: 'trajectory' });
        deps.quota?.recordCacheHitSaved('horizons');
        c.header('X-Cache', 'HIT');
        return c.json(cached.data);
      }

      const stale = deps.repo.getCachedTrajectory(obj.id, true);
      const quotaCheck = deps.quota?.canCall('horizons') ?? { allowed: true };
      if (stale && !quotaCheck.allowed) {
        deps.quota?.recordCacheHitSaved('horizons');
        c.header('X-Cache', 'STALE');
        return c.json(stale.data);
      }

      deps.metrics.inc('cache_misses_total', { cache: 'trajectory' });
      try {
        const horizonsTraj = await deps.scheduler.singleFlight.run(
          `horizons:${obj.id}`,
          async () => {
            deps.quota?.recordCall('horizons');
            const breaker = deps.scheduler.breakers.horizons;
            const fetcher = () =>
              fetchHorizonsTrajectory(
                obj.id,
                obj.horizonsId as string,
                centerTimeMs,
                deps.config.UPSTREAM_TIMEOUT_MS,
                deps.fetchImpl,
              );
            const data = breaker ? await breaker.execute(fetcher) : await fetcher();
            deps.repo.saveTrajectory(data, 6 * 60 * 60_000);
            return data;
          },
        );
        c.header('X-Cache', 'MISS');
        return c.json(horizonsTraj);
      } catch (err) {
        if (stale) {
          c.header('X-Cache', 'STALE');
          return c.json(stale.data);
        }
        deps.logger.warn('Horizons trajectory unavailable; falling back to analytical path', {
          objectId: obj.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // 3. Keplerian bodies (planets, asteroids, comets, exoplanets, probes fallback) with 15m SQLite cache
    if (obj.kepler) {
      if (!timeParam) {
        const cachedKepler = deps.repo.getCachedTrajectory(obj.id, false);
        if (cachedKepler) {
          c.header('X-Cache', 'HIT');
          return c.json(cachedKepler.data);
        }
      }
      const points = sampleKeplerOrbitAu(obj.kepler, centerTimeMs, 128);
      const response: TrajectoryResponse = {
        objectId: obj.id,
        unit: 'au',
        frame:
          obj.category === 'moon' && obj.parentId
            ? 'Planetocentric Ecliptic J2000'
            : obj.scale === 'interstellar'
              ? 'Host-Star Astrocentric Orbit'
              : 'Heliocentric Ecliptic J2000',
        source: obj.source,
        epistemicClass: 'propagated_orbit',
        generatedAtIso: new Date().toISOString(),
        points,
      };
      if (!timeParam) {
        deps.repo.saveTrajectory(response, 15 * 60_000);
      }
      return c.json(response);
    }

    // 4. Static deep-sky / interstellar anchor
    const response: TrajectoryResponse = {
      objectId: obj.id,
      unit: obj.position?.unit ?? 'au',
      frame: 'Catalog Position',
      source: obj.source,
      epistemicClass: obj.epistemicClass,
      generatedAtIso: new Date().toISOString(),
      points: obj.position
        ? [{ timestampMs: centerTimeMs, x: obj.position.x, y: obj.position.y, z: obj.position.z }]
        : [],
    };
    return c.json(response);
  });

  // Object NASA Image Library Media (SWR cached 24h + quota protected)
  app.get('/api/v1/objects/:id/media', async (c) => {
    const id = c.req.param('id');
    const obj = deps.repo.getObjectById(id);
    if (!obj) {
      return c.json({ error: 'not_found', message: 'Space object not found' }, 404);
    }

    const cacheKey = `media:v2:${obj.id}`;
    const cached = deps.repo.getApiCache<MediaItem[]>(cacheKey, false);
    if (cached) {
      deps.metrics.inc('cache_hits_total', { cache: 'media' });
      deps.quota?.recordCacheHitSaved('nasa_media');
      c.header('X-Cache', 'HIT');
      return c.json({ items: cached.data, cached: true });
    }

    const stale = deps.repo.getApiCache<MediaItem[]>(cacheKey, true);
    const quotaCheck = deps.quota?.canCall('nasa_media') ?? { allowed: true };
    if (stale && !quotaCheck.allowed) {
      deps.quota?.recordCacheHitSaved('nasa_media');
      c.header('X-Cache', 'STALE');
      return c.json({ items: stale.data, cached: true });
    }

    deps.metrics.inc('cache_misses_total', { cache: 'media' });
    const { nasaQuery, commonsQuery } = buildSatelliteMediaQuery(obj);
    try {
      const items = await deps.scheduler.singleFlight.run(cacheKey, async () => {
        deps.quota?.recordCall('nasa_media');
        const breaker = deps.scheduler.breakers.nasa_media;
        const fetcher = () =>
          fetchNasaMedia(nasaQuery, deps.config.UPSTREAM_TIMEOUT_MS, deps.fetchImpl);
        let nasaData: MediaItem[] = [];
        try {
          nasaData = breaker ? await breaker.execute(fetcher) : await fetcher();
        } catch {
          nasaData = [];
        }

        const isNonNasaSatellite =
          obj.category === 'satellite' &&
          !(obj.agency ?? '').toUpperCase().includes('NASA') &&
          obj.id !== 'sat-iss';
        const needsCommons = nasaData.length === 0 || isNonNasaSatellite;
        const commonsData = needsCommons
          ? await fetchWikimediaMedia(commonsQuery, deps.config.UPSTREAM_TIMEOUT_MS, deps.fetchImpl)
          : [];

        const merged = isNonNasaSatellite
          ? [...commonsData, ...nasaData]
          : [...nasaData, ...commonsData];
        const hipsCutouts = buildHipsSkyCutoutMedia(obj);
        const combined = [...merged, ...hipsCutouts];
        const deduped: MediaItem[] = [];
        const seenUrls = new Set<string>();
        for (const item of combined) {
          if (!seenUrls.has(item.thumbUrl)) {
            seenUrls.add(item.thumbUrl);
            deduped.push(item);
          }
        }

        if (deduped.length === 0 && nasaData.length === 0 && !obj.imageUrl) {
          throw new Error('No media found across NASA or Wikimedia archives');
        }

        const finalItems =
          deduped.length > 0
            ? deduped
            : obj.imageUrl
              ? [
                  {
                    nasaId: `baseline-${obj.id}`,
                    title: obj.name,
                    description: obj.summary,
                    thumbUrl: obj.imageUrl,
                  },
                ]
              : [];
        deps.repo.setApiCache(cacheKey, finalItems, 24 * 60 * 60_000);
        return finalItems;
      });
      c.header('X-Cache', 'MISS');
      return c.json({ items, cached: false });
    } catch {
      const fallback =
        stale?.data ??
        (obj.imageUrl
          ? [
              {
                nasaId: `baseline-${obj.id}`,
                title: obj.name,
                description: obj.summary,
                thumbUrl: obj.imageUrl,
              },
            ]
          : []);
      c.header('X-Cache', stale ? 'STALE' : 'BASELINE');
      return c.json({ items: fallback, cached: true, degraded: true });
    }
  });

  // CORS-safe Image & Surface Texture Proxy for WebGL2 / Card Rendering
  app.get('/api/v1/proxy/image', async (c) => {
    const rawUrl = c.req.query('url') ?? '';
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return c.json({ error: 'invalid_url', message: 'Invalid image URL' }, 400);
    }
    if (parsed.protocol !== 'https:' || !ALLOWED_IMAGE_PROXY_HOSTS.has(parsed.hostname)) {
      return c.json({ error: 'forbidden_host', message: 'Host not in verified astronomy image allowlist' }, 403);
    }

    const cacheKey = parsed.toString();
    const cached = proxyImageCache.get(cacheKey);
    if (cached) {
      c.header('Content-Type', cached.contentType);
      c.header('Cache-Control', 'public, max-age=86400');
      c.header('Access-Control-Allow-Origin', '*');
      return c.body(cached.data.slice(0));
    }

    try {
      const upstream = await fetchWithTimeoutAndRetry(cacheKey, {
        timeoutMs: Math.min(3500, deps.config.UPSTREAM_TIMEOUT_MS),
        maxRetries: 0,
        fetchImpl: deps.fetchImpl,
      });
      if (!upstream.ok) {
        return c.json({ error: 'upstream_failed', status: upstream.status }, 502);
      }
      const ct = upstream.headers.get('content-type') ?? 'image/jpeg';
      if (!ct.toLowerCase().startsWith('image/')) {
        return c.json({ error: 'invalid_content_type' }, 415);
      }
      const buf = await upstream.arrayBuffer();
      if (buf.byteLength > 8 * 1024 * 1024) {
        return c.json({ error: 'image_too_large' }, 413);
      }
      if (proxyImageCache.size >= 96) {
        const firstKey = proxyImageCache.keys().next().value;
        if (firstKey) proxyImageCache.delete(firstKey);
      }
      proxyImageCache.set(cacheKey, { contentType: ct, data: buf });
      c.header('Content-Type', ct);
      c.header('Cache-Control', 'public, max-age=86400');
      c.header('Access-Control-Allow-Origin', '*');
      return c.body(buf.slice(0));
    } catch {
      return c.json({ error: 'proxy_unavailable' }, 502);
    }
  });

  // Real Equirectangular Planetary & Moon Surface Texture Provider (NASA GIBS / Wikimedia)
  app.get('/api/v1/textures/body/:id', async (c) => {
    const id = c.req.param('id').toLowerCase();
    const cacheKey = `tex:${id}`;
    const cached = proxyImageCache.get(cacheKey);
    if (cached) {
      c.header('Content-Type', cached.contentType);
      c.header('Cache-Control', 'public, max-age=86400');
      c.header('Access-Control-Allow-Origin', '*');
      return c.body(cached.data.slice(0));
    }

    let sourceUrl: string | null = null;
    if (id === 'planet-earth') {
      sourceUrl =
        'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=BlueMarble_ShadedRelief_Bathymetry&STYLES=&FORMAT=image/jpeg&CRS=EPSG:4326&BBOX=-90,-180,90,180&WIDTH=1024&HEIGHT=512';
    } else if (BODY_TEXTURE_SEARCH[id]) {
      const results = await fetchWikimediaMedia(
        BODY_TEXTURE_SEARCH[id],
        Math.min(3500, deps.config.UPSTREAM_TIMEOUT_MS),
        deps.fetchImpl,
      );
      sourceUrl = results[0]?.thumbUrl ?? null;
    }

    if (!sourceUrl) {
      const obj = deps.repo.getObjectById(id);
      sourceUrl = obj?.imageUrl ?? null;
    }
    if (!sourceUrl) {
      return c.json({ error: 'texture_not_found' }, 404);
    }

    try {
      const res = await fetchWithTimeoutAndRetry(sourceUrl, {
        timeoutMs: Math.min(3500, deps.config.UPSTREAM_TIMEOUT_MS),
        maxRetries: 0,
        fetchImpl: deps.fetchImpl,
      });
      if (!res.ok) return c.json({ error: 'upstream_texture_unavailable' }, 502);
      const ct = res.headers.get('content-type') ?? 'image/jpeg';
      if (!ct.toLowerCase().startsWith('image/')) {
        return c.json({ error: 'invalid_texture_mime' }, 415);
      }
      const buf = await res.arrayBuffer();
      if (proxyImageCache.size >= 96) {
        const firstKey = proxyImageCache.keys().next().value;
        if (firstKey) proxyImageCache.delete(firstKey);
      }
      proxyImageCache.set(cacheKey, { contentType: ct, data: buf });
      c.header('Content-Type', ct);
      c.header('Cache-Control', 'public, max-age=86400');
      c.header('Access-Control-Allow-Origin', '*');
      return c.body(buf.slice(0));
    } catch {
      return c.json({ error: 'texture_fetch_failed' }, 502);
    }
  });

  // Photos Collected By Spacecraft & Satellites (per-object + global gallery)
  app.get('/api/v1/objects/:id/captures', async (c) => {
    const id = c.req.param('id');
    const obj = deps.repo.getObjectById(id);
    if (!obj) {
      return c.json({ error: 'not_found', message: 'Space object not found' }, 404);
    }

    const curated = CURATED_CAPTURED_PHOTOS.filter((p) => p.objectId === id);
    const cacheKey = `captures:${id}`;
    const cached = deps.repo.getApiCache<CapturedPhoto[]>(cacheKey, false);
    if (cached) {
      c.header('X-Cache', 'HIT');
      return c.json({ items: [...curated, ...cached.data], cached: true });
    }

    const query = obj.captureQuery ?? CAPTURE_QUERY_BY_OBJECT_ID[id];
    if (!query) {
      return c.json({ items: curated, cached: true });
    }

    try {
      const liveMedia = await deps.scheduler.singleFlight.run(cacheKey, async () => {
        deps.quota?.recordCall('nasa_media');
        const breaker = deps.scheduler.breakers.nasa_media;
        const fetcher = () => fetchNasaMedia(query, deps.config.UPSTREAM_TIMEOUT_MS, deps.fetchImpl);
        const media = breaker ? await breaker.execute(fetcher) : await fetcher();
        const mapped: CapturedPhoto[] = media.slice(0, 6).map((m) => ({
          id: `live-cap-${id}-${m.nasaId}`,
          objectId: id,
          spacecraftName: obj.name,
          agency: obj.agency ?? 'NASA',
          target: obj.name,
          instrument: obj.designation ?? obj.category,
          title: m.title,
          description: m.description,
          imageUrl: m.thumbUrl,
          capturedAtIso: m.dateCreated?.slice(0, 10),
          source: m.center ? `NASA Image Library (${m.center})` : 'NASA Image Library',
        }));
        deps.repo.setApiCache(cacheKey, mapped, 24 * 60 * 60_000);
        return mapped;
      });
      c.header('X-Cache', 'MISS');
      return c.json({ items: [...curated, ...liveMedia], cached: false });
    } catch {
      const stale = deps.repo.getApiCache<CapturedPhoto[]>(cacheKey, true);
      c.header('X-Cache', 'BASELINE');
      return c.json({ items: [...curated, ...(stale?.data ?? [])], cached: true, degraded: true });
    }
  });

  app.get('/api/v1/gallery', (c) => {
    const agency = c.req.query('agency')?.toUpperCase();
    const objectId = c.req.query('objectId');
    const byId = new Map<string, CapturedPhoto>();
    for (const item of CURATED_CAPTURED_PHOTOS) {
      byId.set(item.id, item);
    }

    // Merge any dynamically cached live NASA captures from SQLite
    const { items: allObjects } = deps.repo.queryObjects({ limit: 1000 });
    for (const obj of allObjects) {
      const cached = deps.repo.getApiCache<CapturedPhoto[]>(`captures:${obj.id}`, true);
      if (cached) {
        for (const p of cached.data) {
          if (!byId.has(p.id)) byId.set(p.id, p);
        }
      }
    }

    let items = Array.from(byId.values());
    if (objectId) {
      items = items.filter((p) => p.objectId === objectId);
    }
    if (agency && agency !== 'ALL') {
      items = items.filter((p) => p.agency.toUpperCase().includes(agency));
    }
    return c.json({ items, total: items.length });
  });

  // Deep Space Network Live Snapshot
  app.get('/api/v1/dsn', (c) => {
    return c.json(deps.repo.getLatestDsnSnapshot());
  });

  // Space Weather Alerts
  app.get('/api/v1/weather', (c) => {
    return c.json({ items: deps.repo.listSpaceWeatherEvents(20) });
  });

  // Over Your Sky Right Now: ISS Passes, Multi-Agency Satellites, Planets, Constellations, Cloud Score & Aurora
  app.get('/api/v1/sky', async (c) => {
    const lat = Number.parseFloat(c.req.query('lat') ?? '12.9716');
    const lon = Number.parseFloat(c.req.query('lon') ?? '77.5946');
    const bortleRaw = Number.parseInt(c.req.query('bortle') ?? '5', 10);
    const bortleClass = Number.isFinite(bortleRaw) ? Math.max(1, Math.min(9, bortleRaw)) : 5;
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      return c.json({ error: 'invalid_coordinates', message: 'Valid lat/lon required' }, 400);
    }

    const nowMs = Date.now();
    const skyCacheKey = `sky:${lat.toFixed(1)}:${lon.toFixed(1)}:b${bortleClass}`;
    const cachedSky = deps.repo.getApiCache<Record<string, unknown>>(skyCacheKey, false);
    if (cachedSky && c.req.query('fresh') !== '1') {
      c.header('X-Cache', 'HIT');
      return c.json(cachedSky.data);
    }

    const { items: satellites } = deps.repo.queryObjects({
      scale: 'earth_orbit',
      category: 'satellite',
      limit: 50,
    });
    const satReport = computeSatelliteSkyReport(satellites, lat, lon, nowMs, 48, 10);
    const planets = getBrightPlanetsSkyStatus(lat, lon, nowMs);
    const issNow = satReport.currentLooks.find((s) => s.satelliteId === 'sat-iss') ?? null;
    const issPasses = satReport.upcomingPasses.filter((p) => p.satelliteId === 'sat-iss');
    const { almanac, events } = computeCityAstronomicalEvents(
      lat,
      lon,
      nowMs,
      satReport.upcomingPasses,
    );
    const limitingMag = estimateBortleLimitingMag(bortleClass, almanac.moonIlluminationPct);
    const constellations = getCityConstellationsStatus(
      lat,
      lon,
      nowMs,
      bortleClass,
      almanac.moonIlluminationPct,
    );
    const polarConstellations = computePolarConstellationsDome(lat, lon, nowMs);
    const { items: deepSkyItems } = deps.repo.queryObjects({ category: 'deep_sky', limit: 120 });
    const { items: galaxyItems } = deps.repo.queryObjects({ category: 'galaxy', limit: 120 });
    const deepSkyTargets = computeDeepSkyDomeTargets(lat, lon, nowMs, [
      ...deepSkyItems,
      ...galaxyItems,
    ]);
    const dopplerChannels: SatelliteDopplerTelemetry[] = satellites
      .map((s) => computeSatelliteDoppler(s, lat, lon, nowMs))
      .filter((d): d is SatelliteDopplerTelemetry => d !== null);
    const twilightTrainWindows = computeTwilightFlareWindows(satReport.upcomingPasses);

    const weatherCacheKey = `skyweather:${lat.toFixed(1)}:${lon.toFixed(1)}:b${bortleClass}`;
    const cachedCond = deps.repo.getApiCache<ObservingConditions>(weatherCacheKey, false);
    const allowLiveWeather =
      c.req.query('liveWeather') === '1' || deps.config.ENABLE_LIVE_UPSTREAM;
    const conditions = cachedCond
      ? cachedCond.data
      : await fetchObservingConditions(
          lat,
          lon,
          bortleClass,
          almanac.moonIlluminationPct,
          deps.config.UPSTREAM_TIMEOUT_MS,
          deps.fetchImpl,
          allowLiveWeather,
        );
    if (!cachedCond) {
      deps.repo.setApiCache(weatherCacheKey, conditions, 20 * 60_000);
    }

    const weatherEvents = deps.repo.listSpaceWeatherEvents(15);
    const maxKp = weatherEvents.reduce((acc, ev) => {
      if (typeof ev.kpIndex === 'number' && ev.kpIndex > acc) return ev.kpIndex;
      return acc;
    }, 3.3);
    const auroraOval = computeAuroraOvalRings(maxKp);
    const absLat = Math.abs(lat);
    const auroraVisibleFromCity = absLat >= auroraOval.equatorwardBoundaryDeg - 3;
    const auroraViewingLabel =
      absLat >= auroraOval.equatorwardBoundaryDeg
        ? `Overhead / Horizon Aurora Possible (Kp ${auroraOval.kpIndex})`
        : auroraVisibleFromCity
          ? `Low Poleward Horizon Glow Possible (Kp ${auroraOval.kpIndex})`
          : `Requires ≥${auroraOval.equatorwardBoundaryDeg}° Latitude (Current Kp ${auroraOval.kpIndex})`;

    const skyPayload = {
      observer: { latDeg: lat, lonDeg: lon },
      generatedAtIso: new Date(nowMs).toISOString(),
      bortleClass,
      limitingMag,
      conditions,
      aurora: {
        kpIndex: auroraOval.kpIndex,
        activityLevel: auroraOval.activityLevel,
        equatorwardBoundaryDeg: auroraOval.equatorwardBoundaryDeg,
        visibleFromCity: auroraVisibleFromCity,
        viewingLabel: auroraViewingLabel,
      },
      satellites: satReport.currentLooks,
      upcomingPasses: satReport.upcomingPasses,
      issNow,
      issPasses,
      dopplerChannels,
      twilightTrainWindows,
      planets,
      constellations,
      polarConstellations,
      deepSkyTargets,
      almanac,
      events,
    };
    deps.repo.setApiCache(skyCacheKey, skyPayload, 3 * 60_000);
    c.header('X-Cache', 'MISS');
    return c.json(skyPayload);
  });

  // Live / Scheduled Space Telescope Pointing Feed (MAST VO-TAP + Curated Fallback)
  app.get('/api/v1/telescopes/pointing', async (c) => {
    const cacheKey = 'pointing:live';
    const cached = deps.repo.getApiCache<Awaited<ReturnType<typeof fetchLiveTelescopePointings>>>(
      cacheKey,
      false,
    );
    if (cached) {
      c.header('X-Cache', 'HIT');
      return c.json({ items: cached.data, total: cached.data.length, cached: true });
    }
    const allowUpstream = Boolean(deps.fetchImpl || deps.config.ENABLE_LIVE_UPSTREAM);
    const items = await fetchLiveTelescopePointings(
      Date.now(),
      deps.config.UPSTREAM_TIMEOUT_MS,
      deps.fetchImpl,
      allowUpstream,
    );
    deps.repo.setApiCache(cacheKey, items, 30 * 60_000);
    c.header('X-Cache', 'MISS');
    return c.json({ items, total: items.length, cached: false });
  });

  // NASA JPL CNEOS Atmospheric Fireballs / Bolide Detections
  app.get('/api/v1/fireballs', async (c) => {
    const cacheKey = 'cneos:fireballs';
    const cached = deps.repo.getApiCache<FireballEvent[]>(cacheKey, false);
    if (cached) {
      c.header('X-Cache', 'HIT');
      return c.json({ items: cached.data, total: cached.data.length, cached: true });
    }
    const allowUpstream = Boolean(deps.fetchImpl || deps.config.ENABLE_LIVE_UPSTREAM);
    const items = await fetchCneosFireballs(
      deps.config.UPSTREAM_TIMEOUT_MS,
      deps.fetchImpl,
      allowUpstream,
    );
    deps.repo.setApiCache(cacheKey, items, 6 * 60 * 60_000);
    c.header('X-Cache', 'MISS');
    return c.json({ items, total: items.length, cached: false });
  });

  // Live Solar Observatory Telemetry (NOAA SWPC X-Ray Flux + Solar Wind + IMF Bz + SDO EUV)
  app.get('/api/v1/solar/live', async (c) => {
    const cacheKey = 'solar:live';
    const cached = deps.repo.getApiCache<SolarLiveTelemetry>(cacheKey, false);
    if (cached) {
      c.header('X-Cache', 'HIT');
      return c.json(cached.data);
    }

    const weatherEvents = deps.repo.listSpaceWeatherEvents(15);
    const maxKp = weatherEvents.reduce((acc, ev) => {
      if (typeof ev.kpIndex === 'number' && ev.kpIndex > acc) return ev.kpIndex;
      return acc;
    }, 3.3);

    const data = await fetchSolarLiveTelemetry(
      maxKp,
      deps.config.UPSTREAM_TIMEOUT_MS,
      deps.fetchImpl,
      deps.config.ENABLE_LIVE_UPSTREAM,
    );
    deps.repo.setApiCache(cacheKey, data, 5 * 60_000);
    c.header('X-Cache', 'MISS');
    return c.json(data);
  });

  // Personal Stargazing & Satellite Spotter Logbook (SQLite persisted)
  app.get('/api/v1/logbook', (c) => {
    const items = deps.repo.listObservationLogs(100);
    return c.json({ items, total: items.length });
  });

  app.post('/api/v1/logbook', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Request body must be valid JSON' }, 400);
    }

    const nowIso = new Date().toISOString();
    const recordObj = typeof body === 'object' && body !== null ? body : {};
    const parsed = ObservationLogEntrySchema.safeParse({
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      observedAtIso: nowIso,
      createdAtIso: nowIso,
      ...recordObj,
    });
    if (!parsed.success) {
      return c.json(
        { error: 'validation_error', message: 'Invalid observation log payload', issues: parsed.error.issues },
        400,
      );
    }
    const created = deps.repo.createObservationLog(parsed.data);
    return c.json({ entry: created }, 201);
  });

  app.delete('/api/v1/logbook/:id', (c) => {
    const deleted = deps.repo.deleteObservationLog(c.req.param('id'));
    if (!deleted) {
      return c.json({ error: 'not_found', message: 'Logbook entry not found' }, 404);
    }
    return c.json({ deleted: true });
  });

  // SSRF-Protected Opt-In Sky Pass & Aurora Webhook Dispatch
  const WebhookPayloadSchema = z.object({
    webhookUrl: z.string().url().max(400),
    title: z.string().min(1).max(160),
    message: z.string().min(1).max(1000),
    eventType: z.enum(['iss_pass', 'aurora_kp6', 'test']).default('iss_pass'),
    dryRun: z.boolean().optional(),
  });

  app.post('/api/v1/alerts/webhook', async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json', message: 'Valid JSON payload required' }, 400);
    }
    const parsed = WebhookPayloadSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'validation_error', message: 'Invalid webhook payload' }, 400);
    }

    let urlObj: URL;
    try {
      urlObj = new URL(parsed.data.webhookUrl);
    } catch {
      return c.json({ error: 'invalid_url', message: 'Malformed webhook URL' }, 400);
    }

    const host = urlObj.hostname.toLowerCase();
    const isPrivateHost =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.');
    if (urlObj.protocol !== 'https:' || isPrivateHost) {
      return c.json(
        {
          error: 'forbidden_webhook_target',
          message: 'Webhook URL must use HTTPS on a public host',
        },
        400,
      );
    }

    const envelope = {
      source: 'Helios Atlas Observatory',
      eventType: parsed.data.eventType,
      title: parsed.data.title,
      message: parsed.data.message,
      text: `[Helios Atlas] ${parsed.data.title} — ${parsed.data.message}`,
      timestampIso: new Date().toISOString(),
    };

    if (parsed.data.dryRun) {
      return c.json({ delivered: true, dryRun: true, envelope });
    }

    const fetcher = deps.fetchImpl ?? fetch;
    try {
      const res = await fetcher(parsed.data.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(envelope),
        signal: AbortSignal.timeout(5000),
      });
      return c.json({ delivered: res.ok, statusCode: res.status, timestampIso: envelope.timestampIso });
    } catch {
      return c.json({ delivered: false, statusCode: 0, error: 'upstream_webhook_unreachable' }, 502);
    }
  });

  // City Geocoding Lookup (cached 7 days + built-in offline gazetteer fallback)
  app.get('/api/v1/geocode', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (q.length < 2) {
      return c.json({ items: [] });
    }
    const cacheKey = `geocode:${q.toLowerCase()}`;
    const cached = deps.repo.getApiCache<GeocodedCity[]>(cacheKey, false);
    if (cached) {
      c.header('X-Cache', 'HIT');
      return c.json({ items: cached.data });
    }
    const items = await lookupCities(q, deps.config.UPSTREAM_TIMEOUT_MS, deps.fetchImpl);
    if (items.length > 0) {
      deps.repo.setApiCache(cacheKey, items, 7 * 24 * 60 * 60_000);
    }
    return c.json({ items });
  });

  // NASA Astronomy Picture of the Day (6-hr SQLite SWR cache)
  app.get('/api/v1/apod', async (c) => {
    const cacheKey = `apod:${new Date().toISOString().slice(0, 10)}`;
    const cached = deps.repo.getApiCache<Record<string, unknown>>(cacheKey, false);
    if (cached) {
      c.header('X-Cache', 'HIT');
      return c.json({ ...cached.data, cached: true });
    }
    const allowUpstream = Boolean(deps.fetchImpl || deps.config.ENABLE_LIVE_UPSTREAM);
    const item = await fetchNasaApod(
      deps.config.NASA_API_KEY,
      deps.config.UPSTREAM_TIMEOUT_MS,
      deps.fetchImpl,
      allowUpstream,
    );
    deps.repo.setApiCache(cacheKey, item, 6 * 60 * 60_000);
    c.header('X-Cache', 'MISS');
    return c.json({ ...item, cached: false });
  });

  // On-demand Satellite Constellation Overlay (GPS, Galileo, Starlink, Amateur)
  app.get('/api/v1/satellites/constellation/:group', async (c) => {
    const group = c.req.param('group');
    if (!Object.prototype.hasOwnProperty.call(ON_DEMAND_CONSTELLATION_GROUPS, group)) {
      return c.json({ error: 'invalid_group', message: 'Unsupported constellation group' }, 400);
    }
    const cacheKey = `celestrak:group:${group}`;
    const cached = deps.repo.getApiCache<SpaceObject[]>(cacheKey, false);
    if (cached) {
      deps.repo.upsertSpaceObjects(cached.data, false);
      c.header('X-Cache', 'HIT');
      return c.json({ group, items: cached.data, cached: true });
    }
    try {
      const items = await fetchCelestrakConstellationGroup(
        group,
        deps.config.UPSTREAM_TIMEOUT_MS,
        deps.fetchImpl,
      );
      if (items.length > 0) {
        deps.repo.upsertSpaceObjects(items, false);
      }
      deps.repo.setApiCache(cacheKey, items, 2 * 60 * 60_000);
      c.header('X-Cache', 'MISS');
      return c.json({ group, items, cached: false });
    } catch {
      const stale = deps.repo.getApiCache<SpaceObject[]>(cacheKey, true);
      c.header('X-Cache', 'STALE');
      return c.json({ group, items: stale?.data ?? [], cached: true, degraded: true });
    }
  });

  // Live Astronauts & Launch Countdowns (30-min SQLite SWR cache)
  app.get('/api/v1/launches', async (c) => {
    const mergeWithIsroBaseline = (live: LaunchEvent[]): LaunchEvent[] => {
      const hasIsro = live.some(
        (l) =>
          l.provider.toUpperCase().includes('ISRO') ||
          l.provider.toUpperCase().includes('INDIAN SPACE RESEARCH'),
      );
      if (hasIsro) return live;
      const isroBaseline = BASELINE_LAUNCHES.filter((l) =>
        l.provider.toUpperCase().includes('ISRO'),
      );
      return [...live, ...isroBaseline].sort(
        (a, b) => Date.parse(a.netIso) - Date.parse(b.netIso),
      );
    };

    const mergeWithIsroAstronauts = (live: AstronautInSpace[]): AstronautInSpace[] => {
      const enriched = live.map((a) => enrichAstronautProfile({ ...a, inSpace: a.inSpace ?? true }));
      return enriched;
    };

    const mergeAstronautRoster = (liveRoster?: AstronautInSpace[]): AstronautInSpace[] => {
      const byName = new Map<string, AstronautInSpace>();
      for (const a of MULTI_AGENCY_ASTRONAUTS) {
        byName.set(a.name.toLowerCase(), enrichAstronautProfile({ ...a, inSpace: false }));
      }
      for (const a of liveRoster ?? []) {
        const key = a.name.toLowerCase();
        if (!byName.has(key)) {
          byName.set(key, enrichAstronautProfile({ ...a, inSpace: false }));
        }
      }
      return Array.from(byName.values());
    };

    const cacheKey = 'launches:feed';
    const cached = deps.repo.getApiCache<{
      launches: LaunchEvent[];
      astronauts: AstronautInSpace[];
      astronautRoster?: AstronautInSpace[];
    }>(cacheKey, false);

    // Upgrade legacy cached astronaut payloads that lack flightsCount / bio details or astronautRoster
    const cacheNeedsEnrichment =
      cached !== null &&
      (cached.data.astronautRoster === undefined ||
        (cached.data.astronauts.length > 0 &&
          cached.data.astronauts.every((a) => a.flightsCount === undefined && a.bio === undefined)));

    if (cached && !cacheNeedsEnrichment) {
      deps.quota?.recordCacheHitSaved('launch_library');
      c.header('X-Cache', 'HIT');
      return c.json({
        launches: mergeWithIsroBaseline(cached.data.launches),
        astronauts: mergeWithIsroAstronauts(cached.data.astronauts),
        astronautRoster: mergeAstronautRoster(cached.data.astronautRoster),
        cached: true,
        source: 'Launch Library 2 (Cached)',
      });
    }

    const stale = deps.repo.getApiCache<{
      launches: LaunchEvent[];
      astronauts: AstronautInSpace[];
      astronautRoster?: AstronautInSpace[];
    }>(cacheKey, true);
    const quotaGate = deps.quota?.canCall('launch_library') ?? { allowed: true };

    if (quotaGate.allowed) {
      await deps.scheduler.runJob('launches');
      const fresh = deps.repo.getApiCache<{
        launches: LaunchEvent[];
        astronauts: AstronautInSpace[];
        astronautRoster?: AstronautInSpace[];
      }>(cacheKey, true);
      if (fresh) {
        c.header('X-Cache', 'MISS');
        return c.json({
          launches: mergeWithIsroBaseline(fresh.data.launches),
          astronauts: mergeWithIsroAstronauts(fresh.data.astronauts),
          astronautRoster: mergeAstronautRoster(fresh.data.astronautRoster),
          cached: false,
          source: 'The Space Devs (Launch Library 2)',
        });
      }
    }

    c.header('X-Cache', stale ? 'STALE' : 'BASELINE');
    return c.json({
      launches: mergeWithIsroBaseline(stale?.data.launches ?? BASELINE_LAUNCHES),
      astronauts: mergeWithIsroAstronauts(stale?.data.astronauts ?? BASELINE_ASTRONAUTS),
      astronautRoster: mergeAstronautRoster(stale?.data.astronautRoster),
      cached: true,
      degraded: true,
      source: stale ? 'Launch Library 2 (Stale Cache)' : 'Baseline Launch & Crew Fallback',
    });
  });

  // Close-Approach Radar Timeline (JPL CAD + NeoWs + Baseline)
  app.get('/api/v1/close-approaches', async (c) => {
    const cacheKey = 'cad:feed';
    const cached = deps.repo.getApiCache<CloseApproachEvent[]>(cacheKey, true);

    const { items: neos } = deps.repo.queryObjects({ category: 'asteroid', limit: 60 });
    const neowsEvents: CloseApproachEvent[] = neos
      .filter((o) => o.missDistanceLd !== undefined && o.closeApproachIso)
      .map((o) => ({
        id: `neows-${o.id}`,
        objectId: o.id,
        designation: o.designation ?? o.name,
        name: o.name,
        approachIso: o.closeApproachIso as string,
        missDistanceLd: o.missDistanceLd as number,
        missDistanceKm: Math.round((o.missDistanceLd as number) * 384_400),
        relativeVelocityKmS:
          typeof o.metrics.relativeSpeedKmS === 'number' ? o.metrics.relativeSpeedKmS : 12.0,
        estimatedDiameterKm:
          typeof o.metrics.diameterKm === 'number' ? o.metrics.diameterKm : undefined,
        hazardous: Boolean(o.hazardous),
        source: o.source,
      }));

    const merged = new Map<string, CloseApproachEvent>();
    for (const ev of [...BASELINE_CLOSE_APPROACHES, ...neowsEvents, ...(cached?.data ?? [])]) {
      merged.set(ev.designation.toUpperCase(), ev);
    }

    const sorted = Array.from(merged.values()).sort(
      (a, b) => a.missDistanceLd - b.missDistanceLd,
    );
    return c.json({
      items: sorted,
      cached: Boolean(cached),
      total: sorted.length,
    });
  });

  // Real-Time Server-Sent Events Stream
  app.get('/api/v1/stream', (c) => {
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: 'dsn_update',
        data: JSON.stringify(deps.repo.getLatestDsnSnapshot()),
      });
      await stream.writeSSE({
        event: 'weather_update',
        data: JSON.stringify(deps.repo.listSpaceWeatherEvents(10)),
      });

      if (deps.config.IS_SERVERLESS) {
        await stream.writeSSE({
          event: 'heartbeat',
          retry: 30_000,
          data: JSON.stringify({ timestampIso: new Date().toISOString(), mode: 'serverless' }),
        });
        return;
      }

      let open = true;
      const unsubscribe = deps.eventBus.subscribe((ev) => {
        if (!open) return;
        void stream.writeSSE({
          event: ev.type,
          data: JSON.stringify(ev.data),
        });
      });

      const heartbeat = setInterval(() => {
        if (!open) return;
        void stream.writeSSE({
          event: 'heartbeat',
          data: JSON.stringify({ timestampIso: new Date().toISOString() }),
        });
      }, 25_000);

      stream.onAbort(() => {
        open = false;
        clearInterval(heartbeat);
        unsubscribe();
      });

      while (open) {
        await stream.sleep(1000);
      }
    });
  });

  // Enterprise Admin / Observability Endpoints
  app.get('/api/v1/admin/ingestion', (c) => {
    const breakers = Object.values(deps.scheduler.breakers).map((b) => b.getStatus());
    return c.json({
      catalogCount: deps.repo.countObjects(),
      sseSubscribers: deps.eventBus.subscriberCount(),
      hasPersonalNasaKey: deps.config.NASA_API_KEY !== 'DEMO_KEY',
      requiresAdminToken: Boolean(deps.config.ADMIN_API_TOKEN && deps.config.ADMIN_API_TOKEN.length > 0),
      circuitBreakers: breakers,
      quotaBudgets: deps.quota?.listStatuses() ?? [],
      runs: deps.repo.listIngestionRuns(25),
      metrics: deps.metrics.snapshotJson(),
    });
  });

  app.post('/api/v1/admin/ingestion/:job', async (c) => {
    const expectedToken = deps.config.ADMIN_API_TOKEN?.trim();
    if (expectedToken) {
      const authHeader = c.req.header('authorization') ?? '';
      const bearer = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
      const headerToken = c.req.header('x-admin-token')?.trim() ?? '';
      if (bearer !== expectedToken && headerToken !== expectedToken) {
        return c.json(
          { error: 'unauthorized', message: 'Valid admin token required to trigger ETL jobs' },
          401,
        );
      }
    }

    const job = c.req.param('job');
    if (!VALID_JOBS.has(job)) {
      return c.json({ error: 'invalid_job', message: `Unknown ingestion job "${job}"` }, 400);
    }
    const result = await deps.scheduler.runJob(job as IngestionJobName);
    return c.json({ job, ...result });
  });

  return app;
}
