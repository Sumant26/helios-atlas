import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('127.0.0.1'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  DATABASE_PATH: z.string().default('./data/helios-atlas.db'),
  NASA_API_KEY: z.string().min(1).default('DEMO_KEY'),
  ENABLE_BACKGROUND_INGESTION: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  INGESTION_ON_STARTUP: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  ENABLE_LIVE_UPSTREAM: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v !== 'false')),
  IS_SERVERLESS: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(180),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  CORS_ORIGINS: z.string().default(''),
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  ADMIN_API_TOKEN: z.string().optional(),
  JSON_BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(1_048_576).default(65_536),
});

export type AppConfig = Omit<z.infer<typeof EnvSchema>, 'ENABLE_LIVE_UPSTREAM'> & {
  ENABLE_LIVE_UPSTREAM: boolean;
};

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const isVercel = env.VERCEL === '1' || env.VERCEL === 'true';
  const normalized: Record<string, string | undefined> = isVercel
    ? {
        NODE_ENV: 'production',
        DATABASE_PATH: '/tmp/helios-atlas.db',
        ENABLE_BACKGROUND_INGESTION: 'false',
        INGESTION_ON_STARTUP: 'false',
        TRUST_PROXY: 'true',
        IS_SERVERLESS: 'true',
        ENABLE_LIVE_UPSTREAM: 'true',
        ...env,
      }
    : env;

  const parsed = EnvSchema.parse(normalized);
  const enableLiveUpstream =
    parsed.ENABLE_LIVE_UPSTREAM ??
    (parsed.NODE_ENV !== 'test' && (parsed.ENABLE_BACKGROUND_INGESTION || parsed.IS_SERVERLESS));

  return {
    ...parsed,
    ENABLE_LIVE_UPSTREAM: enableLiveUpstream,
  };
}
