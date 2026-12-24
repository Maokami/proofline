import { SymbolKind, type Location } from 'vscode-languageserver/node';
import path from 'node:path';
import { URI } from 'vscode-uri';
import type { Source } from './language';
import { moduleName, type PrintedTerms } from './fieldTrace';
import type { Graph } from './navigation';
import { proofField } from './proofRefs';
import { localBinding, shadowed } from './proofContext';

type Owner = Graph['functions'][number];
type Node = Location & { label: string; detail: string; depth: number };
type Declaration = {
  file: Source;
  start: number;
  end?: number;
  loc: Location;
  name: string;
  exported: boolean;
};

function definitions(graph: Graph) {
  const table = new Map<string, Declaration[]>();
  for (const file of graph.files) {
    if (file.rt) continue;
    file.symbols.forEach((symbol, i) => {
      if (symbol.kind === SymbolKind.Module) return;
      const next = file.symbols[i + 1];
      const end = next
        ? file.doc.offsetAt({ line: next.selectionRange.start.line, character: 0 })
        : undefined;
      const decl = {
        file,
        start: file.doc.offsetAt(symbol.selectionRange.start),
        end,
        loc: { uri: file.doc.uri, range: symbol.selectionRange },
        name: symbol.name,
        exported: /^(?:(?:instance|abbrev|unfoldable)\s+)*pub\s+/.test(symbol.detail),
      };
      const entries = table.get(symbol.name) ?? [];
      entries.push(decl);
      table.set(symbol.name, entries);
    });
  }
  return table;
}

function imports(file: Source, activeCrate?: string, before?: number) {
  const text = file.text.slice(0, before);
  const names = new Map<string, { name: string; path?: string; module?: string }>();
  const modules = new Map<string, string | undefined>();
  const origins = new Map<string, string | undefined>();
  function localPath(module: string) {
    const mod = module.match(
      /^Rattle\.(\w+)\.(?:crate\.)?(proofs|invariants|specs|lemmas)(?:\.(.*))?$/,
    );
    if (!mod || mod[1] !== activeCrate) return;
    const dir = mod[2] === 'invariants' ? 'proofs/Invariants' : mod[2];
    return (
      '/' +
      dir +
      (mod[3] ? '/' + mod[3].replaceAll('.', '/') : dir === 'proofs/Invariants' ? '' : '/Lib') +
      '.antt'
    );
  }
  for (const match of text.matchAll(
    /^[ \t]*(?:pub\s+)?from\s+(\S+)\s+use\s+([^,\n]+(?:,[ \t]*(?:\r?\n[ \t]+)?[^,\n]+)*)/gm,
  )) {
    const path = localPath(match[1]);
    for (const entry of match[2].split(',')) {
      const [name, alias] = entry.trim().split(/\s+as\s+/);
      if (name)
        names.set(alias || name, names.has(alias || name) ? { name } : { name, path, module: match[1] });
    }
  }
  for (const match of text.matchAll(/^[ \t]*(?:pub\s+)?use\s+(\S+)(?:[ \t]+as[ \t]+(\S+))?/gm)) {
    const alias = match[2] ?? match[1].split('.').at(-1)!;
    origins.set(alias, modules.has(alias) ? undefined : match[1]);
    modules.set(alias, modules.has(alias) ? undefined : localPath(match[1]));
  }
  if (before === undefined && !modules.has('specs')) modules.set('specs', '/specs/Lib.antt');
  return { names, modules, origins };
}

// An imported generated type can have the same spelling as a local one.
export function localContext(file: Source, at: number, name: string, crate?: string) {
  if (!/^[\w-]+$/.test(name)) return false;
  const { names, origins } = imports(file, crate, at);
  const expected = 'Rattle.' + crate + '.crate.' + (name.endsWith('-given') ? 'given' : 'needs');
  const signature = file.text.slice(at).split('\n', 1)[0];
  const qualified = signature.match(new RegExp('([\\w.-]+)\\.' + name + '(?![\\w-])'));
  if (qualified) return !!crate && origins.get(qualified[1]) === expected;
  const imp = names.get(name);
  return !imp || (imp.name === name && !!crate && imp.module === expected);
}

