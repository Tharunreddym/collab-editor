import { apply, isValid, lengthAfter, lengthBefore, transform } from '../ot/text.js';
import { config } from '../lib/config.js';
import * as store from './store.js';

const SNAPSHOT_EVERY = 200;
const KEEP_IN_MEMORY = 1000;
const TRIES_WITHOUT_LOCK = 3;
// A client this far behind gets the whole text instead of every single edit.
const MAX_CATCH_UP = 5000;

export class RejectedEdit extends Error {}

/**
 * The live text of one room on this server.
 *
 * Two things keep it correct:
 *  1. Inside this process, work runs one piece at a time (`run`). Two edits never read the same state.
 *  2. Between servers, PostgreSQL decides. An edit is accepted when its row (room, revision) goes in.
 *     When another server took that revision first, the insert does nothing. This server then loads the
 *     newer edits, transforms again and retries.
 *
 * An edit is confirmed only after it is in the database, so a crash never loses confirmed text.
 */
export class LiveDocument {
  #queue = Promise.resolve();
  #recent = [];
  #snapshotAt = 0;

  constructor(roomId, onAccepted) {
    this.roomId = roomId;
    this.onAccepted = onAccepted;
    this.doc = '';
    this.revision = 0;
  }

  /** Runs a job after all earlier jobs of this document. */
  run(job) {
    const result = this.#queue.then(job);
    this.#queue = result.catch(() => {});
    return result;
  }

  open() {
    return this.run(async () => {
      const base = await store.latestSnapshot(this.roomId);
      this.doc = base.doc;
      this.revision = this.#snapshotAt = base.revision;
      await this.#catchUp(false);
    });
  }

  /** Accepts an edit that a client made on top of `revision`. */
  submit({ clientId, seq, userId, username, revision, op }) {
    return this.run(async () => {
      if (!isValid(op) || !Number.isSafeInteger(revision) || revision < 0 || revision > this.revision)
        throw new RejectedEdit('The edit is not valid');

      let edit = { op, basedOn: revision };
      /** Moves the edit on top of the newest text and stores it. */
      const tryToStore = async (db) => {
        edit = await this.#rebase(edit, clientId, seq);
        if (!edit) return null; // sent twice, already in
        const entry = { revision: this.revision + 1, op: edit.op, clientId, seq, username, at: new Date().toISOString() };
        return (await store.insertOperation({ ...entry, roomId: this.roomId, userId }, db)) && entry;
      };

      for (let attempt = 0; attempt < TRIES_WITHOUT_LOCK; attempt += 1) {
        const entry = await tryToStore();
        if (entry) this.#accept(entry, true);
        if (entry || !edit) return;
        await this.#catchUp(true); // another server was faster
      }
      // A busy neighbour can win every race. The lock is a queue, so now it is our turn.
      const entry = await store.withRoomLock(this.roomId, async (db) => {
        await this.#catchUp(true, db);
        return tryToStore(db);
      });
      if (entry) this.#accept(entry, true);
      else if (edit) throw new Error('The edit could not be stored');
    });
  }

  /** Transforms an edit over everything newer. Returns null when the edit itself is among it. */
  async #rebase({ op, basedOn }, clientId, seq) {
    let moved = op;
    for (const newer of await this.#since(basedOn)) {
      if (newer.clientId === clientId && newer.seq === seq) return null;
      if (lengthBefore(moved) !== lengthBefore(newer.op)) throw new RejectedEdit('The edit does not fit the text');
      [moved] = transform(moved, newer.op);
    }
    if (lengthBefore(moved) !== this.doc.length) throw new RejectedEdit('The edit does not fit the text');
    if (this.doc.length + lengthAfter(moved) - lengthBefore(moved) > config.maxDocLength)
      throw new RejectedEdit('The document is too long');
    return { op: moved, basedOn: this.revision };
  }

  /** Another server accepted an edit. */
  receive(entry) {
    return this.run(async () => {
      if (entry.revision <= this.revision) return;
      if (entry.revision === this.revision + 1) this.#accept(entry, false);
      else await this.#catchUp(true);
    });
  }

  /** Reads edits from the database that this server has not seen, in case a message got lost. */
  refresh() {
    return this.run(() => this.#catchUp(true));
  }

  /** What a client needs to continue from `revision`, or the full text when it is too far behind. */
  stateFor(revision) {
    return this.run(async () => {
      const known = Number.isSafeInteger(revision) && revision >= 0 && revision <= this.revision;
      if (known && this.revision - revision <= MAX_CATCH_UP)
        return { revision: this.revision, operations: await this.#since(revision) };
      return { revision: this.revision, doc: this.doc };
    });
  }

  save() {
    return this.run(async () => {
      if (this.revision === this.#snapshotAt) return;
      const { doc, revision } = this;
      await store.saveSnapshot(this.roomId, doc, revision);
      this.#snapshotAt = revision;
    });
  }

  async #since(revision) {
    if (revision === this.revision) return [];
    const first = this.#recent[0]?.revision ?? Infinity;
    if (first <= revision + 1) return this.#recent.slice(revision + 1 - first);
    const entries = await store.operationsAfter(this.roomId, revision);
    return entries.filter((e) => e.revision <= this.revision);
  }

  async #catchUp(announce, db) {
    for (const entry of await store.operationsAfter(this.roomId, this.revision, db)) this.#accept(entry, false, announce);
  }

  #accept(entry, mine, announce = true) {
    this.doc = apply(this.doc, entry.op);
    this.revision = entry.revision;
    this.#recent.push(entry);
    if (this.#recent.length > KEEP_IN_MEMORY * 1.2) this.#recent = this.#recent.slice(-KEEP_IN_MEMORY);
    if (announce) this.onAccepted(entry, mine);
    if (mine && this.revision - this.#snapshotAt >= SNAPSHOT_EVERY)
      this.save().catch((err) => console.error('Snapshot failed:', err.message));
  }
}

