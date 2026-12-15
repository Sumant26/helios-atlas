import type { DatabaseSync } from 'node:sqlite';

export interface ProviderQuotaStatus {
  provider: string;
  callsInWindow: number;
  maxCallsPerWindow: number;
  windowMinutes: number;
  upstreamRemainingHeader: number | null;
  blockedUntilIso: string | null;
  cacheHitsSaved: number;
}

interface QuotaPolicy {
  maxCalls: number;
  windowMs: number;
}

const DEFAULT_POLICIES: Record<string, QuotaPolicy> = {
  nasa_api: { maxCalls: 25, windowMs: 60 * 60_000 }, // conservative for DEMO_KEY; raised automatically when personal key used
  celestrak: { maxCalls: 6, windowMs: 2 * 60 * 60_000 },
  horizons: { maxCalls: 30, windowMs: 60 * 60_000 },
  exoplanets: { maxCalls: 4, windowMs: 6 * 60 * 60_000 },
  dsn: { maxCalls: 60, windowMs: 60 * 60_000 },
  nasa_media: { maxCalls: 60, windowMs: 60 * 60_000 },
  launch_library: { maxCalls: 10, windowMs: 60 * 60_000 },
  jpl_cad: { maxCalls: 12, windowMs: 6 * 60 * 60_000 },
};

export class UpstreamQuotaManager {
  private readonly policies: Record<string, QuotaPolicy>;

  constructor(
    private readonly db: DatabaseSync,
    nasaApiKey: string,
  ) {
    const hasPersonalNasaKey = Boolean(nasaApiKey && nasaApiKey !== 'DEMO_KEY');
    this.policies = {
      ...DEFAULT_POLICIES,
      nasa_api: {
        maxCalls: hasPersonalNasaKey ? 800 : 25,
        windowMs: 60 * 60_000,
      },
    };
  }

  canCall(provider: string): { allowed: boolean; reason?: string } {
    const policy = this.policies[provider] ?? { maxCalls: 60, windowMs: 60 * 60_000 };
    const now = Date.now();

    const row = this.db
      .prepare(
        'SELECT window_start_ms, calls_in_window, blocked_until_ms FROM upstream_quota WHERE provider = ?',
      )
      .get(provider) as
      | { window_start_ms: number; calls_in_window: number; blocked_until_ms: number | null }
      | undefined;

    if (!row) return { allowed: true };
    if (row.blocked_until_ms && now < row.blocked_until_ms) {
      return {
        allowed: false,
        reason: `Provider ${provider} cooldown active until ${new Date(row.blocked_until_ms).toISOString()}`,
      };
    }
    if (now - row.window_start_ms >= policy.windowMs) {
      return { allowed: true };
    }
    if (row.calls_in_window >= policy.maxCalls) {
      return {
        allowed: false,
        reason: `Local quota budget exhausted for ${provider} (${row.calls_in_window}/${policy.maxCalls})`,
      };
    }
    return { allowed: true };
  }

  recordCall(provider: string, upstreamRemaining?: number | null, retryAfterSec?: number): void {
    const policy = this.policies[provider] ?? { maxCalls: 60, windowMs: 60 * 60_000 };
    const now = Date.now();

    const row = this.db
      .prepare(
        'SELECT window_start_ms, calls_in_window, cache_hits_saved FROM upstream_quota WHERE provider = ?',
      )
      .get(provider) as
      | { window_start_ms: number; calls_in_window: number; cache_hits_saved: number }
      | undefined;

    const expired = !row || now - row.window_start_ms >= policy.windowMs;
    const windowStart = expired ? now : row.window_start_ms;
    const calls = expired ? 1 : row.calls_in_window + 1;
    const blockedUntil =
      retryAfterSec && retryAfterSec > 0
        ? now + retryAfterSec * 1000
        : upstreamRemaining === 0
          ? now + 15 * 60_000
          : null;

    this.db
      .prepare(
        `INSERT INTO upstream_quota (provider, window_start_ms, calls_in_window, upstream_remaining, blocked_until_ms, cache_hits_saved)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider) DO UPDATE SET
           window_start_ms = excluded.window_start_ms,
           calls_in_window = excluded.calls_in_window,
           upstream_remaining = COALESCE(excluded.upstream_remaining, upstream_quota.upstream_remaining),
           blocked_until_ms = COALESCE(excluded.blocked_until_ms, upstream_quota.blocked_until_ms)`,
      )
      .run(provider, windowStart, calls, upstreamRemaining ?? null, blockedUntil, row?.cache_hits_saved ?? 0);
  }

  recordCacheHitSaved(provider: string): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO upstream_quota (provider, window_start_ms, calls_in_window, cache_hits_saved)
         VALUES (?, ?, 0, 1)
         ON CONFLICT(provider) DO UPDATE SET
           cache_hits_saved = upstream_quota.cache_hits_saved + 1`,
      )
      .run(provider, now);
  }

  listStatuses(): ProviderQuotaStatus[] {
    const now = Date.now();
    const rows = this.db
      .prepare(
        'SELECT provider, window_start_ms, calls_in_window, upstream_remaining, blocked_until_ms, cache_hits_saved FROM upstream_quota',
      )
      .all() as Array<{
      provider: string;
      window_start_ms: number;
      calls_in_window: number;
      upstream_remaining: number | null;
      blocked_until_ms: number | null;
      cache_hits_saved: number;
    }>;

    const byName = new Map(rows.map((r) => [r.provider, r]));
    const allNames = new Set([...Object.keys(this.policies), ...byName.keys()]);
    const statuses: ProviderQuotaStatus[] = [];

    for (const name of allNames) {
      const policy = this.policies[name] ?? { maxCalls: 60, windowMs: 60 * 60_000 };
      const r = byName.get(name);
      const activeCalls = r && now - r.window_start_ms < policy.windowMs ? r.calls_in_window : 0;
      statuses.push({
        provider: name,
        callsInWindow: activeCalls,
        maxCallsPerWindow: policy.maxCalls,
        windowMinutes: Math.round(policy.windowMs / 60_000),
        upstreamRemainingHeader: r?.upstream_remaining ?? null,
        blockedUntilIso:
          r?.blocked_until_ms && r.blocked_until_ms > now
            ? new Date(r.blocked_until_ms).toISOString()
            : null,
        cacheHitsSaved: r?.cache_hits_saved ?? 0,
      });
    }

    return statuses.sort((a, b) => a.provider.localeCompare(b.provider));
  }
}
