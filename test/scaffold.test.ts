import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { index } from '../navigation';
import { scaffold } from '../scaffold';
import { Compiler } from '../compiler';
import { ProofGoals } from '../goals';
import { Workbench } from '../workbench';
import { proofField } from '../proofRefs';

function file(name: string, text: string) {
  return scan(TextDocument.create('file:///crate/' + name, name.endsWith('.rt') ? 'rattle' : 'antt', 1, text));
}
const source = file('src/main.rt', 'fn add() { let mut n = 1; n += 1; }');
const header = 'from Rattle.app.crate.needs use add-needs\npub add {𝓁} : add-needs {𝓁}\nadd = record {\n';
const goal = 'overflow_add-n';
const record = header + '  returns = λ k. record { x = tt; };\n}\n';
function draft(text: string, lib = 'pub mod Numbers', crate = 'app') {
  const graph = index([source, file('proofs/Lib.antt', lib), file('proofs/Numbers.antt', text)]);
  return scaffold('/crate', graph, graph.functions[0], goal, crate);
}

test('literal record insertion skips nested fields and comments and preserves indentation', () => {
  const data = record.replace('  returns', ' -- overflow_add-n = tt;\n    returns');
  const proposal = draft(data);
  assert(proposal);
  assert.equal(proposal.draft.text, '    overflow_add-n = ?goal;');
  assert.equal(proposal.proof.range.start.line, 5);
  assert.equal(proposal.proof.uri, 'file:///crate/proofs/Numbers.antt');
  assert.deepEqual(draft(data.replaceAll('\n', '\r\n')), proposal);
  assert.notEqual(draft(record)?.draft.digest, proposal.draft.digest);
  assert(draft(header + '}'));
  assert(draft(record.replace('{ x = tt; }', '{\n    x = tt;\n  }')));
  assert(draft(record.replace('record { x = tt; }', 'let x : A = y in x')));
  assert.equal(draft(record.replace('x = tt;', 'x = ?goal; y = ?goal2;'))?.draft.text,
    '  overflow_add-n = ?goal3;');
});

test('no proposal for ambiguous ownership, named answers or uncertain record syntax', () => {
  for (const text of [
    record.replace('λ k. record { x = tt; }', 'tt overflow_add-n = tt'),
    record.replace('returns', goal), record.replace('returns', goal).replace('λ k. ', ''),
    record.replace('  returns', '  x = tt\n  overflow_add-n = tt;\n  returns'),
    record + record, record.replace('};', '}'), record.replace(' = record {', ' = record old {'),
    record.replace('pub add', 'add'), record.replace('app.', 'other.'), record.replace('add =', 'add x ='),
    record.replace('  returns', '  extra = tt;\n  extra = tt;\n  returns'), record + 'where',
    record + '\npub add-overflow_add-n {𝓁} : add-overflow_add-n-goal {𝓁}',
    record.replace('add-needs\n', 'add-needs\nfrom Other use T as add-needs\n'),
    record.replace('add-needs\n', 'add-needs\nfrom Other {𝓁} use T as add-needs\n'),
  ]) assert.equal(draft(text), undefined, text);
  for (const imported of [
    'pub from Other use manual as add-by_hand',
    'pub from Other {𝓁} use manual as add-by_hand',
    'pub from Other {op = ◌·◌} use manual as add-overflow_add-n',
    'unfoldable pub from Other {0} use manual as add-by_hand',
    'pub from Other {record { a = b; }} use manual as add',
    'pub from Other use «add-by_hand»',
    'pub from Other use manual as «add-by_hand»',
    'pub use Other.manual as add-by_hand',
    'pub from Other use\n    manual, proof as add-overflow_add-n',
    'pub from Other use some_name as add',
    'pub from Other use *',
  ]) assert.equal(draft(record, 'pub mod Numbers\n' + imported), undefined, imported);
  assert(draft(record, 'pub mod Numbers\npub from Rattle.app.crate.proofs.Numbers use add'));
  assert(draft(record, 'pub mod Numbers\npub from Other {𝓁} use unrelated'));
  assert.equal(draft(record, 'mod Numbers'), undefined);
  assert.equal(draft(record, 'pub mod Numbers', 'elsewhere'), undefined);
});

const vec = process.env.PROOFLINE_VEC;
test('vec::Node::sum can insert a missing record field alongside a same-name invariant', { skip: !vec }, () => {
  const files = ['src/main.rt', 'proofs/Lib.antt', 'proofs/Nodes.antt', 'proofs/Invariants.antt']
    .map((name) => file(name, fs.readFileSync(vec + '/' + name, 'utf8').replace(/^  overflow_add-total = .*\n/m, '')));
  const graph = index(files);
  const owner = graph.byKey.get('impl-Node-sum')!;
  const name = 'overflow_add-total';
  const draft = scaffold('/crate', graph, owner, name, 'app');
  assert(draft);
  const doc = files[2].doc;
  const offset = doc.offsetAt(draft.proof.range.start);
  const text = doc.getText();
  files[2] = file('proofs/Nodes.antt', text.slice(0, offset) + draft.draft.text + '\n' + text.slice(offset));
  const updated = index(files);
  assert.equal(proofField(updated.byKey.get('impl-Node-sum')!, name)?.body, '?goal');
  assert.equal(scaffold('/crate', updated, updated.byKey.get('impl-Node-sum')!, name, 'app'), undefined);
});

test('Workbench needs an unambiguous typed operation and an attached crate before drafting', async (t) => {
  for (const key of ['PROOFLINE_TOOLCHAIN', 'PROOFLINE_WORKSPACE']) {
    const old = process.env[key];
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
  process.env.PROOFLINE_TOOLCHAIN = '/mock';
  delete process.env.PROOFLINE_WORKSPACE;
  const trials = new ProofGoals();
  let detached = false;
  trials.query = async () => ({
    status: 'trial', crate: 'app', detached,
    goals: [{ name: goal, line: 1, claim: 'test', facts: [], given: [], hints: [] }],
    timeline: [{ line: 1, name: goal, facts: 0, given: 0, added: [], removed: [] }],
  });
  const step = ['step', 'src/main.rt', 3, source.text.indexOf('n +='), 6, 'compute', goal].join('\t');
  const position = source.doc.positionAt(source.text.indexOf('+='));
  async function pair(steps: string[], proof?: string) {
    const compiler = new Compiler('/mock');
    compiler.check = async () => [...steps, 'ok'];
    const graph = index(proof ? [source, file('proofs/Lib.antt', proof)] : [source]);
    return new Workbench(trials, compiler).pair('/crate', graph, source, position);
  }
  const pending = await pair([step], record);
  assert('draft' in pending && pending.draft);
  const absent = await pair([step]);
  assert('missing' in absent && !('draft' in absent));
  const done = record.replace('returns', goal);
  const found = await pair([step], done);
  assert('proof' in found && !('draft' in found));
  const ambiguous = await pair([step, step], done);
  assert('goalsOnly' in ambiguous && ambiguous.goalsOnly);
  assert(!('draft' in await pair([], record)));
  detached = true;
  assert(!('draft' in await pair([step], record)));
});
