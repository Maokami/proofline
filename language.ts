import { SymbolKind as S, CompletionItemKind as C } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import type {
  Diagnostic,
  DocumentSymbol,
  Range,
  CompletionItem,
  TextEdit,
} from 'vscode-languageserver/node';
export type Source = ReturnType<typeof scan>;
export type TextDiagnostic = Diagnostic & { message: string };

// AnTT atoms include operators and non-BMP characters. Only whitespace or a
// lexer delimiter can end one (antt-elab/src/token.rs, is_delimiter).
export function anttBoundary(ch: string | undefined) {
  return ch === undefined || /[\s(){}⦃⦄.;,@"«»]/u.test(ch);
}

export type Token = { at: number; name: string; range: Range };
export type Declaration = DocumentSymbol & { detail: string };
export type Hit = {
  file: Source;
  symbol: Pick<Declaration, 'name' | 'selectionRange' | 'detail' | 'kind'>;
};
type Span = [number, number];

export const docs: Record<string, string> = {
  requires: 'Precondition proved by every verified caller.',
  ensures: 'Postcondition on normal return. Use result for the returned value.',
  result: 'Returned value in an ensures clause.',
  now: 'Value behind a shared reference.',
  old: 'Value behind a mutable reference on entry.',
  new: 'Value when the mutable borrow ends.',
  total: 'Requires termination and freedom from panics.',
  ghost: 'Proof-only import, member or field.',
  prove: 'Introduce an intermediate proof obligation with prove! { … }.',
  unfolding: 'Allow these definitions to compute in the following body.',
  abbrev: 'Allow this definition to unfold everywhere.',
  grind: 'Combine equations, arithmetic and case splits.',
  omega: 'Solve native natural-number arithmetic goals.',
  rw: 'Rewrite with the listed equalities.',
  simp: 'Simplify using the supplied lemmas.',
};
const rtWords =
  'fn pub impl trait struct enum mod type const static use as let mut match if else while loop for in return break continue async await unsafe move self Self where pin level requires ensures total_if panics_only_if ghost prove never_panics total partial unconfined';
const proofWords =
  'abbrev pub unfoldable unfolding unfold data record mod where from use as instance ruleset axiom Type elim let in grind grind_qf omega rw simp grw cc search hlevel only first_of absurd';
const clauses = /\b(?:requires|ensures|ghost|prove!|total_if|panics_only_if)\s*[^{};]*$/;
const close = new Map([
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
  ['⦃', '⦄'],
]);
const rtDecl =
  /^[ \t]*(?:pub(?:\([^)]*\))?\s+)?(?:(?:async|unsafe|const|extern|asm)\s+)*(fn|struct|enum|trait|type|mod|const|static|ghost)\s+([\p{L}_][\p{L}\p{N}_]*)/gmu;
