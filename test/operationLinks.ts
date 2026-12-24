import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import type { Location, Position } from 'vscode-languageserver/node';
import { URI } from 'vscode-uri';
import { Compiler } from '../compiler';
import { ProofGoals } from '../goals';
import { scan } from '../language';
import { index } from '../navigation';
import { Workbench } from '../workbench';
import { corpus, pinned, type Fixture, type Site } from './operationCorpus';

export function expected(doc: TextDocument, site: Site) {
  const text = doc.getText();
  let start = doc.offsetAt({ line: site.line - 1, character: 0 });
  for (let n = 0; n < (site.occurrence ?? 1); n++) {
    start = text.indexOf(site.expression, n ? start + site.expression.length : start);
    assert(start >= 0 && doc.positionAt(start).line === site.line - 1, site.name);
  }
  const marker = site.expression.indexOf(site.cursor);
  assert(marker >= 0, site.name);
  return {
    uri: doc.uri, generated: !!site.generated, cursor: doc.positionAt(start + marker),
    start: doc.positionAt(start), end: doc.positionAt(start + site.expression.length),
  };
}

function same(a: Position, b: Position) {
  return a.line === b.line && a.character === b.character;
}

export function classify(truth: ReturnType<typeof expected>, source?: Location) {
  if (!source) return 'missing';
  const { start, end } = source.range;
  if (source.uri !== truth.uri || start.line !== truth.start.line) return 'wrong';
  if (start.character === 0 && same(start, end)) return 'lineOnly';
  if (!same(start, truth.start) || !same(end, truth.end)) return 'wrong';
  // A macro invocation is not an expression for the operation generated inside it.
  return truth.generated ? 'lineOnly' : 'exact';
}

async function measure(fixture: Fixture, root: string, compiler: Compiler) {
  const files = fs.readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => /^(src|proofs|specs|lemmas)\/.*\.(rt|antt)$/.test(name))
    .map((name) => {
      const file = path.join(root, name);
      return scan(TextDocument.create(URI.file(file).toString(), name.endsWith('.rt') ? 'rattle' : 'antt',
        1, fs.readFileSync(file, 'utf8')));
    });
  const file = files.find((f) => URI.parse(f.doc.uri).fsPath === path.join(root, fixture.file))!;
  const doc = file.doc;
  assert.equal(createHash('sha256').update(doc.getText()).digest('hex'), fixture.hash);
  const graph = index(files);
  const trials = new ProofGoals();
  const rows = [];
  for (const [mode, bench] of [
    ['reader', new Workbench(trials)], ['typed', new Workbench(trials, compiler)],
  ] as const) {
    for (const site of fixture.sites) {
      const truth = expected(doc, site);
      const query = (position: Position) => bench.query(root, graph, file, position, false);
      const reply = await query(truth.cursor);
      assert('timeline' in reply && reply.timeline, reply.status);
      assert.equal(graph.byKey.get(fixture.owner)?.path, reply.owner);
      if (mode === 'typed') assert(['responded', 'reused'].includes(reply.driver!), reply.driver);
      const matches = reply.timeline.filter((g) => g.name === site.name);
      const entry = matches.length === 1 ? matches[0] : undefined;
      const link = entry?.source;
      if (link) {
        assert(entry.observation, site.name);
        assert.equal(entry.observation.file, fixture.file);
        assert.equal(entry.observation.owner, fixture.owner);
        assert.equal(entry.observation.occurrence, reply.timeline.indexOf(entry) + 1);
      }
      const score = classify(truth, link);
      const reverse = link?.anchor && await query(link.anchor);
      const roundTrip = !!reverse && 'focus' in reverse && !!reverse.focus?.includes(site.name);
      if (roundTrip) {
        const goal = reverse.goals.find((g) => g.name === site.name);
        assert.deepEqual(goal?.observation, entry?.observation);
      }
      const selected = !!reply.focus?.includes(site.name);
      rows.push({ program: fixture.program, owner: fixture.owner, goal: site.name, mode, score, selected, roundTrip,
        expected: { ...truth, uri: fixture.file }, reported: link?.range, anchor: link?.anchor, matches: matches.length });
    }
  }
  return rows;
}

async function run() {
  const upstream = process.env.RATTLE_ROOT, driver = process.env.PROOFLINE_DRIVER, tool = process.env.PROOFLINE_TOOLCHAIN;
  assert(upstream && driver && tool, 'Set RATTLE_ROOT, PROOFLINE_DRIVER and PROOFLINE_TOOLCHAIN');
  assert.equal(fs.readFileSync(path.join(tool, 'UPSTREAM_COMMIT'), 'utf8').trim(), pinned);
  const rows: Awaited<ReturnType<typeof measure>> = [];
  for (const fixture of corpus) {
    const probe = fixture.program === 'probe';
    const root = probe ? path.resolve('test/corpus/operation-links-v1')
      : path.join(upstream, 'rattle/tests/programs', fixture.program);
    process.env.PROOFLINE_WORKSPACE = probe ? root : path.join(upstream, 'rattle');
    const compiler = new Compiler(driver);
    try {
      rows.push(...await measure(fixture, root, compiler));
    } finally {
      compiler.stop();
    }
  }
  const summary = ['reader', 'typed'].map((mode) => {
    const group = rows.filter((row) => row.mode === mode);
    const count = (score: string) => group.filter((row) => row.score === score).length;
    return { mode, total: group.length, exact: count('exact'), lineOnly: count('lineOnly'),
      missing: count('missing'), wrong: count('wrong'), selected: group.filter((r) => r.selected).length,
      roundTrip: group.filter((r) => r.roundTrip).length };
  });
  console.log(JSON.stringify({ corpus: 'operation-links-v1', pinned, summary, rows }, null, 2));
  for (const row of rows) {
    const site = [row.mode, row.program, row.owner, row.goal].join(' / ');
    assert(row.score !== 'wrong' && row.score !== 'missing', site + ' · ' + row.score);
    if (row.mode === 'typed' && row.score === 'exact')
      assert(row.selected && row.roundTrip, site + ' · did not round trip');
    if (row.program === 'macros')
      assert(!row.anchor && !row.selected, site + ' · projected expansion claimed an operator');
  }
  assert(summary[1].exact >= 11, JSON.stringify(summary));
}

if (require.main === module) void run();
