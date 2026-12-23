import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { ProofGoals, readGoals } from '../goals';

test('trial rows require exact source and owner, including prefix collisions', () => {
  const rows = (name: string, file: string) =>
    [
      'owner\terror: `' + name + '` has goals that proofs/ does not answer',
      'source\t/input/app/src/' + file + ':100:5',
      'given\tgiven invariant : Type',
      'goal\t102\tbound\tx < 256',
      'fact\tx : ℕ',
      'hint\tknown.x = 199',
      'hint\tknown.y = 57',
      'goal\t103\treturns\ttrue',
    ].join('\n');
  const text = [rows('add-other', 'lib.rt'), rows('add', 'lib.rt'), rows('add', 'other.rt')].join(
    '\n',
  );
  assert.deepEqual(readGoals(text, 'add', 'src/lib.rt'), [
    {
      name: 'bound',
      line: 102,
      claim: 'x < 256',
      facts: ['x : ℕ'],
      hints: ['known.x = 199', 'known.y = 57'],
      given: ['given invariant : Type'],
    },
    {
      name: 'returns',
      line: 103,
      claim: 'true',
      facts: [],
      hints: [],
      given: ['given invariant : Type'],
    },
  ]);
});

const file = 'src/lib.rt';
const sources = (text = '') => [
  scan(TextDocument.create('file:///project/' + file, 'rattle', 1, text)),
];

