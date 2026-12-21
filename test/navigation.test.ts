import test from 'node:test';
import assert from 'node:assert/strict';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { index, related, origin } from '../navigation';

function file(path: string, text: string) {
  return scan(
    TextDocument.create('file:///crate/' + path, path.endsWith('.rt') ? 'rattle' : 'antt', 1, text),
  );
}
function lookup(graph: ReturnType<typeof index>, proof: ReturnType<typeof scan>, name: string) {
  return origin(graph, proof, [...proof.tokens()].find((t) => t.name === name)!);
}
test('colliding owners never select the last indexed definition', () => {
  const proof = file('proofs/Lib.antt', 'pub sum : sum-needs');
  const a = file('src/lib.rt', 'fn sum() {}');
  const b = file('src/main.rt', 'fn sum() {}');
  for (const files of [
    [a, b],
    [b, a],
  ]) {
    const graph = index([...files, proof]);
    assert.deepEqual(lookup(graph, proof, 'sum-needs'), []);
    assert.deepEqual(related(graph, proof, 5), []);
  }
});
test('repeated arithmetic targets are ambiguous within the owner', () => {
  const proof = file(
    'proofs/Lib.antt',
    'pub sum : sum-needs\nsum = record { overflow_add-i = λ known. refl }',
  );
  const source = file('src/lib.rt', 'fn sum() { i += 1; i += 2; }');
  assert.deepEqual(lookup(index([source, proof]), proof, 'overflow_add-i'), []);
});
test('related follows renamed imports in a contract', () => {
  const spec = file('specs/Machine.antt', 'pub slot : ℕ');
  const source = file(
    'src/lib.rt',
    'ghost { from Rattle.demo.specs.Machine use slot as word }\nfn f() ensures { word } {}',
  );
  assert.ok(
    related(index([source, spec]), source, source.text.indexOf('fn f')).some(
      (i) => i.label === 'word' && i.uri === spec.doc.uri,
    ),
  );
});
