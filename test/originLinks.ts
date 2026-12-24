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
execFileSync('python3', ['-B', 'research/report/replay.py', ...samples], { stdio: ['ignore', 'ignore', 'inherit'] });
const rows = [];
let build: string | undefined;
for (const fixture of corpus) {
  const name = fixture.program.split('/')[0] + '-generated';
  const data = JSON.parse(fs.readFileSync(path.join(work, 'samples', name + '.json'), 'utf8'));
  assert.equal(data.pin, pinned);
  assert.equal(data.owner, fixture.owner);
  assert.equal(data.args[2], 'generated');
  assert.equal(data.schema, 'sidefang.origins.v2');
  assert.equal(data.scope, 'selected');
  assert.equal(data.coverage, 'observed');
  build ??= data.inputs.producer;
  assert.equal(data.inputs.producer, build);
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
assert.equal(counts.other ?? 0, 0, 'inspect unmatched compiler spans before using them');
