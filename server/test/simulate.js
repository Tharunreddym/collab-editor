import { pathToFileURL } from 'node:url';
import { getDB } from '../src/db/client.js';
import { loadHistory } from '../src/rooms/store.js';
import { apply } from '../src/ot/text.js';
import { randomEdit, randomSource } from './random.js';
import { Person, newRoom, newUser, prepare, sleep, start, until } from './setup.js';

/**
 * Many people type into one document at random, spread over several servers, while connections drop.
 * At the end every screen, every server and the database must hold the same text.
 */
export async function simulate({ people = 12, edits = 60, servers = 2, dropChance = 0.03, seed = 7, redisUrl }) {
  const r = randomSource(seed);
  const hosts = [];
  for (let i = 0; i < servers; i += 1) hosts.push(await start({ redisUrl }));
  const user = await newUser(hosts[0]);
  const room = await newRoom(hosts[0], user);
  const everyone = await Promise.all(
    Array.from({ length: people }, (_, i) => new Person(user, room).connect(hosts[i % servers])),
  );

  let drops = 0;
  const started = performance.now();
  await Promise.all(
    everyone.map(async (person, i) => {
      for (let n = 0; n < edits; n += 1) {
        person.type(randomEdit(person.text, r));
        if (r.next() < dropChance) {
          drops += 1;
          person.drop();
          person.type(randomEdit(person.text, r)); // keeps typing while offline
          await sleep(r.below(80));
          await person.connect(hosts[(i + drops) % servers]);
        }
        await sleep(r.below(12));
      }
    }),
  );
  await until(() => everyone.every((p) => !p.session.unsaved), 30_000);
  const seconds = (performance.now() - started) / 1000;
  const last = Math.max(...everyone.map((p) => p.session.revision));
  await until(() => everyone.every((p) => p.session.revision === last), 20_000);

  const { base, operations } = await loadHistory(room.id, 1e9);
  const stored = operations.reduce((text, { op }) => apply(text, op), base.doc);
  const latencies = everyone.flatMap((p) => p.latencies).sort((a, b) => a - b);
  const percentile = (q) => +latencies[Math.floor(latencies.length * q)].toFixed(1);
  const result = {
    people,
    servers,
    edits: people * edits + drops,
    drops,
    storedOperations: last,
    seconds: +seconds.toFixed(1),
    confirmMsMedian: percentile(0.5),
    confirmMs95: percentile(0.95),
    sameEverywhere: everyone.every((p) => p.text === stored),
    gaps: operations.some((o, i) => o.revision !== base.revision + i + 1),
  };
  for (const person of everyone) person.socket.close();
  await Promise.all(hosts.map((host) => host.close()));
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await prepare();
  const option = (name, fallback) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback);
  const result = await simulate({
    people: option('people', 20),
    edits: option('edits', 100),
    servers: option('servers', 2),
    dropChance: option('drop', 0.03),
    seed: option('seed', Date.now() % 1e6),
    redisUrl: process.env.REDIS_URL,
  });
  console.table(result);
  await getDB().end();
  process.exit(result.sameEverywhere && !result.gaps ? 0 : 1);
}
