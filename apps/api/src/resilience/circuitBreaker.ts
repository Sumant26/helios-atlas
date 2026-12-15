export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerStatus {
  name: string;
  state: CircuitState;
  failures: number;
  lastFailureAtIso: string | null;
  openedUntilIso: string | null;
}

export class CircuitOpenError extends Error {
  constructor(name: string) {
    super(`Circuit breaker "${name}" is OPEN`);
    this.name = 'CircuitOpenError';
  }
}

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failures = 0;
  private lastFailureAtMs: number | null = null;
  private openedUntilMs = 0;

  constructor(
    public readonly name: string,
    private readonly failureThreshold = 3,
    private readonly resetTimeoutMs = 60_000,
  ) {}

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    const now = Date.now();
    if (this.state === 'OPEN') {
      if (now < this.openedUntilMs) {
        throw new CircuitOpenError(this.name);
      }
      this.state = 'HALF_OPEN';
    }

    try {
      const result = await fn();
      this.reset();
      return result;
    } catch (err) {
      this.recordFailure(now);
      throw err;
    }
  }

  private recordFailure(now: number): void {
    this.failures += 1;
    this.lastFailureAtMs = now;
    if (this.failures >= this.failureThreshold || this.state === 'HALF_OPEN') {
      this.state = 'OPEN';
      this.openedUntilMs = now + this.resetTimeoutMs;
    }
  }

  reset(): void {
    this.state = 'CLOSED';
    this.failures = 0;
  }

  getStatus(): CircuitBreakerStatus {
    return {
      name: this.name,
      state: this.state,
      failures: this.failures,
      lastFailureAtIso: this.lastFailureAtMs ? new Date(this.lastFailureAtMs).toISOString() : null,
      openedUntilIso:
        this.state === 'OPEN' && this.openedUntilMs > 0
          ? new Date(this.openedUntilMs).toISOString()
          : null,
    };
  }
}

export class SingleFlight {
  private readonly inflight = new Map<string, Promise<unknown>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) {
      return existing;
    }
    const promise = fn().finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }
}

export async function fetchWithTimeoutAndRetry(
  url: string,
  options: {
    timeoutMs: number;
    maxRetries?: number;
    headers?: Record<string, string>;
    fetchImpl?: typeof fetch;
  },
): Promise<Response> {
  const fetchFn = options.fetchImpl ?? fetch;
  const maxRetries = options.maxRetries ?? 2;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const res = await fetchFn(url, {
        headers: {
          'User-Agent': 'HeliosAtlas/0.1 (Space Observatory)',
          ...options.headers,
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.status >= 500 || res.status === 429) {
        if (attempt < maxRetries) {
          const backoffMs = 250 * 2 ** attempt + Math.floor(Math.random() * 150);
          await new Promise((r) => setTimeout(r, backoffMs));
          continue;
        }
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < maxRetries) {
        const backoffMs = 250 * 2 ** attempt + Math.floor(Math.random() * 150);
        await new Promise((r) => setTimeout(r, backoffMs));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Upstream request failed: ${url}`);
}
