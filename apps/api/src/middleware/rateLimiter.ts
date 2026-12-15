import type { MiddlewareHandler } from 'hono';

interface Bucket {
  timestamps: number[];
  lastSeenMs: number;
}

export interface RateLimiterOptions {
  trustProxy?: boolean;
  maxTrackedClients?: number;
}

export function createRateLimiter(
  maxRequests: number,
  windowMs: number,
  options: RateLimiterOptions = {},
): MiddlewareHandler {
  const buckets = new Map<string, Bucket>();
  const trustProxy = options.trustProxy ?? false;
  const maxTrackedClients = options.maxTrackedClients ?? 5000;
  let requestCounter = 0;

  return async (c, next) => {
    // Do not rate-limit health checks or SSE stream
    if (c.req.path === '/health' || c.req.path === '/ready' || c.req.path === '/api/v1/stream') {
      await next();
      return;
    }

    const clientKey = trustProxy
      ? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
        c.req.header('x-real-ip') ||
        'direct-client'
      : 'direct-client';

    const now = Date.now();
    const cutoff = now - windowMs;

    // Periodic pruning of expired client buckets so map size stays bounded
    requestCounter += 1;
    if (requestCounter % 200 === 0 || buckets.size > maxTrackedClients) {
      for (const [k, b] of buckets.entries()) {
        if (b.lastSeenMs < cutoff) {
          buckets.delete(k);
        }
      }
      if (buckets.size >= maxTrackedClients) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
    }

    const bucket = buckets.get(clientKey) ?? { timestamps: [], lastSeenMs: now };
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    bucket.lastSeenMs = now;

    if (bucket.timestamps.length >= maxRequests) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      c.header('Retry-After', String(retryAfterSec));
      c.header('X-RateLimit-Limit', String(maxRequests));
      c.header('X-RateLimit-Remaining', '0');
      return c.json(
        {
          error: 'rate_limit_exceeded',
          message: `Too many requests. Retry after ${retryAfterSec}s.`,
        },
        429,
      );
    }

    bucket.timestamps.push(now);
    buckets.set(clientKey, bucket);

    c.header('X-RateLimit-Limit', String(maxRequests));
    c.header('X-RateLimit-Remaining', String(Math.max(0, maxRequests - bucket.timestamps.length)));
    await next();
  };
}