const proofDecl =
  /^[ \t]*(?:(?:instance|abbrev|unfoldable|pub|private|axiom)[ \t]+)*(?:(data|record|mod|ruleset)[ \t]+)?([^\s{}():;,⦃⦄]+)(?=[ \t]*(?:\{[^}\n]*\}[ \t]*)?:|[ \t]+(?:where|=)|[ \t]*$|[ \t]+[({⦃])/gmu;
const kinds: Record<string, S> = {
  fn: S.Function,
  struct: S.Struct,
  enum: S.Enum,
  trait: S.Interface,
  mod: S.Module,
  type: S.Class,
  const: S.Constant,
  static: S.Variable,
  ghost: S.Field,
  data: S.Enum,
  record: S.Struct,
  ruleset: S.Object,
};

// Keep UTF-16 offsets unchanged when hiding non-code from the index.
export function scan(doc: TextDocument) {
  const raw = doc.getText(),
    rt = doc.languageId === 'rattle';
  const range = (i: number, n = 1) => ({ start: doc.positionAt(i), end: doc.positionAt(i + n) });
  const pairs = new Map<number, number>();
  const diagnostics: TextDiagnostic[] = [],
    stack: { at: number; end: string; contract: boolean }[] = [],
    contracts: Span[] = [],
    hidden: Span[] = [];
  const error = (i: number, message: string) =>
    diagnostics.push({ range: range(i), message, severity: 1, source: 'rattle-lsp' });
  let proof = !rt,
    start = 0;
  for (let i = 0; i < raw.length; ) {
    const c = raw[i],
      pair = raw.slice(i, i + 2),
      at = i;
    const block = proof ? '{-' : '/*';
    if (
      (pair === '//' && rt) ||
      (pair === '--' && proof && (!i || /[\s(){}⦃⦄.;,@"»]/.test(raw[i - 1])))
    ) {
      i = raw.indexOf('\n', i);
      if (i < 0) i = raw.length;
    } else if (pair === block) {
      let depth = 1;
      i += 2;
      while (i < raw.length && depth) {
        const next = raw.slice(i, i + 2);
        if (next === block) {
          depth++;
          i += 2;
        } else if (next === (proof ? '-}' : '*/')) {
          depth--;
          i += 2;
        } else i++;
      }
      if (depth) error(at, 'Unclosed block comment');
    } else if (
      c === '"' ||
      (!proof && c === "'" && /^'(?:\\.|[^'\\\n])'/u.test(raw.slice(i, i + 6)))
    ) {
      const hashes =
        c === '"' && !proof && /(?:^|\W)b?r(#+)$/.exec(raw.slice(Math.max(0, i - 260), i))?.[1];
      const end = c + (hashes || '');
      i++;
      while (i < raw.length && !raw.startsWith(end, i)) {
        i += !hashes && raw[i] === '\\' ? 2 : 1;
      }
      if (i >= raw.length) {
        error(at, 'Unclosed literal');
        i = raw.length;
      } else i += end.length;
    } else {
      if (close.has(c)) {
        const contract = !proof && c === '{' && clauses.test(raw.slice(Math.max(0, i - 150), i));
        stack.push({ at, end: close.get(c)!, contract });
        if (contract) {
          proof = true;
          start = i + 1;
        }
      } else if (')]}⦄'.includes(c)) {
        const open = stack.pop();
        if (open?.end === c) pairs.set(open.at, i);
        if (open?.end !== c) error(i, open ? 'Expected ' + open.end : 'Unexpected ' + c);
        if (open?.contract) {
          contracts.push([start, i]);
          proof = false;
        }
      }
      i++;
      continue;
    }
    hidden.push([at, i]);
  }
  if (rt && proof) contracts.push([start, raw.length]);
  for (const open of stack) error(open.at, 'Missing ' + open.end);
  let text = '',
    last = 0;
  for (const [a, b] of hidden) {
    text += raw.slice(last, a) + raw.slice(a, b).replace(/[^\r\n]/g, ' ');
    last = b;
  }
  text += raw.slice(last);
  function inProof(i: number) {
    if (!rt) return true;
    let lo = 0,
      hi = contracts.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (contracts[mid][1] < i) lo = mid + 1;
      else hi = mid;
    }
    return lo < contracts.length && contracts[lo][0] <= i;
  }
  const symbols: Declaration[] = [],
    functions = [],
    locals: (Pick<Declaration, 'name' | 'selectionRange' | 'detail' | 'kind'> & {
      from: number;
      visible: number;
      until: number;
    })[] = [];
  for (const match of text.matchAll(rt ? rtDecl : proofDecl)) {
    const [, type, name] = match;
    if (
      !rt &&
      !type &&
      !/^[ \t]*(?:\{[^}\n]*\}[ \t]*)?:/.test(
        text.slice(match.index + match[0].length, match.index + match[0].length + 256),
      )
    )
      continue;
    const at = match.index + match[0].lastIndexOf(name);
    if (rt && inProof(at)) continue;
    if (type === 'fn') {
      const args = text.indexOf('(', at);
      const end = pairs.get(args);
      if (end) {
        let body = end + 1;
        while (body < text.length && text[body] !== ';') {
          if (text[body] === '{' && !inProof(body + 1)) break;
          body = (pairs.get(body) ?? body) + 1;
        }
        const until = pairs.get(body) ?? body;
        functions.push({
          at: text.lastIndexOf('\n', at) + 1,
          body,
          until,
          name,
          selectionRange: range(at, name.length),
        });
        const ends = [until];
        let cursor = body + 1;
        const add = (m: RegExpExecArray, base: number) => {
          const capture = m.indices?.[1];
          if (!capture) return;
          const pos = base + capture[0];
          let visible = pos;
          if (base === body) {
            while (cursor < pos) {
              if (text[cursor] === '{') ends.push(pairs.get(cursor) ?? until);
              if (text[cursor] === '}' && ends.length > 1) ends.pop();
              cursor++;
            }
            while (visible < ends.at(-1)! && text[visible] !== ';')
              visible = (pairs.get(visible) ?? visible) + 1;
          }
          locals.push({
            name: m[1],
            detail: m[0].trim().replace(/^, */, ''),
            kind: S.Variable,
            selectionRange: range(pos, m[1].length),
            from: pos,
            visible,
            until: ends.at(-1)!,
          });
        };
        for (const m of text
          .slice(args + 1, end)
          .matchAll(/(?:^|,)\s*(?:mut\s+)?(\w+)\s*:(?!:)[^,]*/dg))
          add(m, args + 1);
        for (const m of text
          .slice(body, until)
          .matchAll(/\blet\s+(?:mut\s+)?(\w+)\b(?=\s*[:=;])/dg))
          add(m, body);
      }
    }
    const selectionRange = range(at, name.length);
    const lineEnd = raw.indexOf('\n', at);
    const detail = raw.slice(match.index, lineEnd < 0 ? raw.length : lineEnd).trim();
    symbols.push({
      name,
      kind: kinds[type] || S.Function,
      detail,
      selectionRange,
      range: range(match.index, detail.length + match[0].search(/\S/)),
    });
  }
  function* tokens() {
    for (const m of text.matchAll(/[^\s(){}⦃⦄.,;:@"]+/gu)) {
      const words = inProof(m.index) ? [m] : m[0].matchAll(/[\p{L}_][\p{L}\p{N}_]*/gu);
      for (const w of words) {
        const at = w === m ? m.index : m.index + w.index;
        yield { name: w[0], at, range: range(at, w[0].length) };
      }
    }
  }
  const uses = new Map<string, { at: number; path: string; start: number; end: number }[]>();
  const useRanges: Span[] = [];
  if (rt)
    for (const m of text.matchAll(/\buse\s+((?:\w+::)+)([^;]+);/g)) {
      if (inProof(m.index)) continue;
      useRanges.push([m.index, m.index + m[0].length]);
      let start = 0,
        end = text.length;
      for (const [open, close] of pairs) {
        if (open < m.index && m.index < close && text[open] === '{') {
          start = open;
          end = close;
          break;
        }
      }
      for (const entry of m[2].replace(/[{}]/g, '').split(',')) {
        const item = entry.trim().match(/^(\w+)(?:\s+as\s+(\w+))?$/);
        if (!item) continue;
        const alias = item[2] ?? item[1];
        const entries = uses.get(alias) ?? [];
        entries.push({ at: m.index, path: m[1] + item[1], start, end });
        uses.set(alias, entries);
      }
    }
  const imports = new Map<string, { name: string; path: string }>(),
    modules = new Map([['specs', '/specs/Lib.antt']]);
  for (const m of text.matchAll(
    /\b(from|use)\s+Rattle\.\w+\.(specs|proofs|lemmas)((?:\.\w+)*)(?:\s+as\s+(\w+)|\s+use\s+([^}\n;]+))?/g,
  )) {
    const path = '/' + m[2] + '/' + (m[3].slice(1).replaceAll('.', '/') || 'Lib') + '.antt';
    if (m[1] === 'use') modules.set(m[4] || m[3].split('.').pop() || m[2], path);
    else
      for (const item of (m[5] || '').split(',')) {
        const [name, alias] = item.trim().split(/\s+as\s+/);
        if (name) imports.set(alias || name, { name, path });
      }
  }
  return {
    doc,
    text,
    rt,
    symbols,
    diagnostics,
    inProof,
    tokens,
    hidden,
    locals,
    binding(t: Pick<Token, 'at' | 'name'>) {
      if (text[t.at - 1] === '.' || text.slice(t.at - 2, t.at) === '::') return;
      return locals.findLast(
        (s) => s.name === t.name && (t.at === s.from || (s.visible <= t.at && t.at <= s.until)),
      );
    },
    imports,
    uses,
    useRanges,
    modules,
    functions,
    pairs,
    range,
  };
}

export function complete(file: Source, at: number, symbols: Iterable<Hit>) {
  if (file.hidden.some(([a, b]) => a < at && at < b)) return [];
  const proof = file.inProof(at);
  const before = file.text.slice(0, at);
  const qualifier = before.match(/(\w+)\.[^\s.(){}]*$/)?.[1];
  const spec = proof && qualifier && file.modules.get(qualifier);
  const result = new Map<string, CompletionItem & { textEdit?: TextEdit }>();
  if (!spec) {
    const words = proof ? proofWords + (file.rt ? ' result now old new specs types' : '') : rtWords;
    for (const label of words.split(' '))
      result.set(label, { label, kind: C.Keyword, detail: docs[label] });
    const prefix = proof && before.match(/\\[a-z]*$/)?.[0];
    if (prefix)
      for (const [key, value] of Object.entries({
        to: '→',
        mapsto: '↦',
        eq: '≡',
        nat: 'ℕ',
        le: '≤',
        lambda: 'λ',
        times: '×',
        sum: '⊎',
      })) {
        result.set(value, {
          label: '\\' + key,
          kind: C.Operator,
          detail: value,
          textEdit: {
            range: { start: file.doc.positionAt(at - prefix.length), end: file.doc.positionAt(at) },
            newText: value,
          },
        });
      }
  }
  for (const { file: other, symbol: s } of symbols) {
    if (spec && !other.doc.uri.endsWith(spec)) continue;
    if (other.rt === proof) continue;
    if (!result.has(s.name))
      result.set(s.name, {
        label: s.name,
        detail: s.detail,
        kind: s.kind === S.Function ? C.Function : C.Reference,
      });
  }
  if (!spec) {
    for (const s of file.locals)
      if (s.visible <= at && at <= s.until)
        result.set(s.name, { label: s.name, detail: s.detail, kind: C.Variable });
    if (proof)
      for (const [label, item] of file.imports)
        result.set(label, { label, detail: item.name, kind: C.Reference });
  }
  return [...result.values()];
}
