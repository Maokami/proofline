import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { corpus } from './operationCorpus';
import { classify, expected } from './operationLinks';

test('independent source labels reject the wrong occurrence, file and end column', () => {
  const probe = corpus.find((entry) => entry.program === 'probe')!;
  const text = fs.readFileSync('test/corpus/operation-links-v1/' + probe.file, 'utf8');
  const doc = TextDocument.create('file:///src/lib.rt', 'rattle', 1, text);
  const [first, second, , , multiline] = probe.sites.map((site) => expected(doc, site));
  assert.equal(doc.getText(first), doc.getText(second));
  assert.equal(doc.getText(multiline), 'child(\n        b)');
  assert.equal(multiline.cursor.line, multiline.start.line + 1);
  assert.equal(classify(first, { uri: doc.uri, range: first }), 'exact');
  assert.equal(classify(first, { uri: doc.uri, range: second }), 'wrong');
  assert.equal(classify(first, { uri: 'file:///other.rt', range: first }), 'wrong');
  assert.equal(classify(first, { uri: doc.uri, range: { start: first.start, end: second.end } }), 'wrong');
  const start = { line: first.start.line, character: 0 };
  assert.equal(classify(first, { uri: doc.uri, range: { start, end: start } }), 'lineOnly');
  assert.equal(classify({ ...first, generated: true }, { uri: doc.uri, range: first }), 'lineOnly');
  assert.equal(classify(first), 'missing');
});
