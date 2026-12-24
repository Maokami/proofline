import test from 'node:test';
import assert from 'node:assert/strict';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan, complete } from '../language';

function parse(text: string, lang = 'rattle') {
  return scan(TextDocument.create('file:///test', lang, 1, text));
}
test('declarations ignore comments, strings, raw strings and character literals', () => {
  const f = parse(
    '/* { /* fn omitted() */ } */\npub async fn go() {\n let x = r#" " } "#;\n let y = \'}\'; // }\n}',
  );
  assert.deepEqual(f.diagnostics, []);
  assert.deepEqual(
    f.symbols.map((s) => s.name),
    ['go'],
  );
  assert.deepEqual(
    f.locals.map((s) => s.name),
    ['x', 'y'],
  );
  assert.deepEqual(complete(f, 10, []), []);
});
test('local parameter spans and contract completions', () => {
  const f = parse('fn inc(mut x: u8) -> u8\n ensures { result ≡ x + 1 }\n{ x+1 }');
  assert.equal(f.locals[0].selectionRange.start.character, 11);
  const labels = (at: number) => complete(f, at, []).map((c) => c.label);
  assert(labels(f.text.indexOf('result')).includes('x'));
  assert(labels(f.text.indexOf('result')).includes('omega'));
  assert(!labels(f.text.indexOf('x+1')).includes('omega'));
  assert.equal(
    [...f.tokens()].find((t) => t.name === 'x+1'),
    undefined,
  );
});
test('binding ranges select the captured name after modifiers and incomplete declarations', () => {
  const text = 'fn f(x: u8, mut ut: u8) { let = 0; let mut et = ut; et }';
  const f = parse(text);
  assert.deepEqual(
    f.locals.map((local) => [local.name, local.from, f.doc.getText(local.selectionRange)]),
    [
      ['x', text.indexOf('x:'), 'x'],
      ['ut', text.indexOf('ut:'), 'ut'],
      ['et', text.indexOf('et = ut'), 'et'],
    ],
  );
});
test('UTF-16 diagnostics and nested comments', () => {
  const f = parse('😀 {- ( {- } -} -} ⦃', 'antt');
  assert.equal(f.diagnostics.length, 1);
  assert.equal(f.diagnostics[0].range.start.character, f.text.length - 1);
  assert.match(f.diagnostics[0].message, /⦄/);
  assert.equal(parse('/*').diagnostics.length, 1);
});
test('AnTT names include Unicode, hyphens and mixfix parts', () => {
  const f = parse(
    'pub data Tree : Type 0 where\n  leaf : Tree\nabbrev pub mirror-twice {𝓁} : Tree → Tree\nmirror-twice x = x\n◌+◌ : Tree → Tree → Tree\n-- no : Type 0',
    'antt',
  );
  assert.deepEqual(
    f.symbols.map((s) => s.name),
    ['Tree', 'leaf', 'mirror-twice', '◌+◌'],
  );
  assert.equal([...f.tokens()].filter((t) => t.name === 'mirror-twice').length, 2);
});
test('ghost import aliases and module paths', () => {
  const f = parse(
    'ghost { from Rattle.demo.specs.Machine use slot as word };\nghost { use Rattle.demo.specs.Twins as twin };',
  );
  assert.deepEqual(f.imports.get('word'), { path: '/specs/Machine.antt', name: 'slot' });
  assert.equal(f.modules.get('twin'), '/specs/Twins.antt');
});
test('completion replaces the full backslash prefix', () => {
  const f = parse('f : ℕ \\to', 'antt');
  const edit = complete(f, f.text.length, []).find((c) => c.label === '\\to')?.textEdit;
  assert.ok(edit);
  assert.equal(edit.newText, '→');
  assert.equal(f.doc.getText(edit.range), '\\to');
});
