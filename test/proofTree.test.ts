import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { index } from '../navigation';
import { proofRefs } from '../proofRefs';
import { proofChildren, proofSummary, proofTree } from '../proofTree';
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
  const summary = proofSummary(graph, owner, 'overflow_add-total', 'app')!;
  assert.equal(
    summary.preview,
    'omega only (with_this_child known.at-sum-requires, known.requires, known.sum.ensures.value)',
  );
  assert.equal(files[1].doc.getText(summary.proof.range), 'overflow_add-total');
  assert.deepEqual(
    summary.helpers.map((r) => r.label),
    ['with_this_child'],
  );
  assert.deepEqual(
    summary.projections.map((r) => r.label),
    ['known.at-sum-requires', 'known.requires', 'known.sum.ensures.value'],
  );
  for (const ref of [...summary.helpers, ...summary.projections]) {
    assert.equal(ref.uri, files[1].doc.uri);
    assert.equal(files[1].doc.getText(ref.range), ref.label);
  }
  const root = proofChildren(graph, owner, 'overflow_add-total', 'app').items;
  assert.deepEqual(
    root.map((r) => r.path),
    [[0], [1], [2], [3]],
  );
  assert.deepEqual(
    root.map((r) => r.expandable),
    [true, false, false, false],
  );
  assert.equal(root[2].declaration?.uri, files[0].doc.uri);
  assert.equal(files[0].doc.getText(root[2].declaration!.range), 'requires');
  const nested = proofChildren(graph, owner, 'overflow_add-total', 'app', root[0].path).items;
  assert.equal(
    nested.find((r) => r.label === 'known.loop-index.invariant')?.declaration?.uri,
    files[2].doc.uri,
  );
  assert.equal(nested.find((r) => r.label === 'sum_from-next')?.declaration?.uri, files[3].doc.uri);
  assert.ok(nested.every((r, i) => r.depth === 2 && r.path[0] === 0 && r.path[1] === i));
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

test('compact dependencies resolve aliases once and read helper bodies only on expansion', () => {
  const helper = file('proofs/Maps.antt', 'pub walk : Type\nwalk = walk');
  const graph = index([source, answer, helper]);
  let reads = 0;
  const text = helper.text;
  Object.defineProperty(helper, 'text', {
    get() {
      reads++;
      return text;
    },
  });
  const children = (path: number[]) =>
    proofChildren(graph, graph.functions[0], 'returns', 'demo', path).items;
  const summary = proofSummary(graph, graph.functions[0], 'returns', 'demo')!;
  assert.deepEqual(
    summary.helpers.map((r) => r.label),
    ['follow'],
  );
  const root = children([]);
  assert.deepEqual(
    root.map((r) => r.label),
    ['follow', 'known.requires.limit'],
  );
  assert.equal(answer.doc.getText(root[0].range), 'follow');
  assert.equal(helper.doc.getText(root[0].declaration!.range), 'walk');
  assert.equal(reads, 0);
  const [cycle] = children([0]);
  assert.ok(reads > 0);
  assert.equal(cycle.detail, 'Cycle');
  assert.equal(cycle.expandable, false);
  for (const path of [[0, 0], [1], [-1], [1.5], [2], [99]]) assert.deepEqual(children(path), []);
});

test('summary respects scope, binder spelling, masking and qualified imports', () => {
  const proof = file(
    'proofs/Lib.antt',
    [
      'use Rattle.demo.crate.proofs.Maps as M',
      'from Rattle.other.crate.proofs.Maps use walk as elsewhere',
      'outer : Type',
      'local : Type',
      'arm : Type',
      'inner : Type',
      'pub lookup {𝓁} : (g : _) → lookup-needs {𝓁} g',
      'lookup outer = record {',
      '  returns = λ ctx. let local = outer in',
      '    (λ inner. inner ctx.args) (λ ctx. ctx.wrong)',
      '    (elim local [ inl arm ↦ arm | inr x ↦ x ])',
      '    M.walk ctx.requires.limit {- ctx.hidden -} ctx.args',
      '    elsewhere future unrelated M.hidden "ctx.not-a-reference";',
      '  next = λ ctx. ctx.next;',
      '}',
      'future : Type',
    ].join('\n'),
  );
  const helper = file('proofs/Maps.antt', 'pub walk : Type\npub unrelated : Type\nhidden : Type');
  const graph = index([source, proof, helper]);
  const summary = proofSummary(graph, graph.functions[0], 'returns', 'demo')!;
  assert.deepEqual(
    summary.projections.map((r) => r.label),
    ['ctx.args', 'ctx.requires.limit'],
  );
  assert.deepEqual(
    summary.helpers.map((r) => r.label),
    ['M.walk'],
  );
  assert.equal(summary.helpers[0].declaration?.uri, helper.doc.uri);
  assert.equal([...summary.preview].length, 108);
  assert.ok(summary.preview.endsWith('…'));
  assert.equal(proofSummary(graph, graph.functions[0], 'missing'), undefined);
});

