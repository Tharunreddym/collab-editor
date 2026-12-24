import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env') });

const env = process.env;
const production = env.NODE_ENV === 'production';
const DEV_SECRET = 'dev-secret-change-in-prod';

export const config = {
  production,
  port: Number(env.PORT || 4000),
  databaseUrl: env.DATABASE_URL || 'postgres://collab:collab@localhost/collab',
  // Hosted databases want TLS, the one in docker compose has none.
  databaseSsl: env.DATABASE_SSL ? env.DATABASE_SSL === 'true' : production,
  // Without Redis the app still works, but only as a single server.
  redisUrl: env.REDIS_URL || '',
  jwtSecret: env.JWT_SECRET || DEV_SECRET,
  jwtExpires: env.JWT_EXPIRES || '7d',
  clientUrl: env.CLIENT_URL || 'http://localhost:5173',
  maxDocLength: Number(env.MAX_DOC_LENGTH || 1_000_000),
  // Messages one connection may send per second before it is closed.
  maxMessagesPerSecond: Number(env.MAX_MESSAGES_PER_SECOND || 60),
  authAttemptsPerMinute: Number(env.AUTH_ATTEMPTS_PER_MINUTE || 20),
};

export function checkConfig() {
  const weak = ['', DEV_SECRET, 'change-me-in-production'];
  if (production && weak.includes(config.jwtSecret))
    throw new Error('Set JWT_SECRET to a long random value before running in production.');
}
