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

// JSON string literals preserve tabs, newlines, empty terms and even unpaired
// UTF-16 surrogates. The guest compares complete tokens, never hashes or names.
export function compareTerms(base: string[], current: string[], owner = '', next = '') {
  type Sites = { id: number; base: number[]; current: number[]; common: number; surplus?: string };
  const sites = new Map<string, Sites>();
  const shards = new Map<string, string[]>();
  const owners = ['@context', JSON.stringify(owner), JSON.stringify(next)];
  // Equal occurrences at the same rank always meet in the same request.
  // Bound the guest's linear cancellation scans even for one repeated term.
  const width = 16;
  function send(terms: string[], side: 'base' | 'current') {
    terms.forEach((term, i) => {
      let entry = sites.get(term);
      if (!entry) {
        entry = { id: sites.size, base: [], current: [], common: 0 };
        sites.set(term, entry);
      }
      const shard = Math.floor(entry.id / width) + ':' + Math.floor(entry[side].length / width);
      let row = shards.get(shard);
      if (!row) shards.set(shard, (row = [...owners]));
      row.push((side === 'base' ? '-' : '+') + JSON.stringify(term));
      entry[side].push(i);
    });
  }
  send(base, 'base');
  send(current, 'current');
  const common: string[] = [],
    added: string[] = [],
    removed: string[] = [];
  for (const response of batch([...shards.values()])) {
    const [status, ...terms] = response.split('\t');
    if (status !== 'ok') throw Error('Invalid Proofline context');
    for (const token of terms) {
      const term: string = JSON.parse(token.slice(1));
      const entry = sites.get(term);
      if (!entry) throw Error('Unknown Proofline term');
      if (token[0] === '=') {
        if (owner !== next || entry.common >= Math.min(entry.base.length, entry.current.length))
          throw Error('Invalid Proofline match');
        common[entry.current[entry.common]] = term;
        entry.common++;
      } else {
        // Surplus copies come after any paired ones. Assign their positions
        // from the end so terms in different shards retain their input order.
        const side = token[0] === '+' ? entry.current : token[0] === '-' ? entry.base : undefined;
        if (
          !side ||
          side.length <= entry.common ||
          (owner === next && entry.surplus && entry.surplus !== token[0])
        )
          throw Error('Invalid Proofline surplus');
        entry.surplus = token[0];
        (token[0] === '+' ? added : removed)[side.pop()!] = term;
      }
    }
  }
  for (const { base, current, common } of sites.values()) {
    if (base.length !== common || current.length !== common)
      throw Error('Incomplete Proofline context');
  }
  const dense = (terms: string[]) => terms.filter((term) => term !== undefined);
  return { common: dense(common), added: dense(added), removed: dense(removed) };
}
