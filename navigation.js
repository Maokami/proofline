'use strict';

const { URI } = require('vscode-uri');
const engine = require('./engine/host');

const location = (file, range) => ({ uri: file.doc.uri, range });
const mark = (file, at, name) => location(file, file.range(at, name.length));

function owners(file) {
  const uri = URI.parse(file.doc.uri).path;
  const path = uri.includes('/src/') ? uri.split('/src/').pop() : uri.split('/').pop();
  const parts = path
    .replace(/[\t\r\n]/g, ' ')
    .replace(/\.rt$/, '')
    .split('/');
  if (['lib', 'main', 'mod'].includes(parts.at(-1))) parts.pop();
  const blocks = [];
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
    return { file, fn, path, loops, loc: location(file, fn.selectionRange) };
  });
}

// A proof record may live in a helper module, far from proofs/Lib.antt.
function declarations(file) {
  const items = [];
  for (const symbol of file.symbols) {
    const at = file.doc.offsetAt(symbol.selectionRange.start);
    const line = symbol.detail;
    const target = line.match(/:\s*.*?([\w-]+-(?:needs|given|goal|requires))\b/)?.[1];
    const query = target || (/-size$|-by_hand$/.test(symbol.name) ? symbol.name : null);
    if (query) items.push({ file, symbol, at, query, loc: location(file, symbol.selectionRange) });
  }
  for (const item of items) {
    const next = file.symbols.find((s) => file.doc.offsetAt(s.selectionRange.start) > item.at);
    item.until = next ? file.doc.offsetAt(next.selectionRange.start) : file.text.length;
    item.fields = [];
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

function index(files) {
  const functions = files.filter((f) => f.rt).flatMap(owners);
  const keys = engine.paths(functions.map((f) => f.path));
  const byKey = new Map();
  functions.forEach((f, i) => {
    f.key = keys[i];
    f.answers = [];
    byKey.set(f.key, f);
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
    item.owner.answers.push(item);
  });
  return { functions, keys, byKey, items, files };
}

function focus(graph, file, at) {
  if (file.rt)
    return graph.functions.find((f) => f.file === file && f.fn.at <= at && at <= f.fn.until);
  return graph.items.find((i) => i.file === file && i.at <= at && at < i.until)?.owner;
}

function origin(graph, file, token) {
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
    return match.kind === 11 ? [fields.find((f) => f.name === match.name).loc] : [];
  }
  const owner = focus(graph, file, token.at);
  if (owner) {
    const [loopMatch] = engine.match(
      [token.name],
      owner.loops.map((l) => l.name),
    );
    if (loopMatch.name) return [owner.loops.find((l) => l.name === loopMatch.name).loc];
    const [op, place] = engine.step(token.name);
    if (op && place && /^\w+$/.test(place)) {
      const body = owner.file.text.slice(owner.fn.body, owner.fn.until);
      const hits = [...body.matchAll(new RegExp('\\b' + place + '\\s*\\' + op + '=', 'g'))];
      if (hits.length === 1) return [mark(owner.file, owner.fn.body + hits[0].index, place)];
      return [];
    }
  }
  const [match] = engine.match([token.name], graph.keys);
  return match.name ? [graph.byKey.get(match.name).loc] : [];
}

function related(graph, file, at) {
  const owner = focus(graph, file, at);
  if (!owner) return [];
  const result = [];
  const add = (kind, label, loc) => result.push({ kind, label, ...loc });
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
        if (s.name === (m[2] || imported.name)) add('spec', m[0], location(f, s.selectionRange));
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

module.exports = { index, origin, related, focus };
