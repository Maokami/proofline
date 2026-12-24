import test from 'node:test';
import assert from 'node:assert/strict';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { scan } from '../language';
import { Compiler, byteOffset, compilerDiagnostics, delta, snapshot } from '../compiler';

test('compiler body bounds use original comment bytes in a normalized snapshot', () => {
  const input = '// 앞 🐍\r\nfn sum() {\r\n  // 끝\r\n  x += 1;\r\n}';
  const file = scan(TextDocument.create('file:///crate/src/lib.rt', 'rattle', 1, input));
  const [fn] = file.functions;
  const snapshot = Buffer.from(input.replaceAll('\r\n', '\n'));
  assert.equal(byteOffset(file, fn.body), snapshot.indexOf('{'));
  assert.equal(byteOffset(file, fn.until + 1), snapshot.length);
});

test('send only in-crate source buffers, preserving tabs and blank lines', () => {
  const files = ['src/lib.rt', 'src/foo.rt', '../src/foo.rt', 'specs/Lib.antt', 'src/x\t.rt'].map(
    (path) =>
      scan(
        TextDocument.create(
          'file:///project/' + path.replace('\t', '%09'),
          path.endsWith('rt') ? 'rattle' : 'antt',
          1,
          'a\tb\r\n\r\n',
        ),
      ),
  );
  const next = snapshot('/project', files);
  const old = new Map([
    ['src/foo.rt', 'a\tb\n\n'],
    ['src/old.rt', 'old'],
  ]);
  assert.deepEqual([...next.keys()], ['src/lib.rt', 'src/foo.rt']);
  assert.equal(
    delta(old, next, 'src/lib.rt'),
    'remove\tsrc/old.rt\n3\tsrc/lib.rt\na\tb\n\n\ncheck\tsrc/lib.rt\n',
  );
  assert.equal(delta(next, next, 'src/lib.rt'), 'check\tsrc/lib.rt\n');
});

test('reject ambiguous roots before starting the driver and recover from spawn errors', async () => {
  const driver = new Compiler('/missing/sidefang-driver');
  const source = new Map([
    ['src/lib.rt', ''],
    ['src/main.rt', ''],
  ]);
  await assert.rejects(driver.check(source), /Expected one crate/);
  source.delete('src/main.rt');
  await assert.rejects(driver.check(source), /ENOENT/);
  await assert.rejects(driver.check(source), /ENOENT/);
});

test('map normalized UTF-8 diagnostic spans to UTF-16 columns in the matching module', () => {
  const text = '가\n𝓁 → bad';
  const rows = [
    'error\tsrc/lib.rt\t13\t3\ttype mismatch',
    'error\tsrc/lib.rt\t60\t0\tinvalid',
    'error\tother.rt\t0\t0\twrong module',
  ];
  const result = compilerDiagnostics(rows, 'src/lib.rt', text);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].range, {
    start: { line: 1, character: 5 },
    end: { line: 1, character: 8 },
  });
});
