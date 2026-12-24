import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { ProofGoals } from '../goals';
import { scan } from '../language';
import { candidateEvidence, replacementRange } from '../trialIssues';

const file = 'proofs/Nodes.antt';
const key = 'app/' + file;
const prefix = '  field = λ 𝓁. ';
const start = { line: 0, character: prefix.length };
const range = (term: string) => ({
  start,
  end: { ...start, character: prefix.length + term.length },
});
const text = (term: string) => prefix + term + ';\n  next = λ known. ?other;';
const source = text('known.requires');
const data = new Map([[key, source]]);
const local = [
  'error: expected a different type',
  ' --> /input/app/proofs/Nodes.antt:1:' + ([...prefix].length + 1),
  '  |',
  '1 | ' + source.split('\n')[0],
  '  | ' + ' '.repeat([...prefix].length) + '^^^^^^^^^^^^^^',
  '    expected ℕ',
].join('\n');
const sibling = [
  'error: this hole needs `index + 1 < limit`',
  ' --> /input/app/proofs/Nodes.antt:2:19',
  '  |',
  '2 |   next = λ known. ?other;',
  '  |                   ^^^^^^',
  '    known : Context',
].join('\n');
const report = (...blocks: string[]) =>
  blocks.join('\n\n') +
  '\n\nfound ' +
  blocks.length +
  (blocks.length === 1 ? ' error\n' : ' errors\n');
const read = (s: string) => candidateEvidence(s, data, file, range('known.requires'));

test('replace a complete AnTT hole token including operator and non-BMP characters', () => {
  for (const token of ['?goal≤', '?target+tail', '?𝓁', '?_a?!']) {
    const edit = { start: { line: 0, character: 0 }, end: { line: 0, character: token.length } };
    assert.equal(replacementRange(token + ';', 'answer;', edit).end.character, 6);
  }
  const partial = { start: { line: 0, character: 0 }, end: { line: 0, character: 7 } };
  assert.throws(() => replacementRange('?target+tail', 'answer+tail', partial));
  assert.throws(() => replacementRange('a?target', 'aanswer',
    { start: { line: 0, character: 1 }, end: { line: 0, character: 8 } }));
});

test('attribute an overlay diagnostic by exact UTF-16 range and retain every other issue', () => {
  const result = read(report(sibling, local, sibling));
  assert.equal(result.kind, 'atCandidate');
  assert.deepEqual(
    result.issues.map((issue) => issue.diagnostic.range.start.line),
    [0, 1, 1],
  );
  assert.deepEqual(result.issues[0].diagnostic.range, range('known.requires'));
  assert.equal(result.issues[0].diagnostic.message, 'expected a different type\nexpected ℕ');
  const large = read(report(sibling + '\n    ' + 'a'.repeat(5000), local));
  assert.equal(large.kind, 'atCandidate');
  assert.ok(large.issues[1].diagnostic.message.length > 5000);
  assert.equal(read(report(sibling)).kind, 'otherHoles');
  assert.equal(
    read(report(sibling.replace('this hole needs', 'unknown field'))).kind,
    'inconclusive',
  );
  assert.equal(
    read(report(local.replace('expected a different type', 'this hole needs `X`'))).kind,
    'inconclusive',
  );
});

test('equal terms on one line are distinguished by location, including edits of equal length', () => {
  const first = '?x; ?x';
  const edit = replacementRange(first, '?x; tt', {
    start: { line: 0, character: 4 },
    end: { line: 0, character: 6 },
  });
  const diagnostic = report(
    [
      'error: this hole needs `X`',
      ' --> /input/app/proofs/Nodes.antt:1:1',
      '  |',
      '1 | ?x; tt',
      '  | ^^',
    ].join('\n'),
  );
  const overlay = new Map([[key, '?x; tt']]);
  assert.equal(candidateEvidence(diagnostic, overlay, file, edit).kind, 'otherHoles');
  assert.throws(() => replacementRange(first, 'tt; ?x', edit), /outside the selected hole/);
  const same = replacementRange(first, first, edit);
  const sameLine = diagnostic
    .replace('?x; tt', first)
    .replace('1:1', '1:5')
    .replace('| ^^', '|     ^^');
  assert.equal(
    candidateEvidence(sameLine, new Map([[key, first]]), file, same).kind,
    'inconclusive',
  );
});

