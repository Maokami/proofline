import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { URI } from 'vscode-uri';
import type { Range } from 'vscode-languageserver/node';
import type { Source } from './language';
import { snapshot } from './compiler';
import { project, sameSnapshot } from './workspace';
import { candidateEvidence, replacementRange, trialIssues, type TrialIssue } from './trialIssues';
import { toolchainIdentity, TrialSession } from './trialSession';
import { printTrace } from './fieldTrace';
import { observeOrigin } from './compilerOrigin';
import type { Observation } from './observations';

export type Goal = {
  name: string;
  line: number;
  missingSource?: boolean;
  claim: string;
  facts: string[];
  given: string[];
  hints: string[];
};
type Candidate = { file: string; text: string; range?: Range };
type Report = { all: Goal[]; issues?: TrialIssue[]; failure?: string };
type Result = {
  issues?: TrialIssue[];
  status: string;
  goals: Goal[];
  lines?: number[];
  unlocated?: number;
  reused?: boolean;
  detached?: boolean;
  crate?: string;
  timeline?: ReturnType<typeof timeline>;
};

function timeline(goals: Goal[]) {
  let previous: Set<string> | undefined;
  return goals.slice().sort((a, b) => (a.line || Infinity) - (b.line || Infinity)).map(({ line, name, facts, given, missingSource }) => {
    const names = new Set(facts.map((fact) => fact.split(' : ', 1)[0]));
    const added = previous ? [...names].filter((key) => !previous!.has(key)) : [];
    const removed = previous ? [...previous].filter((key) => !names.has(key)) : [];
    previous = names;
    return { line, name, ...(missingSource ? { missingSource } : {}), facts: facts.length, given: given.length, added, removed };
  });
}

export function readGoals(text: string, prefix: string, file: string) {
  const goals: Goal[] = [];
  let owner = false,
    source: boolean | undefined;
  let given: string[] = [];
  let current: Goal | undefined;
  for (const row of text.split('\n')) {
    const [kind, value, name, ...claim] = row.split('\t');
    if (kind === 'owner') {
      owner = value.split('`')[1] === prefix;
      source = undefined;
      given = [];
      current = undefined;
    } else if (owner && kind === 'scope') {
      current = undefined;
      given = [];
    } else if (owner && kind === 'source') {
      current = undefined;
      given = [];
      source = value.replace(/:\d+:\d+$/, '') === '/input/app/' + file;
    } else if (owner && source !== false && kind === 'given') given.push(row.slice(6));
    else if (owner && source !== false && (kind === 'goal' || kind === 'hand')) {
      const manual = kind === 'hand';
      current = undefined;
      if (!name || !claim.length || !/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(+value))
        continue;
      current = {
        name,
        line: source && !manual ? Number(value) : 0,
        ...(source ? {} : { missingSource: true }),
        claim: claim.join('\t'),
        facts: [],
        hints: manual ? [`by hand ${name}`] : [],
        given: manual ? [] : [...given],
      };
      goals.push(current);
    } else if (kind === 'fact' && current) current.facts.push(row.slice(5));
    else if (kind === 'hint' && current) current.hints.push(row.slice(5));
  }
  return goals;
}

function inputs(root: string, files: Source[]) {
  const src = snapshot(root, files);
  const meta = project(root, src);
  const data = meta.deps;
  const deps = [...new Set([...data.keys()].map((k) => k.split('/')[1]))];
  for (const [name, direct] of meta.graph)
    data.set('graph/' + name, direct.map((dep) => dep + '\n').join(''));
  for (const [name, text] of src) data.set('app/' + name, text);
  for (const file of files) {
    const uri = URI.parse(file.doc.uri);
    const name = path.relative(root, uri.fsPath);
    if (uri.scheme === 'file' && /^(proofs|specs|lemmas)\/.+\.antt$/.test(name))
      data.set('app/' + name, file.doc.getText().replaceAll('\r\n', '\n'));
  }
  return { data, args: [meta.crate, ...deps], detached: meta.detached };
}

