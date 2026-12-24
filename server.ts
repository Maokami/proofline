import type { Source, Token, Hit } from './language';
import type {
  Diagnostic,
  Position,
  ReferenceParams,
  TextDocumentPositionParams,
  TextDocumentIdentifier,
} from 'vscode-languageserver/node';

import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { URI } from 'vscode-uri';
import { createConnection, TextDocuments, TextDocumentSyncKind } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { Compiler, byteOffset, byteRange, compilerDiagnostics, driverProject, sameProject, snapshot } from './compiler';
import { project } from './workspace';
import * as navigation from './navigation';
import { revisit } from './revisit';
import { scan, complete, docs } from './language';

import { compareTerms, evidence } from './engine/host';
import type { Observation } from './observations';
import { Workbench } from './workbench';
import { answerScope, answerCompletions, answerLemmas } from './answerScope';
import { proofChildren, proofSummary, proofTrace, proofTree } from './proofTree';
import { fieldAt, proofField, proofRefs } from './proofRefs';
import { proofSearch, termDefinitions } from './proofSearch';
import { ProofGoals } from './goals';
import { toolchainIdentity } from './trialSession';
import { isHole } from './trialIssues';

// Older driver and trial subprocesses still read the original environment keys.
for (const option of ['DRIVER', 'STDLIB', 'WORKSPACE', 'TOOLCHAIN', 'LINUX_BINARY']) {
  const value = process.env['SIDEFANG_' + option];
  if (value !== undefined) process.env['PROOFLINE_' + option] = value;
}

// Custom methods return different records for success, stale input and failure.
type ProofReply = Record<string, unknown>;
const connection = createConnection(process.stdin, process.stdout);
const trials = new ProofGoals();
const documents = new TextDocuments(TextDocument);
const opened = new Map<string, Source>(),
  disk = new Map<string, { file: Source; stamp: string }>();
let root: string | null | undefined,
  companion = false;

