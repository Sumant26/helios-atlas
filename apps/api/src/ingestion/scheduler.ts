import type { AppConfig } from '../config.js';
import type { KeplerianElements } from '@helios/astro-core';
import type { CatalogRepository } from '../db/repository.js';
import type { EventBus } from '../events/eventBus.js';
import type { StructuredLogger } from '../observability/logger.js';
import type { MetricsRegistry } from '../observability/metrics.js';
import { CircuitBreaker, SingleFlight } from '../resilience/circuitBreaker.js';
import type { UpstreamQuotaManager } from '../resilience/quotaManager.js';
import { fetchCelestrakSatellites } from '../adapters/celestrak.js';
import { fetchNeoWsAsteroids } from '../adapters/neows.js';
import { fetchDsnSnapshot } from '../adapters/dsn.js';
import { fetchExoplanets } from '../adapters/exoplanets.js';
import { fetchDonkiWeather } from '../adapters/donki.js';
import {
  fetchActiveAstronautRoster,
  fetchAstronautsInSpace,
  fetchUpcomingLaunches,
} from '../adapters/launchLibrary.js';
import { fetchJplCloseApproaches } from '../adapters/closeApproach.js';

export type IngestionJobName =
  | 'celestrak'
  | 'neows'
  | 'exoplanets'
  | 'dsn'
  | 'donki'
  | 'launches'
  | 'close_approaches';

export interface IngestionDeps {
  config: AppConfig;
  repo: CatalogRepository;
  logger: StructuredLogger;
  metrics: MetricsRegistry;
  eventBus: EventBus;
  quota?: UpstreamQuotaManager;
  fetchImpl?: typeof fetch;
}

export class IngestionScheduler {
  public readonly breakers: Record<string, CircuitBreaker>;
  public readonly singleFlight = new SingleFlight();
  private readonly timers: NodeJS.Timeout[] = [];

  constructor(private readonly deps: IngestionDeps) {
    this.breakers = {
      celestrak: new CircuitBreaker('celestrak', 3, 120_000),
      neows: new CircuitBreaker('neows', 3, 120_000),
      exoplanets: new CircuitBreaker('exoplanets', 3, 180_000),
      dsn: new CircuitBreaker('dsn', 3, 60_000),
      donki: new CircuitBreaker('donki', 3, 120_000),
      horizons: new CircuitBreaker('horizons', 3, 120_000),
      nasa_media: new CircuitBreaker('nasa_media', 3, 120_000),
      launch_library: new CircuitBreaker('launch_library', 2, 180_000),
      jpl_cad: new CircuitBreaker('jpl_cad', 3, 180_000),
    };
  }

