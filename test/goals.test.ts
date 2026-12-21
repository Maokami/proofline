import test from 'node:test';
import assert from 'node:assert/strict';
import { readGoals } from '../goals';

test('trial rows require exact source and owner, including prefix collisions', () => {
  const rows = (name: string, file: string) =>
    [
      'owner\terror: `' + name + '` has goals that proofs/ does not answer',
      'source\t/input/app/src/' + file + ':100:5',
      'given\tgiven invariant : Type',
      'goal\t102\tbound\tx < 256',
      'fact\tx : ℕ',
      'goal\t103\treturns\ttrue',
    ].join('\n');
  const text = [rows('add-other', 'lib.rt'), rows('add', 'lib.rt'), rows('add', 'other.rt')].join(
    '\n',
  );
  assert.deepEqual(readGoals(text, 'add', 'src/lib.rt'), [
    {
      name: 'bound',
      line: 102,
      claim: 'x < 256',
      facts: ['x : ℕ'],
      given: ['given invariant : Type'],
    },
    { name: 'returns', line: 103, claim: 'true', facts: [], given: ['given invariant : Type'] },
  ]);
});
