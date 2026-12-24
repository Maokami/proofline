// Run only in this standalone process. Observe the production adapter without changing its I/O.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { ProofGoals } from '../goals';
import { scan } from '../language';

const pin = '3237c1496bb7566637d2bacf51c67d8c984d4e56';
const fixtures = [
  ['vec/app', 'impl-Node-sum', 'vec/vec', 'Nodes.antt', 'overflow_add-total'],
  ['separate/c', 'main', 'separate/a', 'Lib.antt', 'overflow_add-result'],
];
const references = new Map<string, string>();
const timings = new Map<string, number[]>();
let adapter: { state: string; stdout: Buffer[]; stderr: Buffer[]; child: childProcess.ChildProcess } | undefined;
childProcess.execFile = new Proxy(childProcess.execFile, {
  apply(target, receiver, args) {
    const child = Reflect.apply(target, receiver, args) as childProcess.ChildProcess;
    if (path.basename(args[0]) === 'run-proof-trial.sh') {
      assert(!adapter);
      const state = fs.existsSync(path.join(args[1][1], 'artifacts')) ? 'reuse'
        : args[2].env.PROOFLINE_EXPORT === '1' ? 'build' : 'fresh';
      const stdout: Buffer[] = [], stderr: Buffer[] = [];
      child.stdout!.on('data', bytes => stdout.push(Buffer.from(bytes)));
      child.stderr!.on('data', bytes => stderr.push(Buffer.from(bytes)));
      adapter = { state, stdout, stderr, child };
    }
    return child;
  },
});

function sample(label: string, start: number, state: string, compare?: string) {
  const ms = +(performance.now() - start).toFixed(2);
  assert.equal(adapter?.state ?? 'cached', state, label);
  const values = timings.get(label) ?? [];
  values.push(ms);
  timings.set(label, values);
  let evidence;
  if (adapter && compare) {
    const { child, stdout, stderr } = adapter;
    assert.equal(child.exitCode, state === 'fresh' ? 0 : 1);
    const raw = Buffer.concat(stderr);
    assert(raw.length < 262144, 'possibly truncated compiler log');
    const out = Buffer.concat(stdout).toString().replace(/^(?:artifact\t[^\n]*\n)+/, '');
    const full = JSON.stringify([child.exitCode, out, raw.toString('base64')]);
    const hash = createHash('sha256').update(full).digest('hex');
    evidence = { code: child.exitCode, stdout: Buffer.byteLength(out), stderr: raw.length, hash };
    if (!references.has(compare)) references.set(compare, full);
    assert.equal(full === references.get(compare), true, label + ' diagnostics changed: ' + hash);
  }
  console.log(JSON.stringify({ label, state, ms, evidence }));
  adapter = undefined;
}

async function run(workspace: string, fixture: string[]) {
  const [name, prefix, dependency, proof, field] = fixture;
  const root = path.join(workspace, 'tests/programs', name);
  const lib = path.join(workspace, 'tests/programs', dependency, 'src/lib.rt');
  const main = path.join(root, 'src/main.rt');
  const answer = path.join(root, 'proofs', proof);
  const original = fs.readFileSync(answer, 'utf8');
  const hole = original.replace(new RegExp('(' + field + ' = λ known\\.)[^;]+;'), '$1 ?target;');
  assert.notEqual(original, hole);
  const service = new ProofGoals();
  function sources() {
    return fs.readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter(p => /\.(rt|antt)$/.test(p)).map(p => {
        const file = path.join(root, p);
        return scan(TextDocument.create(URI.file(file).toString(),
          p.endsWith('.rt') ? 'rattle' : 'antt', 1, fs.readFileSync(file, 'utf8')));
      });
  }
  let files = sources();
  const query = (remaining = false, line = 47) =>
    service.query(root, files, 'src/main.rt', prefix, remaining, line);
  async function check(label: string, state: string, remaining = false) {
    files = sources();
    const start = performance.now();
    const result = await query(remaining);
    assert.equal(result.reused, state === 'cached', result.status);
    assert.equal(result.detached, false);
    if (remaining) assert(result.issues?.some(issue =>
      issue.file === 'proofs/' + proof && issue.diagnostic.code === 'hole'), result.status);
    else assert(result.goals.length, result.status);
    sample(name + '/' + label, start, state, name + (remaining ? '/hole' : '/generated'));
    return result;
  }
  const baseline = await check('cold', 'build');
  for (let i = 0; i < 10; ++i) {
    const start = performance.now();
    const result = await query(false, 46 + i % 2);
    assert(result.reused);
    assert.deepEqual(result.timeline, baseline.timeline);
    sample(name + '/navigate', start, 'cached');
  }
  fs.appendFileSync(main, '\n// Active edit\n');
  await check('source', 'reuse');
  fs.writeFileSync(answer, hole);
  await check('answer-context', 'cached');
  await check('answer', 'reuse', true);
  const dep = fs.readFileSync(lib, 'utf8');
  fs.appendFileSync(lib, '\n// Dependency edit\n');
  await check('dependency', 'build');
  fs.writeFileSync(lib, dep);
  await check('answer-control', 'build', true);
  fs.writeFileSync(answer, original);
  files = sources();
  const start = performance.now();
  const verified = await service.verify(root, files, 'src/main.rt');
  assert(verified.verified, verified.status);
  sample(name + '/verify', start, 'fresh', name + '/verify');
  fs.appendFileSync(main, '\n// Superseded edit\n');
  files = sources();
  const pending = query();
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert(adapter && adapter.child.exitCode === null);
  const abort = performance.now();
  service.invalidate();
  assert.match((await pending).status, /superseded/);
  sample(name + '/cancel', abort, 'reuse');
}

async function main() {
  function copy(from: string, to: string) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) {
      const input = path.join(from, name);
      const output = path.join(to, name);
      if (fs.statSync(input).isDirectory()) copy(input, output);
      else fs.copyFileSync(input, output);
    }
  }

  const { RATTLE_ROOT, PROOFLINE_TOOLCHAIN } = process.env;
  assert(RATTLE_ROOT && PROOFLINE_TOOLCHAIN);
  assert.equal(fs.readFileSync(path.join(PROOFLINE_TOOLCHAIN, 'UPSTREAM_COMMIT'), 'utf8').trim(), pin);
  const archive = childProcess.execFileSync('git', [
    '-C', RATTLE_ROOT, 'archive', pin, 'rattle/tests/programs/vec', 'rattle/tests/programs/separate',
    'rattle/third_party/nomicon/tests/programs/vec/vec/src/lib.rt',
  ]);
  const rounds = Number(process.argv[2] ?? 3);
  assert(Number.isSafeInteger(rounds) && rounds > 0);
  for (let i = 0; i < rounds; ++i) {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'proofline-check-'));
    try {
      childProcess.execFileSync('tar', ['-xf', '-', '-C', workspace], { input: archive });
      process.env.PROOFLINE_WORKSPACE = workspace;
      for (const fixture of fixtures) {
        const dir = 'tests/programs/' + fixture[0].split('/')[0];
        copy(path.join(workspace, 'rattle', dir), path.join(workspace, dir));
        await run(workspace, fixture);
      }
    } finally {
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  }
  for (const [label, values] of timings) {
    values.sort((a, b) => a - b);
    const n = values.length;
    const median = (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2;
    console.log(JSON.stringify({ label, n, median, max: values[n - 1] }));
  }
}

void main();
