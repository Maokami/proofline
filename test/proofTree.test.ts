import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { index } from '../navigation';
import { proofTree } from '../proofTree';
import { proofSearch } from '../proofSearch';

function file(name: string, text: string) {
  return scan(
    TextDocument.create('file:///crate/' + name, name.endsWith('.rt') ? 'rattle' : 'antt', 1, text),
  );
}

const source = file('src/lib.rt', 'fn lookup(x: u8) -> u8 requires limit { x < 8 } { x }');
const answer = file(
  'proofs/Lib.antt',
  [
    'from Rattle.demo.crate.proofs.Maps use walk as follow',
    'pub lookup : lookup-needs',
    'lookup = record { returns = λ known. follow known.requires.limit; untouched = λ known. known.other; }',
  ].join('\n'),
);

test('proof tree follows imported helpers, bounds cycles and uses precise projection sites', () => {
  const helpers = file(
    'proofs/Maps.antt',
    ['walk : Type', 'walk = first {- hidden -}', 'first : Type', 'first = walk -- ignored'].join(
      '\n',
    ),
  );
  const graph = index([source, answer, helpers]);
  const nodes = proofTree(graph, graph.functions[0], 'returns', 'demo');
  assert.deepEqual(
    nodes.map((n) => n.label),
    [
      'returns',
      'follow',
      'walk',
      'first',
      'first',
      'walk',
      'walk',
      'known.requires.limit',
      'requires limit',
    ],
  );
  assert.deepEqual(
    nodes.map((n) => n.depth),
    [0, 1, 2, 3, 4, 5, 6, 1, 2],
  );
  assert.match(nodes[6].detail, /Cycle/);
  assert.equal(answer.doc.getText(nodes[1].range), 'follow');
  assert.equal(helpers.doc.getText(nodes[2].range), 'walk');
  assert.equal(source.doc.getText(nodes.at(-1)!.range), 'requires');
  assert.deepEqual(proofTree(graph, graph.functions[0], 'missing'), []);
});

test('ambiguous declarations stay clickable but do not select a transitive path', () => {
  const field = file(
    'proofs/Lib.antt',
    'pub lookup : lookup-needs\nlookup = record { returns = λ known. helper known.args; }',
  );
  const files = ['A', 'B'].map((n) =>
    file('proofs/' + n + '.antt', 'helper : Type\nhelper = known.wrong'),
  );
  const graph = index([source, field, ...files]);
  const nodes = proofTree(graph, graph.functions[0], 'returns', 'demo');
  assert.deepEqual(
    nodes.filter((n) => n.depth === 2).map((n) => n.uri),
    files.map((f) => f.doc.uri),
  );
  assert.ok(nodes.filter((n) => n.depth === 2).every((n) => n.detail.includes('Ambiguous')));
  assert.ok(!nodes.some((n) => n.label === 'known.wrong'));
});

test('a helper does not resolve its bound arguments as declarations', () => {
  const helper = file(
    'proofs/Maps.antt',
    'walk : Type\nwalk helper = let other = helper in other\nhelper : Type\nother : Type',
  );
  const graph = index([source, answer, helper]);
  const nodes = proofTree(graph, graph.functions[0], 'returns', 'demo');
  assert.ok(nodes.some((n) => n.label === 'walk'));
  assert.ok(!nodes.some((n) => ['other', 'helper'].includes(n.label)));
});

