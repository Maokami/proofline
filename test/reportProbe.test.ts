import assert from 'node:assert/strict';
import test from 'node:test';
import { observation } from '../tools/report-probe';

const header = "error: `f` has goals that proofs/ doesn't answer";
const raw = header + '\ngoal unknown : True\n\nfound 1 error\n';
const rows = 'owner\t' + header + '\ngoal\t0\tunknown\tTrue\n';
const run = (text: string, reader: string) => observation('replay', 'f', text, reader);

test('report probe keeps an unlocated claim without manufacturing semantic data', () => {
  const report = run(raw, rows);
  assert.equal(report.version, 'proofline.trial-observation.v1');
  assert.equal(report.evidence, 'synthetic-replay');
  assert.equal(report.diagnosticSite, null);
  assert.equal(report.raw, raw);
  const [goal] = report.observations;
  assert.equal(goal.reportedLine, null);
  assert.equal(goal.claimText, 'True');
  const lineOnly = run(raw.replace('unknown :', 'unknown, line 9 :'), rows.replace('\t0\t', '\t9\t'));
  assert.equal(lineOnly.diagnosticSite, null);
  assert.equal(lineOnly.observations[0].reportedLine, 9);
  for (const key of ['answer', 'semanticClaim', 'point', 'operationSpan'] as const)
    assert.equal(goal[key], null);
});

test('inferred lines stay separate and a manual entry has no inherited record', () => {
  const subject = '-- the contract of `closure`, from its body:\n  private : T\nreturns, line 8 : v\n';
  const log = header + '\n' + subject + '-- the goals of `f`:\n  x : T\n' +
    'goal ordinary : P\nby hand special : Entry → Q\n\nfound 1 error\n';
  const input = 'owner\t' + header + '\nscope\ngoal\t0\tordinary\tP\nfact\tx : T\nhand\t0\tspecial\tEntry → Q\n';
  const result = run(log, input);
  assert.deepEqual(result.inferredContracts, [{subject: 'closure', lines: ['  private : T', 'returns, line 8 : v']}]);
  assert.deepEqual(result.observations[0].context?.facts, ['x : T']);
  assert.equal(result.observations[1].context, null);
  assert.throws(() => run(log, input.replace('scope\n', '')));
});

test('shared invariant advice is neither the owner nor an actual answer', () => {
  const log = "error: these invariants of its values aren't proved\n  P\n  P\n" +
    'answer them all in proofs/, as `pub S-invariants : S-invariants-goal`\n\nfound 1 error\n';
  const result = run(log, '');
  assert.equal(result.reportedOwner, null);
  assert.equal(result.sharedAnswerSuggestion, 'S-invariants');
  assert.equal(result.readerGoalCount, 0);
  assert.deepEqual(result.observations.map(o => [o.claimText, o.answer]), [['P', null], ['P', null]]);
  assert.throws(() => run(log.replace('S-invariants-goal', 'T-invariants-goal'), ''));
});

test('probe rejects oversized, incomplete, unrecognized and mismatched captures', () => {
  for (const text of [raw + raw, raw.slice(0, -1), raw.replace('goal ', 'unknown '),
    raw.replace('True', 'False'), raw.replace('True', 'x'.repeat(262144))])
    assert.throws(() => run(text, rows));
  for (const input of ['', rows + rows, rows.replace('`f`', '`g`'), rows.replace('\t0\t', '\t9\t'),
    rows.replace('True', 'x'.repeat(8 * 1024 * 1024))])
    assert.throws(() => run(raw, input));
});
