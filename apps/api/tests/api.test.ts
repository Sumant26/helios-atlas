import { describe, expect, it, vi } from 'vitest';
import { BASELINE_SPACE_OBJECTS, SpaceObjectSchema } from '@helios/astro-core';
import { fetchCelestrakSatellites, inferAgencyFromName } from '../src/adapters/celestrak.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { EXTENDED_COSMIC_CATALOG } from '../src/db/extendedCatalog.js';
import { CatalogRepository } from '../src/db/repository.js';
import { EventBus } from '../src/events/eventBus.js';
import { IngestionScheduler } from '../src/ingestion/scheduler.js';
import { createLogger } from '../src/observability/logger.js';
import { MetricsRegistry } from '../src/observability/metrics.js';
import { CircuitBreaker, CircuitOpenError, SingleFlight } from '../src/resilience/circuitBreaker.js';
import { UpstreamQuotaManager } from '../src/resilience/quotaManager.js';
import { handleVercelRequest, normalizeVercelRequest } from '../src/vercel.js';

function createTestHarness(opts?: {
  rateLimitMax?: number;
  fetchImpl?: typeof fetch;
}) {
  const config = loadConfig({
    DATABASE_PATH: ':memory:',
    LOG_LEVEL: 'silent',
    ENABLE_BACKGROUND_INGESTION: 'false',
    INGESTION_ON_STARTUP: 'false',
    RATE_LIMIT_MAX_REQUESTS: String(opts?.rateLimitMax ?? 100),
    RATE_LIMIT_WINDOW_MS: '60000',
  });
  const logger = createLogger('silent');
  const metrics = new MetricsRegistry();
  const eventBus = new EventBus();
  const db = openDatabase(':memory:');
  const repo = new CatalogRepository(db);
  repo.seedBaselineIfEmpty();
  const quota = new UpstreamQuotaManager(db, config.NASA_API_KEY);

  const scheduler = new IngestionScheduler({
    config,
    repo,
    logger,
    metrics,
    eventBus,
    quota,
    fetchImpl: opts?.fetchImpl,
  });

  const app = createApp({
    config,
    repo,
    scheduler,
    eventBus,
    logger,
    metrics,
    quota,
    fetchImpl: opts?.fetchImpl,
  });

  return { app, db, repo, scheduler, metrics, quota };
}

