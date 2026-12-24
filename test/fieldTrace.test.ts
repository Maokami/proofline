import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { index } from '../navigation';
import { proofTrace } from '../proofTree';
import { moduleName, readTerms, unfoldings, unpackModule } from '../fieldTrace';

const mod = 'Rattle-demo-crate-proofs';
const proof = 'proofs/Lib.antt';
const helper = mod + '.step';
const owner = 'lookup';
const kernel = 'antt-checked-98/0.0.0/src-1cdaee743c7e0d3e0b822a8d11d51727b2d718601d1ad90746df933e35073cc1.bid-a50cdbd38d0714417a14c265d3ae7b8b3b07f72a';
const meta = {
  module: mod, library: mod, source: 'sha256:' + '0'.repeat(64), kind: 'module',
  content: 'sha256:' + '1'.repeat(64), seal: 'f'.repeat(64), header_warnings: [],
  format: 98, kernel, holes: [], refused_declarations: [], skipped_declarations: [],
};
const rows = [
  'sidefang-fields-v1', 'field\treturns', 'def\treturns\t' + helper, 'def\treturns\t' + helper,
  'field\tother', 'end', 'field\t@body', 'def\t@body\t' + helper, 'end', '',
].join('\n');

test('map only supported Rattle proof libraries, including nested Lib files', () => {
  assert.equal(moduleName('demo', 'proofs/Lib.antt'), mod);
  assert.equal(moduleName('demo', 'proofs/Sub/Lib.antt'), mod + '.Sub');
  assert.equal(moduleName('demo', 'proofs/Sub/Foo.antt'), mod + '.Sub.Foo');
  assert.equal(moduleName('demo', 'proofs/Invariants/Trees.antt'), 'Rattle-demo-crate-invariants.Trees');
  for (const path of ['proofs/Impls.antt', 'proofs/../bad.antt', 'proofs/A.B.antt', 'specs/Lib.antt'])
    assert.equal(moduleName('demo', path), undefined);
});

test('a trial must return one complete module for this source, owner and run', () => {
  const hash = (s: string) => createHash('sha256').update(s).digest('hex');
  const message = ['sidefang-trace-v1', mod, owner, hash('input'), hash('data'), 'ZGF0YQ==\n'].join('\t');
  const read = (s: string) => unpackModule(s, mod, owner, 'input').toString();
  assert.equal(read(message), 'data');
  for (const bad of [message + message, message.trimEnd(), message.replace('v1','v2'),
      message.replace(owner, 'other'), message.replace(mod, mod + '.old'),
      message.replace(hash('input'), hash('old')), message.replace(hash('data'), hash('other')),
      message.replace('ZGF0YQ==', 'ZGF0')]) assert.throws(() => read(bad));
});

test('module metadata rejects wrong kernels, holes, stale selections and declaration packs', () => {
  const header = [
    '--@ antt-checked 98', '--@ seal ' + meta.seal, '--@ kernel ' + kernel, '--@ module ' + mod,
    '--@ library ' + mod, '--@ source ' + meta.source, '--@ content ' + meta.content, '',
  ].join('\n');
  const text = header + '"' + mod + '.lookup.@unfolding" = (lam this_target (rec (returns (lam known z))))\n';
  const read = (changes = {}, listing = text) => unfoldings(
    JSON.stringify({ ...meta, ...changes }), listing, mod, owner);
  assert.deepEqual([...read().keys()], [owner]);
  for (const change of [{ module: mod + '.old' }, { kernel: 'other' }, { format: 97 },
      { kind: 'declarations' }, { refused_declarations: ['old'] }, { holes: [1] },
      { skipped_declarations: ['lookup'] }, { source: null }, { content: meta.source },
      { header_warnings: ['bad seal'] }, { seal: '0'.repeat(64) }]) assert.throws(() => read(change));
  assert.throws(() => read({}, text + text));
  assert.throws(() => read({}, text.replace('lookup', 'lookup-other')));
});

