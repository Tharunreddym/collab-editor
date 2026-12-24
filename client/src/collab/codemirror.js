import { Annotation, EditorState, StateEffect, StateField, Transaction } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { build } from './text.js';

/** Marks changes that came from someone else, so they are not sent back and undo skips them. */
const fromServer = Annotation.define();

export function toOperation(changes) {
  const steps = [];
  let at = 0;
  changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    steps.push(from - at, inserted.toString(), from - to);
    at = to;
  });
  steps.push(changes.length - at);
  return build(steps);
}

export function toChanges(op) {
  const changes = [];
  let at = 0;
  for (const step of op) {
    if (typeof step === 'string') changes.push({ from: at, insert: step });
    else if (step > 0) at += step;
    else {
      changes.push({ from: at, to: at - step });
      at -= step;
    }
  }
  return changes;
}

export const applyRemote = (view, op) =>
  view.dispatch({ changes: toChanges(op), annotations: [fromServer.of(true), Transaction.addToHistory.of(false)] });

export const replaceAll = (view, text) =>
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    annotations: [fromServer.of(true), Transaction.addToHistory.of(false)],
  });

/** The smallest single change from one text to another. Used to restore an old version as a normal edit. */
export function difference(before, after) {
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from += 1;
  let end = 0;
  const room = Math.min(before.length, after.length) - from;
  while (end < room && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}

const moveCursor = StateEffect.define();
const keepCursors = StateEffect.define();

class Caret extends WidgetType {
  constructor(name, color, movedAt) {
    super();
    Object.assign(this, { name, color, movedAt });
  }
  eq(other) {
    return other.name === this.name && other.movedAt === this.movedAt;
  }
  toDOM() {
    const caret = document.createElement('span');
    caret.className = 'cm-guest-caret';
    caret.style.setProperty('--guest', this.color);
    const label = document.createElement('span');
    label.className = 'cm-guest-name';
    label.textContent = this.name;
    caret.append('\u2060', label);
    return caret;
  }
  ignoreEvent() {
    return true;
  }
}

/** Where everyone else is. Positions move along with every change of the text. */
const guests = StateField.define({
  create: () => new Map(),
  update(value, tr) {
    let next = value;
    if (tr.docChanged) {
      next = new Map();
      for (const [id, g] of value)
        next.set(id, { ...g, anchor: tr.changes.mapPos(g.anchor, 1), head: tr.changes.mapPos(g.head, 1) });
    }
    for (const effect of tr.effects) {
      if (effect.is(moveCursor)) next = new Map(next).set(effect.value.id, effect.value);
      if (effect.is(keepCursors)) next = new Map([...next].filter(([id]) => effect.value.has(id)));
    }
    return next;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => {
      const ranges = [];
      for (const { anchor, head, color, username, movedAt } of value.values()) {
        if (anchor !== head)
          ranges.push(
            Decoration.mark({ attributes: { style: `background: color-mix(in srgb, ${color} 28%, transparent)` } })
              .range(Math.min(anchor, head), Math.max(anchor, head)),
          );
        ranges.push(Decoration.widget({ widget: new Caret(username, color, movedAt), side: 1 }).range(head));
      }
      return Decoration.set(ranges, true);
    }),
});

export function showGuest(view, guest) {
  const limit = (n) => Math.max(0, Math.min(n, view.state.doc.length));
  view.dispatch({ effects: moveCursor.of({ ...guest, movedAt: Date.now(), anchor: limit(guest.anchor), head: limit(guest.head) }) });
}
export const removeGuestsExcept = (view, ids) => view.dispatch({ effects: keepCursors.of(ids) });

export const collaboration = ({ onEdit, onMove }) => [
  // Positions count every character, so line endings must stay exactly as the server has them.
  EditorState.lineSeparator.of('\n'),
  guests,
  EditorView.updateListener.of((update) => {
    for (const tr of update.transactions)
      if (tr.docChanged && !tr.annotation(fromServer)) onEdit(toOperation(tr.changes));
    if (update.docChanged || update.selectionSet) onMove();
  }),
];