describe('@helios/api resilience & HTTP contracts', () => {
  it('trips CircuitBreaker open after threshold failures and resets after success', async () => {
    const breaker = new CircuitBreaker('test-upstream', 2, 50);
    await expect(
      breaker.execute(async () => {
        throw new Error('upstream down');
      }),
    ).rejects.toThrow('upstream down');
    await expect(
      breaker.execute(async () => {
        throw new Error('upstream down');
      }),
    ).rejects.toThrow('upstream down');

    expect(breaker.getStatus().state).toBe('OPEN');
    await expect(breaker.execute(async () => 'ok')).rejects.toBeInstanceOf(CircuitOpenError);

    await new Promise((r) => setTimeout(r, 60));
    const recovered = await breaker.execute(async () => 'recovered');
    expect(recovered).toBe('recovered');
    expect(breaker.getStatus().state).toBe('CLOSED');
  });

  it('deduplicates concurrent calls via SingleFlight', async () => {
    const sf = new SingleFlight();
    const spy = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return 42;
    });

    const results = await Promise.all([
      sf.run('same-key', spy),
      sf.run('same-key', spy),
      sf.run('same-key', spy),
    ]);

    expect(results).toEqual([42, 42, 42]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('serves /health, /ready, /metrics and seeded /api/v1/objects', async () => {
    const { app, db } = createTestHarness();

    const health = await app.request('/health');
    expect(health.status).toBe(200);
    expect(health.headers.get('x-request-id')).toBeTruthy();

    const ready = await app.request('/ready');
    expect(ready.status).toBe(200);
    const readyBody = (await ready.json()) as { catalogObjects: number };
    expect(readyBody.catalogObjects).toBeGreaterThan(15);

    const search = await app.request('/api/v1/objects?q=Voyager');
    expect(search.status).toBe(200);
    const searchBody = (await search.json()) as { items: Array<{ id: string }> };
    expect(searchBody.items.some((i) => i.id === 'probe-voyager1')).toBe(true);

    const metricsRes = await app.request('/metrics');
    expect(metricsRes.status).toBe(200);
    const metricsText = await metricsRes.text();
    expect(metricsText).toContain('http_requests_total');

    db.close();
  });

  it('computes and returns SGP4 and Keplerian trajectories', async () => {
    const { app, db } = createTestHarness();

    const issTraj = await app.request('/api/v1/objects/sat-iss/trajectory');
    expect(issTraj.status).toBe(200);
    const issBody = (await issTraj.json()) as { points: unknown[]; frame: string };
    expect(issBody.points.length).toBeGreaterThan(10);
    expect(issBody.frame).toContain('WGS84');

    const marsTraj = await app.request('/api/v1/objects/planet-mars/trajectory');
    expect(marsTraj.status).toBe(200);
    const marsBody = (await marsTraj.json()) as { points: unknown[]; unit: string };
    expect(marsBody.unit).toBe('au');
    expect(marsBody.points.length).toBe(129);

    db.close();
  });

  it('runs mocked DSN ingestion job and logs audit trail', async () => {
    const mockXml = `
      <dsn>
        <station name="gdscc" friendlyName="Goldstone"/>
        <dish name="DSS-14">
          <downSignal signalType="data" spacecraft="VGR1" band="X" dataRate="160"/>
        </dish>
      </dsn>
    `;
    const mockFetch = vi.fn(async () => new Response(mockXml, { status: 200 })) as unknown as typeof fetch;

    const { app, db } = createTestHarness({ fetchImpl: mockFetch });
    const triggerRes = await app.request('/api/v1/admin/ingestion/dsn', { method: 'POST' });
    expect(triggerRes.status).toBe(200);
    const triggerJson = (await triggerRes.json()) as { status: string; recordsUpserted: number };
    expect(triggerJson.status).toBe('success');
    expect(triggerJson.recordsUpserted).toBe(1);

    const adminRes = await app.request('/api/v1/admin/ingestion');
    const adminJson = (await adminRes.json()) as { runs: Array<{ jobName: string; status: string }> };
    expect(adminJson.runs[0]?.jobName).toBe('dsn');
    expect(adminJson.runs[0]?.status).toBe('success');

    db.close();
  });

  it('enforces sliding-window rate limits with 429 and Retry-After', async () => {
    const { app, db } = createTestHarness({ rateLimitMax: 2 });

    expect((await app.request('/api/v1/dsn')).status).toBe(200);
    expect((await app.request('/api/v1/dsn')).status).toBe(200);
    const blocked = await app.request('/api/v1/dsn');
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();

    db.close();
  });

  it('serves NASA media via SQLite SWR cache so repeated clicks make zero extra upstream calls', async () => {
    const mockMediaPayload = {
      collection: {
        items: [
          {
            data: [{ nasa_id: 'PIA01', title: 'JWST Mirror', description: 'Infrared telescope' }],
            links: [{ href: 'https://images-assets.nasa.gov/image/PIA01/PIA01~thumb.jpg', rel: 'preview' }],
          },
        ],
      },
    };
    const mockFetch = vi.fn(
      async () => new Response(JSON.stringify(mockMediaPayload), { status: 200 }),
    ) as unknown as typeof fetch;

    const { app, db, quota } = createTestHarness({ fetchImpl: mockFetch });

    const first = await app.request('/api/v1/objects/probe-jwst/media');
    expect(first.status).toBe(200);
    expect(first.headers.get('x-cache')).toBe('MISS');

    const second = await app.request('/api/v1/objects/probe-jwst/media');
    expect(second.status).toBe(200);
    expect(second.headers.get('x-cache')).toBe('HIT');
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const mediaQuota = quota.listStatuses().find((q) => q.provider === 'nasa_media');
    expect(mediaQuota?.cacheHitsSaved).toBe(1);

    db.close();
  });

  it('serves /api/v1/sky, cached /api/v1/launches, and /api/v1/close-approaches', async () => {
    const mockLl2Launches = {
      results: [
        {
          id: 'launch-1',
          name: 'Falcon 9 | Starliner Test',
          net: '2026-12-20T12:00:00Z',
          status: { name: 'Go' },
          launch_service_provider: { name: 'SpaceX' },
          rocket: { configuration: { full_name: 'Falcon 9 Block 5' } },
          mission: { name: 'ISS Mission', description: 'Orbital mission' },
          pad: { name: 'LC-39A', location: { name: 'KSC, FL' } },
        },
      ],
    };
    const mockLl2Astros = {
      results: [
        {
          id: 101,
          name: 'Ada Lovelace',
          nationality: 'UK',
          agency: { abbrev: 'ESA', name: 'European Space Agency' },
          status: { name: 'Active' },
          bio: 'Orbital flight engineer specializing in autonomous navigation.',
          twitter: 'https://x.com/ada_orbit',
          instagram: 'https://www.instagram.com/ada.in.space/',
          wiki: 'https://en.wikipedia.org/wiki/Ada_Lovelace',
          flights_count: 2,
          spacewalks_count: 1,
          time_in_space: 'P180DT5H12M',
        },
      ],
    };

    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('/launch/')) {
        return new Response(JSON.stringify(mockLl2Launches), { status: 200 });
      }
      return new Response(JSON.stringify(mockLl2Astros), { status: 200 });
    }) as unknown as typeof fetch;

    const { app, db } = createTestHarness({ fetchImpl: mockFetch });

    const sky = await app.request('/api/v1/sky?lat=64.1466&lon=-21.9426&bortle=2');
    expect(sky.status).toBe(200);
    const skyJson = (await sky.json()) as {
      limitingMag: number;
      conditions: { observingScore: number; cloudCoverPct: number; seeingLabel: string };
      aurora: { kpIndex: number; visibleFromCity: boolean };
      planets: unknown[];
      satellites: unknown[];
      constellations: Array<{ id: string; brightestStar: string; imageUrl: string }>;
      polarConstellations: Array<{ id: string; stars: unknown[] }>;
      dopplerChannels: Array<{ satelliteId: string; tunedFreqMhz: number }>;
      twilightTrainWindows: unknown[];
      issNow: { noradId: number } | null;
      events: unknown[];
      almanac: { moonPhaseName: string };
    };
    expect(skyJson.planets).toHaveLength(6);
    expect(skyJson.satellites.length).toBeGreaterThanOrEqual(4);
    expect(skyJson.constellations).toHaveLength(24);
    expect(skyJson.constellations.some((c) => c.id === 'con-orion')).toBe(true);
    expect(skyJson.polarConstellations.length).toBeGreaterThan(5);
    expect(skyJson.dopplerChannels.length).toBeGreaterThanOrEqual(4);
    expect(Array.isArray(skyJson.twilightTrainWindows)).toBe(true);
    expect(skyJson.conditions.observingScore).toBeGreaterThanOrEqual(0);
    expect(skyJson.conditions.observingScore).toBeLessThanOrEqual(100);
    expect(skyJson.limitingMag).toBeGreaterThan(5.5);
    expect(skyJson.aurora.visibleFromCity).toBe(true);
    expect(skyJson.issNow?.noradId).toBe(25544);
    expect(Array.isArray((skyJson as { deepSkyTargets?: unknown[] }).deepSkyTargets)).toBe(true);
    expect(skyJson.events.length).toBeGreaterThan(3);
    expect(skyJson.almanac.moonPhaseName).toBeTruthy();

    const launches1 = await app.request('/api/v1/launches');
    expect(launches1.status).toBe(200);
    expect(launches1.headers.get('x-cache')).toBe('MISS');
    const launchesBody = (await launches1.json()) as {
      launches: Array<{ name: string }>;
      astronauts: Array<{
        name: string;
        twitterHandle?: string;
        instagramHandle?: string;
        timeInSpace?: string;
        flightsCount?: number;
      }>;
      astronautRoster?: Array<{ name: string; agency: string }>;
    };
    expect(launchesBody.launches.some((l) => l.name.includes('Falcon 9'))).toBe(true);
    expect(launchesBody.launches.some((l) => l.provider.includes('ISRO'))).toBe(true);
    expect(launchesBody.astronauts[0]?.name).toBe('Ada Lovelace');
    expect(launchesBody.astronauts[0]?.twitterHandle).toBe('@ada_orbit');
    expect(launchesBody.astronauts[0]?.instagramHandle).toBe('@ada.in.space');
    expect(launchesBody.astronauts[0]?.timeInSpace).toBe('180d 5h');
    expect(launchesBody.astronauts[0]?.flightsCount).toBe(2);
    expect(launchesBody.astronautRoster?.some((a) => a.name.includes('Shubhanshu Shukla'))).toBe(
      true,
    );
    expect(launchesBody.astronautRoster?.some((a) => a.name.includes('Reid Wiseman'))).toBe(true);

    const launches2 = await app.request('/api/v1/launches');
    expect(launches2.status).toBe(200);
    expect(launches2.headers.get('x-cache')).toBe('HIT');
    // Also ensures ISRO baseline launches are merged when live LL2 lacks ISRO
    const launches2Body = (await launches2.json()) as {
      launches: Array<{ provider: string }>;
    };
    expect(launches2Body.launches.some((l) => l.provider.includes('ISRO'))).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(4); // global launches + ISRO launches + in-space astronauts + active roster

    const galleryRes = await app.request('/api/v1/gallery?agency=ISRO');
    expect(galleryRes.status).toBe(200);
    const galleryBody = (await galleryRes.json()) as { items: Array<{ agency: string }> };
    expect(galleryBody.items.length).toBeGreaterThanOrEqual(5);

    for (const ag of ['ESA', 'JAXA', 'CNSA', 'Roscosmos']) {
      const agRes = await app.request(`/api/v1/gallery?agency=${ag}`);
      expect(agRes.status).toBe(200);
      const agBody = (await agRes.json()) as { items: unknown[] };
      expect(agBody.items.length).toBeGreaterThanOrEqual(2);
    }

    const jwstCaptures = await app.request('/api/v1/objects/probe-jwst/captures');
    expect(jwstCaptures.status).toBe(200);
    const jwstCapBody = (await jwstCaptures.json()) as { items: Array<{ title: string }> };
    expect(jwstCapBody.items.some((p) => p.title.includes('Carina'))).toBe(true);

    const geo = await app.request('/api/v1/geocode?q=Mumbai');
    expect(geo.status).toBe(200);
    const geoJson = (await geo.json()) as { items: Array<{ name: string }> };
    expect(geoJson.items.some((c) => c.name === 'Mumbai')).toBe(true);

    expect(inferAgencyFromName('CARTOSAT-3')).toBe('ISRO');
    expect(inferAgencyFromName('EOS-06')).toBe('ISRO');
    expect(inferAgencyFromName('ADITYA-L1')).toBe('ISRO');
    expect(inferAgencyFromName('CSS (TIANHE)')).toBe('CNSA');
    expect(inferAgencyFromName('SENTINEL-2A')).toBe('ESA');
    expect(inferAgencyFromName('ALOS-2')).toBe('JAXA');

    // Verify media baseline fallback when NASA Image API returns 503
    const offlineFetch = vi.fn(async () => new Response('down', { status: 503 })) as unknown as typeof fetch;
    const offlineHarness = createTestHarness({ fetchImpl: offlineFetch });
    const marsMedia = await offlineHarness.app.request('/api/v1/objects/planet-mars/media');
    expect(marsMedia.status).toBe(200);
    const marsMediaBody = (await marsMedia.json()) as { items: Array<{ thumbUrl: string }> };
    expect(marsMediaBody.items[0]?.thumbUrl).toContain('PIA00407');
    offlineHarness.db.close();

    const cad = await app.request('/api/v1/close-approaches');
    expect(cad.status).toBe(200);
    const cadBody = (await cad.json()) as { items: Array<{ designation: string }> };
    expect(cadBody.items.some((i) => i.designation.includes('99942'))).toBe(true);

    // Verify FTS5 prefix search & Keplerian trajectory SQLite caching
    const ftsRes = await app.request('/api/v1/objects?q=Betel');
    expect(ftsRes.status).toBe(200);
    const ftsBody = (await ftsRes.json()) as { items: Array<{ id: string }> };
    expect(ftsBody.items.some((i) => i.id === 'star-betelgeuse')).toBe(true);

    const conRes = await app.request('/api/v1/objects?category=constellation');
    expect(conRes.status).toBe(200);
    const conBody = (await conRes.json()) as { items: Array<{ id: string }> };
    expect(conBody.items).toHaveLength(24);
    expect(conBody.items.some((i) => i.id === 'con-orion')).toBe(true);

    const mars1 = await app.request('/api/v1/objects/planet-mars/trajectory');
    expect(mars1.status).toBe(200);
    const mars2 = await app.request('/api/v1/objects/planet-mars/trajectory');
    expect(mars2.status).toBe(200);
    expect(mars2.headers.get('x-cache')).toBe('HIT');

    // Verify STScI Telescope Pointing feed
    const pointingRes = await app.request('/api/v1/telescopes/pointing');
    expect(pointingRes.status).toBe(200);
    const pointingBody = (await pointingRes.json()) as {
      items: Array<{ telescopeId: string; targetName: string }>;
    };
    expect(pointingBody.items.some((p) => p.telescopeId === 'probe-jwst')).toBe(true);
    expect(pointingBody.items.some((p) => p.telescopeId === 'sat-hst')).toBe(true);

    // Verify Personal Stargazing Logbook CRUD lifecycle
    const postLog = await app.request('/api/v1/logbook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cityLabel: 'Bengaluru',
        objectId: 'con-orion',
        objectName: 'Orion Nebula M42',
        category: 'deep_sky',
        optics: '10x50 Binoculars',
        seeingRating: 4,
        notes: 'Sharp Trapezium',
      }),
    });
    expect(postLog.status).toBe(201);
    const createdLog = (await postLog.json()) as { entry: { id: string; objectName: string } };
    expect(createdLog.entry.objectName).toBe('Orion Nebula M42');

    const getLogs = await app.request('/api/v1/logbook');
    expect(getLogs.status).toBe(200);
    const logsBody = (await getLogs.json()) as { items: Array<{ id: string }> };
    expect(logsBody.items.some((l) => l.id === createdLog.entry.id)).toBe(true);

    const delLog = await app.request(`/api/v1/logbook/${createdLog.entry.id}`, { method: 'DELETE' });
    expect(delLog.status).toBe(200);

    // Verify /api/v1/sky cache hit and security headers
    const sky2 = await app.request('/api/v1/sky?lat=64.1466&lon=-21.9426&bortle=2');
    expect(sky2.status).toBe(200);
    expect(sky2.headers.get('x-cache')).toBe('HIT');
    expect(sky2.headers.get('x-content-type-options')).toBe('nosniff');

    // Verify ADMIN_API_TOKEN protection when configured
    const secConfig = loadConfig({
      DATABASE_PATH: ':memory:',
      LOG_LEVEL: 'silent',
      ENABLE_BACKGROUND_INGESTION: 'false',
      INGESTION_ON_STARTUP: 'false',
      ADMIN_API_TOKEN: 'secret-obs-token',
    });
    const secDb = openDatabase(':memory:');
    const secRepo = new CatalogRepository(secDb);
    secRepo.seedBaselineIfEmpty();
    const secSched = new IngestionScheduler({
      config: secConfig,
      repo: secRepo,
      logger: createLogger('silent'),
      metrics: new MetricsRegistry(),
      eventBus: new EventBus(),
    });
    const secApp = createApp({
      config: secConfig,
      repo: secRepo,
      scheduler: secSched,
      eventBus: new EventBus(),
      logger: createLogger('silent'),
      metrics: new MetricsRegistry(),
    });
    const unauthAdmin = await secApp.request('/api/v1/admin/ingestion/dsn', { method: 'POST' });
    expect(unauthAdmin.status).toBe(401);
    const authAdmin = await secApp.request('/api/v1/admin/ingestion/dsn', {
      method: 'POST',
      headers: { Authorization: 'Bearer secret-obs-token' },
    });
    expect(authAdmin.status).toBe(200);
    secDb.close();

    // Verify SSRF protection & dry-run delivery for /api/v1/alerts/webhook
    const badWebhook = await app.request('/api/v1/alerts/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        webhookUrl: 'http://127.0.0.1:9000/hook',
        title: 'Test',
        message: 'SSRF attempt',
      }),
    });
    expect(badWebhook.status).toBe(400);

    const okWebhook = await app.request('/api/v1/alerts/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        webhookUrl: 'https://hooks.example.test/helios',
        title: 'ISS 52° Pass',
        message: '15 min lead reminder',
        eventType: 'iss_pass',
        dryRun: true,
      }),
    });
    expect(okWebhook.status).toBe(200);
    const webhookJson = (await okWebhook.json()) as { delivered: boolean; dryRun: boolean };
    expect(webhookJson.delivered).toBe(true);
    expect(webhookJson.dryRun).toBe(true);

    // Verify /api/v1/solar/live NOAA SWPC & SDO EUV endpoint with caching
    const solar1 = await app.request('/api/v1/solar/live');
    expect(solar1.status).toBe(200);
    expect(solar1.headers.get('x-cache')).toBe('MISS');
    const solarJson = (await solar1.json()) as {
      xrayClass: string;
      solarWindSpeedKmS: number;
      imfBzNt: number;
      sdoEuvImages: unknown[];
    };
    expect(solarJson.xrayClass.length).toBeGreaterThanOrEqual(2);
    expect(solarJson.solarWindSpeedKmS).toBeGreaterThan(200);
    expect(solarJson.sdoEuvImages).toHaveLength(2);
    const solar2 = await app.request('/api/v1/solar/live');
    expect(solar2.headers.get('x-cache')).toBe('HIT');

    db.close();
  });

  it('serves extended galaxies, deep-sky objects, moons, FTS5 summary matches, and resilient concurrent CelesTrak', async () => {
    const ids = new Set(BASELINE_SPACE_OBJECTS.map((o) => o.id));
    for (const item of EXTENDED_COSMIC_CATALOG) {
      SpaceObjectSchema.parse(item);
      expect(ids.has(item.id)).toBe(false);
      ids.add(item.id);
    }

    const { app, db } = createTestHarness();

    const galaxiesRes = await app.request('/api/v1/objects?scale=extragalactic&limit=100');
    expect(galaxiesRes.status).toBe(200);
    const galaxiesBody = (await galaxiesRes.json()) as { items: Array<{ id: string }>; total: number };
    expect(galaxiesBody.total).toBeGreaterThanOrEqual(25);
    expect(galaxiesBody.items.some((g) => g.id === 'gal-ton618')).toBe(true);
    expect(galaxiesBody.items.some((g) => g.id === 'gal-virgo-cluster')).toBe(true);

    // FTS5 summary indexing check
    const summarySearch = await app.request('/api/v1/objects?q=Lyman-alpha');
    expect(summarySearch.status).toBe(200);
    const summaryBody = (await summarySearch.json()) as { items: Array<{ id: string }> };
    expect(summaryBody.items.some((o) => o.id === 'gal-ton618')).toBe(true);

    // Moon trajectory frame check
    const europaTraj = await app.request('/api/v1/objects/moon-europa/trajectory');
    expect(europaTraj.status).toBe(200);
    const europaBody = (await europaTraj.json()) as { frame: string; points: unknown[] };
    expect(europaBody.frame).toBe('Planetocentric Ecliptic J2000');
    expect(europaBody.points.length).toBe(129);

    db.close();

    // Concurrent CelesTrak fetch survives partial group failure
    const sampleTle = [
      'ISS (ZARYA)',
      '1 25544U 98067A   26345.25000000  .00016717  00000-0  30124-3 0  9995',
      '2 25544  51.6416 210.4210 0006703 130.5360 325.0288 15.49815350485012',
    ].join('\n');
    const partialFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('GROUP=weather')) {
        return new Response('unavailable', { status: 503 });
      }
      return new Response(sampleTle, { status: 200 });
    }) as unknown as typeof fetch;

    const sats = await fetchCelestrakSatellites(2000, partialFetch);
    expect(sats.some((s) => s.noradId === 25544)).toBe(true);
    // 3 successful groups (1 call each) + 1 failing 503 group retried twice (3 calls) = 6
    expect(partialFetch).toHaveBeenCalledTimes(6);

    // Regression: upgrading legacy external-content space_objects_fts avoids SQLITE_CORRUPT_VTAB
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { DatabaseSync } = await import('node:sqlite');
    const { CatalogRepository } = await import('../src/db/repository.js');

    const tmpDir = mkdtempSync(join(tmpdir(), 'helios-fts-mig-'));
    try {
      const legacyDbPath = join(tmpDir, 'legacy.db');
      const legacyDb = new DatabaseSync(legacyDbPath);
      legacyDb.exec(`
        CREATE TABLE space_objects (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, designation TEXT,
          category TEXT NOT NULL, scale TEXT NOT NULL, epistemic_class TEXT NOT NULL,
          source TEXT NOT NULL, is_baseline INTEGER NOT NULL DEFAULT 0,
          payload_json TEXT NOT NULL, updated_at_ms INTEGER NOT NULL
        );
        CREATE VIRTUAL TABLE space_objects_fts USING fts5(
          id UNINDEXED, name, designation, category, summary,
          content='space_objects', content_rowid='rowid'
        );
        CREATE TRIGGER space_objects_ai AFTER INSERT ON space_objects BEGIN
          INSERT INTO space_objects_fts(rowid, id, name, designation, category, summary)
          VALUES (new.rowid, new.id, new.name, COALESCE(new.designation, ''), new.category, '');
        END;
      `);
      const earth = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'planet-earth');
      if (!earth) throw new Error('Missing Earth');
      legacyDb
        .prepare(
          `INSERT INTO space_objects (id, name, designation, category, scale, epistemic_class, source, is_baseline, payload_json, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(earth.id, earth.name, null, earth.category, earth.scale, earth.epistemicClass, earth.source, JSON.stringify(earth), Date.now());
      legacyDb.close();

      const upgraded = openDatabase(legacyDbPath);
      const upgradedRepo = new CatalogRepository(upgraded);
      expect(() => upgradedRepo.seedBaselineIfEmpty()).not.toThrow();
      const hits = upgradedRepo.queryObjects({ q: 'habitable' });
      expect(hits.items.some((o) => o.id === 'planet-earth')).toBe(true);
      upgraded.close();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    // Verify new multi-agency inference & JPL SBDB NEO orbital enrichment
    expect(inferAgencyFromName('XPOSAT')).toBe('ISRO');
    expect(inferAgencyFromName('INSAT-3DS')).toBe('ISRO');
    expect(inferAgencyFromName('DANURI')).toBe('KASA');
    expect(inferAgencyFromName('RADARSAT-2')).toBe('CSA');

    const { fetchNeoWsAsteroids } = await import('../src/adapters/neows.js');
    const mockNeoAndSbdb = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('sbdb.api')) {
        return new Response(
          JSON.stringify({
            orbit: {
              epoch: '2460600.5',
              elements: [
                { name: 'a', value: '1.458' },
                { name: 'e', value: '0.223' },
                { name: 'i', value: '10.83' },
                { name: 'om', value: '304.3' },
                { name: 'w', value: '178.8' },
                { name: 'ma', value: '140.2' },
                { name: 'per', value: '643.2' },
              ],
            },
          }),
          { status: 200 },
        );
      }
      const today = new Date().toISOString().slice(0, 10);
      return new Response(
        JSON.stringify({
          near_earth_objects: {
            [today]: [
              {
                id: '2000433',
                name: '433 Eros',
                is_potentially_hazardous_asteroid: false,
                estimated_diameter: {
                  kilometers: { estimated_diameter_min: 16, estimated_diameter_max: 17 },
                },
                close_approach_data: [
                  {
                    close_approach_date: today,
                    relative_velocity: { kilometers_per_second: '5.5' },
                    miss_distance: { lunar: '50.0', kilometers: '19000000' },
                  },
                ],
              },
            ],
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const neos = await fetchNeoWsAsteroids('DEMO_KEY', 3000, mockNeoAndSbdb);
    expect(neos).toHaveLength(1);
    expect(neos[0]?.source).toBe('NASA NeoWs + JPL SBDB');
    expect(neos[0]?.kepler?.semiMajorAxisAu).toBeCloseTo(1.458, 3);
    expect(neos[0]?.kepler?.eccentricity).toBeCloseTo(0.223, 3);

    // Verify 429 fallback to lldev + personal & agency handle enrichment
    const { fetchAstronautsInSpace, enrichAstronautProfile } = await import(
      '../src/adapters/launchLibrary.js'
    );
    const rateLimitThenDev = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('ll.thespacedevs.com')) {
        return new Response('rate limited', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 582,
              name: 'Jessica Watkins',
              nationality: 'American',
              agency: { abbrev: 'NASA', name: 'NASA' },
              status: { name: 'Active' },
              flights_count: 2,
              spacewalks_count: 0,
              time_in_space: 'P236DT12H45M',
              first_flight: '2022-04-27T07:52:55Z',
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const astros = await fetchAstronautsInSpace(3000, rateLimitThenDev);
    expect(astros).toHaveLength(1);
    expect(astros[0]?.twitterHandle).toBe('@astro_watkins');
    expect(astros[0]?.instagramHandle).toBe('@astro_watkins');
    expect(astros[0]?.flightsCount).toBe(2);
    expect(astros[0]?.timeInSpace).toBe('236d 12h');
    expect(astros[0]?.agencyChannels?.some((c) => c.handle === '@NASA_Astronauts')).toBe(true);

    const cosmonaut = enrichAstronautProfile({
      id: 'll2-astro-650',
      name: 'Pyotr Dubrov',
      agency: 'RFSA',
      nationality: 'Russian',
      craft: 'ISS',
      source: 'Test',
    });
    expect(cosmonaut.agencyChannels?.some((c) => c.handle === 't.me/roscosmos_gk')).toBe(true);
  });

  it('serves cached NASA APOD and validates on-demand satellite constellations', async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('planetary/apod')) {
        return new Response(
          JSON.stringify({
            date: '2026-12-12',
            title: 'Carina Cliffs in Infrared',
            explanation: 'JWST deep infrared view of star formation.',
            url: 'https://apod.nasa.gov/apod/image/carina.jpg',
            hdurl: 'https://apod.nasa.gov/apod/image/carina_hd.jpg',
            media_type: 'image',
            copyright: 'NASA/ESA/CSA',
          }),
          { status: 200 },
        );
      }
      if (target.includes('GROUP=gps-ops')) {
        return new Response(
          [
            'GPS BIIR-2 (PRN 13)',
            '1 24876U 97035A   26345.50000000  .00000020  00000-0  00000-0 0  9991',
            '2 24876  55.4321 120.1234 0051234  45.6789 314.3211  2.00561234123456',
          ].join('\n'),
          { status: 200 },
        );
      }
      if (target.includes('exoplanetarchive.ipac.caltech.edu/TAP/sync')) {
        return new Response(
          JSON.stringify([
            {
              pl_name: 'K2-72 e',
              hostname: 'K2-72',
              sy_dist: 66.5,
              ra: 334.62,
              dec: -9.61,
              pl_orbper: 24.16,
              pl_orbsmax: 0.106,
              pl_orbeccen: 0.11,
              pl_orbincl: 89.2,
              pl_rade: 1.29,
              pl_bmasse: 2.21,
              pl_eqt: 261,
              disc_year: 2016,
              discoverymethod: 'Transit',
            },
          ]),
          { status: 200 },
        );
      }
      if (target.includes('simbad.cds.unistra.fr/simbad/sim-tap/sync')) {
        return new Response(
          JSON.stringify({
            data: [['NGC 1365', 'SBG', 53.401, -36.14, 0.00546, null, null]],
          }),
          { status: 200 },
        );
      }
      if (target.includes('commons.wikimedia.org/w/api.php')) {
        const isTiangong = target.includes('Tiangong');
        return new Response(
          JSON.stringify({
            query: {
              pages: {
                [isTiangong ? '99100' : '99101']: {
                  title: isTiangong
                    ? 'File:Tiangong space station 2022.jpg'
                    : 'File:GPS Block III satellite.jpg',
                  imageinfo: [
                    {
                      thumburl: isTiangong
                        ? 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/11/Tiangong_space_station_2022.jpg/640px-Tiangong_space_station_2022.jpg'
                        : 'https://upload.wikimedia.org/wikipedia/commons/thumb/2/22/GPS_Block_III.jpg/640px-GPS_Block_III.jpg',
                      mime: 'image/jpeg',
                      extmetadata: {
                        ImageDescription: {
                          value: isTiangong
                            ? 'Tiangong space station in orbit'
                            : 'GPS navigation satellite',
                        },
                      },
                    },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (target.includes('images-api.nasa.gov/search')) {
        return new Response(
          JSON.stringify({
            collection: {
              items: target.includes('GPS')
                ? [
                    {
                      data: [{ nasa_id: 'GPS-1', title: 'GPS Block IIF Satellite' }],
                      links: [
                        {
                          href: 'https://images-assets.nasa.gov/image/GPS-1/GPS-1~thumb.jpg',
                          rel: 'preview',
                        },
                      ],
                    },
                  ]
                : [],
            },
          }),
          { status: 200 },
        );
      }
      if (target.includes('ssd-api.jpl.nasa.gov/fireball.api')) {
        return new Response(
          JSON.stringify({
            fields: ['date', 'lat', 'lat-dir', 'lon', 'lon-dir', 'alt', 'vel', 'impact-e'],
            data: [['2026-12-10 04:12:00', '18.5', 'N', '73.8', 'E', '32.0', '21.4', '0.38']],
          }),
          { status: 200 },
        );
      }
      if (target.includes('mast.stsci.edu/vo-tap/api/v0/tap/sync')) {
        const isJwst = target.includes("'JWST'");
        return new Response(
          JSON.stringify({
            data: [
              isJwst
                ? ['NGC-1300-MIRI', 49.92, -19.41, 'MIRI', '1724', 'Barred Spiral Survey', 61020.5]
                : ['M51-WFC3', 202.47, 47.195, 'WFC3', '16501', 'Whirlpool Dust Study', 61020.4],
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;

    const { app, db } = createTestHarness({ fetchImpl: mockFetch });
    try {
      const apodRes = await app.request('/api/v1/apod');
      expect(apodRes.status).toBe(200);
      expect(apodRes.headers.get('X-Cache')).toBe('MISS');
      const apodJson = (await apodRes.json()) as { title: string; date: string; mediaType: string };
      expect(apodJson.title).toBe('Carina Cliffs in Infrared');
      expect(apodJson.mediaType).toBe('image');

      const apodCached = await app.request('/api/v1/apod');
      expect(apodCached.headers.get('X-Cache')).toBe('HIT');

      const badGroup = await app.request('/api/v1/satellites/constellation/invalid-group');
      expect(badGroup.status).toBe(400);

      const gpsRes = await app.request('/api/v1/satellites/constellation/gps-ops');
      expect(gpsRes.status).toBe(200);
      const gpsJson = (await gpsRes.json()) as {
        group: string;
        cached: boolean;
        items: Array<{ id: string; name: string }>;
      };
      expect(gpsJson.group).toBe('gps-ops');
      expect(gpsJson.items).toHaveLength(1);
      expect(gpsJson.items[0]?.id).toContain('24876');

      // Validate uniqueness and serving of expanded galaxies, exoplanetary solar systems & deep sky
      const seenExtended = new Set(BASELINE_SPACE_OBJECTS.map((o) => o.id));
      for (const item of EXTENDED_COSMIC_CATALOG) {
        expect(seenExtended.has(item.id)).toBe(false);
        seenExtended.add(item.id);
        expect(() => SpaceObjectSchema.parse(item)).not.toThrow();
      }
      const catalogRes = await app.request('/api/v1/objects?limit=2000');
      expect(catalogRes.status).toBe(200);
      const catalogJson = (await catalogRes.json()) as {
        items: Array<{ id: string }>;
        total: number;
      };
      const servedIds = new Set(catalogJson.items.map((i) => i.id));
      expect(catalogJson.total).toBeGreaterThanOrEqual(330);
      for (const expectedId of [
        'gal-m74',
        'gal-m77',
        'gal-m99',
        'gal-m100',
        'gal-m109',
        'gal-leo-i',
        'gal-wlm',
        'gal-jades-gs-z14-0',
        'exo-hr8799b',
        'exo-kepler-11g',
        'exo-draugr',
        'exo-kepler-16b',
        'ds-veil-nebula',
        'moon-iapetus',
      ]) {
        expect(servedIds.has(expectedId)).toBe(true);
      }

      // Query SIMBAD & NASA Exoplanet Archive TAP live and persist into SQLite
      const archRes = await app.request('/api/v1/archives/search?q=NGC+1365');
      expect(archRes.status).toBe(200);
      expect(archRes.headers.get('X-Cache')).toBe('MISS');
      const archJson = (await archRes.json()) as {
        items: Array<{ id: string; category: string; scale: string }>;
        total: number;
      };
      expect(archJson.total).toBe(2);
      expect(archJson.items.some((i) => i.id === 'simbad-ngc-1365' && i.scale === 'extragalactic')).toBe(
        true,
      );
      expect(archJson.items.some((i) => i.id === 'tap-exo-k2-72-e' && i.category === 'exoplanet')).toBe(
        true,
      );

      // Verify imported object is persisted in SQLite dossier & search cache hits
      const persistedDossier = await app.request('/api/v1/objects/simbad-ngc-1365');
      expect(persistedDossier.status).toBe(200);
      const archCached = await app.request('/api/v1/archives/search?q=NGC+1365');
      expect(archCached.headers.get('X-Cache')).toBe('HIT');

      // Verify Wikimedia Commons resolution for international satellites + CelesTrak GPS media
      const tiangongMedia = await app.request('/api/v1/objects/sat-tiangong/media');
      expect(tiangongMedia.status).toBe(200);
      const tgJson = (await tiangongMedia.json()) as {
        items: Array<{ thumbUrl: string; center?: string }>;
      };
      expect(tgJson.items[0]?.thumbUrl).toContain('upload.wikimedia.org');

      const gpsSatMedia = await app.request('/api/v1/objects/sat-24876/media');
      expect(gpsSatMedia.status).toBe(200);
      const gpsMediaJson = (await gpsSatMedia.json()) as {
        items: Array<{ thumbUrl: string }>;
      };
      expect(gpsMediaJson.items.some((i) => i.thumbUrl.includes('GPS-1'))).toBe(true);
      expect(gpsMediaJson.items.some((i) => i.thumbUrl.includes('GPS_Block_III'))).toBe(true);

      // Verify HiPS2FITS DSS2 sky cutout on galaxies, live CNEOS fireballs, MAST pointing, and M51-ULS-1 b
      const m51Media = await app.request('/api/v1/objects/gal-m51/media');
      expect(m51Media.status).toBe(200);
      const m51Json = (await m51Media.json()) as { items: Array<{ thumbUrl: string }> };
      expect(m51Json.items.some((i) => i.thumbUrl.includes('alasky.cds.unistra.fr'))).toBe(true);

      const fbRes = await app.request('/api/v1/fireballs');
      expect(fbRes.status).toBe(200);
      const fbJson = (await fbRes.json()) as { items: Array<{ latDeg: number; impactEnergyKt: number }> };
      expect(fbJson.items[0]?.latDeg).toBeCloseTo(18.5, 1);

      const mastRes = await app.request('/api/v1/telescopes/pointing');
      expect(mastRes.status).toBe(200);
      const mastJson = (await mastRes.json()) as { items: Array<{ targetName: string; source: string }> };
      expect(mastJson.items.some((p) => p.targetName === 'NGC-1300-MIRI')).toBe(true);

      expect(servedIds.has('exo-m51-uls-1b')).toBe(true);
    } finally {
      db.close();
    }
  });

  it('normalizes Vercel rewrites and handles serverless requests without dangling timers', async () => {
    const vercelCfg = loadConfig({ VERCEL: '1', LOG_LEVEL: 'silent' });
    expect(vercelCfg.IS_SERVERLESS).toBe(true);
    expect(vercelCfg.DATABASE_PATH).toBe('/tmp/helios-atlas.db');
    expect(vercelCfg.ENABLE_BACKGROUND_INGESTION).toBe(false);
    expect(vercelCfg.INGESTION_ON_STARTUP).toBe(false);
    expect(vercelCfg.ENABLE_LIVE_UPSTREAM).toBe(true);
    expect(vercelCfg.TRUST_PROXY).toBe(true);

    const rewritten = normalizeVercelRequest(
      new Request('https://helios-atlas.vercel.app/api?__path=/api/v1/objects&limit=5'),
    );
    expect(rewritten.url).toBe('https://helios-atlas.vercel.app/api/v1/objects?limit=5');

    const env = {
      VERCEL: '1',
      DATABASE_PATH: ':memory:',
      LOG_LEVEL: 'silent',
      ENABLE_LIVE_UPSTREAM: 'false',
    };
    const objRes = await handleVercelRequest(
      new Request('https://helios-atlas.vercel.app/api?__path=/api/v1/objects&limit=5'),
      env,
    );
    expect(objRes.status).toBe(200);
    const objJson = (await objRes.json()) as { items: unknown[]; total: number };
    expect(objJson.items).toHaveLength(5);
    expect(objJson.total).toBeGreaterThanOrEqual(200);

    const streamRes = await handleVercelRequest(
      new Request('https://helios-atlas.vercel.app/api?__path=/api/v1/stream'),
      env,
    );
    expect(streamRes.status).toBe(200);
    const sseText = await streamRes.text();
    expect(sseText).toContain('event: dsn_update');
    expect(sseText).toContain('retry: 30000');
  });
});
