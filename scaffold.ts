import { createHash } from 'node:crypto';
import path from 'node:path';
import { URI } from 'vscode-uri';
import type { Graph } from './navigation';
import type { Owner } from './operations';
import type { Source } from './language';

function* imports(text: string) {
  const start = /^[ \t]*((?:(?:pub|unfoldable|instance|private)\s+)*)(?=(?:from|use)\s)/gm;
  for (const head of text.matchAll(start)) {
    const exported = /\bpub\b/.test(head[1]);
    // AnTT accepts module arguments between the path and `use`. Treat
    // unrecognized trees as wildcard imports so they cannot hide an answer.
    const line = /^from\s+([^\s{}]+)\s+(?:\{[^{}]*\}\s*)*use\s+([^,\n]+(?:,[ \t]*(?:\r?\n[ \t]+)?[^,\n]+)*)/
      .exec(text.slice(head.index + head[0].length));
    const unknown = { exported, module: '', original: '*', name: '*' };
    if (!line) {
      yield unknown;
      continue;
    }
    for (const entry of line[2].split(',')) {
      const item = /^([^\s{}«»]+)(?:\s+as\s+([^\s{}«»]+))?$/.exec(entry.trim());
      if (!item) yield unknown;
      else yield { exported, module: line[1], original: item[1], name: item[2] || item[1] };
    }
  }
}

function importsNeeds(text: string, crate: string, name: string) {
  const matches = [...imports(text)].filter((i) => i.name === name || ['*', '..'].includes(i.original));
  return matches.length === 1 && matches[0].original === name &&
    matches[0].module === 'Rattle.' + crate + '.crate.needs';
}

// Accept only a literal record with complete, semicolon-delimited fields.
// Skip nested terms and masked comments, but never insert into either.
function insertion(file: Source, start: number, end: number, goal: string) {
  const { text, doc } = file;
  const names = new Set<string>();
  let indent = '  ';
  let entry = '';
  for (let i = start; i < end; i++) {
    const close = file.pairs.get(i);
    if (close !== undefined) {
      entry += text[i] + text[close];
      i = close;
      continue;
    }
    if (text[i] !== ';') {
      entry += text[i];
      continue;
    }
    const field = /^\s*?\n([ \t]+)([\w-]+)\s*=\s*(\S.*)$/s.exec(entry);
    if (!field || names.has(field[2]) || field[2] === goal) return;
    // A missing delimiter can hide a second field inside this slice.
    if (field[3].replace(/(?:^|\s)let\s+[^\s:=]+(?:\s*:\s*[^=;]+)?\s*=/g, '').includes('=')) return;
    indent = field[1];
    names.add(field[2]);
    entry = '';
  }
  if (entry.trim() || doc.positionAt(end).character !== 0) return;
  const raw = doc.getText().replaceAll('\r\n', '\n').replace(/\n$/, '');
  const used = new Set(raw.match(/\?goal[0-9]*/g));
  let hole = '?goal';
  for (let i = 2; used.has(hole); i++) hole = '?goal' + i;
  // The compiler's report omits has_record. A whole-field hole works for
  // both direct claims and functions, without guessing lambda parameters.
  return {
    proof: { uri: doc.uri, range: file.range(end, 0) },
    draft: { text: indent + goal + ' = ' + hole + ';', digest: createHash('sha256').update(raw).digest('hex') },
  };
}

export function scaffold(root: string, graph: Graph, owner: Owner, goal: string, crate?: string) {
  if (!crate || !/^[a-zA-Z_][\w-]*$/.test(goal)) return;
  const records = owner.answers.filter((item) => item.kind === 2);
  if (records.length !== 1) return;
  const { file, ownerKey: key, symbol, at, until } = records[0];
  if (!key || !/^[\w-]+$/.test(key) || symbol.name !== key || file.diagnostics.length) return;
  const proofs = graph.files.filter((f) => !f.rt && f.doc.uri.includes('/proofs/'));
  const symbols = proofs.filter((f) => !/\/proofs\/Invariants(?:\/|\.antt$)/.test(f.doc.uri))
    .flatMap((f) => f.symbols);
  if (symbols.some((s) => s !== symbol &&
      (s.name === key || s.name === key + '-' + goal || s.name === key + '-by_hand'))) return;
  const dir = path.join(root, 'proofs');
  const uri = URI.parse(file.doc.uri);
  if (uri.scheme !== 'file' || uri.authority || uri.query || uri.fragment) return;
  const module = path.relative(dir, uri.fsPath).match(/^(\w+)\.antt$/)?.[1];
  if (!module || module === 'Invariants' || module === 'Impls') return;
  for (const proof of proofs) {
    for (const entry of imports(proof.text)) {
      if (!entry.exported) continue;
      if (['*', '..'].includes(entry.original) || entry.name === key + '-by_hand' ||
          entry.name === key + '-' + goal) return;
      if (entry.name === key && (entry.original !== key ||
          entry.module !== 'Rattle.' + crate + '.crate.proofs.' + module)) return;
    }
  }
  if (module !== 'Lib') {
    const lib = proofs.find((f) => f.doc.uri === URI.file(path.join(dir, 'Lib.antt')).toString());
    if (!lib || lib.diagnostics.length || !new RegExp('^pub[ \\t]+mod[ \\t]+' + module + '[ \\t]*$', 'm').test(lib.text))
      return;
  }
  const header = file.text.slice(0, at);
  if (!importsNeeds(header, crate, key + '-needs') ||
      file.symbols.some((s) => s.name === key + '-needs')) return;
  const start = header.lastIndexOf('\n') + 1;
  const body = file.text.slice(start, until);
  const head = new RegExp(
    '^pub[ \\t]+' + key + '[ \\t]+\\{(\\S+)\\}[ \\t]*:[ \\t]*' + key +
    '-needs[ \\t]+\\{\\1\\}[ \\t]*\\r?\\n' + key + '[ \\t]*=[ \\t]*record[ \\t]*\\{',
  ).exec(body);
  if (!head) return;
  const first = start + head[0].length;
  const end = file.pairs.get(first - 1);
  if (end === undefined || end >= until || file.text.slice(end + 1, until).trim()) return;
  return insertion(file, first, end, goal);
}
