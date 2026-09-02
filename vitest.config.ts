import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    testTimeout: 15000,
    hookTimeout: 15000,
    // ponytail: test files share one real Postgres DB and truncate it between
    // tests, so files must run one at a time. Isolated per-file databases would
    // remove this constraint if the suite outgrows it.
    fileParallelism: false,
  },
});
