import test from 'node:test';
import assert from 'node:assert/strict';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { index } from '../navigation';
import { proofRefs } from '../proofRefs';

const source = scan(TextDocument.create('file:///src/lib.rt', 'rattle', 1, 'fn sum() {}'));
function proof(fields: string, file = 'Lib') {
  return scan(TextDocument.create('file:///proofs/' + file + '.antt', 'antt', 1,
    'helper : Type\nhelper = ℕ\npub sum : sum-needs\nsum = record { ' + fields + ' }'));
}

test('proof references keep UTF-16 use sites and exclude comments, strings and adjacent fields', () => {
  const file = proof(`first = λ known. known.before;
    returns = λ known. {- known.fake -} helper known.args.self -- known.comment
      (record { x = "known.str"; y = known.sum.ensures.value });
    last = λ known. known.after`);
  const graph = index([source, file]);
  const refs = proofRefs(graph, graph.functions[0], 'returns');
  assert.deepEqual(refs.map((r) => r.label), ['helper', 'known.args.self', 'known.sum.ensures.value']);
  for (const ref of refs) {
    assert.equal(ref.uri, file.doc.uri);
    assert.equal(file.doc.getText(ref.range), ref.label);
  }
});

test('missing, ambiguous and nested proof fields do not supply references', () => {
  const field = 'returns = λ known. known.args';
  for (const files of [
    [proof(field), proof(field, 'Other')],
    [proof(field + '; ' + field)],
    [proof('other = λ known. record { ' + field + ' }')],
    [proof('returns-other = λ known. known.args')],
    [proof(field), scan(TextDocument.create('file:///src/main.rt', 'rattle', 1, 'fn sum() {}'))],
  ]) {
    const graph = index([source, ...files]);
    assert.deepEqual(proofRefs(graph, graph.functions[0], 'returns'), []);
  }
});

test('AnTT helper names retain question marks and primes', () => {
  const file = scan(TextDocument.create('file:///proofs/Lib.antt', 'antt', 1,
    "foo : Type\nfoo? : Type\nfoo' : Type\npub sum : sum-needs\nsum = record { returns = λ known. foo? (foo' known.args); }"));
  const graph = index([source, file]);
  const refs = proofRefs(graph, graph.functions[0], 'returns');
  assert.deepEqual(refs.map((r) => file.doc.getText(r.range)), ['foo?', "foo'", 'known.args']);
});

import { fieldAt, proofField } from '../proofRefs';

test('field lookup identifies the outer answer and its own lambda binder', () => {
  const file = proof('one = λ v _. record { x = v.args; }; two = λ known. known.sum');
  const owner = index([source, file]).functions[0];
  const first = fieldAt(owner, file, file.text.indexOf('v.args'))!;
  assert.equal(first.name, 'one');
  assert.equal(first.binder, 'v');
  assert.equal(file.doc.getText(first.loc.range), 'one');
  assert.equal(file.text.slice(first.expression, first.end).trim(), 'record { x = v.args; }');
  assert.equal(proofField(owner, 'two')!.binder, 'known');
  assert.equal(fieldAt(owner, file, file.text.indexOf('sum-needs')), undefined);
  const repeated = proof('x = λ k. k.old; x = λ k. k.new');
  assert.equal(fieldAt(index([source, repeated]).functions[0], repeated, repeated.text.indexOf('k.old')), undefined);
});

function named(text: string) {
  return scan(TextDocument.create('file:///proofs/Named.antt', 'antt', 1, text));
}

test('individual goal declarations bind only their own equation and arguments', () => {
  const file = named(
    [
      'pub sum-loop-index-preserved {𝓁} : needs.sum-loop-index-preserved-goal {𝓁}',
      'sum-loop-index-preserved ctx i is_in =',
      '    ctx.loop-index.invariant',
      'pub sum-returns : sum-returns-goal',
      'sum-returns = λ state. state.args',
    ].join('\n'),
  );
  const graph = index([source, file]);
  const owner = graph.functions[0];
  const field = fieldAt(owner, file, file.text.indexOf('ctx.loop'))!;
  assert.equal(field.name, 'loop-index-preserved');
  assert.equal(field.binder, 'ctx');
  assert.equal(file.doc.getText(field.loc.range), 'sum-loop-index-preserved');
  assert.equal(file.text.slice(field.expression, field.end), 'ctx.loop-index.invariant');
  assert.equal(proofField(owner, 'returns')!.binder, 'state');
  assert.deepEqual(
    proofRefs(graph, owner, 'returns').map((r) => r.label),
    ['state.args'],
  );
  assert.equal(fieldAt(owner, file, file.text.indexOf('pub sum-returns')), undefined);
});

test('duplicate declarations, mixed answers and mismatched signatures stay unresolved', () => {
  const valid = 'pub sum-returns : sum-returns-goal\nsum-returns k = k.args';
  for (const files of [
    [named(valid + '\n' + valid)],
    [named(valid), proof('returns = λ known. known.args')],
    [named('pub sum-returns : sum-other-goal\nsum-returns k = k.args')],
    [named('pub sum : sum-given\nsum = record { returns = λ k. k.args }')],
    [named('pub sum-returns : sum-returns-goal\nsum-other k = k.args')],
  ]) {
    const owner = index([source, ...files]).functions[0];
    assert.equal(proofField(owner, 'returns'), undefined);
  }
});

test('parameterized records retain the first lambda argument and skip rebindings', () => {
  const file = named(
    'pub sum {𝓁} : (g : _) → sum-needs {𝓁} g\nsum _ = record { returns = λ v _. (λ v. v.fake) v.args; }',
  );
  const graph = index([source, file]);
  assert.deepEqual(
    proofRefs(graph, graph.functions[0], 'returns').map((r) => r.label),
    ['v.args'],
  );
});
