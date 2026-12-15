import mongoose from 'mongoose';
import type { TestProject } from 'vitest/node';

/** Drops this run's own test database (named in vitest.config.ts) once all test files have finished. */
export default function setup(project: TestProject) {
  const url = project.config.env.MONGO_URL;
  return async () => {
    const conn = await mongoose.createConnection(url).asPromise();
    await conn.dropDatabase();
    await conn.close();
  };
}
