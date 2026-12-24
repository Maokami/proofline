// Offline comparison only. Nothing in the language server imports this harness.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { index } from '../navigation';
import { proofSearch, termDefinitions } from '../proofSearch';

const pin = '3237c1496bb7566637d2bacf51c67d8c984d4e56';
const reference = '01e3830c52094092c6f1fa0f4815a4cfb3581b1a9713cb1b4263164bfb56ae9e';
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const source = readFileSync('research/search/Lib.antt', 'utf8');
const hole = '?candidate';
const goal = 'Box on on';
assert.equal(source.split(hole).length, 2);
const queries = ['conclusion: Box on on', 'conclusion: Box ?x ?x', 'conclusion: Box _ _'];
const scopes = {
  original: source,
  opened: source.replace('target : Pair', 'target : Pair\nunfolding sealed'),
  shadowed: source.replace('target : Pair\ntarget =', 'target : Bit → Pair\ntarget direct ='),
  neighbor: source.replace('neighbor = on', 'neighbor = direct'),
};
const cases = [
  ['original', 'direct', 'accepted'],
  ['original', 'converted', 'accepted'],
  ['original', 'opaque', 'TypeMismatch'],
  ['opened', 'opaque', 'accepted'],
  ['original', 'implicit on', 'accepted'],
  ['original', 'implicit {x = off} on', 'TypeMismatch'],
  ['original', 'different', 'TypeMismatch'],
  ['original', 'Left.shared', 'accepted'],
  ['original', 'Right.shared', 'TypeMismatch'],
  ['original', 'shared', 'Scope'],
  ['original', 'Left.hidden', 'Scope'],
  ['shadowed', 'direct', 'TypeMismatch'],
  ['neighbor', 'direct', 'neighbor'],
] as const;

function structural(text: string) {
  const doc = TextDocument.create('file:///corpus/src/Lib.antt', 'antt', 1, text);
  const graph = index([scan(doc)]);
  const row = (item: ReturnType<typeof proofSearch>[number]) => ({
    line: item.range.start.line + 1, name: item.label, detail: item.detail,
  });
  const hits = queries.map(query => proofSearch(graph, goal, query).map(row));
  const names = hits.map(items => items.map(it => it.name).sort());
  assert.deepEqual(names[0], ['direct', 'hidden', 'selected', 'shared']);
  assert.deepEqual(names[1], [...names[0], 'implicit'].sort());
  assert.deepEqual(names[2], [...names[1], 'converted', 'different', 'opaque'].sort());
  const homonyms = termDefinitions(graph, 'Right.shared').map(row);
  assert.equal(homonyms.length, 2);
  assert.equal(hits[0].find(h => h.name === 'shared')?.line, homonyms[0].line);
  return { source: sha(text), target: text.slice(text.indexOf('target :')), hits, homonyms };
}

type Site = { span: { bytes: [number, number]; file: string }; kind: string };
type Declaration = {
  name: string; status: string; kernel_checked: boolean; depends_on: string[];
  errors: Site[]; notes: Site[];
  goals: (Site & { goal: { glued: string }; context: unknown[]; probe: unknown })[];
};

function check(binary: string, cwd: string, text: string) {
  writeFileSync(join(cwd, 'Lib.antt'), text);
  const run = spawnSync(binary, ['report', '--no-cache', 'Lib.antt'], {
    cwd, encoding: 'utf8', timeout: 30000, maxBuffer: 2 ** 20,
  });
  if (run.error) throw run.error;
  assert.ok(run.status === 0 || run.status === 1, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.module, 'corpus');
  assert.equal(report.origin, 'elaborated this run');
  assert.equal(report.reused_declarations, 0);
  assert.equal(report.trust.clean, true);
  assert.deepEqual(report.caught, []);
  assert.equal(report.stopped, null);
  assert.equal(report.verdict, run.status === 0 ? 'accepted' : 'rejected:user');
  const declarations: Declaration[] = report.declarations;
  const target = declarations.at(-1)!;
  assert.equal(target.name, 'target');
  assert.ok(declarations.slice(0, -1).every(d => d.status === 'admitted'));
  return { target, verdict: report.verdict as string };
}

