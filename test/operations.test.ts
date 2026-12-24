import assert from 'node:assert/strict';
import test from 'node:test';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { index } from '../navigation';
import { operations as match, operationAtCursor, stepAnchor, stepsFor } from '../operations';

const source = '// 𝓁한\r\nfn f() { n += child(a); n += child(b); }';
const file = 'src/lib.rt';
const doc = TextDocument.create('file:///' + file, 'rattle', 1, source);
const owner = index([scan(doc)]).functions[0];
const at = (value: string) => Buffer.byteLength(source.slice(0, source.indexOf(value)).replaceAll('\r\n', '\n'));
const step = (value: string, label: string, kind = 'call') =>
  ['step', file, at('f()'), at(value), Buffer.byteLength(value), kind, label].join('\t');
const rows = [
  step('child(a)', 'child'), step('child(b)', 'child-2'),
  step('n += child(b)', 'overflow_add-n-2', 'compute'),
];
function operations(input: string[], file: string, fn: typeof owner, goals: { name: string; line: number }[]) {
  return match(stepsFor(input, file, fn), goals);
}
const goals = ['child-requires', 'child-2-requires', 'child-2-smaller', 'overflow_add-n-2']
  .map((name) => ({ line: 2, name }));

test('compiler spans disambiguate repeated calls, group obligations and keep UTF-16 coordinates', () => {
  const ops = operations(rows, file, owner, goals);
  const pick = (word: string) => operationAtCursor(ops, doc.positionAt(source.indexOf(word)));
  assert.deepEqual(pick('child(a)')?.goals, ['child-requires']);
  assert.deepEqual(pick('child(b)')?.goals, ['child-2-requires', 'child-2-smaller']);
  assert.equal(doc.getText(pick('n += child(b)')!.range), 'n += child(b)');
  assert.equal(pick(';'), undefined);
});

test('do not manufacture operation spans for ambiguous or inconsistent evidence', () => {
  assert.deepEqual(operations([...rows, ...rows], file, owner, goals), []);
  assert.deepEqual(operations(rows, file, owner, [...goals, ...goals]), []);
  assert.deepEqual(operations(rows, file, owner, goals.map((g) => ({ ...g, line: 1 }))), []);
  assert.deepEqual(operations(rows, 'other', owner, goals), []);
  assert.deepEqual(operations([step('f()', 'child')], file, owner, goals), []);
  const same = operations([rows[0], step('child(a)', 'child-2')], file, owner, goals);
  assert.deepEqual(same, []);
});

test('a macro invocation cannot claim an exact step or fall through to its enclosing operation', () => {
  const steps = stepsFor([rows[2], step('child(b)', 'check!abort')], file, owner);
  const ops = match(steps, [...goals, { line: 2, name: 'check!abort-ends' }]);
  assert.deepEqual(ops.map((op) => op.goals), [['overflow_add-n-2']]);
  assert.equal(operationAtCursor(steps, doc.positionAt(source.indexOf('child(b)'))), undefined);
});


test('a reverse jump lands on the requested operation in a nested expression', () => {
  const source = 'fn sum() { n += xs.at(i).sum(); }';
  const doc = TextDocument.create('file:///src/lib.rt', 'rattle', 1, source);
  const owner = index([scan(doc)]).functions[0];
  const row = (text: string, label: string, kind = 'call') =>
    ['step', file, '3', source.indexOf(text), text.length, kind, label].join('\t');
  const steps = stepsFor([
    row('n += xs.at(i).sum()', 'overflow_add-n', 'compute'),
    row('xs.at(i)', 'at'), row('xs.at(i).sum()', 'sum'),
  ], file, owner);
  assert.deepEqual(steps.map((s) => stepAnchor(owner, s, steps)?.character),
    ['+=', 'at(', 'sum('].map((text) => source.lastIndexOf(text)));
});
