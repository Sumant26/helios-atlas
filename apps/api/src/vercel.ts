import type { Hono } from 'hono';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { CatalogRepository } from './db/repository.js';
import { EventBus } from './events/eventBus.js';
import { IngestionScheduler } from './ingestion/scheduler.js';
import { createLogger } from './observability/logger.js';
import { MetricsRegistry } from './observability/metrics.js';
import { UpstreamQuotaManager } from './resilience/quotaManager.js';

let cachedApp: Hono | null = null;

/**
 * Lazily creates and caches the Hono application for serverless runtimes (Vercel Functions).
 * Uses ephemeral SQLite in `/tmp/helios-atlas.db` by default and skips background timers.
 */
export function getVercelApp(envOverride?: Record<string, string | undefined>): Hono {
  if (cachedApp && !envOverride) {
    return cachedApp;
  }

  const config = loadConfig(envOverride ?? { ...process.env, VERCEL: process.env.VERCEL ?? '1' });
  const logger = createLogger(config.LOG_LEVEL);
  const metrics = new MetricsRegistry();
  const eventBus = new EventBus();
  const db = openDatabase(config.DATABASE_PATH);
  const repo = new CatalogRepository(db);
  repo.seedBaselineIfEmpty();
  const quota = new UpstreamQuotaManager(db, config.NASA_API_KEY);
  const scheduler = new IngestionScheduler({ config, repo, logger, metrics, eventBus, quota });

  const app = createApp({ config, repo, scheduler, eventBus, logger, metrics, quota });
  if (!envOverride) {
    cachedApp = app;
  }
  return app;
}

/**
 * Restores the original request pathname when routed via Vercel `rewrites` (`?__path=...`)
 * and dispatches the request through Hono's Web Fetch handler.
 */
export function normalizeVercelRequest(request: Request): Request {
  const url = new URL(request.url);
  const rewrittenPath = url.searchParams.get('__path');
  if (!rewrittenPath) {
    return request;
  }

  url.searchParams.delete('__path');
  url.pathname = rewrittenPath.startsWith('/') ? rewrittenPath : `/${rewrittenPath}`;
  return new Request(url.toString(), request);
}

export async function handleVercelRequest(
  request: Request,
  envOverride?: Record<string, string | undefined>,
): Promise<Response> {
  const app = getVercelApp(envOverride);
  return app.fetch(normalizeVercelRequest(request));
}
