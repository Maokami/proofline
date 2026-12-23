import fs from 'node:fs';
import path from 'node:path';

// Only literal local labels in a trusted Bazel workspace. Never evaluate Starlark.
export function dependencies(
  root: string,
  workspace = process.env.PROOFLINE_WORKSPACE,
  locations = new Map<string, string>(),
  trial?: { crate: string; graph?: Map<string, string[]> },
) {
  const sources = new Map<string, string>();
  if (!workspace || !path.isAbsolute(workspace)) return sources;
  const base = fs.realpathSync(workspace);
  const inside = (file: string) => file === base || file.startsWith(base + path.sep);
  if (!inside(fs.realpathSync(root))) return sources;
  let budget = 8 * 1024 * 1024;
  const seen = new Set<string>();
  const active = new Set<string>();
  const crates = new Set<string>();
  function read(file: string) {
    const name = fs.realpathSync(file);
    const stat = fs.statSync(name);
    if (!inside(name) || !stat.isFile() || stat.size > 1024 * 1024 || (budget -= stat.size) < 0)
      throw Error('Unsupported dependency file ' + file);
    return fs.readFileSync(name, 'utf8').replaceAll('\r\n', '\n');
  }
  function walk(dir: string, name: string, sub = '', tree = 'src') {
    const source = path.join(dir, tree, sub);
    if (!inside(fs.realpathSync(source)) || fs.lstatSync(source).isSymbolicLink())
      throw Error('Invalid dependency source');
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      if (!/^[\w.-]+$/.test(entry.name) || entry.name.startsWith('.')) continue;
      const file = path.join(sub, entry.name);
      if (entry.isDirectory() && file.split('/').length < 12) walk(dir, name, file, tree);
      if (
        (entry.isFile() || entry.isSymbolicLink()) &&
        file.endsWith(tree === 'src' ? '.rt' : '.antt')
      ) {
        if (
          !fs.realpathSync(path.join(source, entry.name)).endsWith(tree === 'src' ? '.rt' : '.antt')
        )
          throw Error('Invalid source target');
        if (sources.size >= 500) throw Error('Dependency file limit');
        const key = 'deps/' + name + '/' + tree + '/' + file;
        const target = path.join(source, entry.name);
        locations.set(key, target);
        sources.set(key, read(target));
      }
    }
  }
  function visit(dir: string, requested?: string) {
    const id = dir + ':' + (requested ?? '');
    if (active.has(id)) throw Error('Cyclic source dependency');
    if (seen.has(id)) return;
    if (seen.size >= 64) throw Error('Dependency crate limit');
    active.add(id);
    seen.add(id);
    const build = ['BUILD.bazel', 'BUILD']
      .map((n) => path.join(dir, n))
      .find((p) => fs.existsSync(p));
    if (!build) {
      if (requested) throw Error('Missing BUILD for ' + requested);
      return;
    }
    const text = read(build).replace(/#.*$/gm, '');
    const rules = [
      ...text.matchAll(/\b(?:rattle_library|rattle_binary|program_test)\s*\(([^()]*)\)/g),
    ].map((m) => m[1]);
    if (!rules.length && !requested) {
      if (trial && /\b(?:rattle_library|rattle_binary|program_test)\s*\(/.test(text))
        throw Error('Unsupported computed BUILD rule in ' + dir);
      return;
    }
    const rule = requested
      ? rules.find((r) => r.match(/\bname\s*=\s*"([\w-]+)"/)?.[1] === requested)
      : rules.length === 1
        ? rules[0]
        : undefined;
    if (!rule) throw Error('Ambiguous or unsupported BUILD rule in ' + dir);
    if (trial && !requested)
      trial.crate = rule.match(/\bname\s*=\s*"([\w-]+)"/)?.[1] ?? trial.crate;
    if (
      trial &&
      /\b(?:crate_features|crate_name|const_eval|axioms|sliced|srcs|specs|proofs|lemmas|unproved|proved)\s*=/.test(rule)
    )
      throw Error('Unsupported proof BUILD settings in ' + dir);
    const direct = new Set<string>();
    const list = rule.match(/\bdeps\s*=\s*\[([^\]]*)\]\s*(?:,|$)/)?.[1];
    if (list === undefined && /\bdeps\s*=/.test(rule)) throw Error('Expected literal dependencies');
    for (const label of (list ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)) {
      const match = label.match(/^"\/\/([\w-]+(?:\/[\w-]+)*)(?::(\w+))?"$/);
      if (!match) throw Error('Unsupported dependency ' + label);
      if (/^library\/(core|os|std|heap|global|access|alloc)$/.test(match[1])) continue;
      const name = match[2] ?? path.basename(match[1]);
      if (!/^\w+$/.test(name)) throw Error('Invalid crate name');
      direct.add(name);
      visit(path.join(base, match[1]), name);
    }
    if (trial?.graph) trial.graph.set(requested ?? trial.crate, [...direct]);
    active.delete(id);
    if (requested) {
      if (crates.has(requested)) throw Error('Duplicate crate name ' + requested);
      crates.add(requested);
      walk(dir, requested);
      if (trial) {
        for (const tree of ['specs', 'lemmas', 'proofs']) {
          if (fs.existsSync(path.join(dir, tree))) walk(dir, requested, '', tree);
        }
      }
      if (!sources.has('deps/' + requested + '/src/lib.rt'))
        throw Error('Expected src/lib.rt for ' + requested);
    }
  }
  visit(fs.realpathSync(root));
  return sources;
}

export function sameSnapshot(a: Map<string, string>, b: Map<string, string>) {
  return a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
}
