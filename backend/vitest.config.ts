import { defineConfig } from 'vitest/config';
import os from 'node:os';
import path from 'node:path';

// Each test file drops and reseeds the database, so every run gets its own database: overlapping runs
// (two terminals, an editor, CI) would otherwise wipe each other's users mid-run. tests/globalSetup.ts drops it afterwards.
const ownDb = !process.env.TEST_MONGO_URL;
const mongoUrl = process.env.TEST_MONGO_URL ?? `mongodb://127.0.0.1:27017/personal_loan_los_test_${process.pid}`;

export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    globalSetup: ownDb ? ['tests/globalSetup.ts'] : [],
    env: {
      MONGO_URL: mongoUrl,
      UPLOAD_DIR: path.join(os.tmpdir(), 'los-test-uploads'),
      JWT_SECRET: 'test-secret',
      // Tests always run on the mock, whatever backend/.env selects: they must never read the AYAPay database.
      CORE_BANKING: 'mock',
    },
  },
});
