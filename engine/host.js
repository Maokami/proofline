'use strict';

const fs = require('node:fs');

// The guest sees a single in-memory request batch, never the workspace or host environment.
function load(path) {
  const module = new WebAssembly.Module(fs.readFileSync(path));
  return function run(input) {
    let memory, offset = 0;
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
    const sys = { read, write };
    const rattle = {
      remainder(a, b) { return a % b; },
      abort(kind) { throw new Error('Rattle abort ' + kind); },
      trap() { throw new Error('Unsupported WebAssembly operation'); },
    };
    for (const entry of WebAssembly.Module.imports(module)) {
      if (entry.module === 'sys' && !Object.hasOwn(sys,entry.name)) sys[entry.name] = () => -38n;
    }
    const { exports } = new WebAssembly.Instance(module, { sys, rattle });
    memory = exports.memory;
    exports.rattle_init?.();
    const status = exports._start();
    if (status || offset !== bytes.length) throw new Error('Incomplete resolver batch');
    return Buffer.concat(output).toString('utf8');
  };
}

module.exports = { load };
