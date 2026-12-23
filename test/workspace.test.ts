import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { dependencies } from '../workspace';

test('source dependencies follow literal local labels in build order within the trusted root', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'proofline-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const base = join(tmp, 'repo');
  const app = join(base, 'app');
  const build = (name: string, labels: string[]) => {
    const dir = join(base, name);
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(
      join(dir, 'BUILD.bazel'),
      'rattle_library(name = "' + name + '", deps = ' + JSON.stringify(labels) + ')',
    );
    writeFileSync(join(dir, 'src/lib.rt'), 'pub fn test() {}');
  };
  build('app', ['//lib', '//other:other']);
  build('lib', ['//other', '//library/std']);
  build('other', []);
  assert.deepEqual(
    [...dependencies(app, base).keys()],
    ['deps/other/src/lib.rt', 'deps/lib/src/lib.rt'],
  );
  mkdirSync(join(base, 'lib/specs'));
  writeFileSync(join(base, 'lib/specs/Lib.antt'), 'spec');
  const meta = { crate: '' };
  const trial = dependencies(app, base, new Map(), meta);
  assert.equal(meta.crate, 'app');
  assert.equal(trial.get('deps/lib/specs/Lib.antt'), 'spec');
  assert.equal(dependencies(app, base).size, 2);
  assert.equal(dependencies(app, join(base, 'lib')).size, 0);
  build('shared', []);
  writeFileSync(
    join(base, 'shared/BUILD.bazel'),
    'rattle_library(name = "first")\nrattle_library(name = "second")',
  );
  build('app', ['//shared:first', '//shared:second']);
  assert.deepEqual(
    [...dependencies(app, base).keys()],
    ['deps/first/src/lib.rt', 'deps/second/src/lib.rt'],
  );
  build('app', ['//lib']);
  build('other', ['//lib']);
  assert.throws(() => dependencies(app, base), /Cyclic/);
  build('other', []);
  writeFileSync(join(tmp, 'outside.rt'), 'outside');
  symlinkSync(join(tmp, 'outside.rt'), join(base, 'lib/src/link.rt'));
  assert.throws(() => dependencies(app, base), /Unsupported/);
});

test('trials keep direct edges distinct from transitive and sibling dependencies', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'proofline-graph-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function rule(name: string, deps: string) {
    mkdirSync(join(dir, name, 'src'), { recursive: true });
    writeFileSync(join(dir, name, 'src/lib.rt'), '');
    writeFileSync(join(dir, name, 'BUILD'), `rattle_library(name = "${name}", deps = ${deps})`);
  }
  rule('app', '["//left", "//right"]');
  rule('left', '["//leaf"]');
  rule('leaf', '[]');
  rule('right', '["//library/std"]');
  const meta = { crate: 'app', graph: new Map<string, string[]>() };
  const read = () => dependencies(join(dir, 'app'), dir, new Map(), meta);
  read();
  assert.deepEqual([...meta.graph], [
    ['leaf', []], ['left', ['leaf']], ['right', []], ['app', ['left', 'right']],
  ]);
  rule('app', '["//left"] + EXTRA');
  assert.throws(read, /literal dependencies/);
  rule('app', 'select({})');
  assert.throws(read, /computed BUILD/);
  rule('app', '[], crate_features = ["custom"]');
  assert.throws(read, /Unsupported proof BUILD/);
});
