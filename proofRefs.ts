import type { Location } from 'vscode-languageserver/node';
import type { Graph } from './navigation';
import { localBinding, shadowed } from './proofContext';

type Owner = Graph['functions'][number];
type Reference = Location & { label: string; detail: string };

function parameters(body: string, offset: number, args = '') {
  const lambda = !args.trim() ? /^λ\s+([^.]+)\./u.exec(body) : undefined;
  const bound = (lambda?.[1] ?? args).trim();
  const binder = bound.split(/\s+/)[0] || undefined;
  return { binder, bound, expression: offset + (lambda?.[0].length ?? 0) };
}

export function answerFields(answer: Owner['answers'][number], given = false) {
  const { file, at, until, symbol, query, ownerKey } = answer;
  if (!ownerKey || !/^[\w-]+$/.test(symbol.name)) return [];
  const named = !given && answer.kind === 10 && query === symbol.name + '-goal';
  const record = answer.kind === (given ? 3 : 2) && symbol.name === ownerKey;
  if (!named && !record) return [];
  const equation = new RegExp(
    '^([ \\t]*)' + symbol.name + "((?:[ \\t]+[\\p{L}\\p{N}_'-]+)*)[ \\t]*=[ \\t\\r\\n]*",
    'gmu',
  );
  const equations = [...file.text.slice(at, until).matchAll(equation)];
  if (equations.length !== 1) return [];
  const [eq] = equations;
  const rhs = at + eq.index + eq[0].length;
  if (named) {
    const name = symbol.name.slice(ownerKey.length + 1);
    const start = at + eq.index + eq[1].length;
    const body = file.text.slice(rhs, until).trimEnd();
    return [
      {
        file,
        name,
        start,
        end: rhs + body.length,
        offset: rhs,
        body,
        ...parameters(body, rhs, eq[2]),
        loc: { uri: file.doc.uri, range: file.range(start, symbol.name.length) },
      },
    ];
  }
  const head = /^record\s*\{/.exec(file.text.slice(rhs, until));
  if (!head) return [];
  const start = rhs + head[0].length;
  const end = file.pairs.get(start - 1);
  if (end === undefined || end >= until) return [];
  const matches = [];
  let from = start;
  for (let i = start; i <= end; i++) {
    if (i !== end && file.text[i] !== ';') {
      i = file.pairs.get(i) ?? i;
      continue;
    }
    const field = file.text.slice(from, i);
    const head = /^\s*([\w-]+)\s*=\s*/.exec(field);
    if (head) {
      const name = head[1];
      const start = from + head[0].indexOf(name);
      const offset = from + head[0].length;
      const body = file.text.slice(offset, i);
      const loc = { uri: file.doc.uri, range: file.range(start, name.length) };
      const params = parameters(body, offset);
      matches.push({
        file,
        offset,
        body,
        name,
        loc,
        start,
        end: i,
        ...params,
        bound: (eq[2] + ' ' + params.bound).trim(),
      });
    }
    from = i + 1;
  }
  return matches;
}

export function proofField(owner: Owner, name: string) {
  const matches = owner.answers.flatMap(answer => answerFields(answer)).filter((field) => field.name === name);
  if (matches.length === 1) return matches[0];
}

export function fieldAt(owner: Owner, file: Owner['file'], cursor: number) {
  const fieldsHere = owner.answers.flatMap(answer => answerFields(answer));
  const found = fieldsHere.filter((f) => f.file === file && f.start <= cursor && cursor <= f.end);
  if (found.length === 1 && fieldsHere.filter((f) => f.name === found[0].name).length === 1)
    return found[0];
}

// Report occurrences in the masked source, not elaborator or kernel dependencies.
export function proofRefs(graph: Graph, owner: Owner, name: string): Reference[] {
  const field = proofField(owner, name);
  if (!field) return [];
  const { file, expression: offset, binder } = field;
  const body = file.text.slice(offset, field.end);
  const bound = new Set(field.bound.split(/\s+/));
  const isLocal = localBinding(body);
  const helpers = new Map<string, number>();
  for (const src of graph.files) {
    if (src.rt || !src.doc.uri.includes('/proofs/')) continue;
    for (const s of src.symbols) helpers.set(s.name, (helpers.get(s.name) ?? 0) + 1);
  }
  const refs: Reference[] = [];
  for (const m of body.matchAll(/[^\s(){}⦃⦄⟦⟧.,;:@"]+(?:\.[^\s(){}⦃⦄⟦⟧.,;:@"]+)*/gu)) {
    const label = m[0];
    const projection = !!binder && binder !== '_' && label.startsWith(binder + '.');
    if (projection && shadowed(body.slice(0, m.index), binder)) continue;
    if (!projection && (bound.has(label) || helpers.get(label) !== 1 || isLocal(label, m.index))) continue;
    refs.push({
      label,
      uri: file.doc.uri,
      range: file.range(offset + m.index, label.length),
      detail: projection ? 'Explicit source projection' : 'Possible helper by name',
    });
  }
  return refs;
}
