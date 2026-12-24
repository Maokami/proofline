import type { Position, Range } from 'vscode-languageserver/node';
import type { Graph } from './navigation';
import { byteRange } from './compiler';

export type Owner = Graph['functions'][number];
export type Step = { kind: 'compute' | 'call' | 'loop'; label: string; range: Range };
export type Operation = Step & { goals: string[] };

const suffixes = {
  compute: [''],
  call: ['-requires', '-smaller', '-allowed', '-ends'],
  loop: ['-init', '-preserved', '-smaller', '-measure'],
};

export function stepsFor(rows: string[], file: string, owner: Owner): Step[] {
  const doc = owner.file.doc;
  const source = doc.getText().replaceAll('\r\n', '\n');
  const bytes = Buffer.from(source);
  const offset = (at: number) => Buffer.byteLength(doc.getText().slice(0, at).replaceAll('\r\n', '\n'));
  const fn = offset(doc.offsetAt(owner.fn.selectionRange.start));
  const lower = offset(owner.fn.body);
  const upper = offset(owner.fn.until + 1);
  const steps: Step[] = [];
  for (const row of rows) {
    if (!row.startsWith('step\t')) continue;
    const [, module, header, raw, size, kind, label] = row.split('\t');
    if (module !== file || header !== String(fn) || !label ||
        (kind !== 'compute' && kind !== 'call' && kind !== 'loop')) continue;
    const start = Number(raw);
    const end = start + Number(size);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < lower || end > upper || start >= end ||
        (bytes[start] & 192) === 128 || (bytes[end] & 192) === 128) continue;
    const range = byteRange(source, start, end);
    steps.push({ kind, label, range });
  }
  return steps;
}

// Keep unmatched steps in cursor selection so an inner call without a goal
// cannot inherit the proof obligations of the expression around it.
export function operations(steps: Step[], goals: { line: number; name: string }[]): Operation[] {
  const span = ({ range: { start, end } }: Step) =>
    [start.line, start.character, end.line, end.character].join(':');
  const spans = new Map<string, number>();
  const byName = new Map<string, Step[]>();
  for (const step of steps) {
    spans.set(span(step), (spans.get(span(step)) ?? 0) + 1);
    for (const suffix of suffixes[step.kind]) {
      const key = step.label + suffix;
      const bucket = byName.get(key) ?? [];
      bucket.push(step);
      byName.set(key, bucket);
    }
  }
  const result = new Map<Step, Operation>();
  const unique = new Set<string>();
  const duplicates = new Set<string>();
  for (const { name } of goals) {
    if (unique.has(name)) duplicates.add(name);
    unique.add(name);
  }
  for (const { line, name } of goals) {
    const hits = byName.get(name);
    if (!line || duplicates.has(name) || hits?.length !== 1) continue;
    const step = hits[0];
    // Expansion labels point at the invocation, not the generated operation.
    // Two steps at one span differ from several obligations on one call.
    if (step.label.includes('!') || spans.get(span(step)) !== 1 ||
        step.range.start.line !== line - 1) continue;
    const operation = result.get(step) ?? { ...step, goals: [] as string[] };
    operation.goals.push(name);
    result.set(step, operation);
  }
  return [...result.values()];
}

function before(a: Position, b: Position) {
  return a.line < b.line || (a.line === b.line && a.character < b.character);
}

export function containsCursor({ range, kind }: Step, cursor: Position) {
  return (kind !== 'loop' || cursor.line === range.start.line) &&
    !before(cursor, range.start) && before(cursor, range.end);
}

export function operationAtCursor<T extends Step>(ops: T[], cursor: Position) {
  const hits = ops.filter((step) => containsCursor(step, cursor));
  const narrowest = hits.filter(({ range }) => hits.every((other) =>
    !before(range.start, other.range.start) && !before(other.range.end, range.end)));
  if (narrowest.length === 1 && !narrowest[0].label.includes('!')) return narrowest[0];
}

// A chained call can start at exactly the same byte as its receiver. Jump to
// an operator or callee whose cursor selection round-trips to this very step.
export function stepAnchor(owner: Owner, step: Step, steps: Step[]) {
  const { doc } = owner.file;
  const start = doc.offsetAt(step.range.start);
  const text = owner.file.text.slice(start, doc.offsetAt(step.range.end));
  const marker = step.kind === 'call' ? /\b[A-Za-z_]\w*(?=\s*\()/g
    : step.kind === 'loop' ? /\b(?:while|loop|for)\b/g
    : /[+*%\-/]=?|<<|>>/g;
  for (const match of text.matchAll(marker)) {
    const pos = doc.positionAt(start + match.index);
    if (operationAtCursor(steps, pos)?.range === step.range) return pos;
  }
  if (operationAtCursor(steps, step.range.start)?.range === step.range) return step.range.start;
}
