// The guest sees a single in-memory request batch, never the workspace or host environment.
export function instantiate(module: WebAssembly.Module) {
  return function run(input: string) {
    let memory: WebAssembly.Memory,
      offset = 0;
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    let output = '';
    const bytes = new TextEncoder().encode(input);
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
      output += decoder.decode(view(ptr, size), { stream: true });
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
    return output + decoder.decode();
  };
}

type Runner = (input: string) => string;
export function batch(run: Runner, records: string[][]) {
  if (!records.length) return [];
  let buffer = '';
  const lines: string[] = [];
  function flush() {
    const output = run(buffer);
    if (!output.endsWith('\n')) throw new Error('Truncated Sidefang response');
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
  if (lines.length !== records.length) throw new Error('Incorrect Sidefang response count');
  return lines;
}

export function guide(run: Runner, operation: string, fields: string[]) {
  if (!fields.length) return { focus: -1, hints: [] };
  const [position, ...hints] = batch(run, [['@guide', operation, ...fields]])[0].split('\t');
  if (hints.length !== fields.length) throw Error('Incomplete proof guide');
  return { focus: Number(position) - 1, hints };
}

// JSON string literals preserve tabs, newlines, empty terms and even unpaired
// UTF-16 surrogates. The guest compares complete tokens, never hashes or names.
export function compareTerms(run: Runner, base: string[], current: string[], owner = '', next = '') {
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
  for (const response of batch(run, [...shards.values()])) {
    const [status, ...terms] = response.split('\t');
    if (status !== 'ok') throw Error('Invalid Sidefang context');
    for (const token of terms) {
      const term: string = JSON.parse(token.slice(1));
      const entry = sites.get(term);
      if (!entry) throw Error('Unknown Sidefang term');
      if (token[0] === '=') {
        if (owner !== next || entry.common >= Math.min(entry.base.length, entry.current.length))
          throw Error('Invalid Sidefang match');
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
          throw Error('Invalid Sidefang surplus');
        entry.surplus = token[0];
        (token[0] === '+' ? added : removed)[side.pop()!] = term;
      }
    }
  }
  for (const { base, current, common } of sites.values()) {
    if (base.length !== common || current.length !== common)
      throw Error('Incomplete Sidefang context');
  }
  const dense = (terms: string[]) => terms.filter((term) => term !== undefined);
  return { common: dense(common), added: dense(added), removed: dense(removed) };
}
