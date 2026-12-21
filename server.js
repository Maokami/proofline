'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { URI } = require('vscode-uri');
const {
  createConnection,
  TextDocuments,
  TextDocumentSyncKind,
} = require('vscode-languageserver/node');
const { TextDocument } = require('vscode-languageserver-textdocument');
const { scan, complete, docs } = require('./language');

const connection = createConnection(process.stdin, process.stdout);
const documents = new TextDocuments(TextDocument);
const opened = new Map(),
  disk = new Map();
let root, companion;

connection.onInitialize((params) => {
  root = params.rootUri && URI.parse(params.rootUri).fsPath;
  companion = params.initializationOptions?.companion === true;
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      completionProvider: { triggerCharacters: ['.', '\\', ':'] },
      documentSymbolProvider: true,
      workspaceSymbolProvider: true,
      referencesProvider: true,
      hoverProvider: !companion,
      definitionProvider: !companion,
    },
  };
});

documents.onDidChangeContent(({ document }) => {
  const file = scan(document);
  opened.set(document.uri, file);
  if (!companion)
    connection.sendDiagnostics({
      uri: document.uri,
      version: document.version,
      diagnostics: file.diagnostics,
    });
});
documents.onDidClose(({ document }) => {
  opened.delete(document.uri);
  if (!companion) connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
});

// Bound disk reads to the current crate. Open buffers always win over disk.
function* sources(dir, depth = 0) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const name = path.join(dir, entry.name);
    if (
      entry.isDirectory() &&
      depth < 12 &&
      !entry.name.startsWith('.') &&
      (depth || ['src', 'proofs', 'specs', 'lemmas'].includes(entry.name))
    ) {
      if (
        !fs.existsSync(path.join(name, 'BUILD.bazel')) &&
        !fs.existsSync(path.join(name, 'antt-project.json'))
      )
        yield* sources(name, depth + 1);
    } else if (entry.isFile() && /\.(rt|antt)$/.test(name)) yield name;
  }
}

function* files(current) {
  if (current) yield current;
  for (const f of opened.values()) if (f !== current) yield f;
  if (!root || companion || root === path.parse(root).root) return;
  let budget = 4 * 1024 * 1024,
    count = 0;
  for (const name of sources(root)) {
    if (++count > 300) return;
    const uri = URI.file(name).toString();
    if (opened.has(uri)) continue;
    try {
      const { mtimeMs, size } = fs.statSync(name);
      if (size > 512 * 1024 || size > budget) continue;
      budget -= size;
      const stamp = mtimeMs + ':' + size;
      if (disk.get(uri)?.stamp !== stamp) {
        const lang = name.endsWith('.rt') ? 'rattle' : 'antt';
        const doc = TextDocument.create(uri, lang, 0, fs.readFileSync(name, 'utf8'));
        disk.set(uri, { stamp, file: scan(doc) });
      }
      yield disk.get(uri).file;
    } catch {
      /* A file can disappear between listing and reading. */
    }
  }
}

function* symbols(current) {
  for (const file of files(current)) for (const symbol of file.symbols) yield { file, symbol };
}
const location = ({ file, symbol }) => ({ uri: file.doc.uri, range: symbol.selectionRange });
const active = (p) => opened.get(p.textDocument.uri);
function word(file, position) {
  const i = file.doc.offsetAt(position);
  for (const t of file.tokens()) {
    if (t.at > i) return;
    if (i < t.at + t.name.length) return t;
  }
}

function resolve(file, t) {
  if (!t) return [];
  const qualifier = file.text.slice(0, t.at).match(/(\w+)\.$/)?.[1];
  const proof = file.inProof(t.at);
  if (!qualifier) {
    const local = file.locals.findLast(
      (s) => s.name === t.name && s.from <= t.at && t.at <= s.until,
    );
    if (local) return [{ file, symbol: local }];
  }
  const imported = proof && !qualifier && file.imports.get(t.name);
  const spec = proof && (file.modules.get(qualifier) || imported?.path);
  const generated = !file.rt && !spec && /-(needs|given)$/.test(t.name);
  const name = generated ? t.name.replace(/-(needs|given)$/, '') : imported?.name || t.name;
  const matches = [];
  for (const candidate of symbols(file)) {
    const other = candidate.file;
    if (spec && !other.doc.uri.endsWith(spec)) continue;
    if (generated ? !other.rt : other.rt === proof) continue;
    if (candidate.symbol.name === name) matches.push(candidate);
  }
  const local = matches.filter((x) => x.file === file);
  return local.length ? local : matches;
}
connection.onDocumentSymbol((p) => active(p).symbols);
connection.onWorkspaceSymbol(({ query }) => {
  const result = [];
  for (const item of symbols()) {
    const { name, kind } = item.symbol;
    if (name.toLowerCase().includes(query.toLowerCase()))
      result.push({ name, kind, location: location(item) });
    if (result.length >= 200) break;
  }
  return result;
});
connection.onCompletion((p) => {
  const file = active(p);
  return complete(file, file.doc.offsetAt(p.position), symbols(file));
});
connection.onDefinition((p) => {
  const file = active(p);
  return resolve(file, word(file, p.position)).map(location);
});
connection.onHover((p) => {
  const file = active(p),
    t = word(file, p.position);
  if (!t) return null;
  const [hit] = resolve(file, t);
  const value = hit ? hit.symbol.detail : Object.hasOwn(docs, t.name) && docs[t.name];
  return value ? { contents: { kind: 'plaintext', value }, range: t.range } : null;
});
connection.onReferences((p) => {
  const file = active(p),
    t = word(file, p.position);
  if (!t) return [];
  const results = [];
  const local = file.locals.findLast((s) => s.name === t.name && s.from <= t.at && t.at <= s.until);
  for (const f of local ? [file] : files(file)) {
    for (const token of f.tokens()) {
      if (
        local &&
        (token.at < local.from ||
          token.at > local.until ||
          (!p.context.includeDeclaration && token.at === local.from))
      )
        continue;
      if (
        token.name !== t.name ||
        (f.rt !== file.rt && !(f.rt ? f.inProof(token.at) : file.inProof(t.at)))
      )
        continue;
      if (
        !p.context.includeDeclaration &&
        f.symbols.some((s) => f.doc.offsetAt(s.selectionRange.start) === token.at)
      )
        continue;
      results.push({ uri: f.doc.uri, range: token.range });
    }
  }
  return results;
});
documents.listen(connection);
connection.listen();
