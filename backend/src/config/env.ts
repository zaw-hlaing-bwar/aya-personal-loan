import 'dotenv/config';
import path from 'node:path';

const isProd = process.env.NODE_ENV === 'production';
const DEV_SECRET = 'dev-only-secret-change-me';

export const env = {
  isProd,
  port: Number(process.env.PORT ?? 4000),
  mongoUrl: process.env.MONGO_URL ?? 'mongodb://127.0.0.1:27017/personal_loan_los',
  jwtSecret: process.env.JWT_SECRET ?? DEV_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '8h',
  uploadDir: path.resolve(process.env.UPLOAD_DIR ?? 'uploads'),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES ?? 10 * 1024 * 1024),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  /** mock (default) or ayapay: customer data read from the AYAPay wallet database at AYA_MONGO_URL. */
  coreBanking: process.env.CORE_BANKING ?? 'mock',
  ayaMongoUrl: process.env.AYA_MONGO_URL,
};

if (!['mock', 'ayapay'].includes(env.coreBanking)) throw new Error('CORE_BANKING must be mock or ayapay');
if (env.coreBanking === 'ayapay' && !env.ayaMongoUrl) throw new Error('AYA_MONGO_URL must be set when CORE_BANKING=ayapay');

if (isProd && env.jwtSecret === DEV_SECRET) {
  throw new Error('JWT_SECRET must be set in production');
}
