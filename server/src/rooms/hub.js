import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { readToken } from '../auth/middleware.js';
import { config } from '../lib/config.js';
import { getAccess } from './access.js';
import { LiveDocument, RejectedEdit } from './document.js';

const HEARTBEAT_MS = 15_000;
const JOIN_TIMEOUT_MS = 10_000;
const COLORS = ['#58a6ff', '#3fb950', '#f78166', '#d2a8ff', '#e3b341', '#39d0d8', '#ff7bac', '#a5d6a7'];

export const CLOSE = { unauthorized: 4001, forbidden: 4003, notFound: 4004, badMessage: 4400, tooFast: 4429 };

/** The same user always gets the same color, on every server. */
const colorOf = (userId) => COLORS[[...userId].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];

/** Connects browsers to live documents and servers to each other. */
export class Hub {
  constructor(server, bus) {
    this.bus = bus;
    this.rooms = new Map();
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4 * 1024 * 1024 });
    this.wss.on('connection', (ws) => this.#connected(ws));
    this.bus.listener = (message) => this.#fromOtherServer(message);
    this.heartbeat = setInterval(() => this.#beat(), HEARTBEAT_MS);
  }

  get stats() {
    return { rooms: this.rooms.size, connections: this.wss.clients.size };
  }

  #connected(ws) {
    ws.alive = true;
    ws.budget = config.maxMessagesPerSecond;
    ws.refilledAt = Date.now();
    ws.jobs = Promise.resolve();
    const joinTimer = setTimeout(() => ws.close(CLOSE.unauthorized, 'No join message'), JOIN_TIMEOUT_MS);
    ws.on('pong', () => (ws.alive = true));
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clearTimeout(joinTimer);
      this.#left(ws);
    });
    ws.on('message', (raw) => {
      if (!this.#withinLimit(ws)) return ws.close(CLOSE.tooFast, 'Too many messages');
      let message;
      try {
        message = JSON.parse(raw);
      } catch {
        return ws.close(CLOSE.badMessage, 'Not JSON');
      }
      // One message of a connection at a time, so nothing overtakes the join.
      ws.jobs = ws.jobs.then(async () => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (message?.type === 'join' && !ws.room) {
          clearTimeout(joinTimer);
          await this.#join(ws, message);
        } else if (ws.room) await this.#handle(ws, message);
        else ws.close(CLOSE.unauthorized, 'Join first');
      }).catch((err) => {
        if (!(err instanceof RejectedEdit)) console.error('WebSocket:', err);
        // The client reconnects, gets the current text and goes on.
        ws.close(CLOSE.badMessage, err instanceof RejectedEdit ? err.message : 'Server error');
      });
    });
  }

  #withinLimit(ws) {
    const now = Date.now();
    const max = config.maxMessagesPerSecond;
    ws.budget = Math.min(max * 2, ws.budget + ((now - ws.refilledAt) / 1000) * max);
    ws.refilledAt = now;
    ws.budget -= 1;
    return ws.budget >= 0;
  }

  async #join(ws, { token, room: roomId, clientId, revision }) {
    const user = readToken(token);
    if (!user) return ws.close(CLOSE.unauthorized, 'Invalid or expired token');
    const access = await getAccess(roomId, user.id);
    if (!access) return ws.close(CLOSE.notFound, 'Room not found');
    if (!access.role) return ws.close(CLOSE.forbidden, 'No access to this room');

    Object.assign(ws, {
      connectionId: randomUUID(),
      userId: user.id,
      username: user.username,
      color: colorOf(user.id),
      role: access.role,
      clientId: typeof clientId === 'string' && clientId.length <= 64 ? clientId : randomUUID(),
    });
    let room;
    let state;
    do {
      room = await this.#open(roomId);
      state = await room.document.stateFor(revision);
      // The last person may have left and closed the room in the meantime. Then open it again.
    } while (this.rooms.get(roomId) !== room);
    if (ws.readyState !== WebSocket.OPEN) return this.#closeIfEmpty(roomId);
    // Nothing is awaited between reading the state and joining the list, so no edit falls in between.
    ws.room = room;
    room.sockets.add(ws);
    this.#send(ws, { type: 'joined', ...state, role: ws.role, color: ws.color, clientId: ws.clientId });
    this.#presence(roomId);
    if (room.sockets.size === 1) this.bus.send({ kind: 'who', roomId });
  }

  async #open(roomId) {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = { id: roomId, sockets: new Set(), elsewhere: new Map() };
      room.document = new LiveDocument(roomId, (entry, mine) => {
        this.#broadcast(room, { type: 'op', ...entry });
        if (mine) this.bus.send({ kind: 'op', roomId, entry });
      });
      room.ready = room.document.open();
      this.rooms.set(roomId, room);
      room.ready.catch(() => this.rooms.delete(roomId));
    }
    await room.ready;
    return room;
  }

  async #handle(ws, message) {
    const { room } = ws;
    switch (message?.type) {
      case 'op':
        if (ws.role === 'viewer') throw new RejectedEdit('Viewers cannot edit');
        if (!Number.isSafeInteger(message.seq)) throw new RejectedEdit('The edit has no number');
        await room.document.submit({
          op: message.op,
          revision: message.revision,
          seq: message.seq,
          clientId: ws.clientId,
          userId: ws.userId,
          username: ws.username,
        });
        break;
      case 'cursor': {
        const { anchor, head, revision } = message;
        if (![anchor, head, revision].every((n) => Number.isSafeInteger(n) && n >= 0)) break;
        const cursor = { type: 'cursor', id: ws.connectionId, username: ws.username, color: ws.color, anchor, head, revision };
        this.#broadcast(room, cursor, ws);
        this.bus.send({ kind: 'cursor', roomId: room.id, cursor });
        break;
      }
      case 'save':
        await room.document.save();
        this.#send(ws, { type: 'saved', revision: room.document.revision });
        break;
      default:
    }
  }

  #left(ws) {
    const { room } = ws;
    if (!room) return;
    room.sockets.delete(ws);
    this.#presence(room.id);
    this.#closeIfEmpty(room.id);
  }

  async #closeIfEmpty(roomId) {
    const room = this.rooms.get(roomId);
    if (!room || room.sockets.size) return;
    await room.document.save().catch((err) => console.error('Snapshot failed:', err.message));
    if (!room.sockets.size && this.rooms.get(roomId) === room) this.rooms.delete(roomId);
  }

  #members(room) {
    return [...room.sockets].map(({ connectionId, userId, username, color, role }) => ({ id: connectionId, userId, username, color, role }));
  }

  /** Everyone in the room, on all servers. */
  #presence(roomId, tellOthers = true) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const here = this.#members(room);
    const there = [...room.elsewhere.values()].flatMap((entry) => entry.members);
    this.#broadcast(room, { type: 'presence', members: [...here, ...there] });
    if (tellOthers) this.bus.send({ kind: 'presence', roomId, members: here });
  }

  #fromOtherServer({ kind, roomId, from, entry, cursor, members }) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (kind === 'op') room.document.receive(entry).catch((err) => console.error('Sync failed:', err));
    if (kind === 'cursor') this.#broadcast(room, cursor);
    if (kind === 'who') this.bus.send({ kind: 'presence', roomId, members: this.#members(room) });
    if (kind === 'presence') {
      if (members.length) room.elsewhere.set(from, { members, seenAt: Date.now() });
      else room.elsewhere.delete(from);
      this.#presence(roomId, false);
    }
  }

  #beat() {
    for (const ws of this.wss.clients) {
      if (!ws.alive) ws.terminate();
      ws.alive = false;
      ws.ping();
    }
    for (const room of this.rooms.values()) {
      room.document.refresh().then(() => room.document.save()).catch((err) => console.error('Sync failed:', err.message));
      this.bus.send({ kind: 'presence', roomId: room.id, members: this.#members(room) });
      for (const [server, { seenAt }] of room.elsewhere)
        if (Date.now() - seenAt > HEARTBEAT_MS * 3) {
          room.elsewhere.delete(server);
          this.#presence(room.id, false);
        }
    }
  }

  #broadcast(room, message, except) {
    const data = JSON.stringify(message);
    for (const ws of room.sockets) if (ws !== except && ws.readyState === WebSocket.OPEN) ws.send(data);
  }

  #send(ws, message) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }

  /** Saves everything before the process stops, for example during a deploy. */
  async close() {
    clearInterval(this.heartbeat);
    for (const ws of this.wss.clients) ws.close(1012, 'Server restarts');
    await Promise.allSettled([...this.rooms.values()].map((room) => room.document.save()));
    this.wss.close();
  }
}
