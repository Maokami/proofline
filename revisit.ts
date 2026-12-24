import type { Location } from 'vscode-languageserver/node';
import { dependents } from './engine/host';
import type { Source } from './language';
import { focus, type Graph } from './navigation';
import { answerFields } from './proofRefs';
import { dependencyIndex, localContext } from './proofTree';

type Owner = Graph['functions'][number];
type Hop = { label: string; use: Location; declaration: Location };
export type Revisit = {
  seed: string;
  origin: Location;
  items: { proof: Location; owner: string; field: string; path: Hop[] }[];
  gaps: string[];
};

function seedAt(owner: Owner, file: Source, at: number, crate?: string) {
  if (file.rt) {
    const start = file.doc.offsetAt(owner.fn.selectionRange.start);
    const header = file.text.slice(start, owner.fn.body);
    for (const m of header.matchAll(/\brequires\b(?:\s+([\w-]+))?\s*\{/g)) {
      const pos = start + m.index;
      const end = file.pairs.get(pos + m[0].length - 1);
      if (file.inProof(pos) || end === undefined || at < pos || at > end) continue;
      return { label: m[1] ? 'requires ' + m[1] : 'requires', pos };
    }
  } else {
    for (const answer of owner.answers) {
      if (answer.file !== file || answer.kind !== 3) continue;
      for (const field of answerFields(answer, true)) {
        if (at < field.start || at > field.end) continue;
        const loops = owner.loops.filter(loop => loop.name === field.name);
        if (!loops.length) return;
        const ambiguous = loops.length > 1 || !localContext(file, answer.at, answer.query, crate);
        return { label: field.name + '.invariant', pos: field.start, ambiguous };
      }
    }
  }
}

// Each edge is a written use in a consumer. Reverse these once, then let the
// same Rattle BFS as :RattleImpact! choose one shortest reason per answer.
export function revisit(graph: Graph, file: Source, at: number, crate?: string): Revisit | undefined {
  const owner = focus(graph, file, at);
  if (!owner) return;
  const seed = seedAt(owner, file, at, crate);
  if (!seed) return;
  const key = graph.keys[graph.functions.indexOf(owner)];
  const length = file.rt ? 'requires'.length : seed.label.split('.')[0].length;
  const origin = { uri: file.doc.uri, range: file.range(seed.pos, length) };
  const result: Revisit = { seed: seed.label, origin, items: [], gaps: [] };
  if (seed.ambiguous || !key || graph.keys.indexOf(key) !== graph.keys.lastIndexOf(key))
    return { ...result, gaps: ['Ambiguous or external owner'] };

  const gaps = new Set<string>();
  const answers = owner.answers.filter(a => a.kind === 2 || a.kind === 10);
  const fields = answers.flatMap(answer => {
    const local = localContext(answer.file, answer.at, answer.query, crate);
    if (!local) gaps.add('External or ambiguous answer context');
    const parsed = answerFields(answer);
    if (!parsed.length) gaps.add('Unsupported answer form');
    return parsed.map(field => ({ field, local }));
  });
  const counts = new Map<string, number>();
  for (const { field } of fields) counts.set(field.name, (counts.get(field.name) ?? 0) + 1);
  const candidates = fields.flatMap(({ field, local }) => {
    if (counts.get(field.name) === 1) return local ? [field] : [];
    gaps.add('Ambiguous proof field');
    return [];
  });
  if (!candidates.length) {
    gaps.add('No unique local answer fields');
    return { ...result, gaps: [...gaps] };
  }

  const direct = dependencyIndex(graph, owner, crate, { gaps });
  type Consumer = Parameters<typeof direct>[0];
  const ids = new Map<Consumer, number>();
  const nodes: Consumer[] = [];
  const uses = [new Map<number, Location>()];
  function add(node: Consumer) {
    const known = ids.get(node);
    if (known !== undefined) return known;
    if (nodes.length >= 512) {
      gaps.add('Dependency limit reached');
      return;
    }
    const id = nodes.push(node);
    ids.set(node, id);
    uses.push(new Map());
    return id;
  }
  for (const field of candidates) add(field);
  let budget = 4096;
  scan: for (const [i, consumer] of nodes.entries()) {
    for (const edge of direct(consumer)) {
      if (--budget < 0) { gaps.add('Dependency limit reached'); break scan; }
      if (edge.targets.length > 1) { gaps.add('Ambiguous reference'); continue; }
      const target = edge.targets[0];
      if (!target) continue;
      const source = target.decl ? add(target.decl)
        : target.ref.uri === file.doc.uri && file.doc.offsetAt(target.ref.range.start) === seed.pos
          ? 0 : undefined;
      if (source === undefined || uses[source].has(i + 1)) continue;
      uses[source].set(i + 1, { uri: edge.use.uri, range: edge.use.range });
    }
  }

  const parents = dependents(0, uses.map(row => new Set(row.keys())));
  let remaining = 2048;
  for (const id of parents.keys()) {
    if (!id) continue;
    const answer = nodes[id - 1];
    if (!('expression' in answer)) continue;
    const path: Hop[] = [];
    for (let j = id; j; ) {
      const parent = parents.get(j)!;
      const node = nodes[j - 1];
      path.push({ label: node.name, declaration: node.loc, use: uses[parent].get(j)! });
      j = parent;
    }
    if (path.length > remaining) {
      gaps.add('Path limit reached');
      break;
    }
    remaining -= path.length;
    result.items.push({ proof: answer.loc, owner: key, field: answer.name, path: path.reverse() });
  }
  return { ...result, gaps: [...gaps] };
}