function at(text: string, site: Site, expected: string, neighbor = false) {
  const prefix = neighbor ? 'neighbor = ' : 'selected = ';
  const offset = text.indexOf(prefix + expected);
  assert.ok(offset >= 0, 'Missing fixture expression');
  const start = Buffer.byteLength(text.slice(0, offset + prefix.length));
  assert.equal(site.span.file, 'Lib.antt');
  assert.deepEqual(site.span.bytes, [start, start + Buffer.byteLength(expected)]);
}

function observe(binary: string, cwd: string) {
  const baselines = Object.entries(scopes).map(([scope, text]) => {
    const { target } = check(binary, cwd, text);
    assert.equal(target.goals.length, 1);
    const current = target.goals[0];
    at(text, current, hole);
    assert.equal(current.goal.glued, goal);
    assert.equal(current.probe, null);
    assert.equal(current.context.length, scope === 'shadowed' ? 1 : 0);
    if (scope === 'shadowed')
      assert.deepEqual(current.context[0], { name: 'direct', kind: 'term', type: { glued: 'Bit' },
        value: null, note: null, in_scope: true });
    assert.equal(target.errors.length, scope === 'neighbor' ? 1 : 0);
    if (scope === 'neighbor') at(text, target.errors[0], 'direct', true);
    return { scope, context: current.context, expected: current.goal.glued };
  });
  const trials = cases.map(([scope, candidate, expected]) => {
    const text = scopes[scope].replace(hole, candidate);
    const { target, verdict } = check(binary, cwd, text);
    assert.deepEqual(target.goals, []);
    if (expected === 'accepted') {
      assert.equal(verdict, 'accepted');
      assert.equal(target.status, 'admitted');
      assert.equal(target.kernel_checked, true);
      assert.ok(target.depends_on.includes('corpus.' + candidate.split(' ')[0]));
    } else {
      assert.equal(verdict, 'rejected:user');
      assert.equal(target.status, 'rejected');
      assert.equal(target.errors.length, 1);
      const other = expected === 'neighbor';
      assert.equal(target.errors[0].kind, other ? 'TypeMismatch' : expected);
      at(text, target.errors[0], candidate, other);
    }
    return {
      scope, candidate, source: sha(text), verdict, reads: target.depends_on,
      diagnostics: target.errors.map(({ kind, span }) => ({
        kind, span, field: scope === 'neighbor' ? 'neighbor' : 'selected',
      })),
    };
  });
  const controls = ['direct', 'different'].map(candidate => {
    const probe = '{! ' + candidate + ' !}';
    const text = scopes.neighbor.replace(hole, probe);
    const { target } = check(binary, cwd, text);
    assert.equal(target.errors.length, 1);
    at(text, target.errors[0], 'direct', true);
    assert.equal(target.goals.length, 1);
    at(text, target.goals[0], probe);
    assert.equal(target.goals[0].probe, null);
    const note = target.notes.find(n => n.kind === 'probe-not-judged')!;
    at(text, note, probe);
    return { candidate, source: sha(text), note: note.kind };
  });
  return { baselines, trials, controls };
}

function main() {
  const catalog = Object.fromEntries(Object.entries(scopes).map(([k, v]) => [k, structural(v)]));
  const common = { corpus: 'candidate-search-v1', queries, catalog };
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--source-only')
    return { ...common, candidates: cases.map(([scope, candidate]) => ({ scope, candidate })), checker: null };
  assert.deepEqual(args, []);
  const { RATTLE_ROOT, ANTT_BIN, ANTT_SHA256 = reference } = process.env;
  assert.ok(RATTLE_ROOT && ANTT_BIN, 'Set RATTLE_ROOT and ANTT_BIN or pass --source-only');
  assert.equal(execFileSync('git', ['-C', RATTLE_ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), pin);
  const binary = resolve(ANTT_BIN);
  assert.equal(sha(readFileSync(binary)), ANTT_SHA256, 'Unexpected AnTT executable');
  const dir = mkdtempSync(join(tmpdir(), 'sidefang-search-'));
  try {
    writeFileSync(join(dir, 'antt-project.json'), JSON.stringify({ name: 'corpus', src: '.' }));
    const result = observe(binary, dir);
    assert.equal(sha(readFileSync(binary)), ANTT_SHA256);
    return { ...common, checker: { pin, binary: ANTT_SHA256, ...result } };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(JSON.stringify(main(), null, 2));
