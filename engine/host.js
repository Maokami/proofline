'use strict';

const fs = require('node:fs');

// The guest sees a single in-memory request batch, never the workspace or host environment.
function load(path) {
  const module = new WebAssembly.Module(fs.readFileSync(path));
  return function run(input) {
    let memory,
      offset = 0;
    const output = [];
    const bytes = Buffer.from(input);
    function view(pointer, length) {
      return new Uint8Array(memory.buffer, Number(pointer & 0xffffffffn), Number(length));
    }
    function read(fd, ptr, size) {
      if (fd !== 0n) return -9n;
      const chunk = bytes.subarray(offset, offset + Number(size));
      view(ptr, size).set(chunk);
      offset += chunk.length;
      return BigInt(chunk.length);
    }
    function write(fd, ptr, size) {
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
      remainder(a, b) {
        return a % b;
      },
      abort(kind) {
        throw new Error('Rattle abort ' + kind);
      },
      trap() {
        throw new Error('Unsupported WebAssembly operation');
      },
    };
    const { exports } = new WebAssembly.Instance(module, { sys, rattle });
    memory = exports.memory;
    exports.rattle_init?.();
    const status = exports._start();
    if (status || offset !== bytes.length) throw new Error('Incomplete resolver batch');
    return Buffer.concat(output).toString('utf8');
  };
}

module.exports = { load };

let run;
function batch(records) {
  run ??= load(require('node:path').join(__dirname, 'proofline.wasm'));
  if (!records.length) return [];
  let buffer = '';
  const lines = [];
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

module.exports.paths = (paths) => batch(paths.map((path) => ['@path', path]));
module.exports.match = (queries, candidates) => {
  const buckets = new Map();
  for (const name of candidates) {
    const key = name.split(/[-.]/)[0];
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(name);
  }
  const rows = queries.map((q) => {
    const bucket = buckets.get(q.split(/[-.]/)[0]) || [];
    return [q, ...bucket.filter((name) => q.startsWith(name)), ''];
  });
  return batch(rows).map((line) => {
    const [kind, name] = line.split('\t');
    return { kind: Number(kind), name };
  });
};

module.exports.step = (name) => batch([['@step', name]])[0].split('\t');
