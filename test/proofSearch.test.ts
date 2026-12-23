import test from 'node:test';
import assert from 'node:assert/strict';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { index } from '../navigation';
import { proofSearch, termDefinitions } from '../proofSearch';

function file(path: string, text: string) {
  return scan(
    TextDocument.create('file:///crate/' + path, path.endsWith('.rt') ? 'rattle' : 'antt', 1, text),
  );
}

test('search ranks goal words in multiline signatures and excludes comments, bodies and Rattle', () => {
  const proof = file('proofs/A.antt', [
    'pub mod Trees',
    'pub count : ℕ -- sum',
    'count = sum',
    'with_this_child {𝓁} : (known : Needs)',
    '  → total + sum known.at.result ≡ sum self',
    'with_this_child known = refl',
    '-- bogus : total + sum ≡ sum',
  ].join('\n'));
  const graph = index([
    proof,
    file('src/main.rt', 'fn sum() {}'),
    file('specs/A.antt', 'pub sum : Node → ℕ'),
  ]);
  const matches = proofSearch(graph, '(loop-index.total + sum.result) < (2 ^ 8)');
  assert.deepEqual(matches.map((m) => m.label), ['sum', 'with_this_child']);
  const [helper] = proofSearch(graph, '', 'CHILD ≡');
  assert.equal(helper.uri, proof.doc.uri);
  assert.equal(proof.doc.getText(helper.range), 'with_this_child');
  assert.match(helper.detail, /→ total/);
  assert.doesNotMatch(helper.detail, /refl/);
  assert.deepEqual(proofSearch(graph, 'sum', 'unknown'), []);
  assert.deepEqual(proofSearch(graph, 'known.self.result'), []);
});

test('exact term lookup keeps ambiguous locations and follows a replaced graph', () => {
  const a = file('proofs/A.antt', 'pub α-next : ℕ');
  const b = file('proofs/B.antt', 'α-next : ℕ');
  const graph = index([a, b]);
  assert.deepEqual(termDefinitions(graph, 'A.α-next').map((m) => m.uri), [a.doc.uri, b.doc.uri]);
  assert.deepEqual(termDefinitions(graph, 'α'), []);
  assert.deepEqual(termDefinitions(index([b]), 'α-next').map((m) => m.uri), [b.doc.uri]);
  assert.equal(proofSearch(graph, '', 'α-next').length, 2);
});

test('type and conclusion patterns respect nested application, repeated terms and arrow structure', () => {
  const graph = index([
    file(
      'specs/Shapes.antt',
      [
        'pub inside : (A → B) → List A',
        'pub outside : A → B → List A',
        'pub same : (n : ℕ) → f (g n) ≡ f (g n)',
        'pub diff : (n : ℕ) → f (g n) ≡ f (g m)',
        'pub bound : {a : ℕ} → 0 < a → a < 256',
        'pub inverted : {a : ℕ} → a < 256 → 0 < a',
        'pub misleading : Type',
        'misleading = x < 256',
      ].join('\n'),
    ),
  ]);
  const names = (q: string) => proofSearch(graph, '', q).map((x) => x.label);
  assert.deepEqual(names('type: (A → B) → List _'), ['inside']);
  assert.deepEqual(names('type: A → B → List A'), ['outside']);
  assert.deepEqual(names('conclusion: ?x ≡ ?x'), ['same']);
  assert.deepEqual(names('conclusion: f _ ≡ f _'), ['diff', 'same']);
  assert.deepEqual(names('conclusion: _ < 256'), ['bound']);
  assert.deepEqual(names('type: (A →'), []);
  assert.deepEqual(names('type:'), []);
  const candidates = proofSearch(graph, '⟦n < 256⟧ where n = args.n');
  assert.equal(candidates[0].label, 'bound');
  assert.match(candidates[0].detail, /Source shared operand/);
});