test('no attribution from partial, malformed, over-limit or unmatched reports', () => {
  const valid = report(sibling);
  for (const raw of [
    '',
    sibling,
    'found 0 errors',
    valid.slice(0, -3),
    'noise\n' + valid,
    valid + 'noise',
    valid.replace('1 error', '2 errors'),
    valid.replace('1 error', '1 errors'),
    valid.replace('?other', '?wrong'),
    valid.replace('^^^^^^', '^^^^^^^^'),
    valid.replace('^^^^^^', '^^'),
    valid.replace('Nodes.antt', 'Other.antt'),
    valid.replace(':2:19', ':2:20'),
    valid.replace('  |\n', ''),
    valid.replace('    known', 'unknown'),
    report('no matching location', sibling),
    report(sibling, 'error: unplaced'),
    report(sibling + '\n    ' + 'ℕ'.repeat(90000)),
    report(...Array(101).fill(sibling)),
  ]) {
    assert.equal(read(raw).kind, 'inconclusive', raw.slice(0, 90));
  }
});

test('one fresh theorem per overlay and no attribution after input changes', async (t) => {
  const old = process.env.PROOFLINE_TOOLCHAIN;
  const workspace = process.env.PROOFLINE_WORKSPACE;
  const toolchain = fs.mkdtempSync(path.join(os.tmpdir(), 'proofline-candidate-'));
  fs.writeFileSync(path.join(toolchain, 'goal-reader'), '');
  process.env.PROOFLINE_TOOLCHAIN = toolchain;
  delete process.env.PROOFLINE_WORKSPACE;
  t.after(() => {
    if (old === undefined) delete process.env.PROOFLINE_TOOLCHAIN;
    else process.env.PROOFLINE_TOOLCHAIN = old;
    if (workspace === undefined) delete process.env.PROOFLINE_WORKSPACE;
    else process.env.PROOFLINE_WORKSPACE = workspace;
    fs.rmSync(toolchain, { recursive: true, force: true });
  });
  const files = [
    scan(TextDocument.create('file:///project/src/lib.rt', 'rattle', 1, '')),
    scan(TextDocument.create('file:///project/' + file, 'antt', 1, text('?target'))),
  ];
  const modes: string[] = [];
  let failure: string | undefined;
  let changed = false;
  const service = new ProofGoals(async (_, overlay, args) => {
    modes.push(args[2]);
    assert.equal(overlay.get(key), source);
    if (changed) fs.writeFileSync(path.join(toolchain, 'goal-reader'), 'different');
    return { all: [], failure };
  });
  const attempt = (input = source) =>
    service.verify('/project', files, file, { file, text: input, range: range('?target') });
  failure = report(sibling);
  const other = await attempt();
  assert.equal(other.verified, false);
  assert.equal(other.evidence?.kind, 'otherHoles');
  assert.match(other.status, /Only other holes reported .*Nodes.antt:2/);
  failure = report(local, sibling);
  const wrong = await attempt();
  assert.equal(wrong.verified, false);
  assert.equal(wrong.evidence?.kind, 'atCandidate');
  failure = '';
  assert.equal((await attempt()).evidence?.kind, 'inconclusive');
  failure = undefined;
  assert.ok((await attempt()).verified);
  assert.ok((await attempt()).verified);
  assert.equal((await attempt(source.replace('?other', '?changed'))).verified, false);
  failure = report(local, sibling);
  changed = true;
  const stale = await attempt();
  assert.equal(stale.verified, false);
  assert.equal(stale.evidence, undefined);
  assert.match(stale.status, /inputs changed/);
  assert.deepEqual(modes, Array(6).fill('verify'));
  assert.equal(files[1].doc.getText(), text('?target'));
});
