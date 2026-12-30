import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

function findCachedChromium(): string | undefined {
  const cacheDir = join(homedir(), '.cache', 'ms-playwright');
  if (!existsSync(cacheDir)) return undefined;
  const entries = readdirSync(cacheDir).filter((d) => d.startsWith('chromium_headless_shell-'));
  for (const dir of entries.sort().reverse()) {
    const candidate = join(cacheDir, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

const cachedExecutable = findCachedChromium();

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 150_000,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:5174',
    trace: 'on-first-retry',
    ...(cachedExecutable ? { launchOptions: { executablePath: cachedExecutable } } : {}),
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command:
        'PORT=4010 DATABASE_PATH=:memory: ENABLE_BACKGROUND_INGESTION=false INGESTION_ON_STARTUP=false npm run dev:api',
      url: 'http://127.0.0.1:4010/health',
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: 'API_PROXY_TARGET=http://127.0.0.1:4010 npx --workspace=@helios/web vite --port 5174',
      url: 'http://127.0.0.1:5174',
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
