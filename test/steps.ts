import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { Compiler } from '../compiler';
import { ProofGoals } from '../goals';
import { Workbench } from '../workbench';
import { scan } from '../language';
import { index } from '../navigation';

const source = `fn child(x: u8) -> u8 requires { x < 200 } { x }
pub fn f(a: u8, b: u8) -> u8 {
    let mut n = 0u8;
    /* 한글 𝓁 */ n += child(a); n += child(b);
    n += child(
        a); n += child(b);
    n
}
`;

async function check() {
  const driver = process.env.PROOFLINE_DRIVER;
  assert(driver && process.env.PROOFLINE_TOOLCHAIN, 'Set PROOFLINE_DRIVER and PROOFLINE_TOOLCHAIN');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proofline-steps-'));
  process.env.PROOFLINE_WORKSPACE = root;
  const compiler = new Compiler(driver);
  try {
    fs.writeFileSync(path.join(root, 'BUILD'), 'rattle_library(name = "app", deps = ["//library/std"])');
    const file = path.join(root, 'src/lib.rt');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, source);
    const doc = TextDocument.create(URI.file(file).toString(), 'rattle', 1, source);
    const parsed = scan(doc);
    const graph = index([parsed]);
    const bench = new Workbench(new ProofGoals(), compiler);
    async function expectStep(start: number, span: string, cursor: string, name: string) {
      assert(start >= 0 && span.includes(cursor));
      const position = doc.positionAt(start + span.indexOf(cursor));
      const result = await bench.query(root, graph, parsed, position, false);
      assert('focus' in result, result.status);
      assert.deepEqual(result.focus, [name], result.status);
      assert.equal(result.preferred, name);
      const goal = result.goals.find((g) => g.name === name);
      assert(goal, `Expected ${name}, got ${result.goals.map((g) => g.name)}`);
      assert('source' in goal && goal.source && goal.step, 'Expected a compiler step');
      assert.equal(goal.source.uri, doc.uri);
      const range = goal.source.range;
      assert.equal(doc.getText(range), span);
      assert.equal(Buffer.byteLength(source.slice(0, doc.offsetAt(range.start))),
        Buffer.byteLength(source.slice(0, start)));
      assert.equal(doc.offsetAt(range.end), start + span.length);
    }
    await expectStep(source.indexOf('n += child(a)'), 'n += child(a)', '+=', 'overflow_add-n');
    await expectStep(source.indexOf('child(a)'), 'child(a)', 'child', 'child-requires');
    await expectStep(source.indexOf('n += child(b)'), 'n += child(b)', '+=', 'overflow_add-n-2');
    await expectStep(source.indexOf('child(b)'), 'child(b)', 'child', 'child-2-requires');
    await expectStep(source.lastIndexOf('child(b)'), 'child(b)', 'child', 'child-4-requires');
    await expectStep(source.indexOf('child(\n'), 'child(\n        a)', 'a', 'child-3-requires');
    console.log('Compiler step selection passed for repeated operations and multiline arguments');
  } finally {
    compiler.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

void check();
