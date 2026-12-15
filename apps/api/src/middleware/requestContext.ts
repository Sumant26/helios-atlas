import { randomUUID } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import type { StructuredLogger } from '../observability/logger.js';
import type { MetricsRegistry } from '../observability/metrics.js';

export function requestContextMiddleware(
  logger: StructuredLogger,
  metrics: MetricsRegistry,
): MiddlewareHandler {
  return async (c, next) => {
    const requestId = c.req.header('x-request-id') || randomUUID();
    const start = performance.now();
    c.header('X-Request-Id', requestId);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');

    await next();

    const durationMs = Number((performance.now() - start).toFixed(2));
    const status = String(c.res.status);
    const route = c.req.routePath || c.req.path;

    metrics.inc('http_requests_total', {
      method: c.req.method,
      route,
      status,
    });
    metrics.observe('http_request_duration_ms', durationMs, {
      method: c.req.method,
      route,
    });

    logger.info('http_request', {
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs,
    });
  };
}
