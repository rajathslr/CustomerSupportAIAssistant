import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'evals/**/*.test.ts'],
    environment: 'node',
    // CI must be deterministic: the stub provider is the default in tests.
    env: { MODEL_PROVIDER: 'stub' },
  },
});