const vec = process.env.PROOFLINE_VEC;
test('upstream Node::sum links a helper, invariant and contract', { skip: !vec }, () => {
  const files = [
    'src/main.rt',
    'proofs/Nodes.antt',
    'proofs/Invariants.antt',
    'proofs/Invariants/Trees.antt',
    'specs/Lib.antt',
  ].map((n) => file(n, readFileSync(vec + '/' + n, 'utf8')));
  const graph = index(files);
  const owner = graph.functions.find((item) => item.path === 'impl Node::sum')!;
  const tree = proofTree(graph, owner, 'overflow_add-total', 'app');
  for (const [name, uri] of [
    ['with_this_child', 'Nodes.antt'],
    ['sum_from-next', 'Trees.antt'],
    ['loop-index', 'Invariants.antt'],
    ['requires', 'main.rt'],
  ]) {
    assert.ok(
      tree.some((n) => n.label === name && n.uri.endsWith(uri)),
      name,
    );
  }
  assert.ok(
    proofSearch(graph, '', 'conclusion: _ ≡ sum _').some((n) => n.label === 'with_this_child'),
  );
});

test('resolves a named argument without following a record field label as a helper', () => {
  const proof = file(
    'proofs/Lib.antt',
    'value : Type\npub lookup : lookup-needs\nlookup = record { returns = λ ctx. record { value = ctx.requires.limit; }; }',
  );
  const graph = index([source, proof]);
  assert.deepEqual(
    proofTree(graph, graph.functions[0], 'returns', 'demo').map((n) => n.label),
    ['returns', 'ctx.requires.limit', 'requires limit'],
  );
});

test('an explicit multiline import disambiguates a same-named declaration', () => {
  const proof = file(
    'proofs/Lib.antt',
    'from Rattle.demo.crate.proofs.A use other,\n    helper\npub lookup : lookup-needs\nlookup = record { returns = λ k. helper k.args; }',
  );
  const helpers = ['A', 'B'].map((n) =>
    file('proofs/' + n + '.antt', 'helper : Type\nhelper = Type'),
  );
  const graph = index([source, proof, ...helpers]);
  const targets = proofTree(graph, graph.functions[0], 'returns', 'demo').filter(
    (n) => n.depth === 2,
  );
  assert.deepEqual(
    targets.map((n) => n.uri),
    [helpers[0].doc.uri],
  );
});

test('a shadowing lambda, let or branch does not attribute its projection to the owner', () => {
  for (const body of [
    '(λ k. k.requires.limit) other',
    'let k = other in k.requires.limit',
    'elim other [ inl k ↦ k.requires.limit | inr x ↦ x ]',
  ]) {
    const proof = file(
      'proofs/Lib.antt',
      'pub lookup-returns : lookup-returns-goal\nlookup-returns k = ' + body,
    );
    const graph = index([source, proof]);
    const nodes = proofTree(graph, graph.functions[0], 'returns');
    assert.deepEqual(
      nodes.map((n) => n.label),
      ['returns'],
      body,
    );
  }
  const proof = file(
    'proofs/Lib.antt',
    'pub lookup-returns : lookup-returns-goal\nlookup-returns k = (λ k. k.requires.limit) k.requires.limit',
  );
  const graph = index([source, proof]);
  const nodes = proofTree(graph, graph.functions[0], 'returns');
  assert.equal(
    proof.doc.offsetAt(nodes[1].range.start),
    proof.text.lastIndexOf('k.requires.limit'),
  );
  assert.equal(nodes[2].label, 'requires limit');
});

test('imports only expand inside the active crate, including qualified aliases', () => {
  const helper = file('specs/Helpers.antt', 'pub distant : Type\ndistant = Type');
  for (const [line, term] of [
    ['from Rattle.other.specs.Helpers use distant', 'distant'],
    ['from Rattle.other.specs.Helpers use distant as alias', 'alias'],
    ['use Rattle.other.specs.Helpers as H', 'H.distant'],
  ]) {
    const proof = file(
      'proofs/Lib.antt',
      line + '\npub lookup : lookup-needs\nlookup = record { returns = λ k. ' + term + ' k.args; }',
    );
    const graph = index([source, proof, helper]);
    const resolves = (crate?: string) =>
      proofTree(graph, graph.functions[0], 'returns', crate).some((n) => n.uri === helper.doc.uri);
    assert.equal(resolves('demo'), false, line);
    assert.equal(resolves(), false, line);
    assert.equal(resolves('other'), true, line);
  }
});
