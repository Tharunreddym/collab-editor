import WebSocket from 'ws';
import { Session } from '../../client/src/collab/session.js';
import { startServer } from '../src/app.js';
import { connectDB, getDB } from '../src/db/client.js';
import { migrate } from '../src/db/migrate.js';
import { apply } from '../src/ot/text.js';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function prepare() {
  await connectDB();
  await migrate();
}
export const start = (options) => startServer({ port: 0, ...options });
export const finish = () => getDB().end();

export async function request(server, path, { token, body } = {}) {
  const res = await fetch(`http://localhost:${server.port}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

let count = 0;
export async function newUser(server) {
  const name = `user${Date.now().toString(36)}${(count += 1)}`;
  const { body } = await request(server, '/auth/register', {
    body: { username: name, email: `${name}@example.com`, password: 'long enough' },
  });
  return { ...body.user, token: body.token };
}

export async function newRoom(server, owner, options = {}) {
  const { body } = await request(server, '/rooms', { token: owner.token, body: { name: 'Test', is_public: true, ...options } });
  return body.room;
}

/** A person with an editor: the real client session on a real socket. */
export class Person {
  constructor(user, room) {
    Object.assign(this, { user, room, text: '', members: [], cursors: [], closeCode: null, latencies: [] });
    this.session = new Session({
      clientId: crypto.randomUUID(),
      send: (message) => {
        this.sentAt = performance.now();
        this.socket.send(JSON.stringify(message));
      },
      onRemoteEdit: (op) => (this.text = apply(this.text, op)),
      onReset: (doc) => (this.text = doc),
    });
  }

  connect(server) {
    return new Promise((resolve) => {
      const socket = (this.socket = new WebSocket(`ws://localhost:${server.port}/ws`));
      this.closeCode = null;
      socket.on('open', () =>
        socket.send(JSON.stringify({ type: 'join', token: this.user.token, room: this.room.id, clientId: this.session.clientId, revision: this.session.revision })),
      );
      socket.on('message', (raw) => {
        const message = JSON.parse(raw);
        if (message.type === 'joined') {
          this.role = message.role;
          this.session.joined(message);
          resolve(this);
        }
        if (message.type === 'op') {
          if (message.clientId === this.session.clientId) this.latencies.push(performance.now() - this.sentAt);
          if (!this.session.receive(message)) socket.terminate();
        }
        if (message.type === 'presence') this.members = message.members;
        if (message.type === 'cursor') this.cursors.push(message);
      });
      socket.on('error', () => {});
      socket.on('close', (code) => {
        this.closeCode = code;
        if (this.socket === socket) this.session.disconnected();
        resolve(this);
      });
    });
  }

  type(op) {
    this.text = apply(this.text, op);
    this.session.edit(op);
  }

  /** Pulls the plug without saying goodbye. */
  drop() {
    this.session.disconnected();
    this.socket.terminate();
  }
}

export async function until(check, ms = 10_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${check}`);
    await sleep(10);
  }
}
