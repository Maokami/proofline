import type { Location } from 'vscode-languageserver/node';
import type { Graph } from './navigation';

type Owner = Graph['functions'][number];
type Reference = Location & { label: string; detail: string };

function fields(answer: Owner['answers'][number]) {
  const { file, at, until } = answer;
  const record = /^[ \t]*([^\s=]+)\s*=\s*record\s*\{/m.exec(file.text.slice(at, until));
  if (!record || record[1] !== answer.symbol.name) return [];
  const start = at + record.index + record[0].length;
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
      const lambda = /^λ\s+([^\s.]+)(?:\s+[^\s.]+)*\s*\./u.exec(body);
      const loc = { uri: file.doc.uri, range: file.range(start, name.length) };
      matches.push({ file, offset, body, name, loc, start, end: i,
        binder: lambda?.[1], expression: offset + (lambda?.[0].length ?? 0) });
    }
    from = i + 1;
  }
  return matches;
}

export function proofField(owner: Owner, name: string) {
  const matches = owner.answers.flatMap(fields).filter((field) => field.name === name);
  if (matches.length === 1) return matches[0];
}

export function fieldAt(owner: Owner, file: Owner['file'], cursor: number) {
  const fieldsHere = owner.answers.flatMap(fields);
  const found = fieldsHere.filter((f) => f.file === file && f.start <= cursor && cursor <= f.end);
  if (found.length === 1 && fieldsHere.filter((f) => f.name === found[0].name).length === 1)
    return found[0];
}

// Report occurrences in the masked source, not elaborator or kernel dependencies.
export function proofRefs(graph: Graph, owner: Owner, name: string): Reference[] {
  const field = proofField(owner, name);
  if (!field) return [];
  const { file, offset, body, binder } = field;
  const helpers = new Map<string, number>();
  for (const src of graph.files) {
    if (src.rt || !src.doc.uri.includes('/proofs/')) continue;
    for (const s of src.symbols) helpers.set(s.name, (helpers.get(s.name) ?? 0) + 1);
  }
  const refs: Reference[] = [];
  for (const m of body.matchAll(/[^\s(){}⦃⦄⟦⟧.,;:@"]+(?:\.[^\s(){}⦃⦄⟦⟧.,;:@"]+)*/gu)) {
    const label = m[0];
    const projection = !!binder && binder !== '_' && label.startsWith(binder + '.');
    if (!projection && helpers.get(label) !== 1) continue;
    refs.push({
      label,
      uri: file.doc.uri,
      range: file.range(offset + m.index, label.length),
      detail: projection ? 'Explicit source projection' : 'Possible helper by name',
    });
  }
  return refs;
}
