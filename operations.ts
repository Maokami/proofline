import type { Position, Range } from 'vscode-languageserver/node';
import type { Graph } from './navigation';
import { byteRange } from './compiler';

export type Owner = Graph['functions'][number];
type Step = { kind: 'compute' | 'call' | 'loop'; label: string; range: Range };
export type Operation = Step & { goals: string[] };

const suffixes = {
  compute: [''],
  call: ['-requires', '-smaller', '-allowed', '-ends'],
  loop: ['-init', '-preserved', '-smaller', '-measure'],
};

// Only join a diagnostic to a distinct derivation step in the same source,
// enclosing function and compiler-reported line. Other goals remain line-only.
export function operations(
  rows: string[],
  file: string,
  owner: Owner,
  goals: { line: number; name: string }[],
): Operation[] {
  const doc = owner.file.doc;
  const source = doc.getText().replaceAll('\r\n', '\n');
  const bytes = Buffer.from(source);
  const offset = (at: number) => Buffer.byteLength(doc.getText().slice(0, at).replaceAll('\r\n', '\n'));
  const fn = offset(doc.offsetAt(owner.fn.selectionRange.start));
  const lower = offset(owner.fn.body);
  const upper = offset(owner.fn.until + 1);
  const steps = new Map<string, Step[]>();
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
    const step = { kind, label, range } as Step;
    for (const suffix of suffixes[kind]) {
      const key = label + suffix;
      const bucket = steps.get(key) ?? [];
      bucket.push(step);
      steps.set(key, bucket);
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
    const hits = steps.get(name);
    if (!line || duplicates.has(name) || hits?.length !== 1) continue;
    const step = hits[0];
    if (step.range.start.line !== line - 1) continue;
    const operation = result.get(step) ?? { ...step, goals: [] as string[] };
    operation.goals.push(name);
    result.set(step, operation);
  }
  return [...result.values()];
}

function before(a: Position, b: Position) {
  return a.line < b.line || (a.line === b.line && a.character < b.character);
}

export function operationAtCursor(ops: Operation[], cursor: Position) {
  const hits = ops.filter(({ range }) => !before(cursor, range.start) && before(cursor, range.end));
  const narrowest = hits.filter(({ range }) => hits.every((other) =>
    !before(range.start, other.range.start) && !before(other.range.end, range.end)));
  if (narrowest.length === 1) return narrowest[0];
}
