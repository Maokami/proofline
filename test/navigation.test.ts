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

import { transitive } from '../navigation';
import { dependents } from '../engine/host';

test('impact enumerates shortest paths, stops at cycles and skips disconnected declarations', () => {
  const edges = [[1, 2], [0, 2, 3], [3], [], []].map((v) => new Set(v));
  assert.deepEqual(
    [...dependents(0, edges)],
    [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 1],
    ],
  );
});
test('spec dependency to contract to proof with a recursive spec', () => {
  const spec = file('specs/Lib.antt', 'pub total : ℕ\ntotal = total\npub sum : ℕ\nsum = total');
  const rt = file('src/lib.rt', 'fn check() ensures { specs.sum } {}');
  const proof = file(
    'proofs/Lib.antt',
    'pub check : check-needs\ncheck = record { returns = λ known. refl }',
  );
  const paths = transitive(index([rt, proof, spec]), spec, 4).map((d) => d.label);
  assert.ok(paths.includes('total → sum → check → returns'), paths.join(', '));
});

test('cross-file impact follows explicit Rattle imports, aliases and qualified calls', () => {
  const helper = file('src/helper.rt', 'pub fn helper() {}');
  const unrelated = file('src/unused.rt', 'pub fn helper() {}');
  for (const [use, call] of [
    ['use crate::helper::helper;', 'helper'],
    ['use helper::{helper as h};', 'h'],
    ['', 'crate::helper::helper'],
  ]) {
    const caller = file('src/lib.rt', use + '\nfn caller() { ' + call + '(); }');
    const graph = index([helper, unrelated, caller]);
    assert.equal(transitive(graph, helper, 7)[0]?.label, 'helper → caller');
    assert.deepEqual(transitive(graph, unrelated, 7), []);
  }
});

test('a parameter shadows an imported spec inside a contract', () => {
  const spec = file('specs/Lib.antt', 'pub limit : ℕ');
  const rt = file(
    'src/lib.rt',
    'ghost { from Rattle.demo.specs use limit }\nfn check(limit: u64) requires { limit > 0 } {}',
  );
  const graph = index([rt, spec]);
  assert.deepEqual(transitive(graph, spec, 4), []);
  assert.ok(!related(graph, rt, rt.text.indexOf('check')).some((i) => i.kind === 'spec'));
});

test('a module import after a function does not connect that function or its proof', () => {
  const helper = file('src/helper.rt', 'pub fn helper() {}');
  const rt = file(
    'src/lib.rt',
    'fn unrelated() {}\nuse crate::helper::helper;\nfn caller() { helper(); }',
  );
  const proof = file(
    'proofs/Lib.antt',
    'pub unrelated : unrelated-needs\nunrelated = record { returns = λ known. refl }',
  );
  const graph = index([rt, proof, helper]);
  assert.deepEqual(
    transitive(graph, helper, 7).map((item) => item.label),
    ['helper → caller'],
  );
});

test('imported values and types use the module path, including nested modules', () => {
  for (const [declaration, name] of [
    ['pub const LIMIT: u64 = 1;', 'LIMIT'],
    ['pub static VALUE: u64 = 1;', 'VALUE'],
    ['pub struct Token {}', 'Token'],
    ['pub type Index = u64;', 'Index'],
    ['pub enum Color { Red }', 'Color'],
  ]) {
    const helper = file('src/helper.rt', declaration);
    const duplicate = file('src/other.rt', declaration);
    const rt = file(
      'src/lib.rt',
      'const UNRELATED: u64 = 0;\nuse crate::helper::' + name + ';\nfn caller() { ' + name + '; }',
    );
    const graph = index([rt, duplicate, helper]);
    assert.deepEqual(
      transitive(graph, helper, declaration.indexOf(name)).map((item) => item.label),
      [name + ' → caller'],
    );
    assert.deepEqual(transitive(graph, duplicate, declaration.indexOf(name)), []);
  }
  const rt = file(
    'src/lib.rt',
    'mod inner {\npub const LIMIT: u64 = 1;\n}\nfn caller() { crate::inner::LIMIT; }',
  );
  assert.deepEqual(
    transitive(index([rt]), rt, rt.text.indexOf('LIMIT')).map((item) => item.label),
    ['LIMIT → caller'],
  );
});