connection.onInitialize((params) => {
  root = params.rootUri && URI.parse(params.rootUri).fsPath;
  companion = params.initializationOptions?.companion === true;
  return {
    capabilities: {
      experimental: { prooflineRelated: !companion },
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

type CheckedCrate = {
  graph: navigation.Graph;
  target: ReturnType<typeof driverProject>;
  rows: string[];
  input: Map<string, string>;
};
let crate: CheckedCrate | undefined;
const checked = new Map<string, Diagnostic[]>();
const proofDiagnostics = new Map<string, Diagnostic[]>();
let proofRevision: number | undefined;

function publish(uri: string) {
  const source = opened.get(uri);
  if (!source || companion) return;
  connection.sendDiagnostics({
    uri,
    version: source.doc.version,
    diagnostics: [...source.diagnostics, ...(checked.get(uri) ?? []), ...(proofDiagnostics.get(uri) ?? [])],
  });
}

function clearChecks(includeProof = true) {
  crate = undefined;
  const dirty = new Set([...checked.keys(), ...(includeProof ? proofDiagnostics.keys() : [])]);
  checked.clear();
  if (includeProof) {
    proofDiagnostics.clear();
    proofRevision = undefined;
  }
  dirty.forEach(publish);
}

function publishTrial(base: string, issues: { file: string; diagnostic: Diagnostic }[]) {
  proofRevision = revision;
  for (const uri of opened.keys()) {
    const name = path.relative(base, URI.parse(uri).fsPath);
    const messages = issues.filter((issue) => issue.file === name).map((issue) => issue.diagnostic);
    if (JSON.stringify(proofDiagnostics.get(uri) ?? []) === JSON.stringify(messages)) continue;
    if (messages.length) proofDiagnostics.set(uri, messages);
    else proofDiagnostics.delete(uri);
    publish(uri);
  }
}
documents.onDidChangeContent(({ document }) => {
  if (opened.has(document.uri)) trials.invalidate(true);
  clearChecks();
  const file = scan(document);
  opened.set(document.uri, file);
  publish(document.uri);
});
documents.onDidClose(({ document }) => {
  trials.invalidate(true);
  opened.delete(document.uri);
  clearChecks();
  if (!companion) connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
});

// Bound disk reads to the current crate. Open buffers always win over disk.
function* sources(dir: string, depth = 0, strict = false): Generator<string> {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (strict) throw error;
    return;
  }
  for (const entry of entries) {
    const name = path.join(dir, entry.name);
    const inTree = depth > 0 || ['src', 'proofs', 'specs', 'lemmas'].includes(entry.name);
    if (strict && inTree && (entry.isSymbolicLink() || entry.name.endsWith('.rs') ||
        (entry.isDirectory() && (depth >= 12 || entry.name.startsWith('.')))))
      throw Error('Unsupported proof input path ' + name);
    if (entry.isDirectory() && depth < 12 && !entry.name.startsWith('.') && inTree) {
      if (['BUILD', 'BUILD.bazel', 'antt-project.json'].some((marker) => fs.existsSync(path.join(name, marker)))) {
        if (strict) throw Error('Nested package under active crate: ' + name);
        continue;
      }
      yield* sources(name, depth + 1, strict);
    } else if (entry.isFile() && /\.(rt|antt)$/.test(name)) yield name;
  }
}

function* files(current?: Source, strict = false) {
  let budget = 4 * 1024 * 1024,
    count = 0;
  if (current) yield current;
  for (const f of opened.values()) {
    if (strict) {
      const size = Buffer.byteLength(f.doc.getText());
      if (++count > 300 || size > 512 * 1024 || (budget -= size) < 0)
        throw Error('Open inputs exceed the trial snapshot limit');
    }
    if (f !== current) yield f;
  }
  if (!root || companion || root === path.parse(root).root) return;
  for (const name of sources(root, 0, strict)) {
    const uri = URI.file(name).toString();
    if (opened.has(uri)) continue;
    if (++count > 300) {
      if (strict) throw Error('Crate exceeds the 300 file limit');
      return;
    }
    try {
      const { mtimeMs, size } = fs.statSync(name);
      if (size > 512 * 1024 || size > budget) {
        if (strict) throw Error('Trial snapshot exceeds the file or crate size limit');
        continue;
      }
      budget -= size;
      const stamp = mtimeMs + ':' + size;
      const old = disk.get(uri);
      if (strict || old?.stamp !== stamp) {
        const text = fs.readFileSync(name, 'utf8');
        if (old && old.file.doc.getText() === text) old.stamp = stamp;
        else {
          const lang = name.endsWith('.rt') ? 'rattle' : 'antt';
          disk.set(uri, { stamp, file: scan(TextDocument.create(uri, lang, 0, text)) });
        }
      }
      yield disk.get(uri)!.file;
    } catch (error) {
      if (strict) throw error;
      /* A file can disappear between listing and reading. */
    }
  }
}

function* symbols(current?: Source) {
  for (const file of files(current)) for (const symbol of file.symbols) yield { file, symbol };
}
const location = ({ file, symbol }: Hit) => ({ uri: file.doc.uri, range: symbol.selectionRange });
function active(p: { textDocument: TextDocumentIdentifier }) {
  const file = opened.get(p.textDocument.uri);
  if (!file) throw new Error('Document is not open');
  return file;
}
function word(file: Source, position: Position) {
  const i = file.doc.offsetAt(position);
  for (const t of file.tokens()) {
    if (t.at > i) return;
    if (i < t.at + t.name.length) return t;
  }
}

let revision = 0;
let cached: navigation.Graph | undefined;
let checkedProject: ReturnType<typeof project> | undefined;
let checkedToolchain: string | undefined;
function graph(file: Source, strict = false) {
  const all = [...files(file, strict)].sort((a, b) => a.doc.uri.localeCompare(b.doc.uri));
  // Strict queries also observe changes outside the open buffers, including
  // BUILD, dependencies and the compiler inputs used by the trial cache.
  let target = checkedProject;
  let installation = checkedToolchain;
  if (strict && root && !companion) {
    const toolchain = process.env.PROOFLINE_TOOLCHAIN;
    try {
      installation = toolchain && path.isAbsolute(toolchain) ? toolchainIdentity(toolchain) : undefined;
    } catch {
      installation = undefined;
    }
    try {
      target = project(root, snapshot(root, all));
    } catch {
      target = undefined; // The requested checker reports unsupported projects.
    }
  }
  const prior = cached;
  const sameTarget = installation === checkedToolchain && isDeepStrictEqual(checkedProject, target);
  const sameFiles = prior && sameTarget && prior.files.length === all.length;
  if (sameFiles && all.every((f, i) => prior.files[i] === f)) return prior;

  // Opening a file during a cross-file jump replaces its disk Source.
  // Compare only that immutable snapshot. A live TextDocument mutates in place.
  const sameInputs = sameFiles && all.every((f, i) => {
    const old = prior.files[i];
    return old === f || (old === disk.get(f.doc.uri)?.file &&
      opened.get(f.doc.uri) === f && old.doc.getText() === f.doc.getText());
  });
  checkedProject = target;
  checkedToolchain = installation;
  cached = navigation.index(all);
  if (!sameInputs) {
    revision++;
    if (proofRevision !== undefined || checked.size || crate) clearChecks();
  }
  return cached;
}

const executable = process.env.PROOFLINE_DRIVER;
const compiler = executable && path.isAbsolute(executable) ? new Compiler(executable) : undefined;
const bench = new Workbench(trials, compiler);
connection.onShutdown(() => {
  trials.invalidate();
  compiler?.stop();
});
process.on('exit', () => compiler?.stop());

connection.onRequest(
  'proofline/inspect',
  async (p: TextDocumentPositionParams & { action: string }) => {
    const file = active(p);
    const status = compiler
      ? 'Linux compiler configured · ' + (compiler.running ? 'driver process running' : 'starts on request')
      : 'portable only · set SIDEFANG_DRIVER to an absolute executable path for compiler checks';
    if (p.action === 'status' || !root || companion || !compiler) return status;
    const before = graph(file, true);
    const input = snapshot(root, before.files);
    const name = path.relative(root, URI.parse(file.doc.uri).fsPath);
    const source = input.get(name);
    if (source === undefined) return 'Open a Rattle file under src/';
    try {
      const target = driverProject(root, input);
      const rows = await compiler.check(input, target);
      if (
        opened.get(file.doc.uri) !== file ||
        graph(file, true) !== before ||
        !sameProject(target, driverProject(root, input))
      )
        return 'Source changed · retry';
      const outcome = rows.pop();
      clearChecks(false);
      if (outcome === 'failed') {
        for (const uri of opened.keys()) {
          const pathName = path.relative(root, URI.parse(uri).fsPath);
          const text = input.get(pathName);
          if (text === undefined) continue;
          const messages = compilerDiagnostics(rows, pathName, text);
          if (!messages.length) continue;
          checked.set(uri, messages);
          publish(uri);
        }
      }
      if (outcome !== 'ok') return [outcome, ...rows].join('\n');
      crate = { graph: before, target, rows, input };
      if (p.action === 'check')
        return (
          'Compiler check passed · ' +
          rows.filter((r) => r.startsWith('fn\t')).length +
          ' functions'
        );
      const byte = byteOffset(file, file.doc.offsetAt(p.position));
      if (p.action === 'calls') {
        const targets = new Set<string>();
        for (const row of rows) {
          const [kind, path, start, len, value] = row.split('\t');
          if (
            kind === 'call' &&
            path === name &&
            byte >= Number(start) &&
            byte < Number(start) + Number(len)
          )
            targets.add(value);
        }
        return (
          [...targets].join('\n') ||
          'No direct or trait calls · place the cursor on a function name'
        );
      }
      const bodies = rows
        .filter((r) => r.startsWith('body\t' + name + '\t'))
        .map((r) => r.split('\t'));
      for (const row of rows) {
        const [kind, path, start, len, value] = row.split('\t');
        if (path !== name || byte < Number(start) || byte >= Number(start) + Number(len)) continue;
        const expansion =
          kind === 'expand'
            ? value
            : kind === 'fn'
              ? bodies.find((b) => b[2] === start)?.[3]
              : undefined;
        if (expansion) {
          try {
            return JSON.parse(expansion);
          } catch {
            return expansion;
          }
        }
      }
      return 'No expansion at cursor · try the function name or macro invocation';
    } catch (err) {
      return 'Compiler unavailable · ' + String(err);
    }
  },
);

function origin(file: Source, t?: Token) {
  if (!t || file.rt || !file.doc.uri.includes('/proofs/')) return [];
  if (
    !/^(invariant|loop-|overflow_|[\w-]+-(needs|given|goal|requires|size|by_hand)$)/.test(t.name) &&
    !navigation.loopObligation.test(t.name)
  )
    return [];
  return navigation.origin(graph(file), file, t);
}

connection.onRequest('proofline/scope', (p: TextDocumentPositionParams) => {
  const file = active(p);
  const owner = navigation.focus(graph(file), file, file.doc.offsetAt(p.position));
  if (!owner || !file.rt) return null;
  return {
    first: file.doc.positionAt(owner.fn.at).line + 1,
    last: file.doc.positionAt(owner.fn.until).line + 1,
  };
});

connection.onRequest<ProofReply, never>('proofline/verify', async (p: { textDocument: TextDocumentIdentifier; revision?: number }) => {
  const file = active(p);
  if (!root || companion || !file.rt) return { verified: false, status: 'Open a Rattle crate' };
  const name = path.relative(root, URI.parse(file.doc.uri).fsPath);
  if (!/^src\/(main|lib)\.rt$/.test(name))
    return { verified: false, status: 'Run :RattleVerify from src/main.rt or src/lib.rt' };
  const before = graph(file, true);
  if (p.revision !== undefined && p.revision !== revision)
    return { verified: false, stale: true, status: 'Sources changed, refresh goals' };
  const issued = { revision, owner: 0 };
  const result = await trials.verify(root, before.files, name);
  const current = opened.get(file.doc.uri) === file && graph(file, true) === before;
  const proofState = evidence({ revision, owner: 0 }, issued, current ? 'theorem' : 'invalidate',
    result.detached === false, Number(result.verified));
  if (proofState === 'invalidated')
    return { verified: false, stale: true, proofState, revision, status: 'Sources changed, retry' };
  return { ...result, revision, proofState };
});

function reportedHole(file: Source, position: Position) {
  if (proofRevision !== revision) return;
  const { doc } = file;
  const at = doc.offsetAt(position);
  const holes = proofDiagnostics.get(doc.uri)?.filter(({ code, range }) =>
    code === 'hole' && doc.offsetAt(range.start) <= at && at < doc.offsetAt(range.end));
  if (holes?.length !== 1) return;
  const { range } = holes[0];
  const { start, end } = range;
  if (start.line !== end.line) return;
  const line = doc.getText({
    start: { line: start.line, character: 0 },
    end: { line: start.line + 1, character: 0 },
  });
  return isHole(line, start.character, end.character) ? range : undefined;
}

connection.onRequest<ProofReply, never>('proofline/suggestions', (p: TextDocumentPositionParams) => {
  const file = active(p);
  if (!root || companion || file.rt) return { status: 'Open a Rattle proof answer' };
  const current = graph(file, true);
  const hole = reportedHole(file, p.position);
  if (!hole) return { status: 'Run :RattleGoals! and place the cursor on a reported hole' };
  const at = file.doc.offsetAt(hole.start);
  const scope = answerScope(current, file, at);
  if (!scope) return { status: 'No unambiguous written scope for this hole' };
  const locals = scope.locals.map(({ name, kind, type }) => ({
    application: name, detail: 'Local ' + kind + (type ? ' · ' + type : ''),
  }));
  const helpers = answerLemmas(current, file, at).map(({ application, type, range }) => ({
    application, detail: 'Source line ' + (range.start.line + 1) + ' · ' + type,
  }));
  return { revision, items: [...locals, ...helpers] };
});

connection.onRequest<ProofReply, never>(
  'proofline/try',
  async (p: TextDocumentPositionParams & { term: string; revision?: number }) => {
    const file = active(p);
    const { doc } = file;
    if (!root || companion || file.rt) return { status: 'Open an AnTT proof in a Rattle crate' };
    if (!p.term.trim() || p.term.length > 8192 || /[\r\n\0]/.test(p.term))
      return { status: 'Enter one proof expression on a single line' };
    const before = graph(file, true);
    if (p.revision !== undefined && p.revision !== revision) return { status: 'Sources changed, refresh holes' };
    const range = reportedHole(file, p.position);
    if (!range) return { status: 'Run :RattleGoals! and place the cursor on a reported hole' };
    const proof = path.relative(root, URI.parse(doc.uri).fsPath);
    const text = doc.getText();
    const input = text.slice(0, doc.offsetAt(range.start)) + p.term + text.slice(doc.offsetAt(range.end));
    const issued = { revision, owner: 0 };
    const result = await trials.verify(root, before.files, proof, { file: proof, text: input, range });
    if (opened.get(doc.uri) !== file || graph(file, true) !== before)
      return { status: 'Sources changed, retry' };
    return {
      status: 'Temporary proof candidate · ' + result.status,
      proofState: evidence({ revision, owner: 0 }, issued, 'preview', result.detached === false, Number(result.verified)),
      evidence: result.evidence,
      edit: result.verified ? { range, newText: p.term } : undefined,
    };
  },
);

connection.onRequest<ProofReply, never>(
  'proofline/goals',
  async (p: TextDocumentPositionParams & { remaining?: boolean; panel?: number; revision?: number }) => {
    const file = active(p);
    if (!root || companion) return { status: 'Open a Rattle crate', goals: [] };
    const before = graph(file, true);
    if (p.revision !== undefined && p.revision !== revision)
      return { status: 'Sources changed, refresh goals', goals: [], revision };
    const issued = revision;
    const result = await bench.query(root, before, file, p.position, p.remaining === true,
      Number.isSafeInteger(p.panel) ? p.panel : undefined,
      () => opened.get(file.doc.uri) === file && graph(file, true) === before, issued);
    if (opened.get(file.doc.uri) !== file || graph(file, true) !== before)
      return { status: 'Sources changed, retry', goals: [], revision };
    if (!('ownerOrdinal' in result) || !result.timeline) return { ...result, revision };
    const focus = navigation.focus(before, file, file.doc.offsetAt(p.position));
    const owner = focus ? before.functions.indexOf(focus) + 1 : 0;
    const proofState = evidence({ revision, owner }, { revision: issued, owner: result.ownerOrdinal },
      p.remaining ? 'remaining' : 'generated', result.detached === false, result.goals.length);
    if (proofState === 'invalidated') return { status: 'Scope changed, refresh goals', goals: [], proofState, revision };
    if (p.remaining && result.issues) publishTrial(root, result.issues);
    return { ...result, revision, proofState };
  },
);

connection.onRequest<ProofReply, never>('proofline/revisit', (p: TextDocumentPositionParams) => {
  if (!root || companion) return { status: 'Open a Rattle crate' };
  const file = active(p);
  const current = graph(file, true);
  const crate = checkedProject?.detached ? undefined : checkedProject?.crate;
  const paths = revisit(current, file, file.doc.offsetAt(p.position), crate);
  if (!paths) return { revision, status: 'Select a requires clause or a loop invariant field' };
  return { revision, ...paths };
});

connection.onRequest<ProofReply, never>('proofline/pair', async (p: TextDocumentPositionParams) => {
  const file = active(p);
  if (!root || companion) return { status: 'Open a Rattle crate' };
  const before = graph(file, true);
  const result = await bench.pair(root, before, file, p.position,
    () => opened.get(file.doc.uri) === file && graph(file, true) === before, revision);
  if (opened.get(file.doc.uri) !== file || graph(file, true) !== before)
    return { status: 'Sources changed, retry' };
  return result;
});

type Terms = { owner: string; facts: string[]; given: string[] };
connection.onRequest('proofline/compare', (p: { base: Terms; selected: Terms }) => ({
  facts: compareTerms(p.base.facts, p.selected.facts, p.base.owner, p.selected.owner),
  given: compareTerms(p.base.given, p.selected.given, p.base.owner, p.selected.owner),
}));

connection.onRequest<ProofReply, never>(
  'proofline/explore',
  async (p: TextDocumentPositionParams & {
    revision: number;
    observation?: Observation;
    action: 'references' | 'search' | 'definition' | 'tree' | 'summary' | 'children' | 'trace' | 'origin';
    path?: number[];
    name: string;
    claim: string;
    query?: string;
  }) => {
    const file = active(p);
    if (!root || companion) return { items: [] };
    const current = graph(file, true);
    if (revision !== p.revision) return { items: [], status: 'Sources changed, refresh goals' };
    const owner = navigation.focus(current, file, file.doc.offsetAt(p.position));
    if (!owner) return { items: [] };
    if (p.action !== 'search' && p.action !== 'definition') {
      const key = current.keys[current.functions.indexOf(owner)];
      if (!bench.observations.matches(revision, key, p.name, p.observation) ||
          p.observation?.crate !== checkedProject?.crate ||
          (!file.rt && fieldAt(owner, file, file.doc.offsetAt(p.position))?.name !== p.name))
        return { items: [], status: 'Goal changed or ambiguous, refresh goals' };
    }
    switch (p.action) {
      case 'origin': {
        const key = current.keys[current.functions.indexOf(owner)];
        if (!process.env.SIDEFANG_ORIGIN_BUILD || !process.env.SIDEFANG_CHECKER_BUILD)
          return { note: 'No origin producer configured · D to leave' };
        if (!p.observation || !key || current.keys.indexOf(key) !== current.keys.lastIndexOf(key) ||
            checkedProject?.detached || path.relative(root, URI.parse(owner.file.doc.uri).fsPath) !== p.observation.file)
          return { note: 'Needs one owner in an attached crate' };
        const report = await trials.origin(root, current.files, p.observation,
          byteOffset(owner.file, owner.fn.body), byteOffset(owner.file, owner.fn.until + 1)).catch(() => undefined);
        if (opened.get(file.doc.uri) !== file || graph(file, true) !== current ||
            revision !== p.revision || !bench.observations.matches(revision, key, p.name, p.observation))
          return { status: 'Sources changed, refresh goals' };
        return report ? { report } : { note: 'No matching ordinary compiler record · source links retained' };
      }
      case 'trace': {
        const crate = checkedProject?.detached ? undefined : checkedProject?.crate;
        const key = current.keys[current.functions.indexOf(owner)];
        const field = proofField(owner, p.name);
        const record = owner.answers.filter(a => a.kind === 2 && a.symbol.name === key);
        let terms;
        let note = 'Printed counts require one attached record answer';
        if (field && crate && record.length === 1 && record[0].file === field.file &&
            record[0].at <= field.start && field.end < record[0].until &&
            key && current.keys.indexOf(key) === current.keys.lastIndexOf(key)) {
          const proof = path.relative(root, URI.parse(field.file.doc.uri).fsPath);
          try {
            terms = await trials.trace(root, current.files, proof, key, p.name);
            note = terms
              ? 'Selected trial · explicit definitions in the printed field and local helpers'
              : 'Needs a supported proof module, ANTT_BIN and tools/install-goals.sh';
          } catch {
            note = 'No complete term from this trial · inspect :RattleGoals! for diagnostics';
          }
        }
        if (opened.get(file.doc.uri) !== file || graph(file, true) !== current ||
            revision !== p.revision || !bench.observations.matches(revision, key, p.name, p.observation))
          return { items: [], status: 'Sources changed, refresh goals' };
        return {
          ...proofTrace(root, current, owner, p.name, crate, terms),
          evidence: terms ? 'printed' : 'source', note,
        };
      }
      case 'summary':
      case 'children':
      case 'tree': {
        const crate = checkedProject?.detached ? undefined : checkedProject?.crate;
        if (p.action === 'summary') return { summary: proofSummary(current, owner, p.name, crate) };
        if (p.action === 'children') return proofChildren(current, owner, p.name, crate, p.path);
        return { items: proofTree(current, owner, p.name, crate) };
      }
      case 'references':
        return { items: proofRefs(current, owner, p.name) };
      case 'search':
        return { items: proofSearch(current, p.claim, p.query) };
      case 'definition':
        return { items: termDefinitions(current, p.query ?? '') };
    }
  },
);

connection.onRequest('proofline/info', (p: TextDocumentPositionParams) => {
  const file = active(p);
  return companion ? [] : navigation.info(graph(file), file, file.doc.offsetAt(p.position));
});

connection.onRequest('proofline/related', (p: TextDocumentPositionParams) => {
  const file = active(p);
  if (!file || companion) return [];
  return navigation.related(graph(file), file, file.doc.offsetAt(p.position));
});

function resolve(file: Source, t?: Token): Hit[] {
  if (!t) return [];
  const qualifier = file.text.slice(0, t.at).match(/(\w+)\.$/)?.[1];
  const proof = file.inProof(t.at);
  if (!qualifier) {
    const local = file.binding(t);
    if (local) return [{ file, symbol: local }];
  }
  const imported = proof && !qualifier ? file.imports.get(t.name) : undefined;
  const spec = proof && ((qualifier && file.modules.get(qualifier)) || imported?.path);
  const name = imported?.name || t.name;
  const matches = [];
  for (const candidate of symbols(file)) {
    const other = candidate.file;
    if (spec && !other.doc.uri.endsWith(spec)) continue;
    if (other.rt === proof) continue;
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
async function projections(file: Source, position: Position) {
  if (!root || companion || file.rt || !file.doc.uri.includes('/proofs/')) return;
  try {
    const before = graph(file, true);
    const items = await bench.projections(root, before, file, position);
    return opened.get(file.doc.uri) === file && graph(file, true) === before ? items : [];
  } catch {
    return;
  }
}
connection.onCompletion(async (p) => {
  const file = active(p);
  const fields = await projections(file, p.position);
  if (fields) return fields;
  const at = file.doc.offsetAt(p.position);
  const local = !companion && !file.rt ? answerCompletions(graph(file), file, at) : [];
  const generic = complete(file, at, symbols(file));
  if (!local.length) return generic;
  const used = new Set(local.map((item) => item.label));
  return [...local, ...generic.filter((item) => !used.has(item.label))
    .map((item) => ({ ...item, sortText: '1' + item.label }))];
});
function callToken(file: Source, token: Token) {
  if (!file.rt || file.inProof(token.at)) return;
  if (!/^\s*(?:\(|::\s*<)/.test(file.text.slice(token.at + token.name.length))) return;
  // The driver's span includes arguments, including indirect calls with no site of their own.
  if (file.binding(token) && !/(?:\.|::)\s*$/.test(file.text.slice(0, token.at))) return;
  return true;
}
function callSites(rows: string[], name: string) {
  return rows
    .filter((row) => row.startsWith('site\t' + name + '\t'))
    .map((row) => row.split('\t'));
}
function callTarget(file: Source, token: Token, rows: string[][]) {
  const offset = Buffer.byteLength(file.doc.getText().slice(0, token.at).replaceAll('\r\n', '\n'));
  const spellings = new Set([token.name]);
  for (const use of file.uses.get(token.name) ?? []) {
    if (use.start <= token.at && token.at < use.end) spellings.add(use.path.split('::').at(-1)!);
  }
  const sites = rows
    .filter(
      ([, , start, length, target]) =>
        offset >= Number(start) &&
        offset < Number(start) + Number(length) &&
        spellings.has(target.split('::').at(-1)!),
    )
    .sort((a, b) => Number(a[3]) - Number(b[3]));
  if (!sites.length) return;
  const target = sites[0][4];
  // A macro can map several calls to one span. Only conflicting targets are ambiguous.
  if (sites.some((row) => row[3] === sites[0][3] && row[4] !== target)) return null;
  return target;
}
function typedCall(file: Source, token: Token) {
  if (!crate || !root || !callToken(file, token)) return;
  const name = path.relative(root, URI.parse(file.doc.uri).fsPath);
  if (!crate.input.has(name)) return;
  try {
    const current = graph(file, true);
    if (!crate || current !== crate.graph || !sameProject(crate.target, driverProject(root, crate.input))) return;
  } catch {
    return;
  }
  const target = callTarget(file, token, callSites(crate.rows, name));
  if (target === undefined) return;
  if (target === null) return { target };
  const matches = crate.rows.filter(
    (row) => row.startsWith('decl\t') && row.endsWith('\t' + target),
  );
  if (matches.length !== 1) return { target };
  const [, dest, start, length] = matches[0].split('\t');
  const source = crate.input.get(dest) ?? crate.target.deps.get(dest);
  const external = crate.target.locations.get(dest);
  if (source === undefined) return { target };
  const range = byteRange(source, Number(start), Number(start) + Number(length));
  const uri = URI.file(external ?? path.join(root, dest)).toString();
  return { target, location: { uri, range } };
}

// One checked snapshot for the whole request, including aliases in other modules.
function checkedCallers(checked: CheckedCrate, base: string, target: string) {
  const result = [];
  const member = target.split('::').at(-1)!;
  for (const file of checked.graph.files) {
    if (!file.rt) continue;
    const name = path.relative(base, URI.parse(file.doc.uri).fsPath);
    if (!checked.input.has(name)) continue;
    const sites = callSites(checked.rows, name);
    if (!sites.some(row => row[4] === target)) continue;
    for (const token of file.tokens()) {
      if (token.name !== member && !file.uses.has(token.name)) continue;
      if (callToken(file, token) && callTarget(file, token, sites) === target)
        result.push({ uri: file.doc.uri, range: token.range });
    }
  }
  return result;
}

connection.onDefinition((p) => {
  const file = active(p);
  const t = word(file, p.position);
  const call = t && typedCall(file, t);
  if (call) return call.location ? [call.location] : [];
  const targets = origin(file, t);
  return targets.length ? targets : resolve(file, t).map(location);
});
connection.onHover(async (p) => {
  const file = active(p),
    t = word(file, p.position);
  if (!t) return null;
  const fields = await projections(file, t.range.end);
  if (fields) {
    const field = fields.find((item) => item.label === t.name);
    return field ? {
      contents: { kind: 'plaintext', value: 'Rattle generated assumption · ' + field.label + ' : ' + field.detail },
      range: t.range,
    } : null;
  }
  if (!companion && !file.rt) {
    const scope = answerScope(graph(file), file, file.doc.offsetAt(t.range.end));
    const binding = scope?.locals.find((local) => local.name === t.name);
    if (binding) return {
      contents: { kind: 'plaintext', value: 'AnTT source · local ' + binding.kind + ' · ' + binding.name +
        (binding.type ? ' : ' + binding.type : '') },
      range: t.range,
    };
  }
  const call = typedCall(file, t);
  if (call?.target === null) return null;
  if (call)
    return {
      contents: { kind: 'plaintext', value: 'Rattle compiler · ' + call.target },
      range: t.range,
    };
  const targets = origin(file, t);
  if (targets.length) {
    const dest = targets[0];
    const target = graph(file).files.find((f) => f.doc.uri === dest.uri);
    if (!target) return null;
    const line = dest.range.start.line;
    const source = target.doc
      .getText({ start: { line, character: 0 }, end: { line: line + 1, character: 0 } })
      .trim();
    return {
      contents: { kind: 'plaintext', value: 'Sidefang · inferred from source names\n' + source },
      range: t.range,
    };
  }
  const [hit] = resolve(file, t);
  const value = hit ? hit.symbol.detail : Object.hasOwn(docs, t.name) && docs[t.name];
  return value ? { contents: { kind: 'plaintext', value }, range: t.range } : null;
});
connection.onReferences(references);
function references(p: ReferenceParams) {
  const file = active(p),
    t = word(file, p.position);
  if (!t) return [];
  const call = typedCall(file, t);
  if (call) {
    if (!call.location || !crate || !root) return [];
    const uses = checkedCallers(crate, root, call.target);
    if (p.context.includeDeclaration) uses.unshift(call.location);
    return uses;
  }
  const results = [];
  const local = file.binding(t);
  const definitions = local ? [] : resolve(file, t);
  const target = definitions.length === 1 && !definitions[0].file.rt ? definitions[0] : null;
  for (const f of local ? [file] : files(file)) {
    const names = new Set([t.name]);
    if (target) {
      names.clear();
      if (target.file === f) names.add(target.symbol.name);
      for (const [alias, imp] of f.imports) {
        if (target.file.doc.uri.endsWith(imp.path) && imp.name === target.symbol.name)
          names.add(alias);
      }
      if ([...f.modules.values()].some((path) => target.file.doc.uri.endsWith(path)))
        names.add(target.symbol.name);
      if (!names.size) continue;
    }
    for (const token of f.tokens()) {
      if (!names.has(token.name)) continue;
      if (target) {
        const qualifier = f.text.slice(0, token.at).match(/(\w+)\.$/)?.[1];
        if (qualifier) {
          const modulePath = f.modules.get(qualifier);
          if (
            !modulePath ||
            token.name !== target.symbol.name ||
            !target.file.doc.uri.endsWith(modulePath)
          )
            continue;
        } else if (target.file !== f) {
          const imported = f.imports.get(token.name);
          if (
            !imported ||
            imported.name !== target.symbol.name ||
            !target.file.doc.uri.endsWith(imported.path)
          )
            continue;
        }
      }
      if (f.binding(token) !== local) continue;
      if (local && !p.context.includeDeclaration && token.at === local.from) continue;
      if (f.rt !== file.rt && !(f.rt ? f.inProof(token.at) : file.inProof(t.at))) continue;
      if (
        !p.context.includeDeclaration &&
        f.symbols.some((s) => f.doc.offsetAt(s.selectionRange.start) === token.at)
      )
        continue;
      results.push({ uri: f.doc.uri, range: token.range });
    }
  }
  return results;
}

connection.onRequest(
  'proofline/impact',
  (p: TextDocumentPositionParams & { transitive?: boolean }) => {
    const file = active(p);
    if (!file || companion) return [];
    const g = graph(file);
    if (p.transitive) {
      const defs = resolve(file, word(file, p.position));
      if (defs.length !== 1) return [];
      const hit = defs[0];
      return navigation.transitive(
        g,
        hit.file,
        hit.file.doc.offsetAt(hit.symbol.selectionRange.start),
      );
    }
    const results = new Map<string, navigation.Destination>();
    function add(item: navigation.Destination) {
      results.set(item.uri + JSON.stringify(item.range.start), item);
    }
    const seen = new Set();
    for (const ref of references({ ...p, context: { includeDeclaration: false } })) {
      add({ ...ref, kind: 'use', label: 'reference' });
      const f = g.files.find((f) => f.doc.uri === ref.uri);
      if (!f?.rt) continue;
      const at = f.doc.offsetAt(ref.range.start);
      if (!f.inProof(at)) continue;
      const owner = navigation.focus(g, f, at);
      if (!owner || seen.has(owner)) continue;
      seen.add(owner);
      for (const item of navigation.related(g, f, at)) {
        if (['proof', 'helper', 'invariant'].includes(item.kind)) add(item);
      }
    }
    return [...results.values()];
  },
);
documents.listen(connection);
connection.listen();
