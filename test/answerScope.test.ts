import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { index } from '../navigation';
import { answerCompletions, answerLemmas, answerScope } from '../answerScope';

function file(name: string, text: string) {
  return scan(
    TextDocument.create('file:///crate/' + name, name.endsWith('.rt') ? 'rattle' : 'antt', 1, text),
  );
}

const source = file('src/lib.rt', 'fn lookup() {}');
function example(body: string, prior = '', after = '') {
  const text =
    prior +
    'pub lookup : lookup-needs\nlookup = record { first = λ gone. gone; returns = ' +
    body +
    '; last = λ after. after; }\n' +
    after;
  const at = text.indexOf('▌');
  const proof = file('proofs/Lib.antt', text.replace('▌', ''));
  const graph = index([source, proof]);
  const scope = answerScope(graph, proof, at);
  const completions = answerCompletions(graph, proof, at);
  const lemmas = answerLemmas(graph, proof, at);
  return { scope, completions, lemmas, proof, locals: scope?.locals.map((l) => l.name) };
}

test('inner binders rank first, disappear at closing delimiters and hide outer names', () => {
  const body = 'λ known _. let value : known.args.T = known.args.x in ';
  const inner = example(body + 'map (λ (known : T) item. f ▌) value');
  assert.deepEqual(inner.locals, ['item', 'known', 'value']);
  assert.equal(inner.scope?.locals[1].type, 'T');
  assert.equal(inner.scope?.locals[2].type, 'known.args.T');
  assert.deepEqual(
    inner.completions.map((r) => r.label),
    inner.locals,
  );
  assert.ok(
    inner.completions.every((r, i) => !i || r.sortText! > inner.completions[i - 1].sortText!),
  );
  assert.deepEqual(example(body + 'map (λ known item. f item) ▌').locals, ['value', 'known']);
  assert.deepEqual(example(body + '(λ arg. arg, ▌)').locals, ['value', 'known']);
  assert.deepEqual(example(body + 'record { f = λ hidden. hidden; g = ▌ }').locals, [
    'value',
    'known',
  ]);
});

test('let scopes start after their own in, including nested initializer lambdas', () => {
  const body = 'λ known. let outer = let y = known.x in ';
  assert.deepEqual(example(body + 'λ z. ▌ in outer').locals, ['z', 'y', 'known']);
  assert.deepEqual(example(body + 'λ z. z in ▌').locals, ['outer', 'known']);
  assert.deepEqual(
    example('λ ctx. let ctx = ▌ in ctx').scope?.locals.map((r) => r.kind),
    ['lambda'],
  );
  assert.deepEqual(
    example('λ ctx. let ctx = ctx.x in ▌').scope?.locals.map((r) => r.kind),
    ['let'],
  );
});

test('no binding guesses for incomplete syntax, branch patterns, comments, strings or projections', () => {
  for (const body of [
    'λ ctx. λ inner ▌',
    'λ ctx. let unfinished ▌',
    'λ ctx. let missing = in ▌',
    'λ ctx. let bad : = x in ▌',
    'λ ctx. let (x,y) = p in ▌',
    'λ ctx. let v = (open ▌',
    'λ ctx. record { ▌ }',
    'λ ctx. let x = unfold h in ▌ in x',
    'λ ctx. elim v [ inl ctx ↦ ▌ | inr y ↦ y ]',
    'λ ctx. {- let fake = 1 in ▌ -} ctx',
    'λ ctx. "let fake = 1 in ▌"',
    'λ ctx. ctx.▌',
    'λ ctx. ctx.req▌',
    'λ ctx. ?nam▌ed',
    'λ ctx. ct▌x',
    'λ known. kn▌𝓁ocal',
    'λ known. kn▌+tail',
  ])
    assert.deepEqual(example(body).completions, [], body);
  assert.deepEqual(example('λ ctx. {- λ ghost. -} ▌').locals, ['ctx']);
});