function* clauses(decl: Declaration) {
  const body = decl.file.text.indexOf('\n', decl.start);
  if (body < 0 || (decl.end !== undefined && body >= decl.end)) return;
  const text = decl.file.text.slice(body, decl.end);
  const escaped = decl.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const equations = [
    ...text.matchAll(new RegExp('^[ \\t]*' + escaped + '(?=\\s|=)([^\\n=]*)=[ \\t]*', 'gm')),
  ];
  for (let i = 0; i < equations.length; i++) {
    const equation = equations[i];
    const start = equation.index + equation[0].length;
    yield {
      file: decl.file,
      offset: body + start,
      body: text.slice(start, equations[i + 1]?.index),
      bound: equation[1],
    };
  }
}

function projection(owner: Owner, label: string) {
  const parts = label.split('.');
  const { fn, file } = owner;
  if (parts[1] === 'requires') {
    return [...file.text.slice(fn.at, fn.body).matchAll(/\brequires\b(?:\s+([\w-]+))?\s*\{/g)]
      .filter((m) => !parts[2] || m[1] === parts[2])
      .map((m) => ({
        label: m[1] ? 'requires ' + m[1] : 'requires',
        detail: 'Owner contract',
        uri: file.doc.uri,
        range: file.range(fn.at + m.index, 8),
      }));
  }
  if (parts[2] === 'invariant') {
    return owner.answers
      .filter((a) => a.kind === 3)
      .flatMap((a) => a.fields)
      .filter((f) => f.name === parts[1])
      .map((f) => ({ label: f.name, detail: 'Owner invariant field', ...f.loc }));
  }
  return [];
}

type Ref = Location & { label: string; detail: string; declaration?: Location };
type Target = { ref: Ref; decl?: Declaration };
type Edge = { use: Ref; projection: boolean; targets: Target[] };
type Field = NonNullable<ReturnType<typeof proofField>>;

export type Child = Ref & { path: number[]; depth: number; expandable: boolean };
export type ProofSummary = {
  proof: Location;
  preview: string;
  projections: Ref[];
  helpers: Ref[];
  truncated: boolean;
};

function dependencies(
  graph: Graph,
  owner: Owner,
  field: Field,
  activeCrate?: string,
  strict = true,
  repeated = false,
) {
  const direct = dependencyIndex(graph, owner, activeCrate, { strict, repeated });
  return (decl?: Declaration) => direct(decl ?? field);
}

// Index signatures once per request. Only read a helper body when visiting its edge.
export function dependencyIndex(
  graph: Graph,
  owner: Owner,
  activeCrate?: string,
  options: { strict?: boolean; repeated?: boolean; gaps?: Set<string> } = {},
) {
  const { strict = true, repeated = false, gaps } = options;
  const table = definitions(graph);
  const ownerKey = graph.keys[graph.functions.indexOf(owner)];

  function* occurrences(
    file: Source,
    offset: number,
    body: string,
    binder: string | undefined,
    bound: string,
  ): Generator<Edge> {
    const imported = imports(file, activeCrate, strict ? offset : undefined);
    const parameters = new Set(bound.split(/[\s(){}⦃⦄,]+/));
    const isLocal = localBinding(body);
    const seen = new Set<string>();
    for (const m of body.matchAll(/[^\s(){}⦃⦄⟦⟧.,;:@"]+(?:\.[^\s(){}⦃⦄⟦⟧.,;:@"]+)*/gu)) {
      const label = m[0];
      if ((!repeated && seen.has(label)) || /^\s*=($|\s)/.test(body.slice(m.index + label.length))) continue;
      const use = { label, uri: file.doc.uri, range: file.range(offset + m.index, label.length) };
      if (binder && binder !== '_' && label.startsWith(binder + '.')) {
        if (shadowed(body.slice(0, m.index), binder)) continue;
        seen.add(label);
        const targets = projection(owner, label);
        yield {
          use: { ...use, detail: 'Explicit source projection' },
          projection: true,
          targets: targets.map((ref) => ({
            ref: targets.length > 1 ? { ...ref, detail: 'Ambiguous · ' + ref.detail } : ref,
          })),
        };
        continue;
      }
      const [qualifier, member, ...rest] = label.split('.');
      if (binder === qualifier || parameters.has(qualifier) || rest.length || isLocal(qualifier, m.index)) continue;
      const imp = imported.names.get(label);
      const path = member ? imported.modules.get(qualifier) : imp?.path;
      if ((member || imp) && !path) {
        if (imp || imported.modules.has(qualifier))
          gaps?.add('External or ambiguous imports were not followed');
        continue;
      }
      if (strict && path && table.get(qualifier)?.some((d) => d.file === file && d.start < offset)) {
        gaps?.add('Ambiguous reference');
        continue;
      }
      const named = table.get(imp?.name ?? member ?? label);
      if (!named) {
        if (path) gaps?.add('Missing imported declaration');
        continue;
      }
      const local = named.filter((d) => d.file === file && (!strict || d.start < offset));
      const choices = path
        ? named.filter((d) => d.file.doc.uri.endsWith(path) && (!strict || d.exported))
        : local.length || strict
          ? local
          : named;
      if (!choices.length) {
        if (path) gaps?.add('Missing imported declaration');
        continue;
      }
      seen.add(label);
      const detail =
        choices.length > 1
          ? 'Ambiguous declaration'
          : path
            ? 'Imported declaration candidate'
            : 'Possible helper by name';
      yield {
        use: {
          ...use,
          detail: choices.length > 1 ? 'Ambiguous source reference' : 'Source occurrence',
        },
        projection: false,
        targets: choices.map((decl) => ({ decl, ref: { label: decl.name, detail, ...decl.loc } })),
      };
    }
  }

  return function* direct(decl: Declaration | Field): Generator<Edge> {
    if ('expression' in decl) {
      const field = decl;
      yield* occurrences(
        field.file,
        field.expression,
        field.file.text.slice(field.expression, field.end),
        field.binder,
        field.bound,
      );
      return;
    }
    const signature = decl.file.text.slice(decl.start, decl.end).split('\n')[0];
    const argument = signature.match(/\(\s*([^\s:()]+)\s*:\s*([^\s(){}]+)/);
    const context =
      ownerKey && argument?.[2].startsWith(ownerKey + '-at-') ? argument[1] : undefined;
    if (gaps && argument && context) {
      const type = argument[2];
      if (graph.keys.some(k => k !== ownerKey && type.startsWith(k + '-at-')) ||
          !localContext(decl.file, decl.start, type, activeCrate)) {
        gaps.add('External or ambiguous helper context');
        return;
      }
    }
    const seen = new Set<string>();
    for (const next of clauses(decl)) {
      const first = next.bound.trim().split(/\s+/)[0];
      const binder = context && first === context ? first : undefined;
      for (const edge of occurrences(next.file, next.offset, next.body, binder, next.bound)) {
        if (repeated || !seen.has(edge.use.label)) yield edge;
        seen.add(edge.use.label);
      }
    }
  };
}

function reference(edge: Edge): Ref {
  if (edge.targets.length !== 1) return edge.use;
  const { uri, range, detail } = edge.targets[0].ref;
  return {
    ...edge.use,
    detail: edge.projection ? edge.use.detail : detail,
    declaration: { uri, range },
  };
}

const width = 80;
const depthLimit = 8;

export function proofSummary(
  graph: Graph,
  owner: Owner,
  name: string,
  activeCrate?: string,
): ProofSummary | undefined {
  const field = proofField(owner, name);
  if (!field) return;
  const expression = field.file.doc.getText().slice(field.expression, field.end).trim().replace(/\s+/g, ' ');
  const limit = 108;
  const chars = [...expression.slice(0, limit * 2)];
  const preview = chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : expression;
  const result: ProofSummary = {
    proof: field.loc,
    preview,
    helpers: [],
    projections: [],
    truncated: false,
  };
  const direct = dependencies(graph, owner, field, activeCrate);
  for (const edge of direct()) {
    if (result.helpers.length + result.projections.length === width) {
      result.truncated = true;
      break;
    }
    if (edge.projection) result.projections.push(reference(edge));
    else if (edge.targets.length === 1) result.helpers.push(reference(edge));
  }
  return result;
}

// Paths are zero-based indices in one source snapshot. Resolve only that branch,
// without keeping request-specific identities or a graph alive between requests.
export function proofChildren(
  graph: Graph,
  owner: Owner,
  name: string,
  activeCrate?: string,
  path: number[] = [],
): { items: Child[]; truncated: boolean } {
  const empty = { items: [], truncated: false };
  if (
    !Array.isArray(path) ||
    path.length >= depthLimit ||
    path.some((i) => !Number.isInteger(i) || i < 0 || i >= width)
  )
    return empty;
  const field = proofField(owner, name);
  if (!field) return empty;
  const direct = dependencies(graph, owner, field, activeCrate);
  const active = new Set<Declaration>();
  let parent: Declaration | undefined;
  const depth = path.length + 1;
  const child = (ref: Ref, i: number, expandable = false): Child => ({
    ...ref,
    path: [...path, i],
    depth,
    expandable,
  });

  for (let level = 0; level < path.length; level++) {
    let index = 0;
    let selected: Edge | undefined;
    for (const edge of direct(parent)) {
      if (index++ === path[level]) {
        selected = edge;
        break;
      }
    }
    if (!selected) return empty;
    const { targets } = selected;
    if (targets.length > 1 && level === path.length - 1) {
      return {
        items: targets.slice(0, width).map(({ ref }, i) => child(ref, i)),
        truncated: targets.length > width,
      };
    }
    parent = targets.length === 1 ? targets[0].decl : undefined;
    if (!parent || active.has(parent)) return empty;
    active.add(parent);
  }

  const items: Child[] = [];
  for (const edge of direct(parent)) {
    if (items.length === width) return { items, truncated: true };
    const decl = edge.targets.length === 1 && edge.targets[0].decl;
    const cycle = decl && active.has(decl);
    const nested = edge.targets.length > 1 || !!decl;
    const ref = reference(edge);
    if (cycle) ref.detail = 'Cycle';
    else if (nested && depth === depthLimit) ref.detail = 'Depth limit';
    items.push(child(ref, items.length, nested && !cycle && depth < depthLimit));
  }
  return { items, truncated: false };
}

type TraceChild = Child & { written: number; printed?: number; branch?: TraceBranch };
type TraceBranch = { items: TraceChild[]; truncated: boolean };

// A count belongs to one parent term and one fully qualified definition.
// A projection or an ambiguous name has no such key, even if its text matches.
export function proofTrace(
  root: string, graph: Graph, owner: Owner, name: string, crate?: string, terms?: PrintedTerms,
): TraceBranch {
  const field = proofField(owner, name);
  if (!field) return { items: [], truncated: false };
  if (terms && (!crate || terms.owner !== graph.keys[graph.functions.indexOf(owner)] ||
      terms.name !== name || terms.proof !== path.relative(root, URI.parse(field.file.doc.uri).fsPath) ||
      terms.module !== moduleName(crate, terms.proof))) terms = undefined;
  const direct = dependencies(graph, owner, field, crate, true, true);
  const stack = new Set<Declaration>();
  const visited = new Set<Declaration>();
  let remaining = 160;
  function qualified(decl: Declaration) {
    const file = path.relative(root, URI.parse(decl.file.doc.uri).fsPath);
    const module = crate && moduleName(crate, file);
    if (module && /^[\w-]+$/.test(decl.name)) return module + '.' + decl.name;
  }
  function visit(path: number[], parent?: Declaration): TraceBranch {
    const branch: TraceBranch = { items: [], truncated: false };
    const grouped = new Map<Declaration | string, { edge: Edge; count: number; labels: Set<string> }>();
    let occurrences = 0;
    for (const edge of direct(parent)) {
      if (++occurrences > 2048) return { items: [], truncated: true };
      // The printer counts definitions, so aliases of one declaration share a row.
      const decl = edge.targets.length === 1 ? edge.targets[0].decl : undefined;
      const key = decl ?? edge.use.label;
      const earlier = grouped.get(key);
      if (earlier) {
        earlier.count++;
        earlier.labels.add(edge.use.label);
      } else if (grouped.size < width) {
        grouped.set(key, { edge, count: 1, labels: new Set([edge.use.label]) });
      } else branch.truncated = true;
    }
    const counts = parent
      ? terms && qualified(parent) === terms.module + '.' + parent.name
        ? terms.helpers.get(parent.name) : undefined
      : terms?.field;
    for (const { edge, count, labels } of grouped.values()) {
      if (!remaining) { branch.truncated = true; break; }
      remaining--;
      const decl = edge.targets.length === 1 && edge.targets[0].decl;
      const ref = reference(edge);
      const node: TraceChild = {
        ...ref, label: [...labels].slice(0, 3).join(' / ') + (labels.size > 3 ? ' / …' : ''),
        path: [...path, branch.items.length], depth: path.length + 1,
        written: count, expandable: false,
      };
      branch.items.push(node);
      if (!decl) continue;
      const target = qualified(decl);
      if (target && counts) node.printed = counts.get(target) ?? 0;
      if (stack.has(decl)) node.detail = 'Cycle';
      else if (node.depth >= 6 || !remaining) {
        node.detail = 'Depth limit';
        branch.truncated = true;
      } else if (visited.has(decl)) node.detail = 'Already shown';
      else {
        visited.add(decl);
        stack.add(decl);
        node.branch = visit(node.path, decl);
        node.expandable = !!node.branch.items.length;
        stack.delete(decl);
      }
    }
    return branch;
  }
  return visit([]);
}

// Retain the flat occurrence/declaration pairs for existing clients.
export function proofTree(graph: Graph, owner: Owner, name: string, activeCrate?: string): Node[] {
  const field = proofField(owner, name);
  if (!field) return [];
  const root: Node = { label: name, detail: 'Proof field · ' + owner.path, depth: 0, ...field.loc };
  const result = [root];
  const direct = dependencies(graph, owner, field, activeCrate, false);
  const active = new Set<Declaration>();
  const expanded = new Set<Declaration>();
  const limit = 200;
  function visit(depth: number, parent?: Declaration) {
    for (const { use, targets } of direct(parent)) {
      if (result.length >= limit) return;
      result.push({ ...use, depth });
      for (const { decl, ref } of targets) {
        if (result.length >= limit) return;
        const stop =
          !decl || targets.length > 1
            ? ref.detail
            : active.has(decl)
              ? 'Cycle'
              : expanded.has(decl)
                ? 'Already shown'
                : depth >= 15
                  ? 'Depth limit'
                  : '';
        result.push({ ...ref, detail: stop || ref.detail, depth: depth + 1 });
        if (stop || !decl) continue;
        active.add(decl);
        expanded.add(decl);
        visit(depth + 2, decl);
        active.delete(decl);
      }
    }
  }
  visit(1);
  if (result.length === limit) root.detail += ' · display limit reached';
  return result;
}