test('do not turn a missing field, truncated term or unsupported helper into an observed zero', () => {
  const read = (s: string) => readTerms(s, mod, proof, [owner, 'step'], 'returns');
  assert.equal(read(rows).field.get(helper), 2);
  assert.equal(read(rows).helpers.get('step')!.get(helper), 1);
  assert.equal(read(rows.split('field\t@body')[0] + 'unsupported\n').helpers.size, 0);
  assert.equal(readTerms(rows, mod, proof, [owner, 'step'], 'other').field.size, 0);
  assert.throws(() => readTerms(rows, mod, proof, [owner, owner], 'returns'));
  for (const bad of [rows.replace('field\tother', 'field\t@body'), rows.slice(0, -5), rows + 'end\n', rows.replace('field\tother', 'field\treturns'),
    rows.replace('fields-v1', 'fields-v0'), rows.replace('def\treturns', 'def\tother'),
    rows.replace('field\treturns', 'field\tnope'), 'sidefang-fields-v1\nunsupported\nunsupported\n'])
    assert.throws(() => read(bad));
});

function graph(answer: string, helpers = 'step : Type\nstep x = step x') {
  function file(name: string, text: string) {
    return scan(TextDocument.create('file:///crate/' + name, name.endsWith('.rt') ? 'rattle' : 'antt', 1, text));
  }
  return index([
    file('src/lib.rt', 'fn lookup(x: u8) -> u8 requires { x < 8 } { x }'),
    file('proofs/Lib.antt', [helpers, 'pub lookup : lookup-needs',
      'lookup = record { returns = λ known. ' + answer + '; }'].join('\n')),
  ]);
}

test('a source occurrence can have two, zero or unknown printed occurrences', () => {
  const g = graph('step known.requires');
  const printed = readTerms(rows, mod, proof, [owner, 'step'], 'returns');
  const trace = (terms?: typeof printed) => proofTrace('/crate', g, g.functions[0], 'returns', 'demo', terms);
  const first = trace(printed).items;
  assert.equal(first[0].written, 1);
  assert.equal(first[0].printed, 2);
  assert.equal(first[0].branch!.items[0].detail, 'Cycle');
  assert.equal(first[0].branch!.items[0].printed, 1);
  assert.equal(first[1].printed, undefined);
  const surplus = readTerms(rows.replaceAll('def\treturns\t' + helper + '\n', ''),
    mod, proof, [owner, 'step'], 'returns');
  assert.equal(trace(surplus).items[0].printed, 0);
  for (const bad of [{ name: 'other' }, { owner: 'other' }, { module: mod + '.Old' },
      { proof: 'proofs/Other.antt' }]) {
    const nodes = trace({ ...printed, ...bad }).items;
    assert.equal(nodes[0].printed, undefined);
    assert.equal(nodes[0].branch!.items[0].printed, undefined);
  }
  assert.equal(trace().items[0].printed, undefined);
  const twice = graph('step (step known.requires)');
  assert.equal(proofTrace('/crate', twice, twice.functions[0], 'returns', 'demo').items[0].written, 2);
});

test('two spellings of one definition share one occurrence count per parent', () => {
  const g = graph('local_step (A.step known.requires)', [
    'from Rattle.demo.crate.proofs.A use step as local_step',
    'use Rattle.demo.crate.proofs.A as A',
  ].join('\n'));
  const extra = scan(TextDocument.create('file:///crate/proofs/A.antt', 'antt', 1,
    'pub step : Type\nstep x = x'));
  const both = index([...g.files, extra]);
  const printed = readTerms(rows.replaceAll(helper, mod + '.A.step'), mod, proof, [owner, 'step'], 'returns');
  const refs = proofTrace('/crate', both, both.functions[0], 'returns', 'demo', printed).items;
  const found = refs.filter(r => r.declaration?.uri === extra.doc.uri);
  assert.equal(found.length, 1);
  assert.equal(found[0].written, 2);
  assert.equal(found[0].printed, 2);
  assert.equal(found[0].label, 'local_step / A.step');
});

test('two source declarations cannot inherit one printed count', () => {
  const g = graph('step known.requires', 'step : Type\nstep = a\nstep : Type\nstep = b');
  const [node] = proofTrace('/crate', g, g.functions[0], 'returns', 'demo',
    readTerms(rows, mod, proof, [owner, 'step'], 'returns')).items;
  assert.match(node.detail, /Ambiguous/);
  assert.equal(node.printed, undefined);
  assert.equal(node.branch, undefined);
});