test('imports and unqualified declarations stay in their own inline module', () => {
  const one = file('src/one.rt', 'pub fn value() {}');
  const two = file('src/two.rt', 'pub fn value() {}');
  const rt = file(
    'src/lib.rt',
    [
      'mod a {',
      'use crate::one::value;',
      'fn first() { value(); }',
      '}',
      'mod b {',
      'fn value() {}',
      'fn second() { value(); }',
      '}',
      'mod c {',
      'use crate::two::value;',
      'fn third() { value(); }',
      '}',
      'fn outside() {}',
    ].join('\n'),
  );
  const graph = index([rt, one, two]);
  for (const [source, expected] of [
    [one, 'a::first'],
    [rt, 'b::second'],
    [two, 'c::third'],
  ] as const) {
    const start = source.text.indexOf('fn value') + 3;
    assert.deepEqual(
      transitive(graph, source, start).map((d) => d.label),
      ['value → ' + expected],
    );
  }
});

import { focus, operationAt, info } from '../navigation';
test('cursor selects one of several reported operations without guessing repeated calls', () => {
  const source = file(
    'src/main.rt',
    'fn f() { total += xs.at(i).sum(); // .sum()\n xs.at(i); xs.at(j); }',
  );
  const owner = focus(index([source]), source, source.text.indexOf('total'))!;
  const names = ['overflow_add-total', 'at-requires', 'sum-requires', 'sum-smaller'];
  const pick = (token: string) => operationAt(owner, source.text.indexOf(token), names);
  assert.equal(pick('+='), 'overflow_add-total');
  assert.equal(pick('at('), 'at-requires');
  assert.equal(pick('sum('), 'sum-requires');
  assert.equal(pick('at(j)'), undefined);
  assert.equal(pick('xs'), undefined);
});

test('nested calls use their own delimiters and ignore masked text and argument positions', () => {
  const raw = 'fn f() { outer(/* outer() */ inner("inner()"), arg); // outer()\n}';
  const source = file('src/main.rt', raw);
  const owner = focus(index([source]), source, raw.indexOf('outer'))!;
  const names = ['inner-requires', 'outer-requires'];
  const pick = (at: number) => operationAt(owner, at, names);
  assert.equal(pick(raw.indexOf('inner("')), 'inner-requires');
  assert.equal(pick(raw.indexOf('),')), 'inner-requires');
  assert.equal(pick(raw.indexOf(');')), 'outer-requires');
  assert.equal(pick(raw.indexOf('arg')), undefined);
  assert.equal(pick(raw.indexOf('outer()')), undefined);
  assert.equal(pick(raw.indexOf('inner()')), undefined);
  assert.equal(pick(raw.lastIndexOf('outer()')), undefined);
});

test('loop header prioritizes an available obligation without claiming the call or body', () => {
  const source = file('src/main.rt', 'fn f() { while i < xs.len() { i += 1; } }');
  const owner = focus(index([source]), source, source.text.indexOf('while'))!;
  const names = ['loop-i-preserved', 'loop-i-init', 'len-requires', 'overflow_add-i'];
  const pick = (token: string) => operationAt(owner, source.text.indexOf(token), names);
  assert.equal(pick('while'), 'loop-i-init');
  assert.equal(pick('len'), 'len-requires');
  assert.equal(pick('+='), 'overflow_add-i');
  assert.equal(pick('xs'), undefined);
});

test('inferred fields need unique function sites and never fall back to an unrelated assignment', () => {
  const proof = file(
    'proofs/Lib.antt',
    'pub f : f-needs\nf = record { overflow_add-i = λ _. refl; get-requires = λ _. refl }',
  );
  const raw = 'fn f() { i /* hidden */ += get(get(n)); // get(n)\n get(n); }';
  const source = file('src/main.rt', raw);
  const graph = index([source, proof]);
  const current = (at: number) => info(graph, source, at).find((d) => d.current)?.label;
  assert.equal(current(raw.indexOf('+=')), 'overflow_add-i');
  for (const token of ['hidden', 'get(', 'get(n)', 'n)', '//']) {
    assert.equal(current(raw.indexOf(token)), undefined, token);
  }
  const last = raw.lastIndexOf('get(');
  assert.equal(current(last), undefined);
  const owner = focus(graph, source, last)!;
  assert.equal(operationAt(owner, last, ['get-requires']), 'get-requires');
  assert.equal(
    operationAt(owner, last, ['get-requires', 'get-requires', 'get-smaller']),
    undefined,
  );
});

test('two different assignments can be selected but repeated targets stay ambiguous', () => {
  const source = file('src/main.rt', 'fn f() { a += 1; b *= 2; a += 3; }');
  const owner = focus(index([source]), source, source.text.indexOf('a +='))!;
  const names = ['overflow_add-a', 'overflow_add-a-2', 'overflow_mul-b'];
  assert.equal(operationAt(owner, source.text.indexOf('+='), names), undefined);
  assert.equal(operationAt(owner, source.text.lastIndexOf('+='), names), undefined);
  assert.equal(operationAt(owner, source.text.indexOf('*='), names), 'overflow_mul-b');
});
