import fs from 'node:fs';
import { join } from 'node:path';
import * as portable from './portable';

export function load(path: string) {
  return portable.instantiate(new WebAssembly.Module(fs.readFileSync(path)));
}

let runner: ReturnType<typeof load> | undefined;
function run(input: string) {
  return (runner ??= load(join(__dirname, '../../engine/sidefang.wasm')))(input);
}
const batch = (records: string[][]) => portable.batch(run, records);

export const paths = (paths: string[]) => batch(paths.map((path) => ['@path', path]));
export const match = (queries: string[], candidates: string[]) => {
  const buckets = new Map<string, string[]>();
  for (const name of candidates) {
    const key = name.split(/[-.]/)[0];
    const bucket = buckets.get(key);
    if (bucket) bucket.push(name);
    else buckets.set(key, [name]);
  }
  const rows = queries.map((q) => {
    const bucket = buckets.get(q.split(/[-.]/)[0]) || [];
    return [q, ...bucket.filter((name) => q.startsWith(name)), ''];
  });
  return batch(rows).map((line, i) => {
    const [code, name] = line.split('\t');
    const kind = Number(code);
    if (kind === 0 || kind === 255) return { kind, name: undefined };
    if (!Number.isInteger(kind) || kind < 1 || kind > 12 || !name || !rows[i].includes(name, 1))
      throw new Error('Invalid Sidefang match');
    return { kind, name };
  });
};

export const step = (name: string) => batch([['@step', name]])[0].split('\t');

export function dependents(root: number, edges: Set<number>[]) {
  const [raw] = batch([['@impact', String(root), ...edges.map((row) => [...row].join(','))]]);
  const parents = new Map<number, number>();
  for (const pair of raw.split(',').filter(Boolean)) {
    const [id, parent] = pair.split(':').map(Number);
    if (
      parents.has(id) ||
      (id === root ? parent !== root : !parents.has(parent) || !edges[parent].has(id))
    )
      throw Error('Invalid impact path');
    parents.set(id, parent);
  }
  if (!parents.has(root)) throw Error('Missing impact root');
  return parents;
}

export type BundleKey = readonly [toolchain: string, plan: string, inputs: string];

export function reuseBundle(mode: string, stored: BundleKey, requested: BundleKey) {
  const [decision] = batch([['@bundle', mode, ...stored, ...requested]]);
  return decision === 'reuse';
}

const events = { invalidate: 0, generated: 1, remaining: 2, theorem: 3, preview: 4 } as const;
const states = ['invalidated', 'generated', 'remaining', 'empty', 'detached', 'crate', 'failed', 'preview'] as const;
type Scope = { revision: number; owner: number };

// Owner zero is the crate. Positive ordinals identify functions in this graph.
export function evidence(
  live: Scope, issued: Scope, event: keyof typeof events, attached: boolean, count: number,
) {
  const inputs = [live.revision, live.owner, issued.revision, issued.owner, events[event], Number(attached), count];
  if (!inputs.every((n) => Number.isSafeInteger(n) && n >= 0)) throw Error('Invalid evidence scope');
  const [raw] = batch([['@evidence', ...inputs.map(String)]]);
  if (!/^[0-7]$/.test(raw)) throw Error('Invalid evidence decision');
  return states[Number(raw)];
}

export const guide = (operation: string, fields: string[]) => portable.guide(run, operation, fields);
export const compareTerms = (base: string[], current: string[], owner = '', next = '') =>
  portable.compareTerms(run, base, current, owner, next);
