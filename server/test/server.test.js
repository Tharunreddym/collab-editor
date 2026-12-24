import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import WebSocket from 'ws';
import { getDB } from '../src/db/client.js';
import { simulate } from './simulate.js';
import { Person, finish, newRoom, newUser, prepare, request, sleep, start, until } from './setup.js';

const redisUrl = process.env.REDIS_URL;
let server;
let owner;

before(async () => {
  await prepare();
  server = await start({ redisUrl });
  owner = await newUser(server);
});
after(async () => {
  await server.close();
  await finish();
});

describe('editing together', () => {
  test('nothing is lost when five people type at the same moment', async () => {
    const room = await newRoom(server, owner);
    const people = await Promise.all(Array.from({ length: 5 }, () => new Person(owner, room).connect(server)));
    for (let n = 0; n < 40; n += 1) people.forEach((p, i) => p.type(p.text.length ? [String(i), p.text.length] : [String(i)]));
    await until(() => people.every((p) => p.text.length === 200 && !p.session.unsaved));
    assert.equal(new Set(people.map((p) => p.text)).size, 1);
    for (const digit of '01234') assert.equal(people[0].text.split(digit).length - 1, 40);
    people.forEach((p) => p.socket.close());
  });

  test('two servers agree while connections drop', { skip: !redisUrl && 'needs REDIS_URL' }, async () => {
    const result = await simulate({ people: 10, edits: 40, servers: 2, dropChance: 0.05, redisUrl });
    assert.ok(result.drops > 0);
    assert.equal(result.sameEverywhere, true);
    assert.equal(result.gaps, false);
  });

  test('two servers agree even when they cannot talk to each other', async () => {
    // No Redis: the database alone must keep the order. Screens catch up on reconnect.
    const [a, b] = [await start({ redisUrl: '' }), await start({ redisUrl: '' })];
    const room = await newRoom(a, owner);
    const [ann, bob] = [await new Person(owner, room).connect(a), await new Person(owner, room).connect(b)];
    for (let n = 0; n < 20; n += 1) {
      ann.type(ann.text ? ['a', ann.text.length] : ['a']);
      bob.type(bob.text ? [bob.text.length, 'b'] : ['b']);
      await sleep(2);
    }
    await until(() => !ann.session.unsaved && !bob.session.unsaved);
    ann.drop();
    bob.drop();
    await Promise.all([ann.connect(b), bob.connect(a)]);
    assert.equal(ann.text, bob.text);
    assert.equal(ann.text.length, 40);
    ann.socket.close();
    bob.socket.close();
    await Promise.all([a.close(), b.close()]);
  });

  test('typing offline is kept and an edit sent twice counts once', async () => {
    const room = await newRoom(server, owner);
    const ann = await new Person(owner, room).connect(server);
    ann.type(['hello']);
    ann.drop(); // the server may or may not have stored "hello"
    ann.type([5, ' world']);
    await ann.connect(server);
    await until(() => !ann.session.unsaved);
    const bob = await new Person(owner, room).connect(server);
    assert.equal(bob.text, 'hello world');
    ann.socket.close();
    bob.socket.close();
  });

  test('text survives a restart of the server', async () => {
    const first = await start({ redisUrl });
    const room = await newRoom(first, owner);
    const ann = await new Person(owner, room).connect(first);
    ann.type(['still here']);
    await until(() => !ann.session.unsaved);
    await first.close();
    const bob = await new Person(owner, room).connect(server);
    assert.equal(bob.text, 'still here');
    bob.socket.close();
  });

  test('rooms saved by the old version still open', async () => {
    const room = await newRoom(server, owner);
    const old = [['first', 3], ['second', 9]];
    for (const [text, revision] of old)
      await getDB().query('INSERT INTO sessions (room_id, snapshot, revision) VALUES ($1, $2, $3)', [room.id, text, revision]);
    const ann = await new Person(owner, room).connect(server);
    assert.equal(ann.text, 'second');
    ann.type([6, '!']);
    await until(() => !ann.session.unsaved);
    const { body } = await request(server, `/rooms/${room.id}/history`, { token: owner.token });
    assert.deepEqual([body.base.doc, body.base.revision, body.operations.length], ['second', 9, 1]);
    assert.equal(body.operations[0].username, owner.username);
    ann.socket.close();
  });

  test('others see who is here and where their cursor is', async () => {
    const room = await newRoom(server, owner);
    const guest = await newUser(server);
    const ann = await new Person(owner, room).connect(server);
    const bob = await new Person(guest, room).connect(server);
    await until(() => ann.members.length === 2);
    bob.socket.send(JSON.stringify({ type: 'cursor', anchor: 0, head: 0, revision: 0 }));
    await until(() => ann.cursors.length === 1);
    assert.equal(ann.cursors[0].username, guest.username);
    bob.drop();
    await until(() => ann.members.length === 1);
    ann.socket.close();
  });
});

