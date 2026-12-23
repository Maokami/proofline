import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Compiler, driverProject } from '../compiler';

async function check() {
  const driver = process.env.PROOFLINE_DRIVER;
  assert(driver, 'Set PROOFLINE_DRIVER');
  const compiler = new Compiler(driver);
  const base = mkdtempSync(join(tmpdir(), 'proofline-edges-'));
  process.env.PROOFLINE_WORKSPACE = base;
  function library(name: string, deps: string[], code: string) {
    const dir = join(base, name);
    mkdirSync(join(dir, 'src'), { recursive: true });
    const labels = deps.map((dep) => '//' + dep);
    writeFileSync(join(dir, 'BUILD'),
      `rattle_library(name = "${name}", deps = ${JSON.stringify(labels)})`);
    writeFileSync(join(dir, 'src/lib.rt'), code);
  }
  try {
    library('leaf', [], 'pub fn first() -> bool { true }');
    library('middle', ['leaf'], 'pub fn next() -> bool { leaf::first() }');
    const run = (deps: string[], expression: string) => {
      const code = `pub fn entry() -> bool { ${expression} }`;
      library('tested', deps, code);
      const src = new Map([['src/lib.rt', code]]);
      return compiler.check(src, driverProject(join(base, 'tested'), src));
    };
    const valid = await run(['middle'], 'middle::next()');
    assert.equal(valid.at(-1), 'ok', valid.join('\n'));
    assert.ok(valid.some((r) => r.endsWith('\ttested::entry')));
    assert.equal((await run(['middle'], 'leaf::first()')).at(-1), 'failed');
    assert.equal((await run(['middle', 'leaf'], 'leaf::first()')).at(-1), 'ok');
    assert.equal((await run(['middle'], 'leaf::first()')).at(-1), 'failed');
    console.log('Incremental driver respects the root name and direct dependency changes');
  } finally {
    compiler.stop();
    rmSync(base, { recursive: true, force: true });
  }
}
void check();
