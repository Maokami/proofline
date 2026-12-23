import { SymbolKind, type Location } from 'vscode-languageserver/node';
import type { Source } from './language';
import type { Graph } from './navigation';
import { proofField } from './proofRefs';
import { shadowed } from './proofContext';

type Owner = Graph['functions'][number];
type Node = Location & { label: string; detail: string; depth: number };
type Declaration = { file: Source; start: number; end: number; loc: Location; name: string };

function definitions(graph: Graph) {
  const table = new Map<string, Declaration[]>();
  for (const file of graph.files) {
    if (file.rt) continue;
    file.symbols.forEach((symbol, i) => {
      if (symbol.kind === SymbolKind.Module) return;
      const next = file.symbols[i + 1];
      const end = next
        ? file.doc.offsetAt({ line: next.selectionRange.start.line, character: 0 })
        : file.text.length;
      const decl = {
        file,
        start: file.doc.offsetAt(symbol.selectionRange.start),
        end,
        loc: { uri: file.doc.uri, range: symbol.selectionRange },
        name: symbol.name,
      };
      const entries = table.get(symbol.name) ?? [];
      entries.push(decl);
      table.set(symbol.name, entries);
    });
  }
  return table;
}

function imports(file: Source, activeCrate?: string) {
  const names = new Map<string, { name: string; path?: string }>();
  const modules = new Map<string, string | undefined>();
  function localPath(module: string) {
    const mod = module.match(
      /^Rattle\.(\w+)\.(?:crate\.)?(proofs|invariants|specs|lemmas)(?:\.(.*))?$/,
    );
    if (!mod || mod[1] !== activeCrate) return;
    const dir = mod[2] === 'invariants' ? 'proofs/Invariants' : mod[2];
    return (
      '/' +
      dir +
      (mod[3] ? '/' + mod[3].replaceAll('.', '/') : dir === 'proofs/Invariants' ? '' : '/Lib') +
      '.antt'
    );
  }
  for (const match of file.text.matchAll(
    /^[ \t]*(?:pub\s+)?from\s+(\S+)\s+use\s+([^,\n]+(?:,[ \t]*(?:\r?\n[ \t]+)?[^,\n]+)*)/gm,
  )) {
    const path = localPath(match[1]);
    for (const entry of match[2].split(',')) {
      const [name, alias] = entry.trim().split(/\s+as\s+/);
      if (name)
        names.set(alias || name, { name, path: names.has(alias || name) ? undefined : path });
    }
  }
  for (const match of file.text.matchAll(
    /^[ \t]*(?:pub\s+)?use\s+(\S+)(?:[ \t]+as[ \t]+(\S+))?/gm,
  )) {
    const alias = match[2] ?? match[1].split('.').at(-1)!;
    modules.set(alias, modules.has(alias) ? undefined : localPath(match[1]));
  }
  if (!modules.has('specs')) modules.set('specs', '/specs/Lib.antt');
  return { names, modules };
}

function* clauses(decl: Declaration) {
  const body = decl.file.text.indexOf('\n', decl.start);
  if (body < 0 || body >= decl.end) return;
  const text = decl.file.text.slice(body, decl.end);
  const escaped = decl.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const equations = [
    ...text.matchAll(new RegExp('^[ \\t]*' + escaped + '(?=\\s|=)([^\\n=]*)=[ \\t]*', 'gm')),
  ];
  for (let i = 0; i < equations.length; i++) {
    const equation = equations[i];
    const start = equation.index + equation[0].length;
    yield {
      file: decl.file,
      offset: body + start,
      body: text.slice(start, equations[i + 1]?.index),
      bound: equation[1],
    };
  }
}