function toolchain(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proofline-test-'));
  const previous = process.env.PROOFLINE_TOOLCHAIN;
  const workspace = process.env.PROOFLINE_WORKSPACE;
  delete process.env.PROOFLINE_WORKSPACE;
  fs.writeFileSync(path.join(dir, 'goal-reader'), '');
  process.env.PROOFLINE_TOOLCHAIN = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.PROOFLINE_TOOLCHAIN;
    else process.env.PROOFLINE_TOOLCHAIN = previous;
    if (workspace === undefined) delete process.env.PROOFLINE_WORKSPACE;
    else process.env.PROOFLINE_WORKSPACE = workspace;
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('reuse one trial across lines, share pending requests and evict least recent function', async (t) => {
  toolchain(t);
  const calls: string[] = [];
  const service = new ProofGoals(async (_, __, args) => {
    calls.push(args[1] + '/' + args[2]);
    return { all: [12, 4, 12].map((line, i) => ({
      line,
      name: 'x' + i,
      claim: 'y',
      hints: [],
      given: ['given'],
      facts: ['a : T', 'b : T'].slice(0, i),
    })) };
  });
  const query = (prefix: string, line = 1, remaining = false) =>
    service.query('/project', sources(), file, prefix, remaining, line);
  const [empty, goals] = await Promise.all([query('a'), query('a', 12)]);
  assert.equal(empty.reused, false);
  assert.equal(goals.reused, true);
  assert.deepEqual(empty.timeline, [
    { line: 4, name: 'x1', facts: 1, given: 1, added: [], removed: [] },
    { line: 12, name: 'x0', facts: 0, given: 1, added: [], removed: ['a'] },
    { line: 12, name: 'x2', facts: 2, given: 1, added: ['a', 'b'], removed: [] },
  ]);
  assert.deepEqual(empty.lines, [4, 12]);
  assert.deepEqual(empty.goals, []);
  assert.equal(goals.goals.length, 2);
  assert.match(goals.status, /no proof verdict/);
  for (const key of 'bcdefgh') await query(key);
  await query('a');
  await query('a', 1, true);
  await query('b');
  assert.equal(calls.length, 10);
  assert.deepEqual(calls.slice(-2), ['a/remaining', 'b/generated']);
});

test('discard stale active and queued results on snapshot changes', async (t) => {
  toolchain(t);
  const calls: string[] = [];
  const service = new ProofGoals(async (_, __, args, _file, _prefix, signal) => {
    calls.push(args[1]);
    if (args[1] === 'a')
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    return { all: [] };
  });
  const query = (prefix: string, text = '') =>
    service.query('/project', sources(text), file, prefix, false, 1);
  const active = query('a');
  await Promise.resolve();
  const queued = query('b');
  const fresh = query('c', ' ');
  for (const result of await Promise.all([active, queued])) {
    assert.match(result.status, /superseded/);
    assert.ok(!('lines' in result));
  }
  assert.deepEqual((await fresh).lines, []);
  assert.deepEqual(calls, ['a', 'c']);
});

test('retry errors and run the full theorem check independently on every explicit request', async (t) => {
  toolchain(t);
  const modes: string[] = [];
  const service = new ProofGoals(async (_, __, args) => {
    modes.push(args[2]);
    if (modes.length % 2) throw Error('compiler error');
    return { all: [] };
  });
  const query = () => service.query('/project', sources(), file, 'add', true, 7);
  assert.ok(!('lines' in (await query())));
  assert.deepEqual((await query()).lines, []);
  assert.equal((await service.verify('/project', sources(), file)).verified, false);
  assert.equal((await service.verify('/project', sources(), file)).verified, true);
  assert.deepEqual(modes, ['remaining', 'remaining', 'verify', 'verify']);
});

test('skip superseded queued cursor trials while preserving shared and explicit requests', async (t) => {
  toolchain(t);
  const calls: string[] = [];
  let release!: () => void;
  const busy = new Promise<void>((resolve) => {
    release = resolve;
  });
  const service = new ProofGoals(async (_, __, args) => {
    calls.push(args[1]);
    if (args[1] === 'a') await busy;
    return { all: [] };
  });
  const query = (prefix: string, panel?: number) =>
    service.query('/project', sources(), file, prefix, false, 1, panel);
  const active = query('a', 1);
  await Promise.resolve();
  const sharedLater = query('b', 1);
  const shared = query('c', 1);
  const duplicate = query('c', 2);
  const explicit = query('d');
  const latest = query('e', 1);
  const revisit = query('b', 3);
  const abandoned = query('f', 3);
  const returning = query('b', 3);
  release();
  await Promise.all([active, shared, duplicate, explicit, latest]);
  assert.deepEqual((await sharedLater).lines, []);
  assert.deepEqual((await revisit).lines, []);
  assert.deepEqual((await returning).lines, []);
  assert.match((await abandoned).status, /Cursor moved/);
  assert.deepEqual(calls, ['a', 'b', 'c', 'd', 'e']);
  await query('f', 1);
  assert.equal(calls.at(-1), 'f');
});

test('only completed generated trials survive ordinary answer edits', async (t) => {
  toolchain(t);
  const modes: string[] = [];
  const service = new ProofGoals(async (_, data, args) => {
    modes.push(args[2]);
    assert.equal(data.has('app/proofs/Nodes.antt'), args[2] !== 'generated');
    return { all: [] };
  });
  const files = sources();
  const add = (name: string, text: string) =>
    scan(TextDocument.create('file:///project/' + name + '.antt', 'antt', 1, text));
  files.push(add('proofs/Nodes', 'first'));
  const query = (remaining = false) => service.query('/project', files, file, 'f', remaining, 1);
  assert.equal((await query()).reused, false);
  assert.equal((await query(true)).reused, false);
  service.invalidate(true);
  files[1] = add('proofs/Nodes', 'second');
  assert.equal((await query()).reused, true);
  assert.equal((await query(true)).reused, false);
  assert.ok((await service.verify('/project', files, file)).verified);
  assert.ok((await service.verify('/project', files, file)).verified);
  assert.deepEqual(modes, ['generated', 'remaining', 'remaining', 'verify', 'verify']);
  for (const name of [
    'proofs/Invariants',
    'proofs/Invariants/X',
    'proofs/Impls',
    'proofs/Impls/Y',
    'specs/Lib',
    'lemmas/A',
  ]) {
    files.push(add(name, 'changed'));
    assert.equal((await query()).reused, false, name);
  }
  service.invalidate();
  assert.equal((await query()).reused, false);
});

test('saved dependency changes invalidate generated goals', async (t) => {
  toolchain(t);
  const base = process.env.PROOFLINE_TOOLCHAIN!;
  const root = path.join(base, 'app');
  process.env.PROOFLINE_WORKSPACE = base;
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'BUILD'), 'rattle_library(name = "app", deps = ["//lib"])');
  fs.mkdirSync(path.join(base, 'lib/src'), { recursive: true });
  fs.writeFileSync(path.join(base, 'lib/BUILD'), 'rattle_library(name = "lib")');
  const dep = path.join(base, 'lib/src/lib.rt');
  fs.writeFileSync(dep, 'first');
  const service = new ProofGoals(async () => ({ all: [] }));
  const files = [scan(TextDocument.create('file://' + root + '/' + file, 'rattle', 1, ''))];
  const query = () => service.query(root, files, file, 'f', false, 1);
  assert.equal((await query()).reused, false);
  assert.equal((await query()).reused, true);
  fs.writeFileSync(dep, 'other');
  assert.equal((await query()).reused, false);
});

