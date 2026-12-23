import test from 'node:test';
import assert from 'node:assert/strict';
import { trialIssues } from '../trialIssues';

test('hole diagnostics match the actual excerpt and convert scalar positions to UTF-16', () => {
  const report = [
    'error: `f` has goals that proofs/ does not answer',
    '  --> /input/app/proofs/Lib.antt:2:4',
    '  |', '2 | 𝓁λ ?x', '  |    ^^', '',
    'error: this hole needs `ℕ`',
    '  --> /input/app/proofs/Lib.antt:2:4',
    '  |', '2 | 𝓁λ ?x', '  |    ^^', '    x : ℕ', '',
    'found 2 errors',
  ].join('\n');
  const data = new Map([['app/proofs/Lib.antt', '\n𝓁λ ?x']]);
  const issues = trialIssues(report, data);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].diagnostic.code, 'hole');
  assert.equal(issues[0].diagnostic.message, 'this hole needs `ℕ`\nx : ℕ');
  assert.deepEqual(issues[0].diagnostic.range, {
    start: {line: 1, character: 4}, end: {line: 1, character: 6},
  });
  assert.deepEqual(trialIssues(report.replaceAll('𝓁λ', 'ab'), data), []);
  assert.deepEqual(trialIssues(report.replaceAll('app/', 'deps/x/'), data), []);
});