function projection(owner: Owner, label: string) {
  const parts = label.split('.');
  const { fn, file } = owner;
  if (parts[1] === 'requires') {
    return [...file.text.slice(fn.at, fn.body).matchAll(/\brequires\b(?:\s+([\w-]+))?\s*\{/g)]
      .filter((m) => !parts[2] || m[1] === parts[2])
      .map((m) => ({
        label: m[1] ? 'requires ' + m[1] : 'requires',
        detail: 'Owner contract',
        uri: file.doc.uri,
        range: file.range(fn.at + m.index, 8),
      }));
  }
  if (parts[2] === 'invariant') {
    return owner.answers
      .filter((a) => a.kind === 3)
      .flatMap((a) => a.fields)
      .filter((f) => f.name === parts[1])
      .map((f) => ({ label: f.name, detail: 'Owner invariant field', ...f.loc }));
  }
  return [];
}

// This is a bounded graph of occurrences and candidate declarations in the source.
export function proofTree(graph: Graph, owner: Owner, name: string, activeCrate?: string): Node[] {
  const field = proofField(owner, name);
  if (!field) return [];
  const root: Node = { label: name, detail: 'Proof field · ' + owner.path, depth: 0, ...field.loc };
  const result = [root];
  const table = definitions(graph);
  const ownerKey = graph.keys[graph.functions.indexOf(owner)];
  const paths = new Map<Source, ReturnType<typeof imports>>();
  const active = new Set<Declaration>();
  const expanded = new Set<Declaration>();
  const limit = 200;
  function visit(
    file: Source,
    offset: number,
    body: string,
    depth: number,
    binder: string | undefined,
    bound = '',
  ) {
    if (!paths.has(file)) paths.set(file, imports(file, activeCrate));
    const imported = paths.get(file)!;
    const shadowedNames = new Set(bound.split(/[\s(){}⦃⦄,]+/));
    for (const m of body.matchAll(/λ\s*([^.=\n]+)\.|\blet\s+([^\s:=]+)/gu)) {
      for (const variable of (m[1] || m[2]).split(/\s+/)) shadowedNames.add(variable);
    }
    const seen = new Set<string>();
    for (const m of body.matchAll(/[^\s(){}⦃⦄⟦⟧.,;:@"]+(?:\.[^\s(){}⦃⦄⟦⟧.,;:@"]+)*/gu)) {
      if (result.length >= limit) return;
      const label = m[0];
      if (seen.has(label) || /^\s*=($|\s)/.test(body.slice(m.index + label.length))) continue;
      if (binder && label.startsWith(binder + '.') && shadowed(body.slice(0, m.index), binder))
        continue;
      seen.add(label);
      const use = { uri: file.doc.uri, range: file.range(offset + m.index, label.length) };
      if (binder && binder !== '_' && label.startsWith(binder + '.')) {
        result.push({ label, detail: 'Explicit source projection', depth, ...use });
        const targets = projection(owner, label);
        for (const target of targets.slice(0, limit - result.length)) {
          result.push({
            ...target,
            depth: depth + 1,
            detail: targets.length > 1 ? 'Ambiguous · ' + target.detail : target.detail,
          });
        }
        continue;
      }
      const [qualifier, member, ...rest] = label.split('.');
      if (binder === qualifier || shadowedNames.has(qualifier) || rest.length) continue;
      const imp = imported.names.get(label);
      const path = member ? imported.modules.get(qualifier) : imp?.path;
      if ((member || imp) && !path) continue;
      const named = table.get(imp?.name ?? member ?? label);
      if (!named) continue;
      const local = named.filter((d) => d.file === file);
      const choices = path
        ? named.filter((d) => d.file.doc.uri.endsWith(path))
        : local.length
          ? local
          : named;
      if (!choices.length) continue;
      const ambiguous = choices.length > 1;
      result.push({
        label,
        detail: ambiguous ? 'Ambiguous source reference' : 'Source occurrence',
        depth,
        ...use,
      });
      for (const decl of choices) {
        if (result.length >= limit) return;
        const stop = ambiguous
          ? 'Ambiguous declaration'
          : active.has(decl)
            ? 'Cycle'
            : expanded.has(decl)
              ? 'Already shown'
              : depth >= 15
                ? 'Depth limit'
                : '';
        const detail =
          stop || (path ? 'Imported declaration candidate' : 'Possible helper by name');
        result.push({ label: decl.name, detail, depth: depth + 1, ...decl.loc });
        if (stop) continue;
        active.add(decl);
        expanded.add(decl);
        const signature = decl.file.text.slice(decl.start, decl.end).split('\n')[0];
        const argument = signature.match(/\(\s*([^\s:()]+)\s*:\s*([^\s(){}]+)/);
        const context =
          ownerKey && argument?.[2].startsWith(ownerKey + '-at-') ? argument[1] : undefined;
        for (const next of clauses(decl)) {
          const first = next.bound.trim().split(/\s+/)[0];
          visit(
            next.file,
            next.offset,
            next.body,
            depth + 2,
            context && first === context ? first : undefined,
            next.bound,
          );
        }
        active.delete(decl);
      }
    }
  }
  visit(
    field.file,
    field.expression,
    field.file.text.slice(field.expression, field.end),
    1,
    field.binder,
    field.bound,
  );
  if (result.length === limit) root.detail += ' · display limit reached';
  return result;
}
