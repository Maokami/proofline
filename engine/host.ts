import { join } from 'node:path';

import fs from 'node:fs';

// The guest sees a single in-memory request batch, never the workspace or host environment.
export function load(path: string) {
  const module = new WebAssembly.Module(fs.readFileSync(path));
  return function run(input: string) {
    let memory: WebAssembly.Memory,
      offset = 0;
    const output: Buffer[] = [];
    const bytes = Buffer.from(input);
    function view(pointer: bigint, length: bigint) {
      return new Uint8Array(memory.buffer, Number(pointer & 0xffffffffn), Number(length));
    }
    function read(fd: bigint, ptr: bigint, size: bigint) {
      if (fd !== 0n) return -9n;
      const chunk = bytes.subarray(offset, offset + Number(size));
      view(ptr, size).set(chunk);
      offset += chunk.length;
      return BigInt(chunk.length);
    }
    function write(fd: bigint, ptr: bigint, size: bigint) {
      if (fd !== 1n) return -9n;
      output.push(Buffer.from(view(ptr, size)));
      return size;
    }
    const sys = {
      read,
      write,
      report() {
        throw new Error('Rattle reported an error');
      },
    };
    const rattle = {
      remainder(a: bigint, b: bigint) {
        return a % b;
      },
      abort(kind: number) {
        throw new Error('Rattle abort ' + kind);
      },
      trap() {
        throw new Error('Unsupported WebAssembly operation');
      },
    };
    const { exports } = new WebAssembly.Instance(module, { sys, rattle });
    if (!(exports.memory instanceof WebAssembly.Memory) || typeof exports._start !== 'function')
      throw new Error('Invalid resolver exports');
    memory = exports.memory;
    if (typeof exports.rattle_init === 'function') exports.rattle_init();
    const status = exports._start();
    if (status || offset !== bytes.length) throw new Error('Incomplete resolver batch');
    return Buffer.concat(output).toString('utf8');
  };
}

let runner: ReturnType<typeof load> | undefined;
function batch(records: string[][]) {
  const run = (runner ??= load(join(__dirname, '../../engine/proofline.wasm')));
  if (!records.length) return [];
  let buffer = '';
  const lines: string[] = [];
  function flush() {
    const output = run(buffer);
    if (!output.endsWith('\n')) throw new Error('Truncated Proofline response');
    for (const line of output.slice(0, -1).split('\n')) lines.push(line);
    buffer = '';
  }
  for (const record of records) {
    if (record.some((field) => /[\t\r\n]/.test(field))) throw new Error('Invalid query');
    const row = record.join('\t') + '\n';
    if (buffer && buffer.length + row.length > 65536) flush();
    buffer += row;
  }
  flush();
  if (lines.length !== records.length) throw new Error('Incorrect Proofline response count');
  return lines;
}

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
      throw new Error('Invalid Proofline match');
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

export function guide(operation: string, fields: string[]) {
  if (!fields.length) return { focus: -1, hints: [] };
  const [position, ...hints] = batch([['@guide', operation, ...fields]])[0].split('\t');
  if (hints.length !== fields.length) throw Error('Incomplete proof guide');
  return { focus: Number(position) - 1, hints };
}

// Send only multiplicities. Exact string keys, including embedded delimiters, stay in the host.
export function compareTerms(base: string[], current: string[]) {
  const counts = new Map<string, { base: number; current: number }>();
  function tally(terms: string[], side: 'base' | 'current') {
    for (const term of terms) {
      let count = counts.get(term);
      if (!count) {
        count = { base: 0, current: 0 };
        counts.set(term, count);
      }
      count[side]++;
    }
  }
  tally(base, 'base');
  tally(current, 'current');
  const entries = [...counts.values()];
  const rows = batch(entries.map((c) => ['@diff', String(c.base), String(c.current)]));
  rows.forEach((row, i) => {
    const c = entries[i];
    const [common, added, removed] = row.split('\t').map(Number);
    if (
      !/^\d+\t\d+\t\d+$/.test(row) ||
      common + removed !== c.base ||
      common + added !== c.current ||
      (added !== 0 && removed !== 0)
    )
      throw Error('Invalid Proofline term counts');
    // Pair the first common occurrences on each side. Later copies are the surplus.
    c.base = common;
    c.current = common;
  });
  const common: string[] = [],
    added: string[] = [],
    removed: string[] = [];
  for (const term of current) {
    const count = counts.get(term)!;
    if (count.current > 0) {
      count.current--;
      common.push(term);
    } else added.push(term);
  }
  for (const term of base) {
    const count = counts.get(term)!;
    if (count.base > 0) count.base--;
    else removed.push(term);
  }
  return { common, added, removed };
}
