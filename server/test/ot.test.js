import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { apply, build, compose, isValid, lengthAfter, lengthBefore, movePosition, transform } from '../src/ot/text.js';
import { randomEdit, randomSource } from './random.js';

const ROUNDS = 20_000;

test('two people at the same time always end with the same text', () => {
  const r = randomSource(1);
  for (let i = 0; i < ROUNDS; i += 1) {
    const text = 'the quick brown fox'.slice(0, r.below(20));
    const a = randomEdit(text, r);
    const b = randomEdit(text, r);
    const [a2, b2] = transform(a, b);
    assert.equal(apply(apply(text, a), b2), apply(apply(text, b), a2), JSON.stringify({ text, a, b }));
  }
});

test('compose does the same as two edits in a row', () => {
  const r = randomSource(2);
  for (let i = 0; i < ROUNDS; i += 1) {
    const text = 'the quick brown fox'.slice(0, r.below(20));
    const a = randomEdit(text, r);
    const middle = apply(text, a);
    const b = randomEdit(middle, r);
    const both = compose(a, b);
    assert.equal(apply(text, both), apply(middle, b), JSON.stringify({ text, a, b }));
    assert.equal(lengthBefore(both), text.length);
    assert.equal(lengthAfter(both), apply(middle, b).length);
  }
});

test('typing inside text that someone else deletes keeps the typed text', () => {
  const [typed, deleted] = transform([2, 'NEW', 2], [-4]);
  assert.equal(apply('', typed), 'NEW');
  assert.equal(apply('abNEWcd', deleted), 'NEW');
});

test('both delete overlapping parts only once', () => {
  const [a2] = transform([1, -3, 2], [2, -3, 1]);
  assert.equal(apply('abf', a2), 'af');
});

test('an insert next to a delete has one form', () => {
  assert.deepEqual(build([2, -3, 'x', 1]), build([2, 'x', -3, 1]));
});

test('a cursor moves with the text', () => {
  assert.equal(movePosition(5, ['abc', 10]), 8);
  assert.equal(movePosition(5, [8, 'abc', 2]), 5);
  assert.equal(movePosition(5, [2, -6, 2]), 2);
});

test('bad operations are recognized', () => {
  for (const bad of [null, 'x', {}, [0], [''], [1.5], [NaN], [null], [[1]], [Infinity]]) assert.equal(isValid(bad), false);
  assert.throws(() => apply('abc', [2]), RangeError);
});

test('the browser runs exactly the same code', async () => {
  const here = await readFile(new URL('../src/ot/text.js', import.meta.url), 'utf8');
  const there = await readFile(new URL('../../client/src/collab/text.js', import.meta.url), 'utf8');
  assert.equal(there, here, 'Run npm run ot:sync');
});
