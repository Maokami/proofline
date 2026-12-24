import test from 'node:test';
import assert from 'node:assert/strict';
import { evidence } from '../engine/host';

test('a trial, preview or detached check cannot certify a crate', () => {
  const entry = { revision: 9, owner: 0 };
  const fn = { revision: 9, owner: 1 };
  assert.equal(evidence(fn, fn, 'generated', true, 4), 'generated');
  assert.equal(evidence(fn, fn, 'remaining', true, 2), 'remaining');
  assert.equal(evidence(fn, fn, 'remaining', true, 0), 'empty');
  assert.equal(evidence(entry, entry, 'remaining', true, 0), 'invalidated');
  assert.equal(evidence(entry, entry, 'preview', true, 1), 'preview');
  assert.equal(evidence(fn, fn, 'theorem', true, 1), 'invalidated');
  assert.equal(evidence(entry, entry, 'theorem', false, 1), 'detached');
  assert.equal(evidence(entry, entry, 'theorem', true, 0), 'failed');
  assert.equal(evidence(entry, entry, 'theorem', true, 1), 'crate');
});

test('changing revision, owner or the active request invalidates delivery', () => {
  const entry = { revision: 9, owner: 0 };
  const fn = { revision: 9, owner: 1 };
  assert.equal(evidence({ ...entry, revision: 10 }, entry, 'theorem', true, 1), 'invalidated');
  assert.equal(evidence({ ...fn, owner: 2 }, fn, 'generated', true, 4), 'invalidated');
  assert.equal(evidence(entry, entry, 'invalidate', true, 1), 'invalidated');
  for (const n of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN])
    assert.throws(() => evidence(entry, { ...entry, revision: n }, 'theorem', true, 1));
});
