import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const [release, tree, entry, output] = process.argv.slice(2);
const layout = readFileSync(join(release, 'toolchain/steps/layout'), 'utf8');
function setting(key: string) {
  const value = layout.split('\n').find((line) => line.startsWith(key + '='));
  if (!value) throw Error('missing ' + key);
  return value.slice(key.length + 1);
}
const libs = setting('LIBRARY');
const depsForStd = setting('DEPS').split(',');
const args = [
  'build',
  '--unproved',
  '--threads',
  '2',
  '--crate-name',
  'proofline_driver',
  '--output',
  output,
  '--library-crates',
  libs,
];
for (const name of libs.split(','))
  args.push(
    name + '=' + join(release, 'toolchain/root', setting('BIN'), 'library', name, name + '.rti'),
  );
const seen = new Set<string>();
function visit(label: string): string {
  const [folder, explicit] = label.split(':');
  const name = explicit ?? folder.split('/').pop()!;
  if (folder.startsWith('library/') || seen.has(label)) return name;
  seen.add(label);
  const build = readFileSync(join(tree, folder, 'BUILD.bazel'), 'utf8');
  const rule = build.split('name = "' + name + '"')[1]?.split('\n)')[0];
  const deps = rule?.match(/deps\s*=\s*\[([^\]]*)\]/)?.[1];
  if (!deps) throw Error('No dependencies for ' + label);
  const inputs = [...deps.matchAll(/"\/\/([^"]+)"/g)].map((m) => visit(m[1]));
  args.push(
    name +
      '=' +
      [join(tree, folder, 'src/lib.rt'), ...new Set([...depsForStd, ...inputs])].join(','),
  );
  return name;
}
const imports = [
  'compiler/backend/link/versions:link_versions',
  'compiler/backend/bodies:mir_library',
  'compiler/cli/header:file_header',
  'compiler/resolve',
  'compiler/body',
  'compiler/borrowck',
  'compiler/proving/derivation',
  'compiler/types',
  'compiler/driver',
  'compiler/engine',
  'compiler/driver/files',
  'compiler/limits',
  'compiler/pool',
  'compiler/syntax',
].map(visit);
args.push('proofline_driver=' + [entry, ...depsForStd, ...imports].join(','));
execFileSync(join(release, 'bin/rattle'), args, { stdio: 'inherit' });
