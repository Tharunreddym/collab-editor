import http from 'node:http';
import cors from 'cors';
import express from 'express';
import authRouter from './auth/router.js';
import { connectDB, getDB } from './db/client.js';
import { config } from './lib/config.js';
import { errorHandler, wrap } from './lib/http.js';
import { Bus } from './rooms/bus.js';
import { Hub } from './rooms/hub.js';
import roomsRouter from './rooms/router.js';

/** Builds a running server. The tests start several of these on one database. */
export async function startServer({ port = config.port, redisUrl = config.redisUrl } = {}) {
  await connectDB();
  const bus = new Bus();
  await bus.connect(redisUrl);

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(cors({ origin: config.clientUrl }));
  app.use(express.json({ limit: '100kb' }));

  const server = http.createServer(app);
  const hub = new Hub(server, bus);
  app.use('/api/auth', authRouter);
  app.use('/api/rooms', roomsRouter);
  app.get('/health', wrap(async (_req, res) => {
    await getDB().query('SELECT 1');
    res.json({ status: 'ok', ...hub.stats });
  }));
  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorHandler);

  await new Promise((resolve) => server.listen(port, resolve));
  return {
    port: server.address().port,
    async close() {
      await hub.close();
      await bus.close();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
