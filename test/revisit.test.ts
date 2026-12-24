import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { index } from '../navigation';
import { revisit } from '../revisit';

const file = (name: string, text: string) =>
  scan(TextDocument.create('file:///crate/' + name, name.endsWith('.rt') ? 'rattle' : 'antt', 1, text));

const proof = (body: string, preamble = '') =>
  file('proofs/Lib.antt', preamble + '\npub f : f-needs\nf = record { ' + body + ' }');
const source = file('src/lib.rt', 'fn f(x: u8) requires bound { x < 9 } {}');
const seed = source.text.indexOf('9');

test('an edited bound selects explicit uses and gives precise locations, not unrelated fields', () => {
  const answer = proof('returns = λ ctx. ctx.requires.bound; other = λ ctx. ctx.args.x; ' +
    'hidden = λ ctx. (λ ctx. ctx.requires.bound);');
  const graph = index([source, answer]);
  const result = revisit(graph, source, seed)!;
  assert.equal(result.seed, 'requires bound');
  assert.deepEqual(result.items.map(i => i.field), ['returns']);
  const [hop] = result.items[0].path;
  assert.equal(answer.doc.getText(hop.use.range), 'ctx.requires.bound');
  assert.equal(answer.doc.getText(hop.declaration.range), 'returns');
  assert.deepEqual(hop.declaration, result.items[0].proof);
  const edited = file('src/lib.rt', source.text.replace('9', '100'));
  assert.deepEqual(revisit(index([edited, answer]), edited, seed + 1), result);
  assert.equal(revisit(graph, source, source.text.lastIndexOf('{')), undefined);
  assert.equal(revisit(graph, answer, answer.text.indexOf('ctx')), undefined);
});

test('a cycle and a longer path cannot displace a shorter reason', () => {
  const answer = proof('returns = λ k. (long k, first k); direct = λ k. (long k, k.requires.bound);',
    'first : (ctx : f-at-returns) → Type\nfirst ctx = (first ctx, ctx.requires.bound)\n' +
    'long : Type\nlong k = first k');
  const result = revisit(index([source, answer]), source, seed)!;
  assert.deepEqual(result.items.map(i => i.path.map(step => step.label)),
    [['direct'], ['first', 'returns']]);
});

test('ambiguous declarations, foreign imports and wrong owner contexts cannot supply a reason', () => {
  const helper = 'dup : (k : f-at-returns) → Type\ndup k = k.requires.bound\n';
  const answer = proof('returns = λ k. (dup k, foreign k, other k);',
    'from Rattle.other.crate.proofs use foreign\n' + helper + helper +
    'other : (k : else-at-returns) → Type\nother k = k.requires.bound');
  const result = revisit(index([source, answer]), source, seed, 'app')!;
  assert.deepEqual(result.items, []);
  assert.match(result.gaps.join(' '), /Ambiguous reference/);
  assert.match(result.gaps.join(' '), /External/);
  const external = proof('returns = λ k. k.requires.bound;', 'from Rattle.other.crate.needs use f-needs');
  assert.deepEqual(revisit(index([source, external]), source, seed, 'app')!.items, []);
  const duplicate = proof('returns = λ k. k.requires.bound; returns = λ k. k.requires.bound;');
  assert.deepEqual(revisit(index([source, duplicate]), source, seed)!.items, []);
  const other = file('src/main.rt', source.text);
  assert.deepEqual(revisit(index([source, other, answer]), source, seed)!.items, []);
});

test('qualified generated types must belong to this crate, and aliases preserve use sites', () => {
  const answer = (crate: string) => file('proofs/Lib.antt', [
    'use Rattle.' + crate + '.crate.needs as ctx',
    'from Rattle.app.crate.proofs.Other use helper as collect',
    'pub f : ctx.f-needs',
    'f = record { returns = λ k. collect k; }',
  ].join('\n'));
  const helper = file('proofs/Other.antt',
    'pub helper : (p : f-at-returns) → Type\nhelper p = p.requires.bound');
  const local = answer('app');
  const result = revisit(index([source, local, helper]), source, seed, 'app')!;
  assert.deepEqual(result.items[0].path.map(h => h.label), ['helper', 'returns']);
  assert.equal(local.doc.getText(result.items[0].path[1].use.range), 'collect');
  const external = revisit(index([source, answer('other'), helper]), source, seed, 'app')!;
  assert.deepEqual(external.items, []);
  assert.match(external.gaps.join(' '), /External/);
});

