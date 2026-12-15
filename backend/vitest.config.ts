import { defineConfig } from 'vitest/config';
import os from 'node:os';
import path from 'node:path';

export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      MONGO_URL: process.env.TEST_MONGO_URL ?? 'mongodb://127.0.0.1:27017/personal_loan_los_test',
      UPLOAD_DIR: path.join(os.tmpdir(), 'los-test-uploads'),
      JWT_SECRET: 'test-secret',
    },
  },
});
