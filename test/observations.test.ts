import assert from 'node:assert/strict';
import test from 'node:test';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { ProofGoals } from '../goals';
import { scan } from '../language';
import { index } from '../navigation';
import { Observations } from '../observations';
import { Workbench } from '../workbench';

const context = { revision: 3, crate: 'app', owner: 'f', file: 'src/main.rt', mode: 'generated' } as const;
const scope = { start: { line: 1, character: 0 }, end: { line: 5, character: 0 } };
const goal = { line: 3, name: 'returns' };

test('an occurrence belongs to a specific trial, owner, file, revision and mode', () => {
  const observations = new Observations();
  const rows = [{ name: 'call-requires', line: 3 }, goal];
  const id = observations.record(context, scope, rows).get(goal.name)!;
  assert.equal(id.occurrence, 2);
  assert(observations.matches(3, 'f', goal.name, id));
  assert(!observations.matches(3, 'other', goal.name, id));
  assert(!observations.matches(3, 'f', 'call-requires', id));
  assert(!observations.matches(4, 'f', goal.name, id));
  for (const change of [{ crate: 'other' }, { owner: 'other' }, { file: 'src/lib.rt' },
    { name: 'other' }, { line: 4 }, { occurrence: 1 }, { revision: 4 }, { mode: 'remaining' as const }])
    assert(!observations.matches(3, 'f', goal.name, { ...id, ...change }));
  observations.record({ ...context, mode: 'remaining' }, scope, [goal]);
  assert(observations.matches(3, 'f', goal.name, id));
  observations.record({ ...context, revision: 4 }, scope, [goal]);
  assert.equal(observations.record(context, scope, rows).size, 0);
  assert(!observations.matches(3, 'f', goal.name, id));
});

test('missing lines, out-of-scope and duplicate names cannot acquire an identity', () => {
  const observations = new Observations();
  const id = observations.record(context, scope, [goal]).get(goal.name)!;
  for (const rows of [[goal, goal], [goal, { ...goal, line: 4 }], [goal, { ...goal, line: 0 }],
    [{ ...goal, line: 1 }], [{ ...goal, line: 7 }], [{ ...goal, missingSource: true }]]) {
    assert.equal(observations.record(context, scope, rows).size, 0);
    assert(!observations.matches(3, 'f', goal.name, id));
  }
});

test('a unique line-only obligation round trips across source and answer, ambiguous and stale replies do not', async () => {
  const source = scan(TextDocument.create('file:///crate/src/main.rt', 'rattle', 1, 'fn f() -> u8 {\n\n  1\n}'));
  const proof = scan(TextDocument.create('file:///crate/proofs/Lib.antt', 'antt', 1,
    'from Rattle.app.crate.needs use f-needs\npub f {𝓁} : f-needs {𝓁}\nf = record { returns = λ known. refl; }'));
  const graph = index([source, proof]);
  const trials = new ProofGoals();
  let duplicate = false;
  const row = { ...goal, facts: 0, given: 0, added: [], removed: [] };
  trials.query = async () => ({
    status: 'trial', crate: 'app', detached: false,
    goals: [{ ...goal, claim: 'test', facts: [], given: [], hints: [] }],
    timeline: duplicate ? [row, row] : [row],
  });
  const bench = new Workbench(trials);
  const at = { line: 2, character: 2 };
  const result = await bench.query('/crate', graph, source, at, false, undefined, undefined, 8);
  assert('timeline' in result && result.timeline);
  const id = result.goals[0].observation;
  assert(id && id.revision === 8);
  assert.deepEqual(result.timeline[0].observation, id);
  assert.deepEqual(result.goals[0].source!.range.start, { line: 2, character: 0 });
  const answer = proof.doc.positionAt(proof.text.indexOf('returns'));
  const pair = await bench.pair('/crate', graph, proof, answer, undefined, 8);
  assert('observation' in pair && 'proof' in pair);
  assert.deepEqual(pair.observation, id);
  let checks = 0;
  const stale = await bench.pair('/crate', graph, proof, answer, () => ++checks === 1, 8);
  assert(!('observation' in stale));
  duplicate = true;
  const ambiguous = await bench.query('/crate', graph, source, at, false, undefined, undefined, 8);
  assert('timeline' in ambiguous && ambiguous.timeline);
  assert(ambiguous.goals[0].source && !ambiguous.goals[0].proof && !ambiguous.goals[0].observation);
  assert(!('observation' in await bench.pair('/crate', graph, proof, answer, undefined, 8)));
});
