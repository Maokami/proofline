// Run explicitly against the pinned upstream checkout. No files in it are modified.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { scan } from '../language';
import { ProofGoals } from '../goals';
import { TrialSession } from '../trialSession';

async function benchmark(workspace: string) {
  const upstream = process.env.RATTLE_ROOT;
  assert(upstream && process.env.PROOFLINE_TOOLCHAIN, 'Set RATTLE_ROOT and PROOFLINE_TOOLCHAIN');
  process.env.PROOFLINE_WORKSPACE = workspace;
  const programs = 'rattle/tests/programs';
  const base = path.join(workspace, 'tests/programs');
  function copy(from: string, to: string) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) {
      const input = path.join(from, name);
      const output = path.join(to, name);
      if (fs.statSync(input).isDirectory()) copy(input, output);
      else fs.copyFileSync(input, output);
    }
  }
  for (const example of ['vec', 'separate'])
    copy(path.join(upstream, programs, example), path.join(base, example));

  const service = new ProofGoals();
  let state = '';
  const prepare = TrialSession.prototype.prepare;
  TrialSession.prototype.prepare = function (tool, data, args, dir) {
    const collect = prepare.call(this, tool, data, args, dir);
    state = fs.existsSync(path.join(dir, 'artifacts')) ? 'hit' : collect ? 'miss' : 'fresh';
    return collect;
  };

  async function check(example: string, expected: string) {
    const root = path.join(base, example);
    const files = fs.readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.(rt|antt)$/.test(name))
      .map((name) => {
        const file = path.join(root, name);
        return scan(TextDocument.create(URI.file(file).toString(),
          name.endsWith('.rt') ? 'rattle' : 'antt', 1, fs.readFileSync(file, 'utf8')));
      });
    state = '';
    const start = performance.now();
    const result = expected === 'fresh'
      ? await service.verify(root, files, 'src/main.rt')
      : await service.query(root, files, 'src/main.rt', 'impl-Node-sum', false, 47);
    console.log(example, state, Math.round(performance.now() - start), 'ms', result.status);
    assert.equal(state, expected);
    if ('verified' in result) assert(result.verified, result.status);
    else {
      assert.equal(result.goals.length, 4);
      return result.goals;
    }
  }
  const cold = await check('vec/app', 'miss');
  fs.appendFileSync(path.join(base, 'vec/app/src/main.rt'), '\n// Active source edit\n');
  assert.deepEqual(await check('vec/app', 'hit'), cold);
  fs.appendFileSync(path.join(base, 'vec/vec/src/lib.rt'), '\n// Dependency source edit\n');
  assert.deepEqual(await check('vec/app', 'miss'), cold);
  await check('vec/app', 'fresh');
  await check('separate/c', 'fresh');
}

const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'proofline-benchmark-'));
benchmark(workspace).finally(() => fs.rmSync(workspace, { recursive: true, force: true }));