test('keep unlocated goals, isolate missing source and never mark line zero', async (t) => {
  toolchain(t);
  const text = [
    'owner\terror: `f`', 'source\t/input/app/src/lib.rt:5:1', 'given\tfirst : A',
    'goal\t7\tsite\tx', 'goal\t0\tderived\ty', 'hint\tonly derived',
    'owner\terror: `f`', 'goal\t23\tbare\tz',
    'owner\terror: `f`', 'source\t/input/app/src/other.rt:5:1', 'goal\t0\tforeign\tx',
  ].join('\n');
  const all = readGoals(text, 'f', file);
  assert.deepEqual(all.map((g) => [g.line, g.name, g.hints, g.given]), [
    [7, 'site', [], ['first : A']], [0, 'derived', ['only derived'], ['first : A']], [0, 'bare', [], []],
  ]);
  let calls = 0;
  const service = new ProofGoals(async () => { calls++; return { all } });
  const query = (line: number | string, cached = false) =>
    service.query('/project', sources(), file, 'f', false, line, undefined, cached);
  assert.equal((await query('derived', true)).goals.length, 0);
  assert.equal(calls, 0);
  const r = await query(7);
  assert.deepEqual(r.lines, [7]);
  assert.equal(r.unlocated, 2);
  assert.equal(r.timeline?.find((g) => g.name === 'bare')?.missingSource, true);
  assert.equal(r.goals.length, 3);
  assert.equal((await query('derived', true)).goals[0].name, 'derived');
  assert.equal((await query('bare', true)).goals.length, 0);
  assert.equal(calls, 1);
});

test('detached snapshots disclose scope and configured BUILD roots constrain open buffers', async (t) => {
  toolchain(t);
  const root = process.env.PROOFLINE_TOOLCHAIN!;
  const files = [scan(TextDocument.create('file://' + root + '/' + file, 'rattle', 1, ''))];
  let calls = 0;
  const service = new ProofGoals(async () => { calls++; return { all: [] }; });
  const verify = () => service.verify(root, files, file);
  assert.match((await verify()).status, /detached/);
  fs.writeFileSync(path.join(root, 'BUILD'), 'rattle_binary(name = "example")');
  process.env.PROOFLINE_WORKSPACE = root;
  assert.equal((await verify()).verified, false);
  assert.equal(calls, 1);
  fs.writeFileSync(path.join(root, 'BUILD'), 'rattle_library(name = "example")');
  assert.equal((await verify()).detached, false);
  assert.equal(calls, 2);
});

test('closure contracts and manual Entry obligations do not inherit the previous goal context', () => {
  const text = [
    'owner\terror: `f`', 'source\t/input/app/src/lib.rt:3:1', 'given\told : Type',
    'scope', 'given\tinv : Type', 'goal\t4\tbound\tx < 256', 'fact\tx : ℕ',
    'hand\t0\tf-step\t(e : Entry f-subject) → f-step-goal e',
  ].join('\n');
  const [normal, hand] = readGoals(text, 'f', file);
  assert.deepEqual(normal.given, ['inv : Type']);
  assert.deepEqual(hand, {
    line: 0, name: 'f-step', claim: '(e : Entry f-subject) → f-step-goal e',
    given: [], facts: [], hints: ['by hand f-step'],
  });
});

test('checking a candidate leaves the original trial snapshot and diagnostics reusable', async (t) => {
  toolchain(t);
  const proof = 'proofs/Lib.antt';
  const files = [...sources(), scan(TextDocument.create('file:///project/' + proof, 'antt', 1, '?hole'))];
  const calls: string[] = [];
  const service = new ProofGoals(async (_, data, args) => {
    calls.push(args[2] + ':' + data.get('app/' + proof));
    return { all: [] };
  });
  const query = () => service.query('/project', files, file, 'f', true, 1);
  assert.equal((await query()).reused, false);
  const attempt = () => service.verify('/project', files, proof, { file: proof, text: 'refl' });
  assert.ok((await attempt()).verified);
  assert.ok((await attempt()).verified);
  assert.equal((await query()).reused, true);
  assert.equal(files[1].doc.getText(), '?hole');
  assert.equal((await service.verify('/project', files, file, { file, text: '' })).verified, false);
  assert.deepEqual(calls, ['remaining:?hole', 'verify:refl', 'verify:refl']);
});