describe('who may do what', () => {
  test('strangers cannot open a private room, viewers cannot type', async () => {
    const room = await newRoom(server, owner, { is_public: false });
    const guest = await newUser(server);
    const eve = await new Person(guest, room).connect(server);
    assert.equal(eve.closeCode, 4003);
    assert.equal((await request(server, `/rooms/${room.id}/history`, { token: guest.token })).status, 403);

    await request(server, `/rooms/${room.id}/invite`, { token: owner.token, body: { username: guest.username, role: 'viewer' } });
    const viewer = await new Person(guest, room).connect(server);
    assert.equal(viewer.role, 'viewer');
    viewer.type(['nope']);
    await until(() => viewer.closeCode === 4400);
    const ann = await new Person(owner, room).connect(server);
    assert.equal(ann.text, '');
    ann.socket.close();
  });

  test('an invite cannot hand out ownership', async () => {
    const room = await newRoom(server, owner);
    const guest = await newUser(server);
    const res = await request(server, `/rooms/${room.id}/invite`, { token: owner.token, body: { username: guest.username, role: 'owner' } });
    assert.equal(res.status, 400);
  });

  test('a wrong token is refused', async () => {
    const room = await newRoom(server, owner);
    const person = await new Person({ ...owner, token: 'nope' }, room).connect(server);
    assert.equal(person.closeCode, 4001);
  });
});

describe('bad input', () => {
  test('a wrong room address gives 404 and the server keeps running', async () => {
    assert.equal((await request(server, '/rooms/abc', { token: owner.token })).status, 404);
    assert.equal((await request(server, '/rooms', { token: owner.token })).status, 200);
  });

  test('broken messages close only the sender', async () => {
    const room = await newRoom(server, owner);
    const ann = await new Person(owner, room).connect(server);
    const messages = ['not json', '{"type":"op"}', '{"type":"op","seq":1,"revision":0,"op":[5]}', '{"type":"op","seq":1,"revision":99,"op":["x"]}'];
    for (const raw of messages) {
      const bad = await new Person(owner, room).connect(server);
      bad.socket.send(raw);
      await until(() => bad.closeCode === 4400);
    }
    ann.type(['fine']);
    await until(() => !ann.session.unsaved);
    ann.socket.close();
  });

  test('a flood of messages is cut off', async () => {
    const room = await newRoom(server, owner);
    const person = await new Person(owner, room).connect(server);
    for (let i = 0; i < 500; i += 1) person.socket.send('{"type":"cursor"}');
    await until(() => person.closeCode === 4429);
  });

  test('someone who never joins is disconnected on the first other message', async () => {
    const socket = new WebSocket(`ws://localhost:${server.port}/ws`);
    const code = await new Promise((resolve) => {
      socket.on('open', () => socket.send('{"type":"save"}'));
      socket.on('close', resolve);
    });
    assert.equal(code, 4001);
  });

  test('weak accounts are refused', async () => {
    const attempt = (body) => request(server, '/auth/register', { body }).then((r) => r.status);
    assert.equal(await attempt({ username: 'ok', email: 'a@b.co', password: 'short' }), 400);
    assert.equal(await attempt({ username: '<b>', email: 'a@b.co', password: 'long enough' }), 400);
    assert.equal(await attempt({ username: { a: 1 }, email: 'a@b.co', password: 'long enough' }), 400);
  });
});
