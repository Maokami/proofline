import { SymbolKind, type Location } from 'vscode-languageserver/node';
import type { Graph } from './navigation';

type Candidate = Location & { label: string; detail: string };
type Term = { head: string; args: Term[] };
type Entry = { item: Candidate; type?: Term; conclusion?: Term; words: Set<string> };
const declarations = new WeakMap<Graph, Entry[]>();

const close = new Map([
  ['(', ')'],
  ['{', '}'],
  ['⦃', '⦄'],
  ['[', ']'],
  ['⟦', '⟧'],
]);
const ends = new Set(close.values());
const operators = ['→', '⊎', '×', '↔', '≡ ≢ < ≤ > ≥ <ℤ ≤ℤ', '++ ∷', '+ - +ℤ -ℤ', '* / % *ℤ', '^'];
const precedence = new Map(
  operators.flatMap((ops, i) => ops.split(' ').map((op) => [op, i] as const)),
);

// Parse a bounded fragment of written AnTT types. Unknown notation stays as application tokens.
function parse(text: string): Term | undefined {
  const parts = text.match(/[^\s(){}⦃⦄\[\]⟦⟧]+|[(){}⦃⦄\[\]⟦⟧]/gu) ?? [];
  if (!parts.length || parts.length > 256) return;
  let i = 0;
  function expression(depth: number, min = 0): Term | undefined {
    if (depth > 48) return;
    const terms: Term[] = [];
    while (i < parts.length && !ends.has(parts[i]) && !precedence.has(parts[i])) {
      const head = parts[i++];
      const end = close.get(head);
      if (!end) terms.push({ head, args: [] });
      else if (parts[i] === end) {
        i++;
        terms.push({ head: head + end, args: [] });
      } else {
        const inside = expression(depth + 1);
        if (!inside || parts[i++] !== end) return;
        terms.push(head === '(' || head === '⟦' ? inside : { head: head + end, args: [inside] });
      }
    }
    if (!terms.length) return;
    let left: Term = terms.length === 1 ? terms[0] : { head: '@', args: terms };
    while (i < parts.length) {
      const op = parts[i];
      const rank = precedence.get(op);
      if (rank === undefined || rank < min) break;
      i++;
      const right = expression(depth + 1, rank + (op === '→' || op === '∷' ? 0 : 1));
      if (!right) return;
      left = { head: op, args: [left, right] };
    }
    return left;
  }
  const term = expression(0);
  return i === parts.length ? term : undefined;
}

function matches(pattern: Term, term: Term, captures = new Map<string, string>()): boolean {
  if (!pattern.args.length && pattern.head === '_') return true;
  if (!pattern.args.length && /^\?[\p{L}_][\p{L}\p{N}_'-]*$/u.test(pattern.head)) {
    const shape = JSON.stringify(term);
    if (!captures.has(pattern.head)) captures.set(pattern.head, shape);
    return captures.get(pattern.head) === shape;
  }
  return (
    pattern.head === term.head &&
    pattern.args.length === term.args.length &&
    pattern.args.every((arg, i) => matches(arg, term.args[i], captures))
  );
}

function conclusion(type?: Term) {
  while (type?.head === '→') type = type.args[1];
  return type;
}

function catalog(graph: Graph) {
  const cached = declarations.get(graph);
  if (cached) return cached;
  const entries: Entry[] = [];
  for (const file of graph.files) {
    if (file.rt) continue;
    const lines = file.text.split(/\r\n|[\r\n]/);
    for (const symbol of file.symbols) {
      if (symbol.kind === SymbolKind.Module) continue;
      const range = symbol.selectionRange;
      const line = range.start.line;
      const indent = lines[line].search(/\S/);
      let detail = lines[line].trim();
      for (let i = line + 1; i < lines.length && detail.length < 2048; i++) {
        if (lines[i].search(/\S/) <= indent || detail.endsWith(' where')) break;
        detail += ' ' + lines[i].trim();
      }
      const annotation = detail.match(/:\s*(.+)$/)?.[1];
      const type = annotation && detail.length < 2048 ? parse(annotation) : undefined;
      if (detail.length > 512) detail = detail.slice(0, 511) + '…';
      const item = { label: symbol.name, uri: file.doc.uri, range, detail };
      entries.push({ item, type, conclusion: conclusion(type), words: words(detail) });
    }
  }
  declarations.set(graph, entries);
  return entries;
}

export function termDefinitions(graph: Graph, term: string): Candidate[] {
  const name = term.trim().split('.').at(-1);
  return catalog(graph)
    .filter(({ item }) => item.label === name)
    .map(({ item }) => item);
}

const noise = new Set(['where', 'self', 'now', 'args', 'result', 'known', 'let', 'in', 'value']);

function words(text: string) {
  return new Set(text.toLowerCase().match(/[\p{L}_][\p{L}\p{M}\p{N}_'-]*/gu));
}

export function proofSearch(graph: Graph, claim: string, query = ''): Candidate[] {
  const terms = [...words(claim)].filter((word) => !noise.has(word));
  const typed = /^(type|conclusion):\s*(.*)$/iu.exec(query.trim());
  const pattern = typed && parse(typed[2]);
  if (typed && !pattern) return [];
  const filter = typed ? [] : query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const target = conclusion(parse(claim.split(/\s+where\s+/)[0]));
  const ranked = [];
  for (const entry of catalog(graph)) {
    const { item } = entry;
    const detail = item.detail.toLowerCase();
    if (!filter.every((part) => detail.includes(part))) continue;
    if (typed && pattern) {
      const candidate = typed[1].toLowerCase() === 'type' ? entry.type : entry.conclusion;
      if (!candidate || !matches(pattern, candidate)) continue;
    }
    const name = item.label.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (entry.words.has(term)) score++;
      if (name === term) score++;
    }
    const result = entry.conclusion;
    const exactType = target && result && JSON.stringify(target) === JSON.stringify(result);
    const sameRelation =
      target && result && precedence.has(target.head) && target.head === result.head;
    const shared = sameRelation && target.args.some((arg, i) => matches(arg, result.args[i]));
    if (!typed && !filter.length && !score && !exactType && !shared) continue;
    const exact = filter.length === 1 && name === filter[0];
    const nameMatch = filter.length > 0 && filter.every((part) => name.includes(part));
    const reason = typed
      ? typed[1].toLowerCase() + ' pattern'
      : exactType
        ? 'same conclusion'
        : shared
          ? 'shared operand'
          : 'text';
    ranked.push({
      item: { ...item, detail: item.detail + ' · Source ' + reason },
      score,
      priority: exact ? 5 : nameMatch ? 4 : exactType ? 3 : shared ? 2 : sameRelation ? 1 : 0,
    });
  }
  ranked.sort(
    (a, b) =>
      b.priority - a.priority || b.score - a.score || a.item.label.localeCompare(b.item.label),
  );
  return ranked.slice(0, 30).map(({ item }) => item);
}
