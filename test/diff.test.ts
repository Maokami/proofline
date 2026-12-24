import test from 'node:test';
import assert from 'node:assert/strict';
import { compareTerms } from '../engine/host';
import { readGoals } from '../goals';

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

test('replayed contexts retain full replacements, branch joins and owner boundaries', () => {
  const branch = 'join : { branch : | inl way left : True | inr way right : True }';
  const changed = 'x : next\tvalue';
  const report = [
    'owner\terror: `left` has goals',
    'source\t/input/app/src/lib.rt:1:1',
    'given\tloop : Type',
    'goal\t1\tinside\tTrue',
    'fact\tx : previous',
    'fact\t' + branch,
    'goal\t2\tjoined\tTrue',
    'fact\t' + branch,
    'fact\t' + changed,
    'goal\t3\tempty\tTrue',
    'owner\terror: `right` has goals',
    'source\t/input/app/src/lib.rt:7:1',
    'goal\t7\tother\tTrue',
    'fact\t' + branch,
  ].join('\n');
  const [inside, joined, empty] = readGoals(report, 'left', 'src/lib.rt');
  const [other] = readGoals(report, 'right', 'src/lib.rt');
  assert.deepEqual(compareTerms(inside.facts, joined.facts, 'left', 'left'), {
    common: [branch],
    added: [changed],
    removed: ['x : previous'],
  });
  assert.deepEqual(compareTerms(joined.facts, empty.facts, 'left', 'left'), {
    common: [],
    added: [],
    removed: [branch, changed],
  });
  assert.deepEqual(compareTerms(joined.facts, other.facts, 'left', 'right'), {
    common: [],
    added: [branch],
    removed: [branch, changed],
  });
  assert.deepEqual(compareTerms(joined.given, other.given, 'left', 'right'), {
    common: [],
    added: [],
    removed: ['loop : Type'],
  });
});

test('duplicate ranks across shards preserve order and exact UTF-16, including non-scalar units', () => {
  const base = Array.from({ length: 300 }, (_, i) => (i % 3 ? 'x' : 'row ' + i));
  const current = [...base.slice(80).reverse(), '\ud800', '\ud800', '\uFFFD', '\t\r\n'];
  const removed = base.slice();
  const common: string[] = [],
    added: string[] = [];
  for (const term of current) {
    const i = removed.indexOf(term);
    if (i < 0) added.push(term);
    else common.push(...removed.splice(i, 1));
  }
  assert.deepEqual(compareTerms(base, current), { common, added, removed });
  assert.deepEqual(compareTerms(base, current, 'Node::sum', 'Other::sum'), {
    common: [],
    added: current,
    removed: base,
  });
});
