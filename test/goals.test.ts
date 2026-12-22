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
    if (workspace !== undefined) process.env.PROOFLINE_WORKSPACE = workspace;
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('reuse one trial across lines, share pending requests and evict least recent function', async (t) => {
  toolchain(t);
  const calls: string[] = [];
  const service = new ProofGoals(async (_, __, args) => {
    calls.push(args[1] + '/' + args[2]);
    return [12, 4, 12].map((line) => ({
      line,
      name: 'x',
      claim: 'y',
      hints: [],
      given: [],
      facts: [],
    }));
  });
  const query = (prefix: string, line = 1, remaining = false) =>
    service.query('/project', sources(), file, prefix, remaining, line);
  const [empty, goals] = await Promise.all([query('a'), query('a', 12)]);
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
    return [];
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
    return [];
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
    return [];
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
