import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const pin = '3237c1496bb7566637d2bacf51c67d8c984d4e56';
const kernel = 'antt-checked-98/0.0.0/src-1cdaee743c7e0d3e0b822a8d11d51727b2d718601d1ad90746df933e35073cc1.bid-a50cdbd38d0714417a14c265d3ae7b8b3b07f72a';
const bytes = 1024 * 1024;
const digest = (input: Buffer | string) => createHash('sha256').update(input).digest('hex');
type Counts = Map<string, number>;
export type PrintedTerms = {
  module: string; proof: string; owner: string; name: string;
  field: Counts; helpers: Map<string, Counts>;
};

export function moduleName(crate: string, file: string) {
  if (!/^proofs\/(?:[\w-]+\/)*[\w-]+\.antt$/.test(file)) return;
  const suffix = file.slice(6, -5).replaceAll('/', '.').replace(/\.Lib$/, '');
  const invariant = /^\.Invariants(?:\.|$)/.test(suffix);
  if (/^\.Impls(?:\.|$)/.test(suffix)) return;
  return 'Rattle-' + crate + '-crate-' +
    (invariant ? 'invariants' + suffix.slice('.Invariants'.length) : 'proofs' + suffix);
}

// The wrapper runs exactly one selected trial with no imported cache. Its stdout
// is private to this invocation. Only accept the requested module from that run.
export function unpackModule(output: string, module: string, owner: string, source: string) {
  const [schema, name, prefix, input, checksum, encoded, ...rest] = output.split('\t');
  if (rest.length || schema !== 'sidefang-trace-v1' || module !== name || owner !== prefix ||
      input !== digest(source) || !encoded?.endsWith('\n'))
    throw Error('Mismatched trial output');
  const data = Buffer.from(encoded, 'base64');
  if (!data.length || data.length > 4 * bytes || data.toString('base64') + '\n' !== encoded ||
      checksum !== digest(data)) throw Error('Incomplete proof module');
  return data;
}

export function unfoldings(metadata: string, listing: string, module: string, owner: string) {
  const m = JSON.parse(metadata);
  if (m.kind !== 'module' || m.format !== 98 || m.kernel !== kernel || m.module !== module ||
      m.library !== module.split('.')[0] || !/^sha256:[a-f0-9]{64}$/.test(m.source) ||
      !/^sha256:[a-f0-9]{64}$/.test(m.content) || !/^[a-f0-9]{64}$/.test(m.seal) ||
      [m.holes, m.refused_declarations, m.skipped_declarations, m.header_warnings].some(xs => !Array.isArray(xs) || xs.length))
    throw Error('Unsupported proof module');
  const header = [
    'antt-checked ' + m.format, 'seal ' + m.seal, 'kernel ' + kernel, 'module ' + module,
    'library ' + m.library, 'source ' + m.source, 'content ' + m.content,
  ].map(line => '--@ ' + line + '\n').join('');
  if (!listing.startsWith(header)) throw Error('Printed module differs from metadata');
  const terms = new Map<string, string>();
  for (const line of listing.split('\n')) {
    const match = /^"([\w.-]+)\.@unfolding" = (.+)$/.exec(line);
    if (!match || !match[1].startsWith(module + '.')) continue;
    const name = match[1].slice(module.length + 1);
    if (terms.has(name)) throw Error('Repeated definition');
    terms.set(name, match[2]);
  }
  const term = terms.get(owner);
  if (!term || Buffer.byteLength(term) > 262144) throw Error('Missing or oversized answer');
  const selected = new Map([[owner, term]]);
  let size = Buffer.byteLength(term);
  for (const [name, body] of terms) {
    if (name === owner || !body.startsWith('(lam this_target (lam ')) continue;
    const n = Buffer.byteLength(body);
    if (selected.size >= 128 || n > 262144 || size + n > 2 * bytes) continue;
    size += n;
    selected.set(name, body);
  }
  return selected;
}

export function readTerms(rows: string, module: string, proof: string, names: string[], field: string): PrintedTerms {
  if (!names.length || names.some(s => !s) || new Set(names).size !== names.length ||
      !/^[\w-]+$/.test(field)) throw Error('Invalid selection');
  const lines = rows.split('\n');
  if (lines.shift() !== 'sidefang-fields-v1' || lines.pop() !== '') throw Error('Unsupported field reader');
  let i = 0, selected: Counts | undefined;
  const helpers = new Map<string, Counts>();
  for (const [n, name] of names.entries()) {
    if (lines[i] === 'unsupported') { i++; continue; }
    const fields = new Map<string, Counts>();
    let active = '';
    while (i < lines.length && lines[i] !== 'end') {
      const [kind, label, ref, ...tail] = lines[i++].split('\t');
      if (kind === 'field' && label && !/\s/.test(label) && !fields.has(label) && ref === undefined) {
        active = label;
        fields.set(label, new Map());
      } else if (kind === 'def' && label === active && active && ref && !tail.length) {
        const counts = fields.get(label)!;
        counts.set(ref, (counts.get(ref) ?? 0) + 1);
      } else throw Error('Invalid printed occurrence');
    }
    if (!fields.size || lines[i++] !== 'end') throw Error('Incomplete field projection');
    if (fields.has('@body') && (fields.size !== 1 || n === 0)) throw Error('Invalid helper projection');
    if (n === 0) selected = fields.get(field);
    else if (fields.size === 1 && fields.has('@body')) helpers.set(name, fields.get('@body')!);
  }
  if (i !== lines.length || !selected) throw Error('No unique printed field');
  return { module, proof, owner: names[0], name: field, field: selected, helpers };
}

export async function printTrace(
  toolchain: string, dir: string, args: string[], proof: string, owner: string,
  field: string, source: string, signal: AbortSignal,
) {
  const [crate, ...deps] = args;
  const module = moduleName(crate, proof);
  const antt = process.env.ANTT_BIN;
  if (!module || !module.startsWith('Rattle-' + crate + '-crate-proofs') ||
      !antt || !path.isAbsolute(antt) || !fs.existsSync(antt) ||
      !fs.existsSync(path.join(toolchain, 'field-reader')) ||
      fs.readFileSync(path.join(toolchain, 'UPSTREAM_COMMIT'), 'utf8').trim() !== pin) return;

  const tools = path.join(__dirname, '../tools');
  const options = { signal, cwd: dir, timeout: 30000, maxBuffer: 8 * bytes };
  const trial = await run(path.join(tools, 'run-proof-trial.sh'),
    [toolchain, dir, crate, owner, 'trace', proof, ...deps],
    { ...options, timeout: 120000, env: { ...process.env, PROOFLINE_EXPORT: '0' } });
  const artifact = path.join(dir, module + '.oantt');
  fs.writeFileSync(artifact, unpackModule(trial.stdout, module, owner, source), { flag: 'wx' });
  const metadata = await run(antt, ['print', '--json', artifact], options);
  const listing = await run(antt, ['print', artifact], options);
  const terms = unfoldings(metadata.stdout, listing.stdout, module, owner);
  const input = path.join(dir, 'terms');
  fs.writeFileSync(input, [...terms.values()].join('\n') + '\n', { flag: 'wx' });
  const printed = await run(path.join(tools, 'read-fields.sh'), [toolchain, input], options);
  return readTerms(printed.stdout, module, proof, [...terms.keys()], field);
}
