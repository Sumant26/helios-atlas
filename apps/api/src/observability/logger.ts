export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 99,
};

export interface StructuredLogger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): StructuredLogger;
}

export function createLogger(
  minLevel: LogLevel = 'info',
  bindings: Record<string, unknown> = {},
): StructuredLogger {
  const threshold = LEVEL_RANK[minLevel];

  function emit(level: Exclude<LogLevel, 'silent'>, msg: string, fields?: Record<string, unknown>) {
    if (LEVEL_RANK[level] < threshold) return;
    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      service: 'helios-api',
      ...bindings,
      ...fields,
      msg,
    });
    if (level === 'error') {
      process.stderr.write(entry + '\n');
    } else {
      process.stdout.write(entry + '\n');
    }
  }

  return {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    child: (extra) => createLogger(minLevel, { ...bindings, ...extra }),
  };
}
