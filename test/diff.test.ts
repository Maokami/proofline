import test from 'node:test';
import assert from 'node:assert/strict';
import { compareTerms } from '../engine/host';

test('diff pairs earliest duplicate occurrences in current order and retains base surplus order', () => {
  assert.deepEqual(compareTerms(['a', 'b', 'c', 'a'], ['c', 'c', 'a', 'd']), {
    common: ['c', 'a'],
    added: ['c', 'd'],
    removed: ['b', 'a'],
  });
  assert.deepEqual(compareTerms([], []), { common: [], added: [], removed: [] });
});

test('diff agrees with pairwise cancellation and conserves duplicate terms', () => {
  const terms = ['', 'a', 'a ', '\t', '\r\n', '\0', 'ℕ', '𝓁', 'é', 'e\u0301', '__proto__'];
  let seed = 173;
  function pick(limit: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % limit;
  }
  function sample() {
    return Array.from({ length: pick(40) }, () => terms[pick(terms.length)]);
  }
  for (let i = 0; i < 100; i++) {
    const base = sample();
    const current = sample();
    const removed = base.slice();
    const common: string[] = [];
    const added: string[] = [];
    for (const term of current) {
      const index = removed.indexOf(term);
      if (index === -1) added.push(term);
      else common.push(...removed.splice(index, 1));
    }
    const actual = compareTerms(base, current);
    assert.deepEqual(actual, { common, added, removed });
    assert.deepEqual([...actual.common, ...actual.removed].sort(), base.slice().sort());
    assert.deepEqual([...actual.common, ...actual.added].sort(), current.slice().sort());
  }
});

test('large diffs preserve order across guest batches', () => {
  const terms = Array.from({ length: 8000 }, (_, i) => 'assumption-' + i);
  const reversed = terms.slice().reverse();
  assert.deepEqual(compareTerms(terms, reversed), { common: reversed, added: [], removed: [] });
});
