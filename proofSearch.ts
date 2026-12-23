import { SymbolKind, type Location } from 'vscode-languageserver/node';
import type { Graph } from './navigation';

type Candidate = Location & { label: string; detail: string };
const declarations = new WeakMap<Graph, Candidate[]>();

function catalog(graph: Graph) {
  const cached = declarations.get(graph);
  if (cached) return cached;
  const entries: Candidate[] = [];
  for (const file of graph.files) {
    if (file.rt) continue;
    const lines = file.text.split(/\r\n|[\r\n]/);
    for (const symbol of file.symbols) {
      if (symbol.kind === SymbolKind.Module) continue;
      const range = symbol.selectionRange;
      const line = range.start.line;
      const indent = lines[line].search(/\S/);
      let detail = lines[line].trim();
      // Include indented continuations of a type, stopping before the definition.
      for (let i = line + 1; i < lines.length && detail.length < 512; i++) {
        if (lines[i].search(/\S/) <= indent || detail.endsWith(' where')) break;
        detail += ' ' + lines[i].trim();
      }
      if (detail.length > 512) detail = detail.slice(0, 511) + '…';
      entries.push({ label: symbol.name, uri: file.doc.uri, range, detail });
    }
  }
  declarations.set(graph, entries);
  return entries;
}

export function termDefinitions(graph: Graph, term: string): Candidate[] {
  const name = term.trim().split('.').at(-1);
  return catalog(graph).filter((item) => item.label === name);
}

const noise = new Set(['where', 'self', 'now', 'args', 'result', 'known', 'let', 'in', 'value']);

function words(text: string) {
  return new Set(text.toLowerCase().match(/[\p{L}_][\p{L}\p{M}\p{N}_'-]*/gu));
}

export function proofSearch(graph: Graph, claim: string, query = ''): Candidate[] {
  const terms = [...words(claim)].filter((word) => !noise.has(word));
  const filter = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const ranked = [];
  for (const item of catalog(graph)) {
    const detail = item.detail.toLowerCase();
    if (!filter.every((part) => detail.includes(part))) continue;
    const name = item.label.toLowerCase();
    const tokens = words(detail);
    let score = 0;
    for (const term of terms) {
      if (tokens.has(term)) score++;
      if (name === term) score++;
    }
    if (!filter.length && !score) continue;
    const exact = filter.length === 1 && name === filter[0];
    const nameMatch = filter.length > 0 && filter.every((part) => name.includes(part));
    ranked.push({ item, score, priority: exact ? 2 : nameMatch ? 1 : 0 });
  }
  ranked.sort(
    (a, b) => b.priority - a.priority || b.score - a.score || a.item.label.localeCompare(b.item.label),
  );
  return ranked.slice(0, 30).map(({ item }) => item);
}
