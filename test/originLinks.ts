// Compare private compiler captures to the same 19 labels as the release driver.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { statementRange } from '../compilerOrigin';
import { corpus, pinned } from './operationCorpus';
import { expected } from './operationLinks';

const work = process.env.ORIGIN_BUILD!;
assert(work && path.isAbsolute(work), 'set ORIGIN_BUILD to the private build');
const samples = corpus.map(fixture => fixture.program.split('/')[0] + '-generated');
samples.push('vec-remaining', 'block-generated', 'inferred-generated', 'first-generated', 'second-generated');
execFileSync('python3', ['-B', 'research/report/replay.py', ...samples], { stdio: ['ignore', 'ignore', 'inherit'] });
const rows = [];
let build: string | undefined;
function capture(name: string) {
  const data = JSON.parse(fs.readFileSync(path.join(work, 'samples', name + '.json'), 'utf8'));
  build ??= data.inputs.producer;
  assert.equal(data.inputs.producer, build);
  return data;
}

const generated = capture('vec-generated');
const remaining = capture('vec-remaining');
assert.equal(generated.snapshot, remaining.snapshot);
assert.equal(generated.goals.length, 9);
assert.equal(remaining.goals.length, generated.goals.length);
for (const [index, goal] of generated.goals.entries()) {
  assert.equal(goal.route, 'tactic');
  assert.deepEqual(remaining.goals[index], { ...goal, route: 'whole' });
}

const macro = capture('macros-generated');
const expanded = macro.goals.filter((g: { name: string }) => g.name.startsWith('let_double!'));
assert.equal(expanded.length, 2);
assert.notEqual(expanded[0].point, expanded[1].point);
assert.notDeepEqual(expanded[0].site.raw, expanded[1].site.raw);
assert.deepEqual(expanded[0].site.placed, expanded[1].site.placed);

const first = capture('first-generated'), second = capture('second-generated');
assert.equal(first.snapshot, second.snapshot);
assert.equal(first.stderr, second.stderr);
const [a, b] = [first, second].map(c => {
  assert.equal(c.goals.length, 1);
  assert.equal(c.companions.length, 1);
  const [request] = c.companions;
  assert.equal(request.kind, 'shared');
  assert.equal(request.owner, c.owner);
  assert.equal(request.item, c.goals[0].item);
  assert.equal(request.parts[0].length, 2);
  return request;
});
assert.equal(first.goals[0].point, second.goals[0].point);
assert.equal(first.goals[0].route, second.goals[0].route);
assert.notEqual(a.item, b.item);
assert.notDeepEqual(first.goals[0].site.placed, second.goals[0].site.placed);
assert.deepEqual({ ...a, item: b.item, owner: b.owner }, b);

const hand = capture('block-generated'), inferred = capture('inferred-generated');
assert.equal(hand.goals.length, 6);
assert.equal(hand.companions[0].kind, 'manual');
assert.equal(hand.companions[0].name, 'first_zero-read');
assert.equal(inferred.goals.length, 2);
assert.equal(inferred.companions[0].kind, 'inferred');
assert.deepEqual(inferred.companions[0].pre, ['overflow_add-result']);
for (const entry of [a, b, ...hand.companions, ...inferred.companions]) {
  for (const key of ['point', 'site', 'context', 'root']) assert.equal(entry[key], null);
}

for (const fixture of corpus) {
  const name = fixture.program.split('/')[0] + '-generated';
  const data = capture(name);
  assert.equal(data.pin, pinned);
  assert.equal(data.owner, fixture.owner);
  assert.equal(data.args[2], 'generated');
  assert.equal(data.schema, 'sidefang.origins.v2');
  assert.equal(data.scope, 'selected');
  assert.equal(data.coverage, 'observed');
  const root = fixture.program === 'probe' ? path.resolve('test/corpus/operation-links-v1')
    : path.join(work, 'upstream/rattle/tests/programs', fixture.program);
  const file = path.join(root, fixture.file);
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(createHash('sha256').update(text).digest('hex'), fixture.hash);
  const doc = TextDocument.create(URI.file(file).toString(), 'rattle', 1, text);
  for (const site of fixture.sites) {
    const truth = expected(doc, site);
    const goal = data.goals.find((g: { name: string }) => g.name === site.name);
    const placed = goal?.site?.placed;
    const range = placed && data.files[placed[0]] === '/input/app/' + fixture.file
      ? statementRange(text, placed[1], placed[2]) : undefined;
    let score = 'unlocated';
    if (range) {
      const start = doc.offsetAt(range.start), end = doc.offsetAt(range.end);
      const first = doc.offsetAt(truth.start), last = doc.offsetAt(truth.end);
      if (truth.generated && start <= first && last <= end) score = 'invocation';
      else if (start === first && end === last) score = 'exact';
      else if (start <= first && last <= end) score = 'enclosing';
      else if (first <= start && end <= last) score = 'subspan';
      else score = 'other';
    }
    rows.push({ program: fixture.program, goal: site.name, point: goal?.point, score, range,
      expected: { start: truth.start, end: truth.end }, route: goal?.route });
  }
}
const counts: Record<string, number> = {};
for (const { score } of rows) counts[score] = (counts[score] ?? 0) + 1;
console.log(JSON.stringify({ corpus: 'operation-links-v1', pinned, build, counts, rows }, null, 2));
assert.equal(rows.length, 19);
assert.equal(counts.exact, 12, 'recheck expression-level matches against the same pin');
assert.equal(counts.enclosing, 4);
assert.equal(counts.invocation, 3);
assert.equal(counts.other ?? 0, 0, 'inspect unmatched compiler spans before using them');