test('a branch binder only hides its own helper occurrences', () => {
  for (const pattern of [
    'HERE (elim x [ inl helper ↦ helper | inr y ↦ y ])',
    'elim x [ inl helper ↦ helper | inr y ↦ HERE y ]',
    'elim x [ inl y ↦ HERE y | inr helper ↦ helper ]',
    '(elim x [ inl helper ↦ helper | inr y ↦ y ]) HERE',
    '(λ helper. helper) HERE',
    '(let helper = y in helper) HERE',
    'elim x [ inl helper ↦ helper | inr y ↦ y ]',
  ]) {
    const head = 'helper : Type\nhelper = Type\npub lookup : lookup-needs\nlookup = record { returns = λ k. ';
    const proof = file('proofs/Lib.antt', head + pattern.replace('HERE', 'helper') + '; }');
    const graph = index([source, proof]);
    const owner = graph.functions[0];
    const expected = pattern.includes('HERE') ? [head.length + pattern.indexOf('HERE')] : [];
    for (const refs of [
      proofSummary(graph, owner, 'returns')!.helpers,
      proofChildren(graph, owner, 'returns').items,
      proofRefs(graph, owner, 'returns'),
    ]) {
      const sites = refs.filter((r) => r.label === 'helper').map((r) => proof.doc.offsetAt(r.range.start));
      assert.deepEqual(sites, expected, pattern);
    }
  }
});

test('ambiguous helpers expand to declaration locations only', () => {
  const helper = file(
    'proofs/Maps.antt',
    'pub walk : Type\nwalk = walk\npub walk : Type\nwalk = walk',
  );
  const graph = index([source, answer, helper]);
  const owner = graph.functions[0];
  assert.deepEqual(proofSummary(graph, owner, 'returns', 'demo')?.helpers, []);
  const [first] = proofChildren(graph, owner, 'returns', 'demo').items;
  assert.equal(first.declaration, undefined);
  assert.equal(first.expandable, true);
  const choices = proofChildren(graph, owner, 'returns', 'demo', first.path).items;
  assert.deepEqual(
    choices.map((r) => r.range.start.line),
    [0, 2],
  );
  assert.ok(choices.every((r) => !r.expandable && r.detail.includes('Ambiguous')));
  assert.deepEqual(proofChildren(graph, owner, 'returns', 'demo', [0, 0]).items, []);
});

test('wide and deep dependencies are bounded', () => {
  const chain = Array.from({ length: 12 }, (_, i) => 'h' + i + ' : Type\nh' + i + ' = h' + (i - 1));
  const projections = Array.from({ length: 100 }, (_, i) => 'ctx.p' + i);
  const proof = file(
    'proofs/Lib.antt',
    [
      ...chain,
      'pub lookup-returns : lookup-returns-goal',
      'lookup-returns ctx = h11 ' + projections.join(' '),
    ].join('\n'),
  );
  const graph = index([source, proof]);
  const owner = graph.functions[0];
  assert.equal(proofSummary(graph, owner, 'returns')?.truncated, true);
  const root = proofChildren(graph, owner, 'returns');
  assert.equal(root.truncated, true);
  assert.equal(root.items.length, 80);
  const leaf = proofChildren(graph, owner, 'returns', 'demo', Array(7).fill(0)).items[0];
  assert.equal(leaf.detail, 'Depth limit');
  assert.equal(leaf.expandable, false);
  assert.deepEqual(proofChildren(graph, owner, 'returns', 'demo', leaf.path).items, []);
});
