import fs from 'node:fs';
import path from 'node:path';

export type TrialMeta = {
  crate: string;
  graph?: Map<string, string[]>;
  detached?: boolean;
  root?: 'src/lib.rt' | 'src/main.rt';
};

// Consume the entire BUILD file. A partial match could silently select a
// different crate or drop compiler options from the theorem request.
function proofRule(text: string, dir: string, requested: string | undefined, meta: TrialMeta) {
  const input = text.replace(/"[^"\\\n]*"|#[^\n]*/g, (s) => (s.startsWith('#') ? '' : s)).trim();
  const call = input.match(
    /^(?:load\s*\(([^()]*)\)\s*)?(rattle_library|rattle_binary|program_test)\s*\(([^()]*)\)$/,
  );
  if (!call) throw Error('Unsupported or computed BUILD rule in ' + dir);
  const [, imports, kind, body] = call;
  let externalRules = false;
  if (imports !== undefined) {
    const module = kind === 'program_test' ? '//tests:defs.bzl' : '//bazel:rules.bzl';
    const load = imports.replace(/,\s*$/, '').split(',').map((s) => s.trim()).join(',');
    externalRules = kind !== 'program_test' && load === `"@rattle${module}","${kind}"`;
    if (!externalRules && load !== `"${module}","${kind}"`)
      throw Error('Unsupported BUILD load in ' + dir);
  }
  if (requested && kind !== 'rattle_library') throw Error('Expected library dependency in ' + dir);
  const root = kind === 'rattle_library' ? 'src/lib.rt' : 'src/main.rt';
  const attrs = new Map<string, string>();
  const arg = /\s*(\w+)\s*=\s*(\[[^\]]*\]|"[^"\\\n]*"|\w+)\s*(?:,|$)/y;
  const end = body.trimEnd().length;
  for (let i = 0; i < end; i = arg.lastIndex) {
    arg.lastIndex = i;
    const match = arg.exec(body);
    if (!match) throw Error('Expected literal dependencies and BUILD attributes in ' + dir);
    const [, key, value] = match;
    if (attrs.has(key)) throw Error('Duplicate BUILD attribute ' + key);
    attrs.set(key, value);
    if (key === 'name' && /^"[a-zA-Z_]\w*"$/.test(value)) continue;
    if (key === 'deps' && /^\[[^\]]*\]$/.test(value)) continue;
    if (key === 'root' && value === '"' + root + '"') continue;
    if (kind === 'program_test' && key === 'status' && /^\d+$/.test(value)) continue;
    if (kind === 'program_test' && key === 'optimize_too' && /^(True|False)$/.test(value)) continue;
    throw Error('Unsupported proof BUILD setting ' + key + ' in ' + dir);
  }
  const name = attrs.get('name')?.slice(1, -1);
  if (!name || (requested && name !== requested)) throw Error('Missing BUILD target in ' + dir);
  for (const file of ['src/main.rt', 'src/lib.rt', 'src/main.rs', 'src/lib.rs']) {
    if (file !== root && fs.existsSync(path.join(dir, file)))
      throw Error('Unsupported or ambiguous crate root in ' + dir);
  }
  if (!requested) {
    meta.crate = name;
    meta.root = root;
  }
  const list = (attrs.get('deps') ?? '[]').slice(1, -1).trim();
  if (/^,|,\s*,/.test(list)) throw Error('Expected literal dependencies');
  return { list, externalRules };
}

// Literal workspace labels and the pinned Rattle libraries only. Never evaluate Starlark.
export function dependencies(
  root: string,
  workspace = process.env.PROOFLINE_WORKSPACE,
  locations = new Map<string, string>(),
  trial?: TrialMeta,
) {
  const sources = new Map<string, string>();
  if (trial) {
    trial.detached = true;
    trial.graph?.clear();
    delete trial.root;
  }
  if (!workspace) return sources;
  if (!path.isAbsolute(workspace)) {
    if (trial) throw Error('Expected an absolute SIDEFANG_WORKSPACE');
    return sources;
  }
  const base = fs.realpathSync(workspace);
  const inside = (file: string) => file === base || file.startsWith(base + path.sep);
  if (!inside(fs.realpathSync(root))) return sources;
  if (trial) trial.detached = false;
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
      const invalid = !/^[\w.-]+$/.test(entry.name) || entry.name.startsWith('.');
      if (
        trial &&
        ((entry.isSymbolicLink() && !entry.name.endsWith(tree === 'src' ? '.rt' : '.antt')) ||
          ['BUILD', 'BUILD.bazel'].includes(entry.name) ||
          (entry.isDirectory() && (invalid || sub.split('/').length >= 11)) ||
          (invalid && /\.(rt|antt)$/.test(entry.name)) ||
          entry.name.endsWith('.rs'))
      )
        throw Error('Unsupported dependency entry ' + path.join(source, entry.name));
      if (invalid) continue;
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
      if (trial || requested) throw Error('Missing BUILD for ' + (requested ?? dir));
      return;
    }
    let list: string | undefined;
    let externalRules = false;
    if (trial) {
      ({ list, externalRules } = proofRule(read(build), dir, requested, trial));
    } else {
      const text = read(build).replace(/#.*$/gm, '');
      const rules = [
        ...text.matchAll(/\b(?:rattle_library|rattle_binary|program_test)\s*\(([^()]*)\)/g),
      ].map((m) => m[1]);
      if (!rules.length && !requested) return;
      const rule = requested
        ? rules.find((r) => r.match(/\bname\s*=\s*"([\w-]+)"/)?.[1] === requested)
        : rules.length === 1
          ? rules[0]
          : undefined;
      if (!rule) throw Error('Ambiguous or unsupported BUILD rule in ' + dir);
      list = rule.match(/\bdeps\s*=\s*\[([^\]]*)\]\s*(?:,|$)/)?.[1];
      if (list === undefined && /\bdeps\s*=/.test(rule))
        throw Error('Expected literal dependencies');
    }
    const direct = new Set<string>();
    for (const label of (list ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)) {
      const external = label.startsWith('"@rattle//');
      const local = external ? label.replace('"@rattle//', '"//') : label;
      const match = local.match(/^"\/\/([\w-]+(?:\/[\w-]+)*)(?::(\w+))?"$/);
      if (!match) throw Error('Unsupported dependency ' + label);
      if (/^library\/(core|os|std|heap|global|access|alloc)$/.test(match[1])) {
        if (external !== externalRules || (trial && match[2] && match[2] !== path.basename(match[1])))
          throw Error('Unsupported pinned dependency ' + label);
        continue;
      }
      if (external) throw Error('Unsupported dependency ' + label);
      const name = match[2] ?? path.basename(match[1]);
      if (!/^\w+$/.test(name)) throw Error('Invalid crate name');
      if (trial && (direct.has(name) || name === trial.crate))
        throw Error('Duplicate crate name ' + name);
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

export function project(root: string, src: Map<string, string>) {
  const meta: TrialMeta = { crate: 'app', graph: new Map() };
  const locations = new Map<string, string>();
  const deps = dependencies(root, process.env.PROOFLINE_WORKSPACE, locations, meta);
  const roots = ['src/lib.rt', 'src/main.rt'].filter((name) => src.has(name));
  if (roots.length !== 1 || (meta.root && roots[0] !== meta.root))
    throw Error('Expected one crate root matching ' + (meta.root ?? 'src/lib.rt or src/main.rt'));
  const graph = meta.graph!;
  const detached = !!meta.detached;
  return { crate: meta.crate, detached, graph, deps, locations };
}
