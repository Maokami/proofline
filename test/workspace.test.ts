import { driverProject, sameProject } from '../compiler';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { dependencies, type TrialMeta } from '../workspace';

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
  assert.deepEqual(
    [...meta.graph],
    [
      ['leaf', []],
      ['left', ['leaf']],
      ['right', []],
      ['app', ['left', 'right']],
    ],
  );
  const previous = process.env.PROOFLINE_WORKSPACE;
  process.env.PROOFLINE_WORKSPACE = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.PROOFLINE_WORKSPACE;
    else process.env.PROOFLINE_WORKSPACE = previous;
  });
  const target = () => driverProject(join(dir, 'app'), new Map([['src/lib.rt', '']]));
  const before = target();
  assert.deepEqual(before.args, [
    'leaf=deps/leaf/src/lib.rt,', 'left=deps/left/src/lib.rt,leaf',
    'right=deps/right/src/lib.rt,', '@root=app,left,right',
  ]);
  rule('right', '["//leaf"]');
  assert.ok(!sameProject(before, target()), 'changed edges restart the driver even with identical files');
  rule('app', '["//left"] + EXTRA');
  assert.throws(read, /literal dependencies/);
  rule('app', 'select({})');
  assert.throws(read, /computed BUILD/);
  rule('app', '[], crate_features = ["custom"]');
  assert.throws(read, /Unsupported proof BUILD/);
});

test('the engine uses only the pinned libraries under the literal @rattle rules', (t) => {
  const meta: TrialMeta = { crate: 'app', graph: new Map() };
  const root = process.cwd();
  assert.equal(dependencies(join(root, 'engine'), root, new Map(), meta).size, 0);
  assert.equal(meta.detached, false);
  assert.equal(meta.root, 'src/main.rt');
  assert.deepEqual([...meta.graph!], [['proofline', []]]);

  const dir = mkdtempSync(join(tmpdir(), 'sidefang-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const external = 'load("@rattle//bazel:rules.bzl", "rattle_binary")';
  const read = (load: string, dep: string) => {
    writeFileSync(join(dir, 'BUILD'), load + '\nrattle_binary(name = "tool", deps = ["' + dep + '"])');
    return dependencies(dir, dir, new Map(), meta);
  };
  assert.equal(read(external, '@rattle//library/std:std').size, 0);
  for (const invalid of [
    '@rattle//library/std:other', '@rattle//compiler/cli', '@rattle//local',
    '@other//library/std', '@rattle//library/unknown', '//library/std',
  ]) assert.throws(() => read(external, invalid), /Unsupported/, invalid);
  assert.throws(() => read('', '@rattle//library/std'), /Unsupported/);
  assert.throws(() => read(external.replace('@rattle', '@other'), '@rattle//library/std'), /Unsupported/);
});

test('proof requests distinguish detached snapshots from unsupported workspace targets', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'proofline-target-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = join(dir, 'app');
  const lib = join(dir, 'lib');
  for (const root of [app, lib]) mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(app, 'src/main.rt'), '');
  writeFileSync(join(lib, 'src/lib.rt'), '');
  const meta: TrialMeta = { crate: 'app', graph: new Map() };
  const read = () => dependencies(app, dir, new Map(), meta);
  assert.throws(read, /Missing BUILD/);
  assert.throws(() => dependencies(app, 'relative', new Map(), meta), /absolute/);
  const build = (text: string) => writeFileSync(join(app, 'BUILD'), text);
  const target =
    'program_test(name = "demo", deps = ["//lib", "//library/std",], status = 33, optimize_too = True, root = "src/main.rt",)';
  build('# top\nload("//tests:defs.bzl", "program_test")\n' + target + ' # trailing');
  writeFileSync(join(lib, 'BUILD'), 'rattle_library(name = "lib", root = "src/lib.rt")');
  assert.equal(read().size, 1);
  assert.equal(meta.detached, false);
  assert.equal(meta.root, 'src/main.rt');
  assert.equal(meta.crate, 'demo');
  assert.deepEqual(
    [...meta.graph!],
    [
      ['lib', []],
      ['demo', ['lib']],
    ],
  );
  for (const workspace of ['', lib]) {
    assert.equal(dependencies(app, workspace, new Map(), meta).size, 0);
    assert.equal(meta.detached, true);
    assert.equal(meta.root, undefined);
    assert.equal(meta.graph!.size, 0);
  }
  for (const invalid of [
    '',
    'custom_binary(name = "demo")',
    'rattle_binary()',
    'rattle_library(name = "demo")',
    target + '\nrattle_binary(name = "other", deps = select({}))',
    'load("//foreign:rules.bzl", "program_test")\n' + target,
    'rattle_binary(name = "demo", name = "other")',
    'rattle_binary(name = "demo", deps = ["//library/std:other"])',
    'rattle_binary(name = "demo", deps = ["//lib",,])',
  ]) {
    build(invalid);
    assert.throws(read, Error, invalid);
  }
  for (const attr of [
    'root = "src/custom.rt"',
    'crate_edition = "2018"',
    'crate_env = {}',
    'processor = "other"',
    'uses_core = False',
    'debug_assertions = True',
    'rust_deps = []',
    'cc_deps = []',
    'unknown = True',
  ]) {
    build(`rattle_binary(name = "demo", ${attr})`);
    assert.throws(read, Error, attr);
  }
  build('rattle_binary(name = "demo", deps = ["//lib"])');
  writeFileSync(join(lib, 'BUILD'), 'rattle_binary(name = "lib")');
  assert.throws(read, /library dependency/);
  writeFileSync(join(lib, 'BUILD'), 'rattle_library(name = "lib", root = "src/other.rt")');
  assert.throws(read, /Unsupported proof BUILD/);
  writeFileSync(join(lib, 'BUILD'), 'rattle_library(name = "lib")');
  writeFileSync(join(lib, 'src/BUILD'), '');
  assert.throws(read, /Unsupported dependency entry/);
});
