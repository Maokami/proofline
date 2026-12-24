import {
  CompletionItemKind,
  SymbolKind,
  type CompletionItem,
  type Location,
} from 'vscode-languageserver/node';
import type { Source } from './language';
import { focus, type Graph } from './navigation';
import { fieldAt } from './proofRefs';

export type Binding = { name: string; kind: 'parameter' | 'lambda' | 'let'; type?: string };
export type Lemma = Location & { label: string; type: string; application: string };
type Scope = { locals: Binding[]; prefix: string };

const reserved = new Set(
  (
    'data record deriving module where use mod pub package open as unfoldable abbrev axiom unfold ' +
    'unfolding ruleset mutual infix infixl infixr elim let in do λ Type 𝕀 𝔽 coe fcoe tcoe hcom com'
  ).split(' '),
);
const isName = (s: string) => /^[\p{L}_][\p{L}\p{M}\p{N}_'?-]*$/u.test(s) && !reserved.has(s);
const compact = (s: string) => s.trim().replace(/\s+/g, ' ');

// The outer equation and only the groups enclosing the cursor can contribute
// names. A closed argument, sibling tuple component or record field cannot.
function enclosing(file: Source, start: number, end: number) {
  const frames: string[][] = [[]];
  let needsField = false;
  const tokens = /[^\s(){}⦃⦄.,;]+|[(){}⦃⦄.,;]/gu;
  const text = file.text.slice(start, end);
  let m;
  while ((m = tokens.exec(text))) {
    const token = m[0];
    const frame = frames.at(-1)!;
    if ('({⦃'.includes(token)) {
      const close = file.pairs.get(start + m.index);
      if (close === undefined) return;
      if (close < end) {
        tokens.lastIndex = close - start + 1;
        frame.push(text.slice(m.index, tokens.lastIndex));
      } else {
        if (frames.length >= 64) return;
        if (needsField) return;
        needsField = token === '{';
        frames.push([]);
      }
    } else if (token === ',' || token === ';') {
      if (frames.length === 1) return;
      needsField = token === ';';
      frame.length = 0;
    } else if (token === '=' && needsField && frame.length === 1 && isName(frame[0])) {
      needsField = false;
      frame.length = 0;
    } else if ([')', '}', '⦄', '[', ']', '|', '↦', 'where', 'do', 'unfold', '→'].includes(token)) {
      return;
    } else frame.push(token);
  }
  if (!needsField) return frames;
}

function bind(tokens: string[], locals: Binding[]) {
  const pending: { binding: Binding; mark: number; start: number }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === 'λ') {
      const start = i + 1;
      while (++i < tokens.length && tokens[i] !== '.') {
        const typed = /^\(([^:]+):\s+(\S.*)\)$/su.exec(tokens[i]);
        const names = typed ? typed[1].trim().split(/\s+/) : [tokens[i]];
        for (const name of names) {
          if (!isName(name)) return false;
          if (name !== '_')
            locals.push({ name, kind: 'lambda', type: typed ? compact(typed[2]) : undefined });
        }
      }
      if (i === start || i === tokens.length) return false;
    } else if (token === 'let') {
      const name = tokens[++i];
      if (!name || !isName(name)) return false;
      let type;
      if (tokens[++i] === ':') {
        const start = ++i;
        while (i < tokens.length && tokens[i] !== '=') {
          if (['in', 'let', 'λ'].includes(tokens[i])) return false;
          i++;
        }
        if (start === i) return false;
        type = compact(tokens.slice(start, i).join(' ').replaceAll(' . ', '.'));
      }
      if (tokens[i] !== '=') return false;
      pending.push({ binding: { name, kind: 'let', type }, mark: locals.length, start: i + 1 });
    } else if (token === 'in') {
      const next = pending.pop();
      if (!next || i === next.start || ['.', 'in'].includes(tokens[i - 1])) return false;
      locals.length = next.mark;
      if (next.binding.name !== '_') locals.push(next.binding);
    } else if (token === '=' || token === ':') return false;
  }
  return true;
}

