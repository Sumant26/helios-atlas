import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: [
      'packages/*/tests/**/*.test.ts',
      'apps/api/tests/**/*.test.ts',
      'apps/web/tests/**/*.test.{ts,tsx}',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      exclude: ['**/dist/**', '**/tests/**', '**/*.d.ts'],
    },
  },
});
