import test from 'node:test';
import assert from 'node:assert/strict';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { projectionCompletions, projectionDetail } from '../proofContext';

const value = '⟦result ≡ specs.sum self.now⟧ where self = at.result, result = sum.result';
const facts = [
  'this-call : ThisCall',
  'requires : ⟦specs.sum self.now < 256⟧ where self = args.self',
  'loop-index : { total : ℕ; index : ℕ; invariant : impl-Node-sum.loop-index { this-call = this-call; fields_of-self = { value = fields_of-self.value; }; }; }',
  'loop-index-test : { is : loop-index.index < len.result; }',
  'sum : { result : ℕ; ensures : { value : ' + value + '; }; range : sum.result < (2 ^ 8); }',
];
const labels = (text: string, binder = 'known') =>
  projectionCompletions(facts, text, binder).map((item) => item.label);

test('only explicit fields of the exact goal, retaining original types and order', () => {
  assert.deepEqual(labels('known.'), [
    'this-call',
    'requires',
    'loop-index',
    'loop-index-test',
    'sum',
  ]);
  assert.deepEqual(labels('omega only (known.loop-'), ['loop-index', 'loop-index-test']);
  assert.deepEqual(labels('known.loop-index.'), ['total', 'index', 'invariant']);
  assert.deepEqual(labels('known.loop-index.invariant.'), []);
  assert.deepEqual(labels('known.sum.'), ['result', 'ensures', 'range']);
  const [item] = projectionCompletions(
    facts,
    'let temp = ctx.sum.result in ctx.sum.ensures.va',
    'ctx',
  );
  assert.equal(item.label, 'value');
  assert.equal(item.detail, value);
  assert.equal(projectionDetail(facts, 'sum.ensures.value'), value);
  assert.equal(projectionDetail(facts, 'sum.range'), 'sum.result < (2 ^ 8)');
  assert.equal(projectionDetail(facts, 'sum.ensures.result'), undefined);
  assert.deepEqual(projectionCompletions(facts.slice(0, -1), 'known.sum.', 'known'), []);
});

test('reject nonprojections, masked syntax and shadowed binders', () => {
  for (const raw of [
    'known',
    'other.known.',
    'unknown.',
    'known..',
    'known.sum. ',
    'known.sum.result.',
    'λ known. known.',
    'let known = x in known.',
    'λ x known. known.',
    'elim v [ inl known ↦ known.',
    'elim v [ inr (inl known) ↦ known.',
    'λ (known : T). known.',
    'known. -- known.',
    '{- known.',
    '"known.',
  ]) {
    const text = scan(TextDocument.create('file:///test.antt', 'antt', 1, raw)).text;
    assert.deepEqual(labels(text), [], raw);
  }
  assert.deepEqual(labels('(λ known. known.x) known.su'), ['sum']);
  assert.deepEqual(labels('λ other. known.su'), ['sum']);
  assert.deepEqual(labels('elim v [ inl known ↦ known.x | inr other ↦ known.su'), ['sum']);
  assert.deepEqual(labels('_.', '_'), []);
  assert.deepEqual(labels('γω.loop-index-t', 'γω'), ['loop-index-test']);
});

test('ambiguous, malformed, value and abbreviated records never invent nested fields', () => {
  const examples = [
    'same : ℕ',
    'same : T',
    'same : ℕ',
    'nested : { a : T; a : U; b : { x : ℕ; .. }; omitted; }',
    'bad : { x : ℕ; y : (T; }',
    'value : { x = { q : V; }; y : ℕ; }',
    'not-record : { x : T; } → { y : V; }',
    'branch : { branch : | inl way x : T | inr way y : U }',
  ];
  assert.equal(projectionDetail(examples, 'same'), undefined);
  assert.equal(projectionDetail(examples, 'nested.a'), undefined);
  assert.equal(projectionDetail(examples, 'nested.b.x'), 'ℕ');
  assert.equal(projectionDetail(examples, 'nested.omitted'), undefined);
  for (const name of [
    'bad.x',
    'value.y',
    'not-record.x',
    'branch.x',
    'branch.branch.y',
    'nested..a',
  ]) {
    assert.equal(projectionDetail(examples, name), undefined, name);
  }
});