export function answerScope(graph: Graph, file: Source, at: number): Scope | undefined {
  if (
    file.rt ||
    !file.doc.uri.includes('/proofs/') ||
    file.hidden.some(([a, b]) => a < at && at <= b)
  )
    return;
  // Named answers trim trailing whitespace, including a space just typed at EOF.
  let cursor = at;
  while (cursor > 0 && /[ \t]/.test(file.text[cursor - 1])) cursor--;
  const owner = focus(graph, file, cursor === file.text.length ? cursor - 1 : cursor);
  const field = owner && (fieldAt(owner, file, at) ?? fieldAt(owner, file, cursor));
  if (!field || at < field.offset || at - field.offset > 65536) return;
  const prefix = /(?:^|[\s({⦃,])([\p{L}\p{M}\p{N}_'?-]*)$/u.exec(
    file.text.slice(field.offset, at),
  )?.[1];
  if (prefix === undefined || prefix.startsWith('?')) return;
  const frames = enclosing(file, field.offset, at - prefix.length);
  if (!frames) return;
  const locals: Binding[] = [];
  // field.bound includes the first lambda, which is parsed again with the body.
  const lambda =
    field.expression > field.offset
      ? field.body.slice(1, field.expression - field.offset - 1).trim()
      : '';
  const args = field.bound.slice(0, field.bound.length - lambda.length).trim();
  for (const name of args ? args.split(/\s+/) : []) {
    if (!isName(name)) return;
    if (name !== '_') locals.push({ name, kind: 'parameter' });
  }
  for (const frame of frames) if (!bind(frame, locals)) return;
  const visible = new Map<string, Binding>();
  for (const local of locals.reverse())
    if (!visible.has(local.name)) visible.set(local.name, local);
  return { locals: [...visible.values()], prefix };
}

// Local source candidates only. The equation gives a syntactic application
// template, never evidence that its arguments can be inferred or the goal fits.
function declarations(file: Source, at: number, scope: Scope): Lemma[] {
  const skipped = new Set(scope.locals.map((local) => local.name));
  const seen = new Set<string>();
  for (const { name } of file.symbols) {
    if (seen.has(name)) skipped.add(name);
    seen.add(name);
  }
  for (const match of file.text
    .slice(0, at)
    .matchAll(/^(?:pub[ \t]+)?(?:from|use)\s+[^\n]+(?:\n[ \t]+[^\n]+)*/gm)) {
    for (const word of match[0].split(/[\s,]+/)) skipped.add(word);
  }
  const result: Lemma[] = [];
  for (let i = file.symbols.length - 1; i >= 0 && result.length < 24; i--) {
    const { name, kind, selectionRange: range, range: line } = file.symbols[i];
    if (
      kind !== SymbolKind.Function ||
      skipped.has(name) ||
      !isName(name) ||
      !name.startsWith(scope.prefix) ||
      /\s/.test(file.text[file.doc.offsetAt(line.start)])
    )
      continue;
    const start = file.doc.offsetAt(range.start);
    const next = file.symbols[i + 1];
    if (!next || file.doc.offsetAt(next.selectionRange.start) >= at || start >= at) continue;
    const end = file.doc.offsetAt({ line: next.selectionRange.start.line, character: 0 });
    const source = file.text.slice(start + name.length, end);
    const signature = /^[ \t]*(?:\{[^}\n]*\}[ \t]*)?:[ \t]*([^\n]+(?:\n[ \t]+[^\n]+)*)/.exec(
      source,
    );
    if (!signature) continue;
    const type = compact(signature[1]);
    if (!type || type.length > 512 || /-(?:needs|given|goal)\b|→$/.test(type)) continue;
    const rest = source.slice(signature[0].length).trimStart();
    if (!rest.startsWith(name + ' ') || /\n\S|(?:^|[\s({,])\?/.test(rest)) continue;
    const equation = /^([^=\n]*)=\s*\S/.exec(rest.slice(name.length));
    if (!equation) continue;
    const args = equation[1].trim() ? equation[1].trim().split(/\s+/) : [];
    if (args.length > 8 || !args.every(isName)) continue;
    result.push({
      label: name,
      type,
      application: name + ' _'.repeat(args.length),
      uri: file.doc.uri,
      range,
    });
  }
  return result;
}

export function answerLemmas(graph: Graph, file: Source, at: number): Lemma[] {
  const scope = answerScope(graph, file, at);
  return scope ? declarations(file, at, scope) : [];
}

export function answerCompletions(graph: Graph, file: Source, at: number): CompletionItem[] {
  const scope = answerScope(graph, file, at);
  if (!scope || /[\p{L}\p{M}\p{N}_'?-]/u.test(file.text[at] ?? '')) return [];
  const { locals, prefix } = scope;
  const range = file.range(at - prefix.length, prefix.length);
  const items: CompletionItem[] = [];
  function add(label: string, kind: CompletionItemKind, detail: string) {
    items.push({
      label,
      kind,
      detail,
      sortText: '0' + String(items.length).padStart(4, '0'),
      textEdit: { range, newText: label },
    });
  }
  for (const { name, kind, type } of locals) {
    if (name.startsWith(prefix))
      add(name, CompletionItemKind.Variable, 'Local ' + kind + (type ? ' : ' + type : ''));
  }
  if (prefix)
    for (const lemma of declarations(file, at, scope))
      add(lemma.label, CompletionItemKind.Function, 'Source candidate · ' + lemma.type);
  return items;
}
