import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { CatalogRepository } from './db/repository.js';
import { EventBus } from './events/eventBus.js';
import { IngestionScheduler } from './ingestion/scheduler.js';
import { createLogger } from './observability/logger.js';
import { MetricsRegistry } from './observability/metrics.js';
import { UpstreamQuotaManager } from './resilience/quotaManager.js';

// Load root .env without overwriting explicit environment overrides (e.g. CI / Playwright)
for (const candidate of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
  if (existsSync(candidate)) {
    const raw = readFileSync(candidate, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
    break;
  }
}

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL);
const metrics = new MetricsRegistry();
const eventBus = new EventBus();

const db = openDatabase(config.DATABASE_PATH);
const repo = new CatalogRepository(db);
const seeded = repo.seedBaselineIfEmpty();
const quota = new UpstreamQuotaManager(db, config.NASA_API_KEY);
logger.info('Catalog initialized', {
  baselineObjects: seeded,
  dbPath: config.DATABASE_PATH,
  nasaKeyMode: config.NASA_API_KEY === 'DEMO_KEY' ? 'DEMO_KEY' : 'personal_key',
});

const scheduler = new IngestionScheduler({ config, repo, logger, metrics, eventBus, quota });
scheduler.start();

const app = createApp({ config, repo, scheduler, eventBus, logger, metrics, quota });

const server = serve(
  {
    fetch: app.fetch,
    port: config.PORT,
    hostname: config.HOST,
  },
  (info) => {
    logger.info('Helios Atlas API listening', {
      url: `http://${info.address}:${info.port}`,
      env: config.NODE_ENV,
    });
  },
);

function shutdown(signal: string): void {
  logger.info('Shutting down gracefully', { signal });
  scheduler.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
