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

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  return EnvSchema.parse(env);
}
