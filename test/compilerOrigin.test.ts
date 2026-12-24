import test from 'node:test';
import assert from 'node:assert/strict';
import { fingerprint, readOrigin } from '../compilerOrigin';

const pin = '3237c1496bb7566637d2bacf51c67d8c984d4e56';
const file = 'src/main.rt';
const text = 'fn sum() {\n  // Ω\n  x += 1;\n}';
const start = Buffer.byteLength(text.split('x')[0]);
const files = new Map([['app/' + file, text], ['graph/app', 'vec\n'], ['deps/vec/src/lib.rt', '']]);
const goal = {
  schema: 'proofline.goal-link.v1', crate: 'app', owner: 'sum', mode: 'generated',
  revision: 1, file, name: 'overflow_add-x', line: 3, occurrence: 1,
} as const;
const request = { root: '/crate', data: files, args: ['app', 'vec'], goal, bodyStart: 9, bodyEnd: Buffer.byteLength(text) };
const ref = { entry: 8, binder: 9, type: 3, name: 'x', display: 'ℕ' };
const selected = {
  item: '4295011047', point: 12, name: goal.name, owner: goal.owner, route: 'generator-default',
  root: 2, binder: 0, nodeCount: 4, display: 'x + 1 < 256',
  context: [ref, { ...ref, entry: 6, binder: 2 }],
  site: { raw: [1, start, 6], placed: [1, start, 6] },
};
const report = {
  schema: 'sidefang.origins.v2', pin, scope: 'selected', coverage: 'observed', selection: 'trial-no-callees',
  host: 'linux/amd64', avx512: false, compiler: 'a'.repeat(64), inputs: '1'.repeat(64),
  snapshot: fingerprint(files), stream: 'b'.repeat(64), files: { 1: '/input/app/' + file },
  args: ['app', 'sum', 'generated', 'vec'], goal: selected,
  timing: { control: 5, producer: 6, total: 20 },
};
const read = (change = {}, req = request) => readOrigin(JSON.stringify({ ...report, ...change }), req);

test('preserve point, binder identity and order, including duplicate display names', () => {
  const found = read()!;
  assert.equal(found.point, 12);
  assert.equal(found.item, selected.item);
  assert.deepEqual(found.context, selected.context);
  assert.equal(found.expansion, false);
  assert.deepEqual(found.location, {
    uri: 'file:///crate/src/main.rt',
    range: { start: { line: 2, character: 2 }, end: { line: 2, character: 8 } },
  });
  assert.equal('verified' in found, false);
  assert.equal(read({ goal: null }), undefined);
  assert.equal(read({ goal: { ...selected, context: null } })!.context, null);
});

test('refuse mismatched controls, snapshots, owners, modes and malformed contexts', () => {
  for (const bad of [{ schema: 'old' }, { pin: 'old' }, { scope: 'manual' }, { coverage: 'unobserved' }, { compiler: '' },
    { inputs: null }, { snapshot: report.stream }, { selection: 'theorem' }, { avx512: true },
    { host: 'mac' }, { timing: null }, { timing: { ...report.timing, control: -1 } }, { args: ['app', 'sum', 'remaining', 'vec'] }, { args: report.args.slice(0, -1) }])
    assert.throws(() => read(bad));
  for (const bad of [{ point: -1 }, { item: 3 }, { owner: 'next' }, { name: 'other' },
    { context: [ref, ref] }, { nodeCount: 0 }, { nodeCount: 16385 }, { route: 'verified' },
    { item: '18446744073709551616' }, { item: '04' }, { site: { raw: [] } }])
    assert.throws(() => read({ goal: { ...selected, ...bad } }));
  const changed = new Map(files);
  changed.set('deps/vec/src/lib.rt', 'new');
  assert.throws(() => read({}, { ...request, data: changed }));
  assert.equal(fingerprint(new Map([...files].reverse())), report.snapshot);
});

test('do not manufacture a location from a line, an external file or a partial code point', () => {
  assert.equal(read({ goal: { ...selected, site: null } })!.location, undefined);
  assert.equal(read({ files: { 1: '/input/deps/vec/src/main.rt' } })!.location, undefined);
  assert.equal(read({}, { ...request, bodyEnd: start + 5 })!.location, undefined);
  assert.equal(read({}, { ...request, bodyStart: start + 1 })!.location, undefined);
  const omega = Buffer.byteLength(text.split('Ω')[0]);
  for (const placed of [[2, start, 1], [1, 1, 1], [1, start, 0], [1, start, 5000],
      [1, omega + 1, 9], [1, omega, 1]]) {
    const site = { ...selected.site, placed };
    assert.equal(read({ goal: { ...selected, site } })!.location, undefined);
  }
  const endingAtLineStart = { ...selected.site, placed: [1, omega, start - omega - 2] };
  assert.equal(read({ goal: { ...selected, site: endingAtLineStart } })!.location, undefined);
  const expansion = { ...selected.site, raw: [50, 2, 1] };
  const found = read({ goal: { ...selected, site: expansion } })!;
  assert.ok(found.expansion && found.location);
});
