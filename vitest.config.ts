import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'], testTimeout: 20_000, hookTimeout: 40_000, fileParallelism: false,
    env: { NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0', MONGODB_DB: 'twiggy_genie_test', JWT_SECRET: 'test-only-secret-test-only-secret-0000', PORT: '3999', RATE_LIMIT_DISABLED: '1' },
  },
});
