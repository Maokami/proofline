// Explicit benchmark only. The forked process runs the production LSP over stdio.
// A separate IPC channel observes the adapter's exact bytes, invisible to LSP.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createMessageConnection, StreamMessageReader, StreamMessageWriter, type PublishDiagnosticsParams,
} from 'vscode-languageserver/node';
import { URI } from 'vscode-uri';
import { toolchainIdentity } from '../trialSession';

const pin = '3237c1496bb7566637d2bacf51c67d8c984d4e56';
const examples = [
  ['vec/app', 'Nodes.antt', 'overflow_add-total', 'with_this_child', 'vec'],
  ['separate/c', 'Lib.antt', 'overflow_add-result', 'halves_are_smaller', 'a'],
];
type Observation = { warm: boolean; log: string; proof: string; snapshot?: string; rss: number };
const digest = (s: string) => createHash('sha256').update(s).digest('hex');

function snapshotHash(dir: string) {
  const hash = createHash('sha256');
  for (const name of fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()) {
    const file = path.join(dir, name);
    if (!name.startsWith('artifacts/') && fs.statSync(file).isFile())
      hash.update(JSON.stringify([name, digest(fs.readFileSync(file, 'utf8'))]));
  }
  return hash.digest('hex');
}

function observe() {
  childProcess.execFile = new Proxy(childProcess.execFile, {
    apply(target, receiver, args) {
      const child = Reflect.apply(target, receiver, args) as childProcess.ChildProcess;
      if (path.basename(args[0]) !== 'run-proof-trial.sh') return child;
      const [, dir, , , mode] = args[1];
      assert.equal(mode, 'remaining');
      const warm = fs.existsSync(path.join(dir, 'artifacts'));
      const input = fs.readFileSync(path.join(dir, 'app/proofs', process.argv[3]), 'utf8');
      if (input.includes('?superseded')) {
        child.once('spawn', () => process.send!('running'));
        return child;
      }
      const proof = digest(input);
      const snapshot = process.argv[4] === 'changes' ? snapshotHash(dir) : undefined;
      const out: Buffer[] = [], err: Buffer[] = [];
      child.stdout!.on('data', bytes => out.push(Buffer.from(bytes)));
      child.stderr!.on('data', bytes => err.push(Buffer.from(bytes)));
      child.on('close', code => {
        const stdout = Buffer.concat(out).toString().replace(/^(?:artifact\t[^\n]*\n)+/, '');
        const stderr = Buffer.concat(err);
        assert.equal(code, 1);
        assert(stderr.length < 262144 && stderr.toString().endsWith('\n\nfound 1 error\n'));
        const log = JSON.stringify([code, stdout, stderr.toString('base64')]);
        process.send!({ warm, proof, snapshot, log, rss: process.resourceUsage().maxRSS });
      });
      return child;
    },
  });
  require('../server');
}

const replacements = new Map([
  ['compiler', 'bin/rattle'],
  ['logic', 'toolchain/root/bazel-out/k8-fastbuild/bin/bazel/logic.hashes'],
]);

function reinstall(copy: string, relative: string) {
  const target = path.join(copy, relative);
  assert.equal(fs.realpathSync(target), target);
  const before = toolchainIdentity(copy);
  fs.copyFileSync(target, target + '.next', fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL);
  fs.renameSync(target + '.next', target);
  assert.notEqual(before, toolchainIdentity(copy));
}

