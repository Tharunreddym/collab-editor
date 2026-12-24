import { build } from '../src/ot/text.js';

/** Repeatable random numbers, so a failing test can be run again with the same seed. */
export function randomSource(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { below: (n) => Math.floor(next() * n), next };
}

const LETTERS = 'abcdefghij \n';
const word = (r) => Array.from({ length: 1 + r.below(4) }, () => LETTERS[r.below(LETTERS.length)]).join('');

/** An edit with up to three changes anywhere in the text. */
export function randomEdit(text, r) {
  const steps = [];
  let at = 0;
  for (let i = 0; i <= r.below(3); i += 1) {
    const keep = r.below(text.length - at + 1);
    steps.push(keep);
    at += keep;
    if (r.below(3) || at === text.length) steps.push(word(r));
    else {
      const cut = 1 + r.below(Math.min(5, text.length - at));
      steps.push(-cut);
      at += cut;
    }
  }
  steps.push(text.length - at);
  return build(steps);
}
