import { apply } from './text.js';

const EVERY = 50;

/** Rebuilds any version of a document from a starting text and the edits after it. */
export class History {
  constructor({ base, operations }) {
    this.base = base;
    this.operations = operations;
    this.texts = [base.doc]; // the text at every 50th step
    let text = base.doc;
    operations.forEach(({ op }, i) => {
      text = apply(text, op);
      if ((i + 1) % EVERY === 0) this.texts.push(text);
    });
  }

  get length() {
    return this.operations.length;
  }

  /** The text after the first `step` edits, and what the last of them inserted. */
  at(step) {
    const start = Math.floor(step / EVERY);
    let text = this.texts[start];
    for (let i = start * EVERY; i < step; i += 1) text = apply(text, this.operations[i].op);
    const entry = this.operations[step - 1] ?? null;
    return { text, entry, added: entry ? insertedRanges(entry.op) : [] };
  }
}

function insertedRanges(op) {
  const ranges = [];
  let at = 0;
  for (const step of op) {
    if (typeof step === 'string') {
      ranges.push([at, at + step.length]);
      at += step.length;
    } else if (step > 0) at += step;
  }
  return ranges;
}
