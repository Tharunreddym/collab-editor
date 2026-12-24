import { compose, movePosition, transform } from './text.js';

/**
 * Keeps one editor in step with the server. It knows nothing about React, CodeMirror or sockets, so the
 * tests can run hundreds of them against each other.
 *
 * Only one edit is on its way at any moment. What you type meanwhile collects in `waiting`. When someone
 * else's edit arrives, it is transformed over both before it reaches the editor. Everything here is always
 * based on `revision`, which is why the same edit can be sent again after a lost connection.
 */
export class Session {
  constructor({ clientId, send, onRemoteEdit, onReset, onChange = () => {} }) {
    Object.assign(this, { clientId, send, onRemoteEdit, onReset, onChange });
    this.revision = null;
    this.sent = null; // { seq, op }
    this.waiting = null; // op
    this.seq = 0;
    this.online = false;
    this.recent = [];
  }

  /** True while something you typed is not in the database yet. */
  get unsaved() {
    return Boolean(this.sent || this.waiting);
  }

  /** You typed something. */
  edit(op) {
    this.waiting = this.waiting ? compose(this.waiting, op) : op;
    this.#flush();
    this.onChange();
  }

  /** The server answered our join, with either the edits we missed or the whole text. */
  joined({ revision, doc, operations }) {
    this.online = true;
    if (operations) for (const entry of operations) this.receive(entry);
    else {
      const lost = this.unsaved;
      this.revision = revision;
      this.sent = null;
      this.waiting = null;
      this.onReset(doc, lost);
    }
    if (this.sent) this.#sendCurrent(); // It may have been lost. The server ignores it if not.
    else this.#flush();
    this.onChange();
  }

  /** An accepted edit, ours or someone else's. Returns false when one is missing in between. */
  receive({ revision, op, clientId, seq }) {
    if (revision <= this.revision) return true;
    if (revision !== this.revision + 1) return false;
    this.revision = revision;
    if (this.sent && clientId === this.clientId && seq === this.sent.seq) {
      this.sent = null;
      this.#flush();
      this.onChange();
      return true;
    }
    this.recent = [...this.recent.slice(-99), { revision, op }];
    let remote = op;
    if (this.sent) [this.sent.op, remote] = transform(this.sent.op, remote);
    if (this.waiting) [this.waiting, remote] = transform(this.waiting, remote);
    this.onRemoteEdit(remote);
    return true;
  }

  /** The server refused our edit. The next join starts from the server's text. */
  refused() {
    this.revision = null;
  }

  disconnected() {
    this.online = false;
    this.onChange();
  }

  /** Moves a position in the text of `revision` to the text on this screen. */
  toLocal(position, revision) {
    let moved = position;
    for (const newer of this.recent) if (newer.revision > revision) moved = movePosition(moved, newer.op);
    if (this.sent) moved = movePosition(moved, this.sent.op);
    if (this.waiting) moved = movePosition(moved, this.waiting);
    return moved;
  }

  #flush() {
    if (!this.online || this.sent || !this.waiting) return;
    this.sent = { seq: (this.seq += 1), op: this.waiting };
    this.waiting = null;
    this.#sendCurrent();
  }

  #sendCurrent() {
    if (this.online) this.send({ type: 'op', seq: this.sent.seq, op: this.sent.op, revision: this.revision });
  }
}
