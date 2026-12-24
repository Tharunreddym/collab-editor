/**
 * Operational transform for plain text.
 *
 * An operation walks over the whole document from start to end. It is a list of steps:
 *   5        keep the next 5 characters
 *   "abc"    insert abc here
 *   -2       delete the next 2 characters
 *
 * Two people who start from the same text and type at the same time produce operations a and b.
 * transform(a, b) returns [a2, b2] so that a then b2 gives the same text as b then a2.
 * test/ot.test.js checks that rule on thousands of random edits.
 *
 * The server and the browser must run exactly the same code, so client/src/collab/text.js is a copy of
 * this file. `npm run ot:sync` copies it and a test fails when they differ.
 */

const isKeep = (s) => typeof s === 'number' && s > 0;
const isInsert = (s) => typeof s === 'string';
const isDelete = (s) => typeof s === 'number' && s < 0;
const size = (s) => (isInsert(s) ? s.length : Math.abs(s));

/** Adds a step and merges it with its neighbours, so equal edits always look the same. */
function push(op, step) {
  if (step === 0 || step === '') return op;
  const last = op[op.length - 1];
  if (isKeep(step) && isKeep(last)) op[op.length - 1] = last + step;
  else if (isDelete(step) && isDelete(last)) op[op.length - 1] = last + step;
  else if (isInsert(step) && isInsert(last)) op[op.length - 1] = last + step;
  else if (isInsert(step) && isDelete(last)) {
    // Inserting before or after a delete gives the same text. Always keep the insert first.
    if (isInsert(op[op.length - 2])) op[op.length - 2] += step;
    else op.splice(op.length - 1, 0, step);
  } else op.push(step);
  return op;
}

export const build = (steps) => steps.reduce(push, []);

/** Length of the text an operation applies to. */
export const lengthBefore = (op) => op.reduce((n, s) => n + (isInsert(s) ? 0 : size(s)), 0);
/** Length of the text it produces. */
export const lengthAfter = (op) => op.reduce((n, s) => n + (isDelete(s) ? 0 : size(s)), 0);
export const isNoop = (op) => op.length === 0 || (op.length === 1 && isKeep(op[0]));

/** True for a well-formed operation. The server calls this on everything a client sends. */
export function isValid(op) {
  return (
    Array.isArray(op) &&
    op.every((s) => (typeof s === 'string' ? s.length > 0 : Number.isSafeInteger(s) && s !== 0))
  );
}

export function apply(text, op) {
  if (lengthBefore(op) !== text.length)
    throw new RangeError(`operation expects ${lengthBefore(op)} characters, text has ${text.length}`);
  let at = 0;
  let out = '';
  for (const s of op) {
    if (isInsert(s)) out += s;
    else {
      if (isKeep(s)) out += text.slice(at, at + s);
      at += size(s);
    }
  }
  return out;
}

/** Reads an operation in slices, because two operations rarely line up step by step. */
function reader(op) {
  let i = 0;
  let used = 0;
  return {
    get step() {
      const s = op[i];
      if (s === undefined) return undefined;
      if (isInsert(s)) return s.slice(used);
      return s > 0 ? s - used : s + used;
    },
    take(n) {
      used += n;
      if (used >= size(op[i])) {
        i += 1;
        used = 0;
      }
    },
  };
}

/** Joins two edits made one after the other into one. */
export function compose(a, b) {
  if (lengthAfter(a) !== lengthBefore(b)) throw new RangeError('operations do not follow each other');
  const out = [];
  const ra = reader(a);
  const rb = reader(b);
  for (;;) {
    const sa = ra.step;
    const sb = rb.step;
    if (sa === undefined && sb === undefined) return out;
    if (isDelete(sa)) {
      push(out, sa);
      ra.take(size(sa));
    } else if (isInsert(sb)) {
      push(out, sb);
      rb.take(sb.length);
    } else {
      const n = Math.min(size(sa), size(sb));
      if (isKeep(sa)) push(out, isKeep(sb) ? n : -n);
      else if (isKeep(sb)) push(out, sa.slice(0, n));
      // else: b deletes what a just inserted, so nothing is left
      ra.take(n);
      rb.take(n);
    }
  }
}

/**
 * Makes two concurrent edits fit after each other. When both insert at the same place, the text of `a`
 * goes first. Server and clients all pass the newer, unconfirmed edit as `a`, so everyone agrees.
 */
export function transform(a, b) {
  if (lengthBefore(a) !== lengthBefore(b)) throw new RangeError('operations start from different texts');
  const a2 = [];
  const b2 = [];
  const ra = reader(a);
  const rb = reader(b);
  for (;;) {
    const sa = ra.step;
    const sb = rb.step;
    if (sa === undefined && sb === undefined) return [a2, b2];
    if (isInsert(sa)) {
      push(a2, sa);
      push(b2, sa.length);
      ra.take(sa.length);
    } else if (isInsert(sb)) {
      push(a2, sb.length);
      push(b2, sb);
      rb.take(sb.length);
    } else {
      const n = Math.min(size(sa), size(sb));
      if (isKeep(sa) && isKeep(sb)) {
        push(a2, n);
        push(b2, n);
      } else if (isDelete(sa) && isKeep(sb)) push(a2, -n);
      else if (isKeep(sa) && isDelete(sb)) push(b2, -n);
      // both deleted the same characters: nothing left to do for either
      ra.take(n);
      rb.take(n);
    }
  }
}

/** Where a cursor ends up after an edit. */
export function movePosition(position, op) {
  let at = 0;
  let moved = position;
  for (const s of op) {
    if (at > position) break;
    if (isInsert(s)) moved += s.length;
    else {
      if (isDelete(s)) moved -= Math.min(-s, position - at);
      at += size(s);
    }
  }
  return moved;
}
