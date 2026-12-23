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
