import { getDB } from './db/client.js';
import { checkConfig } from './lib/config.js';
import { startServer } from './app.js';

checkConfig();
const server = await startServer();
console.log(`Server running on :${server.port}`);

for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    setTimeout(() => process.exit(1), 10_000).unref();
    await server.close();
    await getDB().end();
    process.exit(0);
  });
