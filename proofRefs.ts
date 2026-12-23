import type { Location } from 'vscode-languageserver/node';
import type { Graph } from './navigation';

type Owner = Graph['functions'][number];
type Reference = Location & { label: string; detail: string };

function fields(answer: Owner['answers'][number], name: string) {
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
    if (head?.[1] === name)
      matches.push({ file, offset: from + head[0].length, body: field.slice(head[0].length) });
    from = i + 1;
  }
  return matches;
}

// Report occurrences in the masked source, not elaborator or kernel dependencies.
export function proofRefs(graph: Graph, owner: Owner, name: string): Reference[] {
  const matches = owner.answers.flatMap((answer) => fields(answer, name));
  if (matches.length !== 1) return [];
  const { file, offset, body } = matches[0];
  const helpers = new Map<string, number>();
  for (const src of graph.files) {
    if (src.rt || !src.doc.uri.includes('/proofs/')) continue;
    for (const s of src.symbols) helpers.set(s.name, (helpers.get(s.name) ?? 0) + 1);
  }
  const refs: Reference[] = [];
  for (const m of body.matchAll(/[^\s(){}⦃⦄⟦⟧.,;:@"]+(?:\.[^\s(){}⦃⦄⟦⟧.,;:@"]+)*/gu)) {
    const label = m[0];
    const projection = label.startsWith('known.');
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
