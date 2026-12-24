import assert from 'node:assert/strict';
import test from 'node:test';
import { History } from '../src/collab/history.js';
import { Session } from '../src/collab/session.js';
import { apply } from '../src/collab/text.js';

test('history rebuilds every version', () => {
  let text = 'start';
  const texts = [text];
  const operations = Array.from({ length: 173 }, (_, i) => {
    const op = i % 3 === 2 ? [text.length - 1, -1] : [text.length, String(i)];
    text = apply(text, op);
    texts.push(text);
    return { revision: i + 1, op };
  });
  const history = new History({ base: { doc: 'start', revision: 0 }, operations });
  texts.forEach((expected, step) => assert.equal(history.at(step).text, expected));
  assert.deepEqual(history.at(1).added, [[5, 6]]);
});

function session() {
  const sent = [];
  const remote = [];
  const s = new Session({ clientId: 'me', send: (m) => sent.push(structuredClone(m)), onRemoteEdit: (op) => remote.push(op), onReset: () => {} });
  s.joined({ revision: 0, doc: '' });
  return { s, sent, remote };
}

test('only one edit is on its way, the rest is joined into the next', () => {
  const { s, sent } = session();
  s.edit(['a']);
  s.edit([1, 'b']);
  s.edit([2, 'c']);
  assert.equal(sent.length, 1);
  s.receive({ revision: 1, op: ['a'], clientId: 'me', seq: 1 });
  assert.deepEqual(sent[1], { type: 'op', seq: 2, op: [1, 'bc'], revision: 1 });
});

test('after a lost connection the same edit goes out with the same number', () => {
  const { s, sent } = session();
  s.edit(['a']);
  s.disconnected();
  s.edit([1, 'b']);
  s.joined({ revision: 1, operations: [{ revision: 1, op: ['x'], clientId: 'other', seq: 1 }] });
  assert.deepEqual(sent[1], { type: 'op', seq: 1, op: ['a', 1], revision: 1 });
  assert.equal(sent.length, 2);
});

test('a missing edit is noticed, a repeated one ignored', () => {
  const { s, remote } = session();
  assert.equal(s.receive({ revision: 2, op: ['x'], clientId: 'other', seq: 1 }), false);
  assert.equal(s.receive({ revision: 1, op: ['x'], clientId: 'other', seq: 1 }), true);
  assert.equal(s.receive({ revision: 1, op: ['x'], clientId: 'other', seq: 1 }), true);
  assert.equal(remote.length, 1);
});
