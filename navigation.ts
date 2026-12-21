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

function owners(file: Source): Owner[] {
  const uri = URI.parse(file.doc.uri).path;
  const path = uri.slice(
    uri.lastIndexOf('/src/') >= 0 ? uri.lastIndexOf('/src/') + 5 : uri.lastIndexOf('/') + 1,
  );
  const parts = path
    .replace(/[\t\r\n]/g, ' ')
    .replace(/\.rt$/, '')
    .split('/');
  if (['lib', 'main', 'mod'].includes(parts[parts.length - 1])) parts.pop();
  const blocks: { begin: number; end: number; name: string }[] = [];
  for (const m of file.text.matchAll(/\b(impl|mod|trait)\b\s*(?:<[^{};]*?>\s*)?([^{};]+?)\s*\{/g)) {
    const begin = m.index + m[0].length - 1;
    const end = file.pairs.get(begin);
    if (!end || file.inProof(begin)) continue;
    const header = m[2]
      .split(/\bwhere\b/)[0]
      .trim()
      .replace(/\s+/g, ' ');
    blocks.push({ begin, end, name: m[1] === 'impl' ? 'impl ' + header : header });
  }
  return file.functions.map((fn) => {
    const enclosing = blocks.filter((b) => b.begin < fn.at && fn.at < b.end);
    const path = [...parts, ...enclosing.map((b) => b.name), fn.name].join('::');
    const loops = [];
    const body = file.text.slice(fn.body, fn.until);
    for (const m of body.matchAll(
      /(?:'(\w+):\s*)?\b(?:while\s+(\w+)|for\s+&?(?:mut\s+)?(\w+)\s+in\b|loop\b)/g,
    )) {
      if (file.inProof(fn.body + m.index)) continue;
      const label = m[1] || 'loop-' + (m[2] || m[3] || '');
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
    item.until = next ? file.doc.offsetAt(next.selectionRange.start) : file.text.length;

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
