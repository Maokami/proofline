import assert from 'node:assert/strict';
import { Compiler } from '../compiler';

const session = new Compiler(process.argv[2]);
const check = (text: string) => session.check(new Map([['src/lib.rt', text]]));
async function smoke() {
  const [first, broken, fixed] = await Promise.all([
    check('pub fn abc() {}'),
    check('pub fn bad() -> bool { 1 }'),
    check('pub fn fixed() {}'),
  ]);
  console.log(first, broken, fixed);
  assert.equal(first.at(-1), 'ok');
  assert.ok(first.some((row) => row.endsWith('\tabc')));
  assert.equal(broken.at(-1), 'failed');
  assert.equal(fixed.at(-1), 'ok');
  assert.ok(fixed.some((row) => row.endsWith('\tfixed')));
}
smoke().finally(() => session.stop());