  async runJob(
    jobName: IngestionJobName,
  ): Promise<{ status: 'success' | 'degraded' | 'failed'; recordsUpserted: number }> {
    return this.singleFlight.run(`job:${jobName}`, async () => {
      const started = Date.now();
      const quotaProvider =
        jobName === 'neows' || jobName === 'donki'
          ? 'nasa_api'
          : jobName === 'launches'
            ? 'launch_library'
            : jobName === 'close_approaches'
              ? 'jpl_cad'
              : jobName;
      if (this.deps.quota) {
        const gate = this.deps.quota.canCall(quotaProvider);
        if (!gate.allowed) {
          this.deps.quota.recordCacheHitSaved(quotaProvider);
          this.deps.logger.info('Ingestion skipped by quota budget', {
            jobName,
            reason: gate.reason,
          });
          return { status: 'degraded', recordsUpserted: 0 };
        }
      }

      const runId = this.deps.repo.startIngestionRun(jobName);
      const breaker = this.breakers[jobName];
      let recordsUpserted = 0;

      try {
        this.deps.quota?.recordCall(quotaProvider);
        const exec = async () => {
          switch (jobName) {
            case 'celestrak': {
              const items = await fetchCelestrakSatellites(
                this.deps.config.UPSTREAM_TIMEOUT_MS,
                this.deps.fetchImpl,
              );
              recordsUpserted = this.deps.repo.upsertSpaceObjects(items);
              break;
            }
            case 'neows': {
              const items = await fetchNeoWsAsteroids(
                this.deps.config.NASA_API_KEY,
                this.deps.config.UPSTREAM_TIMEOUT_MS,
                this.deps.fetchImpl,
                {
                  get: (key) =>
                    this.deps.repo.getApiCache<KeplerianElements>(key, false)?.data ?? null,
                  set: (key, elements, ttlMs) => this.deps.repo.setApiCache(key, elements, ttlMs),
                },
              );
              recordsUpserted = this.deps.repo.upsertSpaceObjects(items);
              break;
            }
            case 'exoplanets': {
              const items = await fetchExoplanets(
                this.deps.config.UPSTREAM_TIMEOUT_MS,
                this.deps.fetchImpl,
              );
              recordsUpserted = this.deps.repo.upsertSpaceObjects(items);
              break;
            }
            case 'dsn': {
              const snapshot = await fetchDsnSnapshot(
                this.deps.config.UPSTREAM_TIMEOUT_MS,
                this.deps.fetchImpl,
              );
              this.deps.repo.saveDsnSnapshot(snapshot);
              recordsUpserted = snapshot.links.length;
              this.deps.eventBus.publish({ type: 'dsn_update', data: snapshot });
              break;
            }
            case 'donki': {
              const events = await fetchDonkiWeather(
                this.deps.config.NASA_API_KEY,
                this.deps.config.UPSTREAM_TIMEOUT_MS,
                this.deps.fetchImpl,
              );
              this.deps.repo.upsertSpaceWeatherEvents(events);
              recordsUpserted = events.length;
              this.deps.eventBus.publish({ type: 'weather_update', data: events });
              break;
            }
            case 'launches': {
              const [launches, astronauts, astronautRoster] = await Promise.all([
                fetchUpcomingLaunches(this.deps.config.UPSTREAM_TIMEOUT_MS, this.deps.fetchImpl),
                fetchAstronautsInSpace(this.deps.config.UPSTREAM_TIMEOUT_MS, this.deps.fetchImpl),
                fetchActiveAstronautRoster(
                  this.deps.config.UPSTREAM_TIMEOUT_MS,
                  this.deps.fetchImpl,
                ),
              ]);
              this.deps.repo.setApiCache(
                'launches:feed',
                { launches, astronauts, astronautRoster },
                30 * 60_000,
              );
              recordsUpserted = launches.length + astronauts.length + astronautRoster.length;
              break;
            }
            case 'close_approaches': {
              const events = await fetchJplCloseApproaches(
                this.deps.config.UPSTREAM_TIMEOUT_MS,
                this.deps.fetchImpl,
              );
              this.deps.repo.setApiCache('cad:feed', events, 6 * 60 * 60_000);
              recordsUpserted = events.length;
              break;
            }
          }
        };

        if (breaker) {
          await breaker.execute(exec);
        } else {
          await exec();
        }

        const duration = Date.now() - started;
        this.deps.repo.finishIngestionRun(runId, 'success', recordsUpserted, duration, null);
        this.deps.metrics.inc('ingestion_runs_total', { job: jobName, status: 'success' });
        this.deps.logger.info('Ingestion job succeeded', {
          jobName,
          recordsUpserted,
          durationMs: duration,
        });
        this.deps.eventBus.publish({
          type: 'ingestion_complete',
          data: {
            jobName,
            status: 'success',
            recordsUpserted,
            timestampIso: new Date().toISOString(),
          },
        });
        return { status: 'success', recordsUpserted };
      } catch (err) {
        const duration = Date.now() - started;
        const msg = err instanceof Error ? err.message : String(err);
        this.deps.repo.finishIngestionRun(runId, 'degraded', 0, duration, msg);
        this.deps.metrics.inc('ingestion_runs_total', { job: jobName, status: 'degraded' });
        this.deps.logger.warn('Ingestion job degraded; keeping baseline/cached data', {
          jobName,
          durationMs: duration,
          error: msg,
        });
        return { status: 'degraded', recordsUpserted: 0 };
      }
    });
  }

  start(): void {
    if (!this.deps.config.ENABLE_BACKGROUND_INGESTION) {
      this.deps.logger.info('Background ingestion disabled by config');
      return;
    }

    if (this.deps.config.INGESTION_ON_STARTUP) {
      const startupJobs: IngestionJobName[] = [
        'celestrak',
        'dsn',
        'neows',
        'exoplanets',
        'donki',
        'launches',
        'close_approaches',
      ];
      for (const job of startupJobs) {
        void this.runJob(job);
      }
    }

    // Scheduled recurring ETL intervals
    this.timers.push(setInterval(() => void this.runJob('dsn'), 90_000));
    this.timers.push(setInterval(() => void this.runJob('donki'), 15 * 60_000));
    this.timers.push(setInterval(() => void this.runJob('launches'), 30 * 60_000));
    this.timers.push(setInterval(() => void this.runJob('celestrak'), 2 * 60 * 60_000));
    this.timers.push(setInterval(() => void this.runJob('neows'), 6 * 60 * 60_000));
    this.timers.push(setInterval(() => void this.runJob('close_approaches'), 6 * 60 * 60_000));
    this.timers.push(setInterval(() => void this.runJob('exoplanets'), 24 * 60 * 60_000));
    this.timers.push(setInterval(() => this.deps.repo.pruneExpiredCaches(), 15 * 60_000));
  }

  stop(): void {
    for (const t of this.timers) {
      clearInterval(t);
    }
    this.timers.length = 0;
  }
}