test('complete a named answer with UTF-16 edits in its own equation', () => {
  const proof = file(
    'proofs/Lib.antt',
    'pub lookup-returns : lookup-returns-goal\nlookup-returns ctx arg = λ 𝓁ocal. f 𝓁o',
  );
  const graph = index([source, proof]);
  const at = proof.text.length;
  assert.deepEqual(
    answerScope(graph, proof, at)?.locals.map((l) => l.name),
    ['𝓁ocal', 'arg', 'ctx'],
  );
  const [item] = answerCompletions(graph, proof, at);
  assert.equal(item.label, '𝓁ocal');
  assert.ok(item.textEdit && 'range' in item.textEdit);
  assert.equal(proof.doc.getText(item.textEdit.range), '𝓁o');
  assert.equal(item.textEdit.newText, item.label);
  assert.equal(answerScope(graph, proof, proof.text.indexOf('ctx')), undefined);
  assert.equal(answerScope(graph, source, 0), undefined);
  const trailing = file(
    'proofs/Lib.antt',
    'pub lookup-returns : lookup-returns-goal\nlookup-returns ctx = f ',
  );
  assert.deepEqual(
    answerScope(index([source, trailing]), trailing, trailing.text.length)?.locals.map(
      (l) => l.name,
    ),
    ['ctx'],
  );
});

test('lemma menu excludes shadowed, duplicate, nested, incomplete and later declarations', () => {
  const helpers = [
    'from Other use f as imported',
    'imported : T',
    'imported = proof',
    'shadow : T',
    'shadow = proof',
    'duplicate : T',
    'duplicate = proof',
    'duplicate : T',
    'duplicate = proof',
    'missing : T',
    'missing = ?unknown',
    'empty : T',
    'empty =',
    '  hidden : T',
    '  hidden = proof',
    'helper : (x : T) → U',
    'helper x = f x',
    '',
  ].join('\n');
  const menu = example('λ ctx. let shadow = ctx.x in ▌?here', helpers, 'later : T\nlater = proof');
  assert.deepEqual(
    menu.lemmas.map((l) => l.label),
    ['helper'],
  );
  const [helper] = menu.lemmas;
  assert.equal(helper.application, 'helper _');
  assert.equal(helper.type, '(x : T) → U');
  assert.equal(menu.proof.doc.getText(helper.range), helper.label);
  const typed = example('λ help_x. he▌', helpers);
  assert.deepEqual(
    typed.completions.map((r) => r.label),
    ['help_x', 'helper'],
  );
  assert.match(typed.completions[1].detail!, /Source candidate/);
  assert.deepEqual(
    example('λ ctx. ▌', helpers).completions.map((r) => r.label),
    ['ctx'],
  );
});

const vec = process.env.PROOFLINE_VEC;
test(
  'upstream vec shows the actual inner lambda, typed let and prior helper',
  { skip: !vec },
  () => {
    const files = ['src/main.rt', 'proofs/Nodes.antt'].map((n) =>
      file(n, readFileSync(vec + '/' + n, 'utf8')),
    );
    const proof = files[1];
    const graph = index(files);
    const scope = (s: string) => answerScope(graph, proof, proof.text.lastIndexOf(s))!.locals;
    assert.deepEqual(
      scope('sum_from index (children self)').map((l) => l.name),
      ['index', 'next', 'self', 'known'],
    );
    const after = scope('later, known.total.is');
    assert.deepEqual(
      after.map((l) => l.name),
      ['later', 'next', 'self', 'known'],
    );
    assert.equal(after[1].type, 'known.index.result ≡ suc known.loop-index.index');
    const [lemma] = answerLemmas(graph, proof, proof.text.lastIndexOf('later, known.total.is'));
    assert.equal(lemma.label, 'with_this_child');
    assert.equal(lemma.application, 'with_this_child _');
    assert.match(lemma.type, /impl-Node-sum-at-sum-requires/);
    assert.match(lemma.type, /≡ sum self$/);
  },
);
