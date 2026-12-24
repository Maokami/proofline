import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareTerms, guide } from '../engine/host';

const recording: {
  line: string;
  goals: { name: string; operation: string; facts: string[] }[];
  answers: { field: string; term: string; line: number }[];
} = JSON.parse(readFileSync('site/vec.json', 'utf8'));

test('the browser example matches all four answers and rejects a repeated candidate', () => {
  const fields = recording.answers.map(answer => answer.field);
  const goals = recording.goals;
  assert.deepEqual(goals.map(goal => goal.operation), ['at', 'sum()', 'sum()', '+=']);
  const lines = goals.map(goal => recording.answers[guide(goal.name, fields).focus].line);
  assert.deepEqual(lines, [64, 65, 66, 70]);
  assert.equal(guide(goals[3].name, fields.concat(goals[3].name)).focus, -1);
  const changes = goals.slice(1).map((goal, index) =>
    compareTerms(goals[index].facts, goal.facts).added.map(fact => fact.split(' : ')[0]));
  assert.deepEqual(changes, [['at'], [], ['sum']]);
});

test('the static example includes the source line and the recorded addition proof', () => {
  const html = readFileSync('site/index.html', 'utf8');
  const source = html.match(/<code id="operation">(.+)<\/code>/)?.[1];
  assert.equal(source?.replace(/<[^>]*>/g, ''), recording.line);
  const addition = recording.answers.find(answer => answer.field === 'overflow_add-total')!;
  assert.ok(html.includes(addition.term));
  assert.ok(html.includes('Nodes.antt#L' + addition.line));
});