test('module arguments cannot disguise a foreign, wildcard or ambiguous answer type', () => {
  for (const [header, local] of [
    ['from Rattle.other.crate.needs {𝓁} use f-needs', false],
    ['unfoldable pub from Rattle.other.crate.needs {op = ◌·◌} use f-needs', false],
    ['from Rattle.other.crate.needs {𝓁} use alias as f-needs', false],
    ['from Rattle.other.crate.needs {𝓁} use ..', false],
    ['from Rattle.app.crate.needs {record { a = b; }} use f-needs', false],
    ['from Rattle.app.crate.needs {𝓁} use f-needs', true],
  ] as const) {
    const answer = proof('returns = λ k. k.requires.bound;', header);
    const result = revisit(index([source, answer]), source, seed, 'app')!;
    assert.equal(result.items.length, local ? 1 : 0, header);
    if (!local) assert.match(result.gaps.join(' '), /External or ambiguous/);
  }
});

test('a wide record reports incomplete coverage', () => {
  const answer = proof(Array.from({ length: 520 }, (_, i) => 'f' + i + ' = λ k. k.requires.bound;').join(' '));
  const result = revisit(index([source, answer]), source, seed)!;
  assert.equal(result.items.length, 512);
  assert.match(result.gaps.join(' '), /limit/);
});

const vec = process.env.PROOFLINE_VEC;
test('the vec bound and invariant reach different fields through the same helper', { skip: !vec }, () => {
  const files = ['src/main.rt', 'proofs/Nodes.antt', 'proofs/Invariants.antt',
    'proofs/Invariants/Trees.antt', 'specs/Lib.antt'].map(n => file(n, readFileSync(vec + '/' + n, 'utf8')));
  const [main, nodes, inv] = files;
  const graph = index(files);
  const bound = revisit(graph, main, main.text.indexOf('< 256'), 'app')!;
  assert.deepEqual(bound.items.map(i => i.proof.range.start.line + 1), [65, 70]);
  const result = revisit(graph, inv, inv.text.indexOf('now.total'), 'app')!;
  assert.equal(result.seed, 'loop-index.invariant');
  assert.deepEqual(result.items.map(i => i.field), ['returns', 'sum-requires', 'overflow_add-total', 'loop-index-preserved']);
  const addition = result.items[2];
  assert.equal(addition.owner, 'impl-Node-sum');
  assert.deepEqual(addition.path.map(h => [h.label, h.use.range.start.line + 1, nodes.doc.getText(h.use.range)]),
    [['with_this_child', 56, 'known.loop-index.invariant'], ['overflow_add-total', 70, 'with_this_child']]);
  assert.equal(revisit(graph, inv, inv.text.indexOf('loop-index-measure'), 'app'), undefined);
});

const upstream = process.env.RATTLE_ROOT;
test('the printers example distinguishes two named preconditions in one proof field', { skip: !upstream }, () => {
  const [main, proof] = ['src/main.rt', 'proofs/Lib.antt'].map(n =>
    file(n, readFileSync(upstream + '/rattle/tests/programs/printers/' + n, 'utf8')));
  const graph = index([main, proof]);
  for (const name of ['claim', 'is_new']) {
    const result = revisit(graph, main, main.text.indexOf('requires ' + name), 'printers')!;
    assert.equal(result.seed, 'requires ' + name);
    assert.deepEqual(result.items.map(i => i.field), ['write-requires-clause-allowed', 'write-2-requires-clause-allowed']);
    for (const item of result.items)
      assert.equal(proof.doc.getText(item.path[0].use.range), 'known.requires.' + name);
  }
});