async function measure(workspace: string, fixture: string[], n: number, copy?: string) {
  const [project, file, field, helper, dep] = fixture;
  const root = path.join(workspace, 'tests/programs', project);
  const proof = path.join(root, 'proofs', file);
  const uri = URI.file(proof).toString();
  const original = fs.readFileSync(proof, 'utf8');
  const controls = new Map<string, string>();
  const snapshots = new Map<string, string>();
  const ms: number[] = [];
  let peak = 0;
  const dependency = path.resolve(root, '..', dep, 'src/lib.rt');
  const library = fs.readFileSync(dependency, 'utf8');
  // Each row starts a new server. Its first element provides a cold control.
  const runs = n
    ? [['short'], Array.from({ length: n + 1 }, (_, i) => i % 2 ? 'short' : 'a_longer_hole')]
    : [['earlier'], ['dependency'], ['short', 'earlier', 'dependency', ...replacements.keys()]];
  for (const run of runs) {
    const server = childProcess.fork(__filename, ['--server', file, n ? 'timing' : 'changes'], {
      silent: true, env: { ...process.env, PROOFLINE_WORKSPACE: workspace, PROOFLINE_DRIVER: '',
        PROOFLINE_TOOLCHAIN: copy ?? process.env.PROOFLINE_TOOLCHAIN },
    });
    const watchdog = setTimeout(() => server.kill(), (run.length + 1) * 135000);
    server.stderr!.pipe(process.stderr);
    const rpc = createMessageConnection(new StreamMessageReader(server.stdout!), new StreamMessageWriter(server.stdin!));
    let published: PublishDiagnosticsParams | undefined;
    let elapsed = 0, start = 0, version = 1;
    const versions: (number | undefined)[] = [];
    rpc.onNotification('textDocument/publishDiagnostics', (params: PublishDiagnosticsParams) => {
      if (params.uri === uri && params.diagnostics.some(d => d.code === 'hole')) {
        elapsed = performance.now() - start;
        published = params;
        versions.push(params.version);
      }
    });
    rpc.listen();
    try {
      await rpc.sendRequest('initialize', { processId: process.pid, rootUri: URI.file(root).toString(), capabilities: {} });
      await rpc.sendNotification('initialized', {});
      await rpc.sendNotification('textDocument/didOpen', { textDocument: { uri, languageId: 'antt', version: 1, text: original } });
      let previous = -1;
      for (const [i, edit] of run.entries()) {
        const replacement = replacements.get(edit);
        const changed = edit === 'dependency' || !!replacement;
        if (replacement) {
          assert(copy);
          reinstall(copy, replacement);
        } else if (!n) fs.writeFileSync(dependency, changed ? library + '\npub fn extra() {}\n' : library);
        const hole = edit === 'earlier' || changed ? '?short' : '?' + edit;
        const source = edit === 'earlier'
          ? original.replaceAll(helper, helper + '_edited').replace(helper + '_edited', '\n' + helper + '_edited')
          : original;
        if (edit === 'earlier') assert.notEqual(source, original);
        const text = source.replace(new RegExp('(' + field + ' = λ known\\.)[^;]+;'), '$1 ' + hole + ';');
        const at = text.indexOf(hole);
        assert(at >= 0);
        const before = text.slice(0, at).split('\n');
        const position = { line: before.length - 1, character: before.at(-1)!.length };
        const change = (value: string) => rpc.sendNotification('textDocument/didChange', {
          textDocument: { uri, version: ++version }, contentChanges: [{ text: value }],
        });
        if (!n && i === 1) {
          const running = once(server, 'message', { signal: AbortSignal.timeout(30000) });
          await change(text.replace(hole, '?superseded'));
          const old = rpc.sendRequest<{status: string}>('proofline/goals', {
            textDocument: { uri }, position, remaining: true,
          });
          assert.equal((await running)[0], 'running');
          await change(text);
          assert.match((await old).status, /Sources changed/);
          assert.deepEqual(versions, [2]);
        }
        const captured = once(server, 'message', { signal: AbortSignal.timeout(135000) });
        published = undefined;
        start = performance.now();
        if (!replacement && (n || i !== 1)) await change(text);
        const reply = await rpc.sendRequest<{status: string; revision: number; reused?: boolean; issues?: unknown[]}>(
          'proofline/goals', { textDocument: { uri }, position, remaining: true });
        assert.equal(reply.reused, false, reply.status);
        assert(reply.revision > previous, 'stale trial revision after ' + edit);
        previous = reply.revision;
        const current = published as PublishDiagnosticsParams | undefined;
        assert(current && current.version === version, reply.status);
        const [sample] = await captured as [Observation];
        if (!n) {
          assert(sample.snapshot);
          if (!i) snapshots.set(edit, sample.snapshot);
        }
        assert.equal(sample.warm, i > 0 && !changed);
        assert.equal(sample.proof, digest(text));
        const diagnostics = current.diagnostics;
        assert.equal(diagnostics.length, 1);
        assert.deepEqual(diagnostics[0].range, { start: position, end: { ...position, character: position.character + hole.length } });
        const complete = JSON.stringify([uri, sample.snapshot, sample.proof, sample.log, diagnostics, reply.issues]);
        if (!i) controls.set(edit, complete);
        else {
          assert.equal(complete, controls.get(replacement ? 'dependency' : edit));
          ms.push(elapsed);
        }
        peak = Math.max(peak, sample.rss);
        console.log(JSON.stringify({
          project, version, revision: reply.revision, edit, hole,
          snapshot: sample.snapshot, warm: sample.warm, ms: +elapsed.toFixed(2),
          maxRSSKiB: sample.rss, source: sample.proof, adapter: digest(sample.log),
        }));
      }
      await rpc.sendRequest('shutdown');
      const exit = once(server, 'exit');
      await rpc.sendNotification('exit');
      assert.equal((await exit)[0], 0);
    } finally {
      clearTimeout(watchdog);
      rpc.dispose();
      if (server.exitCode === null) server.kill();
    }
  }
  if (!n) {
    assert.notEqual(snapshots.get('short'), snapshots.get('dependency'));
    return;
  }
  ms.sort((a, b) => a - b);
  const median = (ms[Math.floor((n - 1) / 2)] + ms[Math.floor(n / 2)]) / 2;
  console.log(JSON.stringify({project, n, median, p95: ms[Math.ceil(0.95 * n) - 1], max: ms[n - 1], maxRSSKiB: peak}));
}

async function main() {
  const { RATTLE_ROOT, PROOFLINE_TOOLCHAIN } = process.env;
  assert(RATTLE_ROOT && PROOFLINE_TOOLCHAIN);
  assert.equal(fs.readFileSync(path.join(PROOFLINE_TOOLCHAIN, 'UPSTREAM_COMMIT'), 'utf8').trim(), pin);
  const changes = process.argv[2] === '--changes';
  const n = changes ? 0 : Number(process.argv[2] ?? 30);
  assert(changes || (Number.isSafeInteger(n) && n > 0 && n <= 100));
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'proofline-edits-')));
  try {
    const copy = changes ? path.join(dir, 'toolchain') : undefined;
    if (copy) fs.cpSync(fs.realpathSync(PROOFLINE_TOOLCHAIN), copy, {
      recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE,
    });
    const archive = childProcess.execFileSync('git', [
      '-C', RATTLE_ROOT, 'archive', pin, 'rattle/tests/programs/vec', 'rattle/tests/programs/separate',
      'rattle/third_party/nomicon/tests/programs/vec/vec/src/lib.rt',
    ]);
    childProcess.execFileSync('tar', ['-xf', '-', '-C', dir], { input: archive });
    const workspace = path.join(dir, 'rattle');
    const link = path.join(workspace, 'tests/programs/vec/vec/src/lib.rt');
    const source = fs.readFileSync(link);
    fs.unlinkSync(link);
    fs.writeFileSync(link, source);
    for (const fixture of examples) await measure(workspace, fixture, n, copy);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}
if (process.argv[2] === '--server') observe();
else void main();
