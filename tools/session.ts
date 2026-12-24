import assert from 'node:assert/strict';
import { Compiler } from '../compiler';

const session = new Compiler(process.argv[2], process.argv.slice(3));
const check = (text: string) => session.check(new Map([['src/lib.rt', text]]));
async function smoke() {
  const [first, broken, fixed] = await Promise.all([
    check('pub fn abc() {}'),
    check('pub fn bad() -> bool { 1 }'),
    check('pub fn fixed() -> bool { helper::value() }'),
  ]);
  console.log(first, broken, fixed);
  assert.equal(first.at(-1), 'ok');
  assert.ok(first.some((row) => row.endsWith('\tabc')));
  assert.equal(broken.at(-1), 'failed');
  assert.equal(fixed.at(-1), 'ok');
  assert.ok(fixed.some((row) => row.endsWith('\tfixed')));
  assert.ok(fixed.some((row) => row.endsWith('helper::value')));
  const generic =
    'pub trait Gives { fn give(&self) -> bool; } pub fn run<T: Gives>(x: &T) -> bool { x.give() }';
  const trait = await check(generic);
  console.log(trait);
  assert.equal(trait.at(-1), 'ok');
  assert.deepEqual(trait.filter((row) => row.startsWith('call\t')), [
    `call\tsrc/lib.rt\t${generic.indexOf('run<')}\t3\ttrait app::Gives::give`,
  ]);
  assert.deepEqual(trait.filter((row) => row.startsWith('site\t')), [
    `site\tsrc/lib.rt\t${generic.indexOf('x.give()')}\t8\tapp::Gives::give`,
  ]);
  const concrete = await check(
    'pub trait Gives { fn give(&self) -> bool; } pub struct X {} impl Gives for X { fn give(&self) -> bool { true } } pub fn run(x: &X) -> bool { x.give() }',
  );
  assert.ok(
    concrete.some(
      (row) => row.startsWith('call\t') && row.endsWith('impl app::impl-Gives-for-X::give'),
    ),
  );
  if (process.env.PROOFLINE_STDLIB) {
    const standard = await check('pub fn xs() -> Vec<u8> { Vec::new() }');
    assert.equal(standard.at(-1), 'ok');
    assert.ok(standard.some((row) => row.includes('alloc::vec::')));
  }
  const macro = await check(
    '#[macro_export] macro_rules! yes { () => { true }; } pub fn run() -> bool { crate::yes!() }',
  );
  console.log(macro);
  assert.equal(macro.at(-1), 'ok');
  assert.ok(macro.some((row) => row.startsWith('body\t') && row.includes('true')));
}
smoke().finally(() => session.stop());
