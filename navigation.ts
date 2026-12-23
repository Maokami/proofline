import { SymbolKind } from 'vscode-languageserver/node';
import { URI } from 'vscode-uri';
import * as engine from './engine/host';
import type { Source, Token, Declaration } from './language';
import type { Location, Range } from 'vscode-languageserver/node';
type Site = { name: string; loc: Location };
type Owner = {
  file: Source;
  fn: Source['functions'][number];
  path: string;
  loops: Site[];
  loc: Location;
  answers: Answer[];
};
type Answer = {
  file: Source;
  symbol: Declaration;
  at: number;
  until: number;
  query: string;
  loc: Location;
  fields: Site[];
  owner?: Owner;
  ownerKey?: string;
  kind?: number;
};
export type Graph = ReturnType<typeof index>;
export type Destination = Location & {
  kind: 'use' | 'source' | 'contract' | 'spec' | 'loop' | 'proof' | 'invariant' | 'helper';
  label: string;
};

const location = (file: Source, range: Range) => ({ uri: file.doc.uri, range });
const mark = (file: Source, at: number, name: string) =>
  location(file, file.range(at, name.length));

function declarationPath(file: Source) {
  const uri = URI.parse(file.doc.uri).path;
  const path = uri.slice(
    uri.lastIndexOf('/src/') >= 0 ? uri.lastIndexOf('/src/') + 5 : uri.lastIndexOf('/') + 1,
  );
  const parts = path
    .replace(/[\t\r\n]/g, ' ')
    .replace(/\.rt$/, '')
    .split('/');
  if (['lib', 'main', 'mod'].includes(parts[parts.length - 1])) parts.pop();
  const blocks: { begin: number; end: number; name: string; module: boolean }[] = [];
  for (const m of file.text.matchAll(/\b(impl|mod|trait)\b\s*(?:<[^{};]*?>\s*)?([^{};]+?)\s*\{/g)) {
    const begin = m.index + m[0].length - 1;
    const end = file.pairs.get(begin);
    if (!end || file.inProof(begin)) continue;
    const header = m[2]
      .split(/\bwhere\b/)[0]
      .trim()
      .replace(/\s+/g, ' ');
    blocks.push({
      begin,
      end,
      module: m[1] === 'mod',
      name: m[1] === 'impl' ? 'impl ' + header : header,
    });
  }
  return (at: number, name: string, moduleOnly = false) => {
    const enclosing = blocks.filter((b) => b.begin < at && at < b.end && (!moduleOnly || b.module));
    return [...parts, ...enclosing.map((b) => b.name), name].join('::');
  };
}

function owners(file: Source): Owner[] {
  const fullName = declarationPath(file);
  return file.functions.map((fn) => {
    const path = fullName(fn.at, fn.name);
    const loops = [];
    const body = file.text.slice(fn.body, fn.until);
    for (const m of body.matchAll(
      /(?:'(\w+):\s*)?\b(?:while\s+(\w+)|for\s+&?(?:mut\s+)?(\w+)\s+in\b|loop\b)/g,
    )) {
      if (file.inProof(fn.body + m.index)) continue;
      const label = m[1] === 'given' ? 'loop-given' : m[1] || 'loop-' + (m[2] || m[3] || '');
      if (label !== 'loop-') loops.push({ name: label, loc: mark(file, fn.body + m.index, m[0]) });
    }
    return { file, fn, path, loops, answers: [], loc: location(file, fn.selectionRange) };
  });
}

// A proof record may live in a helper module, far from proofs/Lib.antt.
function declarations(file: Source) {
  const items: Answer[] = [];
  for (const symbol of file.symbols) {
    const at = file.doc.offsetAt(symbol.selectionRange.start);
    const line = symbol.detail;
    const target = line.match(/:\s*.*?([\w-]+-(?:needs|given|goal|requires))\b/)?.[1];
    const query = target || (/-size$|-by_hand$/.test(symbol.name) ? symbol.name : null);
    if (query)
      items.push({
        file,
        symbol,
        at,
        query,
        until: file.text.length,
        fields: [],
        loc: location(file, symbol.selectionRange),
      });
  }
  for (const item of items) {
    const next = file.symbols.find((s) => file.doc.offsetAt(s.selectionRange.start) > item.at);
    item.until = next
      ? file.doc.offsetAt({ line: next.selectionRange.start.line, character: 0 })
      : file.text.length;

    const section = file.text.slice(item.at, item.until);
    for (const m of section.matchAll(/(?:^|\{|;)\s*([\w-]+)\s*=\s*λ/gm)) {
      item.fields.push({
        name: m[1],
        loc: mark(file, item.at + m.index + m[0].indexOf(m[1]), m[1]),
      });
    }
  }
  return items;
}

export function index(files: Source[]) {
  const functions = files.filter((f) => f.rt).flatMap(owners);
  const keys = engine.paths(functions.map((f) => f.path));
  const byKey = new Map<string, Owner>();
  functions.forEach((f, i) => {
    byKey.set(keys[i], f);
  });
  const items = files.filter((f) => !f.rt && f.doc.uri.includes('/proofs/')).flatMap(declarations);
  const matches = engine.match(
    items.map((i) => i.query),
    keys,
  );
  items.forEach((item, i) => {
    const { kind, name } = matches[i];
    if (!name) return;
    item.owner = byKey.get(name);
    item.kind = kind;
    item.ownerKey = name;
    item.owner?.answers.push(item);
  });
  return { functions, keys, byKey, items, files };
}

export function focus(graph: Graph, file: Source, at: number) {
  if (file.rt)
    return graph.functions.find((f) => f.file === file && f.fn.at <= at && at <= f.fn.until);
  return graph.items.find((i) => i.file === file && i.at <= at && at < i.until)?.owner;
}

export const loopObligation = /^[\w-]+-(init|preserved|measure|smaller)$/;

export function origin(graph: Graph, file: Source, token: Token) {
  const prefix = file.text.slice(0, token.at);
  const loop = prefix.match(/\bknown\.([\w-]+)\.$/)?.[1];
  if (loop && token.name === 'invariant') {
    const owner = focus(graph, file, token.at);
    if (!owner) return [];
    const fields = owner.answers.filter((a) => a.kind === 3).flatMap((a) => a.fields);
    const [match] = engine.match(
      [loop + '.invariant'],
      fields.map((f) => f.name),
    );
    const field = fields.find((f) => f.name === match.name);
    return match.kind === 11 && field ? [field.loc] : [];
  }
  const owner = focus(graph, file, token.at);
  if (owner) {
    const [loopMatch] = engine.match(
      [token.name],
      owner.loops.map((l) => l.name),
    );
    const loopSite = owner.loops.find((l) => l.name === loopMatch.name);
    if (loopSite) return [loopSite.loc];
    const [op, place] = engine.step(token.name);
    if (op && place && /^\w+$/.test(place)) {
      const body = owner.file.text.slice(owner.fn.body, owner.fn.until);
      const hits = [...body.matchAll(new RegExp('\\b' + place + '\\s*\\' + op + '=', 'g'))];
      if (hits.length === 1) return [mark(owner.file, owner.fn.body + hits[0].index, place)];
      return [];
    }
  }
  if (loopObligation.test(token.name)) return [];
  const [match] = engine.match([token.name], graph.keys);
  const site = match.name && graph.byKey.get(match.name);
  return site ? [site.loc] : [];
}

export function related(graph: Graph, file: Source, at: number) {
  const owner = focus(graph, file, at);
  if (!owner) return [];
  const result: Destination[] = [];
  const add = (kind: Destination['kind'], label: string, loc: Location) =>
    result.push({ kind, label, ...loc });
  add('source', owner.path, owner.loc);
  const { fn, file: source } = owner;
  for (const m of source.text
    .slice(fn.at, fn.body)
    .matchAll(/\b(requires|ensures|total_if|panics_only_if)\b/g)) {
    add('contract', m[1], mark(source, fn.at + m.index, m[1]));
  }
  const seen = new Set();
  const header = source.text.slice(fn.at, fn.body);
  for (const m of header.matchAll(/\b(\w+)(?:\.([\w-]+))?/g)) {
    if (!source.inProof(fn.at + m.index) || seen.has(m[0])) continue;
    if (!m[2] && source.binding({ at: fn.at + m.index, name: m[1] })) continue;
    const imported = source.imports.get(m[1]);
    const module = m[2] ? source.modules.get(m[1]) : imported?.path;
    if (!module) continue;
    seen.add(m[0]);
    for (const f of graph.files) {
      if (!f.doc.uri.endsWith(module)) continue;
      for (const s of f.symbols)
        if (s.name === (m[2] || imported?.name)) add('spec', m[0], location(f, s.selectionRange));
    }
  }
  for (const loop of owner.loops) add('loop', loop.name, loop.loc);
  for (const answer of owner.answers) {
    const kind =
      answer.kind === 3 || answer.kind === 4
        ? 'invariant'
        : answer.kind === 12
          ? 'helper'
          : 'proof';
    add(kind, answer.symbol.name, answer.loc);
    for (const field of answer.fields) add(kind, field.name, field.loc);
  }
  return result;
}

// Edges point from a referenced declaration to the declarations that read it.
export function transitive(graph: Graph, file: Source, at: number): Destination[] {
  const nodes = graph.files.flatMap((f) =>
    f.symbols.map((symbol) => ({
      f,
      symbol,
      at: f.doc.offsetAt(symbol.selectionRange.start),
    })),
  );
  const root = nodes.findIndex((n) => n.f === file && n.at === at);
  if (root < 0) return [];
  const byPath = new Map<string, number[]>();
  const ends = new Map<number, number>();
  const paths = new Map(graph.files.filter((f) => f.rt).map((f) => [f, declarationPath(f)]));
  const functionEnds = new Map(
    graph.functions.map(({ file, fn }) => [
      file.doc.uri + ':' + file.doc.offsetAt(fn.selectionRange.start),
      fn.until,
    ]),
  );
  nodes.forEach(({ f, symbol, at }, i) => {
    const fullName = paths.get(f);
    if (!fullName) return;
    const path = fullName(at, symbol.name);
    const ids = byPath.get(path) ?? [];
    ids.push(i);
    byPath.set(path, ids);
    let end = functionEnds.get(f.doc.uri + ':' + at);
    if (end === undefined) {
      end = at + symbol.name.length;
      const limit = nodes[i + 1]?.f === f ? nodes[i + 1].at : f.text.length;
      while (end < limit && f.text[end] !== ';') {
        const close = f.pairs.get(end);
        if (close !== undefined && f.text[end] === '{') {
          end = close;
          break;
        }
        end = (close ?? end) + 1;
      }
    }
    ends.set(i, end);
  });
  const edges = nodes.map(() => new Set<number>());
  const names = new Map<string, number[]>();
  nodes.forEach((n, i) => {
    const ids = names.get(n.symbol.name) ?? [];
    ids.push(i);
    names.set(n.symbol.name, ids);
  });
  let i = 0;
  for (const f of graph.files) {
    const end = i + f.symbols.length;
    const fullName = paths.get(f);
    let useIndex = 0;
    const expand = (at: number, path: string) => {
      if (path.startsWith('crate::')) return path.slice(7);
      const parts = fullName!(at, '', true).split('::').slice(0, -1);
      if (path.startsWith('self::')) return [...parts, path.slice(6)].join('::');
      if (!path.startsWith('super::')) return path;
      while (path.startsWith('super::')) {
        if (!parts.length) return null;
        parts.pop();
        path = path.slice(7);
      }
      return [...parts, path].join('::');
    };
    for (const t of f.tokens()) {
      if (i >= end || t.at < nodes[i].at) continue;
      while (i + 1 < end && nodes[i + 1].at <= t.at) i++;
      if (t.at === nodes[i].at || t.at > (ends.get(i) ?? Infinity)) continue;
      const proof = f.inProof(t.at);
      const qualifier = f.text.slice(Math.max(0, t.at - 256), t.at).match(/(\w+)\.$/)?.[1];
      const imp = proof && !qualifier ? f.imports.get(t.name) : undefined;
      const path = qualifier ? f.modules.get(qualifier) : imp?.path;
      if (qualifier && !path) continue;
      if (f.binding(t)) continue;
      if (!proof && fullName) {
        while (useIndex < f.useRanges.length && f.useRanges[useIndex][1] <= t.at) useIndex++;
        if (f.useRanges[useIndex]?.[0] <= t.at || f.text.startsWith('::', t.at + t.name.length))
          continue;
        const prefix = f.text.slice(Math.max(0, t.at - 256), t.at).match(/((?:\w+::)+)$/)?.[1];
        if (!names.has(t.name) && !f.uses.has(t.name)) continue;
        const scope = fullName(t.at, '', true);
        const imports =
          f.uses
            .get(t.name)
            ?.filter(
              (u) => u.start <= t.at && t.at < u.end && fullName(u.at, '', true) === scope,
            ) ?? [];
        const nearest = imports.reduce((n, u) => Math.max(n, u.start), -1);
        const active = imports.filter((u) => u.start === nearest);
        const path = prefix
          ? expand(t.at, prefix + t.name)
          : active.length === 0
            ? scope + t.name
            : active.length === 1
              ? expand(active[0].at, active[0].path)
              : null;
        const ids = path ? byPath.get(path) : undefined;
        if (ids?.length === 1 && ids[0] !== i) edges[ids[0]].add(i);
        continue;
      }
      const candidates = (names.get(imp?.name ?? t.name) ?? []).filter((j) => {
        const other = nodes[j].f;
        return other.rt !== proof && (path ? other.doc.uri.endsWith(path) : other === f);
      });
      if (candidates.length === 1 && candidates[0] !== i) edges[candidates[0]].add(i);
    }
    i = end;
  }
  const parents = engine.dependents(root, edges);
  const result: Destination[] = [];
  for (const id of parents.keys()) {
    if (id === root) continue;
    const { f, symbol, at } = nodes[id];
    const path = [symbol.name];
    for (let j = id; j !== root; ) {
      j = parents.get(j)!;
      path.push(nodes[j].symbol.name);
    }
    if (f.rt) path[0] = focus(graph, f, at)?.path ?? symbol.name;
    const label = path.reverse().join(' → ');
    result.push({ kind: 'use', label, ...location(f, symbol.selectionRange) });
    if (f.rt && symbol.kind === SymbolKind.Function) {
      for (const item of related(graph, f, at)) {
        if (['proof', 'helper', 'invariant'].includes(item.kind))
          result.push({ ...item, label: label + ' → ' + item.label });
      }
    }
  }
  return result;
}

// Trials report a line. Proof fields alone can only narrow the search to a function.
export function operationAt(
  owner: Owner,
  at: number,
  names: string[],
  scope: 'line' | 'function' = 'line',
) {
  const { file, fn } = owner;
  if (at < fn.body || at >= fn.until || file.inProof(at) || /\s/.test(file.text[at])) return;
  const line = file.doc.positionAt(at).line;
  const start =
    scope === 'function' ? fn.body : Math.max(fn.body, file.doc.offsetAt({ line, character: 0 }));
  const end =
    scope === 'function'
      ? fn.until
      : Math.min(fn.until, file.doc.offsetAt({ line: line + 1, character: 0 }));
  const available = new Set(names);
  const sites: string[] = [];
  const hits: string[] = [];
  function consider(choices: string[], underCursor: boolean) {
    const name = choices.find((n) => available.has(n));
    if (!name) return;
    sites.push(name);
    if (underCursor) hits.push(name);
  }
  const text = file.text.slice(start, end);
  for (const m of text.matchAll(/\b([a-zA-Z_]\w*)[^\S\r\n]*(?:([+*-])=|\()/g)) {
    const begin = start + m.index;
    if (file.inProof(begin)) continue;
    const [, id, op] = m;
    const last = begin + m[0].length - 1;
    const hit = at >= begin && at <= last;
    if (op) {
      const key = op === '+' ? 'add' : op === '-' ? 'sub' : 'mul';
      consider(['overflow_' + key + '-' + id], hit);
    } else {
      consider([id + '-requires', id + '-smaller'], hit || file.pairs.get(last) === at);
    }
  }
  for (const { name, loc } of owner.loops) {
    const begin = file.doc.offsetAt(loc.range.start);
    if (begin < start || begin >= end) continue;
    consider(
      [name + '-init', name + '-preserved', name + '-smaller'],
      begin <= at && at < file.doc.offsetAt(loc.range.end),
    );
  }
  const [hit] = hits;
  if (
    hits.length === 1 &&
    sites.filter((n) => n === hit).length === 1 &&
    names.filter((n) => n === hit).length === 1
  )
    return hit;
}

export function info(graph: Graph, file: Source, at: number) {
  const owner = focus(graph, file, at);
  if (!owner) return [];
  const destinations = related(graph, file, at);
  let operation = '';
  if (file.rt) {
    operation =
      operationAt(
        owner,
        at,
        destinations.map((d) => d.label),
        'function',
      ) ?? '';
  } else {
    operation =
      destinations.find(
        (d) => d.uri === file.doc.uri && d.range.start.line === file.doc.positionAt(at).line,
      )?.label ?? '';
  }
  const { focus: selected, hints } = engine.guide(
    operation,
    destinations.map((d) => d.label),
  );
  return destinations.map((d, i) => {
    const source = graph.files.find((f) => f.doc.uri === d.uri)!;
    const line = d.range.start.line;
    const snippet = source.doc
      .getText({ start: { line, character: 0 }, end: { line: line + 1, character: 0 } })
      .trim()
      .slice(0, 200);
    return { ...d, snippet, hint: hints[i], current: i === selected };
  });
}
