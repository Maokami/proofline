import { CompletionItemKind, type CompletionItem } from 'vscode-languageserver/node';

const identifier = /^[\p{L}_][\p{L}\p{N}\p{M}_'-]*$/u;
const pairs = new Map([
  ['{', '}'],
  ['(', ')'],
  ['[', ']'],
  ['⦃', '⦄'],
  ['⟦', '⟧'],
]);
const closing = new Set(pairs.values());

// A printed record type has colon fields. Nested records and values in a
// "where" substitution own their semicolons and must not introduce siblings.
function splitFields(text: string) {
  const fields: string[] = [];
  const stack: string[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const close = pairs.get(ch);
    if (close) stack.push(close);
    else if (closing.has(ch)) {
      if (stack.pop() !== ch) return;
    } else if (!stack.length && ch === ';') {
      fields.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  if (stack.length) return;
  if (text.slice(from).trim()) fields.push(text.slice(from).trim());
  return fields;
}

function fields(rows: string[]) {
  const result = new Map<string, string>();
  const seen = new Set<string>();
  for (const row of rows) {
    const colon = row.indexOf(':');
    const name = (colon < 0 ? row : row.slice(0, colon)).trim();
    if (!identifier.test(name) || name === '_') continue;
    if (seen.has(name)) {
      result.delete(name);
      continue;
    }
    seen.add(name);
    if (colon < 0) continue;
    const type = row.slice(colon + 1).trim();
    if (type && splitFields(type)?.length === 1) result.set(name, type);
  }
  return result;
}

function children(type: string) {
  if (!type.startsWith('{') || !type.endsWith('}')) return;
  const parts = splitFields(type.slice(1, -1));
  if (!parts || parts.some((part) => /^[^\s:]+\s*=/.test(part))) return;
  return fields(parts);
}

function context(facts: string[], parents: string[]) {
  let entries = fields(facts);
  for (const name of parents) {
    const type = entries.get(name);
    const nested = type && children(type);
    if (!nested) return;
    entries = nested;
  }
  return entries;
}

export function projectionDetail(facts: string[], path: string): string | undefined {
  const names = path.split('.');
  const field = names.pop()!;
  return context(facts, names)?.get(field);
}

// Input starts after the answer lambda. Only unmatched groups can enclose
// the cursor. Reject a possible rebinding rather than offer the outer facts.
export function shadowed(text: string, binder: string) {
  const frames = [{ close: '', text: '' }];
  for (const ch of text) {
    const close = pairs.get(ch);
    if (close) frames.push({ close, text: '' });
    else if (closing.has(ch)) {
      const group = frames.pop();
      if (!frames.length || group?.close !== ch) return true;
      const parent = frames.at(-1)!;
      const pattern = group.text.split(':', 1)[0].split(/[\s,]+/);
      parent.text += pattern.includes(binder) ? ' ' + binder + ' ' : ' ';
    } else frames.at(-1)!.text += ch;
  }
  for (const frame of frames) {
    const scope =
      frame.close === ']' ? frame.text.slice(frame.text.lastIndexOf('|') + 1) : frame.text;
    const declarations = scope.matchAll(/λ([^.]*)|\blet\s+([^\s:=]+)|^([^↦]*)↦/gu);
    for (const m of declarations) {
      if ((m[1] ?? m[2] ?? m[3]).trim().split(/\s+/).includes(binder)) return true;
    }
  }
  return false;
}

// Skip pattern declarations themselves. For a later use of the same spelling,
// only the binders still enclosing that occurrence can hide a helper.
export function localBinding(body: string) {
  const sites = new Set<number>();
  const names = new Set<string>();
  for (const m of body.matchAll(/λ\s*([^.\n=]+)\.|\blet\s+([^\s:=]+)|[\[|]([^\[\]|↦]*)↦/gu)) {
    const pattern = m[1] ?? m[2] ?? m[3];
    const from = m.index + m[0].lastIndexOf(pattern);
    for (const token of pattern.matchAll(/[^\s(),{}⦃⦄:]+/gu)) {
      sites.add(from + token.index);
      names.add(token[0]);
    }
  }
  return (name: string, at: number) =>
    sites.has(at) || (names.has(name) && shadowed(body.slice(0, at), name));
}

export function projectionCompletions(
  facts: string[],
  prefix: string,
  binder: string,
): CompletionItem[] {
  if (!identifier.test(binder) || binder === '_') return [];
  const leaf = /(?:^|[\s({⦃⟦\[,;])([\p{L}\p{N}\p{M}_'.-]+)$/u.exec(prefix);
  if (!leaf) return [];
  const parts = leaf[1].split('.');
  if (parts.length < 2 || parts.shift() !== binder) return [];
  const partial = parts.pop()!;
  if (shadowed(prefix.slice(0, leaf.index), binder)) return [];
  const items: CompletionItem[] = [];
  for (const [label, detail] of context(facts, parts) ?? []) {
    if (label.startsWith(partial)) items.push({ label, detail, kind: CompletionItemKind.Field });
  }
  return items;
}
