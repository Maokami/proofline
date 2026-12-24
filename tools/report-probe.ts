// Offline experiment for the pinned corpus. Input is one paired diagnostic and
// v2 stream from the same invocation. Never consumed as editor or proof state.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { readGoals } from '../goals';

const limit = 256 * 1024;
const rowLimit = 8 * 1024 * 1024;
const shared = "error: these invariants of its values aren't proved";
const file = 'src/lib.rt';

function positive(s: string) {
  const n = Number(s);
  assert(Number.isSafeInteger(n) && n > 0);
  return n;
}

export function observation(crate: string, prefix: string, raw: string, rows: string) {
  assert(Buffer.byteLength(raw) < limit && Buffer.byteLength(rows) < rowLimit);
  assert(raw.endsWith('\n\nfound 1 error\n') && raw.match(/^error: /gm)?.length === 1);
  const [header, ...lines] = raw.slice(0, -'\n\nfound 1 error\n'.length).split('\n');
  const site = /^ +--> \/input\/app\/src\/lib\.rt:([1-9]\d*):([1-9]\d*)$/.exec(lines[0]);
  const diagnosticSite = site ? { file, line: positive(site[1]), column: positive(site[2]) } : null;
  if (site) {
    assert(/^ +\|$/.test(lines[1]) && lines[2].trimStart().startsWith(site[1] + ' | '));
    assert(/^ +\| +\^+$/.test(lines[3]));
  }
  const body = lines.slice(site ? 4 : 0).map((line) => {
    if (site) assert(line.startsWith('    '));
    return line.slice(site ? 4 : 0);
  });
  const base = {
    version: 'proofline.trial-observation.v1',
    pin: '3237c1496bb7566637d2bacf51c67d8c984d4e56',
    evidence: crate === 'replay' ? 'synthetic-replay' : 'formatted-trial',
    request: { crate, prefix, mode: 'generated' },
    diagnosticSite,
    raw,
  };
  const unavailable = { operationSpan: null, point: null, semanticClaim: null, answer: null };
  if (header === shared) {
    assert.equal(rows, '');
    const hint = /^answer them all in proofs\/, as `pub ([\w-]+) : \1-goal`$/.exec(body.pop() ?? '');
    assert(hint && body.length && body.every((line) => /^  \S/.test(line)));
    return {
      ...base, reportedOwner: null, inferredContracts: [], readerGoalCount: 0,
      sharedAnswerSuggestion: hint[1],
      observations: body.map((line) => ({
        ...unavailable, kind: 'shared-invariant-line', name: null, reportedLine: null,
        claimText: line.slice(2), context: null,
      })),
    };
  }

  const owner = /^error: `([^`]+)` has goals that (?:proofs\/ doesn't answer|its tactic doesn't prove)$/.exec(header);
  assert(owner && rows.startsWith('owner\t' + header + '\n') && rows.match(/^owner\t/gm)?.length === 1);
  assert.equal(rows.match(/^source\t/gm)?.length ?? 0, site ? 1 : 0);
  if (site) assert(rows.startsWith('owner\t' + header + '\nsource\t' + lines[0].trim().slice(4) + '\n'));
  const inferredContracts = [];
  let index = 0;
  while (body[index]?.startsWith('-- the contract of ')) {
    const subject = /^-- the contract of `([^`]+)`, from its body:$/.exec(body[index++]);
    assert(subject);
    const start = index;
    while (index < body.length && !body[index].startsWith('-- the ')) index++;
    assert(index > start);
    inferredContracts.push({ subject: subject[1], lines: body.slice(start, index) });
  }
  if (inferredContracts.length) assert.equal(body[index++], '-- the goals of `' + owner[1] + '`:');
  assert.equal(rows.match(/^scope$/gm)?.length ?? 0, inferredContracts.length ? 1 : 0);

  const printed = body.slice(index).filter((s) => /^(goal |by hand )/.test(s));
  const tags = rows.split('\n').filter((row) => /^(goal|hand)\t/.test(row));
  const goals = readGoals(rows, owner[1], file);
  assert(goals.length > 0 && printed.length === goals.length && tags.length === goals.length);
  const observations = goals.map((goal, i) => {
    const manual = printed[i].startsWith('by hand ');
    const [tag, value] = tags[i].split('\t');
    assert.equal(tag, manual ? 'hand' : 'goal');
    const reportedLine = value === '0' ? null : positive(value);
    if (manual) assert.equal(reportedLine, null);
    const line = reportedLine ? ', line ' + reportedLine : '';
    assert.equal(printed[i], (manual ? 'by hand ' : 'goal ') + goal.name + line + ' : ' + goal.claim);
    return {
      ...unavailable, kind: manual ? 'manual' : 'generated', name: goal.name,
      reportedLine, claimText: goal.claim,
      context: manual ? null : { basis: 'reader-v2', facts: goal.facts, given: goal.given },
      hints: manual ? [] : goal.hints,
    };
  });
  return {
    ...base, reportedOwner: owner[1], inferredContracts, readerGoalCount: goals.length,
    sharedAnswerSuggestion: null, observations,
  };
}

if (require.main === module) {
  const [crate, prefix, log, output] = process.argv.slice(2);
  assert(statSync(log).size < limit && statSync(output).size < rowLimit);
  const result = observation(crate, prefix, readFileSync(log, 'utf8'), readFileSync(output, 'utf8'));
  const kinds = result.observations.map((g) => g.kind);
  if (crate === 'block') {
    assert.deepEqual(kinds, [...Array(6).fill('generated'), 'manual']);
    assert.equal(result.observations.at(-1)?.name, 'first_zero-read');
  } else if (crate === 'inferred') {
    assert.equal(result.inferredContracts.length, 1);
    assert.deepEqual(result.observations.map((g) => g.reportedLine), [16, 16]);
    assert(!result.observations.some((g) => g.context?.facts.some((f) => f.includes('parameter-1'))));
  } else if (crate === 'shared') {
    assert.equal(result.sharedAnswerSuggestion, 'EVENS-invariants');
    assert.deepEqual(kinds, ['shared-invariant-line', 'shared-invariant-line']);
  } else {
    assert.equal(crate, 'replay');
    assert.equal(result.diagnosticSite, null);
    assert.equal(result.observations[0].reportedLine, null);
  }
  console.log(JSON.stringify(result));
}