// Mirror collect_specs and generated --antt selection in tools/proof-trial.sh.
// Omit answers from the actual trial directory as well as its reuse key.
function generatedInputs(data: Map<string, string>) {
  const selected = new Map(data);
  for (const name of data.keys()) {
    if (name.startsWith('app/proofs/') && !/^app\/proofs\/(Impls|Invariants)(\.antt$|\/)/.test(name))
      selected.delete(name);
  }
  return selected;
}

const session = new TrialSession();

function writeSnapshot(dir: string, data: Map<string, string>) {
  for (const [name, text] of data) {
    if (!/^[\w./-]+$/.test(name) || name.split('/').includes('..'))
      throw Error('Unsupported source path');
    const dest = path.join(dir, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, text);
  }
}

async function run(
  toolchain: string,
  data: Map<string, string>,
  args: string[],
  file: string,
  prefix: string,
  signal: AbortSignal,
) {
  const verify = args[2] === 'verify';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proofline-'));
  try {
    writeSnapshot(dir, data);
    const collect = session.prepare(toolchain, data, args, dir);
    return await new Promise<Report>((resolve, reject) => {
      const stop = () => child.kill();
      const child = execFile(
        path.join(__dirname, '../tools/run-proof-trial.sh'),
        [toolchain, dir, ...args],
        {
          timeout: verify ? 300000 : 120000,
          maxBuffer: (collect ? 25 : 8) * 1024 * 1024,
          env: { ...process.env, PROOFLINE_EXPORT: collect ? '1' : '0' },
        },
        (error, stdout, stderr) => {
          signal.removeEventListener('abort', stop);
          if (signal.aborted) return reject(Error('Trial superseded'));
          if (verify) {
            if (error?.code === 1 && !error.killed && !stdout)
              return resolve({ all: [], failure: stderr });
            if (error || stdout.trim() !== 'crate-theorem')
              return reject(
                Error(
                  'Theorem check failed · ' +
                    (stderr.trim() || error?.message || 'Missing compiler evidence').slice(0, 800),
                ),
              );
            return resolve({ all: [] });
          }
          if (collect && (!error || error.code === 1)) stdout = collect(stdout);
          const goals = readGoals(stdout, prefix, file);
          const issues = trialIssues(stderr, data);
          if (error && (error.code !== 1 || (!goals.length && !issues.length)))
            return reject(
              Error('Trial failed · ' + (stderr.trim() || error.message).slice(0, 800)),
            );
          resolve({ all: goals, issues });
        },
      );
      signal.addEventListener('abort', stop, { once: true });
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function identity(root: string, toolchain: string, args: string[], detached: boolean) {
  return JSON.stringify([root, toolchainIdentity(toolchain), detached, ...args]);
}

export class ProofGoals {
  private queue = Promise.resolve();
  private snapshot?: { id: string; data: Map<string, string>; controller: AbortController };
  private generated?: { id: string; data: Map<string, string> };
  private completedGenerated = new WeakSet<Promise<Report>>();
  private cache = new Map<string, Promise<Report>>();

  // Each live panel follows only its latest function. Explicit callers stay subscribed.
  private waiting = new Map<string, Set<number | undefined>>();

  constructor(private readonly trial = run) {}

  invalidate(keepGenerated = false) {
    this.snapshot?.controller.abort();
    this.snapshot = undefined;
    if (!keepGenerated) this.generated = undefined;
    for (const [key, trial] of this.cache) {
      if (!keepGenerated || !this.completedGenerated.has(trial)) this.cache.delete(key);
    }
    this.waiting.clear();
  }

  private async execute(
    root: string,
    files: Source[],
    file: string,
    prefix: string,
    mode: 'generated' | 'remaining' | 'verify',
    panel?: number,
    cachedOnly = false,
    candidate?: Candidate,
  ) {
    const toolchain = process.env.PROOFLINE_TOOLCHAIN;
    if (
      !toolchain ||
      !path.isAbsolute(toolchain) ||
      !fs.existsSync(path.join(toolchain, 'goal-reader'))
    ) {
      this.invalidate();
      throw Error('Run tools/install-goals.sh and set SIDEFANG_TOOLCHAIN');
    }
    const { data, args, detached } = inputs(root, files);
    const id = identity(root, toolchain, args, detached);
    if (!this.snapshot || this.snapshot.id !== id || !sameSnapshot(this.snapshot.data, data)) {
      const selected = generatedInputs(data);
      this.invalidate(this.generated?.id === id && sameSnapshot(this.generated.data, selected));
      this.generated = { id, data: selected };
      this.snapshot = { id, data, controller: new AbortController() };
    }
    if (!data.has('app/' + file)) throw Error('Open a Rattle file under src/');
    const snapshot = this.snapshot;
    let trialData = mode === 'generated' ? this.generated!.data : snapshot.data;
    let edit: Range | undefined;
    if (candidate) {
      const key = 'app/' + candidate.file;
      if (
        mode !== 'verify' || file !== candidate.file ||
        !key.startsWith('app/proofs/') || !snapshot.data.has(key)
      )
        throw Error('Expected a proof file in the current snapshot');
      trialData = new Map(snapshot.data);
      const overlay = candidate.text.replaceAll('\r\n', '\n');
      if (candidate.range) edit = replacementRange(snapshot.data.get(key)!, overlay, candidate.range);
      trialData.set(key, overlay);
    }
    const key = JSON.stringify([file, prefix, mode]);
    if (panel !== undefined) {
      for (const subscribers of this.waiting.values()) subscribers.delete(panel);
    }
    let trial = mode === 'verify' ? undefined : this.cache.get(key);
    if (cachedOnly && (!trial || !this.completedGenerated.has(trial))) return;
    const reused = !!trial;
    if (trial) {
      this.waiting.get(key)?.add(panel);
      this.cache.delete(key);
    } else {
      const [crate, ...deps] = args;
      const options = [crate, prefix, mode, ...deps];
      const subscribers = new Set([panel]);
      if (mode !== 'verify') this.waiting.set(key, subscribers);
      trial = this.queue.then(() => {
        if (this.waiting.get(key) === subscribers) this.waiting.delete(key);
        if (!subscribers.size) throw Error('Cursor moved before trial started');
        if (snapshot !== this.snapshot || (mode !== 'verify' && this.cache.get(key) !== trial))
          throw Error('Trial superseded');
        return this.trial(
          toolchain,
          trialData,
          options,
          file,
          prefix,
          snapshot.controller.signal,
        );
      });
      this.queue = trial.then(
        () => {},
        () => {
          if (this.cache.get(key) === trial) this.cache.delete(key);
        },
      );
    }
    if (mode !== 'verify') this.cache.set(key, trial);
    if (this.cache.size > 8) {
      const oldest = this.cache.keys().next().value!;
      this.cache.delete(oldest);
      this.waiting.delete(oldest);
    }
    const report = await trial;
    if (snapshot !== this.snapshot) throw Error('Trial superseded');
    const latest = inputs(root, files);
    if (
      !sameSnapshot(snapshot.data, latest.data) ||
      id !== identity(root, toolchain, latest.args, latest.detached)
    ) {
      this.invalidate();
      throw Error('Trial inputs changed, retry');
    }
    if (mode === 'generated') this.completedGenerated.add(trial);
    const evidence =
      report.failure !== undefined && edit
        ? candidateEvidence(report.failure, trialData, file, edit)
        : undefined;
    return { ...report, evidence, reused, detached, crate: args[0] };
  }

  // Share cancellation and scheduling with the trial that issued the selected
  // goal. Never cache artifacts or use the dependency bundle for this check.
  private async inspect<T>(root: string, files: Source[], inspect: (
    toolchain: string, dir: string, args: string[], data: Map<string, string>, signal: AbortSignal,
  ) => Promise<T>) {
    const toolchain = process.env.PROOFLINE_TOOLCHAIN;
    const snapshot = this.snapshot;
    if (!toolchain || !snapshot) return;
    const current = () => {
      if (snapshot !== this.snapshot) return;
      const { args, data, detached } = inputs(root, files);
      if (!detached && identity(root, toolchain, args, detached) === snapshot.id &&
          sameSnapshot(snapshot.data, data)) return args;
    };
    const task = this.queue.then(async () => {
      const args = current();
      if (!args) return;
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidefang-inspect-'));
      try {
        writeSnapshot(dir, snapshot.data);
        const result = await inspect(toolchain, dir, args, snapshot.data, snapshot.controller.signal);
        if (current()) return result;
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
    this.queue = task.then(() => {}, () => {});
    return task;
  }

  trace(root: string, files: Source[], proof: string, owner: string, field: string) {
    return this.inspect(root, files, async (toolchain, dir, args, data, signal) => {
      const source = data.get('app/' + proof);
      if (source) return printTrace(toolchain, dir, args, proof, owner, field, source, signal);
    });
  }

  origin(root: string, files: Source[], goal: Observation, bodyStart: number, bodyEnd: number) {
    return this.inspect(root, files, (toolchain, dir, args, data, signal) =>
      observeOrigin(toolchain, dir, { root, args, data, goal, bodyStart, bodyEnd }, signal));
  }

  async verify(root: string, files: Source[], file: string, candidate?: Candidate) {
    try {
      const result = await this.execute(root, files, file, 'crate', 'verify', undefined, false, candidate);
      if (!result) throw Error('Missing theorem result');
      if (result.failure !== undefined) {
        const { evidence, detached } = result;
        const site = (issue: TrialIssue) => issue.file + ':' + (issue.diagnostic.range.start.line + 1);
        let reason = result.failure.trim() || 'Missing compiler evidence';
        if (evidence?.kind === 'atCandidate') {
          const [first] = evidence.issues;
          reason = 'Diagnostic at candidate · ' + site(first) + ' · ' + first.diagnostic.message;
        } else if (evidence?.kind === 'otherHoles') {
          reason = 'Only other holes reported · ' + evidence.issues.map(site).join(', ');
        } else if (candidate) {
          reason = 'Candidate inconclusive · ' + reason;
        }
        return {
          status: 'Theorem check failed · ' + reason.slice(0, 800) +
            (detached ? ' · detached snapshot, BUILD not used' : ''),
          evidence, detached, verified: false,
        };
      }
      return {
        status:
          'Crate theorem checked for compiler-selected obligations under dependency contracts · no executable verdict' +
          (result.detached ? ' · detached snapshot, BUILD not used' : ''),
        detached: result.detached,
        verified: true,
      };
    } catch (error) {
      return { status: String(error), verified: false };
    }
  }

  async query(
    root: string,
    files: Source[],
    file: string,
    prefix: string,
    remaining: boolean,
    line: number | string,
    panel?: number,
    cachedOnly = false,
  ): Promise<Result> {
    try {
      const response = await this.execute(
        root,
        files,
        file,
        prefix,
        remaining ? 'remaining' : 'generated',
        panel,
        cachedOnly,
      );
      if (!response) return { status: 'Run :RattleGoals to load the proof context', goals: [] };
      const { all, reused, issues } = response;
      const unlocated = all.filter((g) => !g.line);
      const goals = typeof line === 'number'
        ? [...all.filter((g) => g.line === line && g.line > 0), ...unlocated]
        : all.filter((g) => g.name === line && !g.missingSource);
      if (typeof line === 'string' && goals.length > 1)
        return { status: 'Ambiguous answer · multiple goals with this name', goals: [] };
      const where = typeof line === 'number' ? 'line ' + line : 'answer ' + line;
      return {
        status:
          (issues?.length ? 'Trial diagnostics' : goals.length ? 'Compiler trial' : 'No goals reported') +
          ' · ' + where +
          ' · no proof verdict' +
          (response.detached ? ' · detached snapshot, BUILD not used' : ''),
        goals,
        detached: response.detached,
        crate: response.crate,
        issues,
        reused,
        unlocated: unlocated.length,
        timeline: timeline(all),
        lines: [...new Set(all.map((g) => g.line).filter(Boolean))].sort((a, b) => a - b),
      };
    } catch (error) {
      return { status: String(error), goals: [] };
    }
  }
}
