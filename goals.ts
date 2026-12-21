import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { URI } from 'vscode-uri';
import type { Source } from './language';
import { snapshot } from './compiler';
import { dependencies, sameSnapshot } from './workspace';

type Goal = { name: string; line: number; claim: string; facts: string[]; given: string[] };
type Result = { status: string; goals: Goal[] };

export function readGoals(text: string, prefix: string, file: string) {
  const goals: Goal[] = [];
  let owner = false,
    source = false;
  let given: string[] = [];
  let current: Goal | undefined;
  for (const row of text.split('\n')) {
    const [kind, value, name, ...claim] = row.split('\t');
    if (kind === 'owner') {
      owner = value.split('`')[1] === prefix;
      source = false;
      given = [];
      current = undefined;
    } else if (owner && kind === 'source') {
      source = value.replace(/:\d+:\d+$/, '') === '/input/app/' + file;
    } else if (source && kind === 'given') given.push(value);
    else if (source && kind === 'goal' && name && claim.length && /^\d+$/.test(value)) {
      current = {
        name,
        line: Number(value),
        claim: claim.join('\t'),
        facts: [],
        given: [...given],
      };
      goals.push(current);
    } else if (kind === 'fact' && current) current.facts.push(row.slice(5));
  }
  return goals;
}

function inputs(root: string, files: Source[]) {
  const meta = { crate: 'app' };
  const data = dependencies(root, process.env.PROOFLINE_WORKSPACE, new Map(), meta);
  const deps = [...new Set([...data.keys()].map((k) => k.split('/')[1]))];
  for (const [name, text] of snapshot(root, files)) data.set('app/' + name, text);
  for (const file of files) {
    const uri = URI.parse(file.doc.uri);
    const name = path.relative(root, uri.fsPath);
    if (uri.scheme === 'file' && /^(proofs|specs|lemmas)\/.+\.antt$/.test(name))
      data.set('app/' + name, file.doc.getText().replaceAll('\r\n', '\n'));
  }
  return { data, args: [meta.crate, ...deps] };
}

async function run(
  toolchain: string,
  data: Map<string, string>,
  args: string[],
  file: string,
  prefix: string,
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proofline-'));
  try {
    for (const [name, text] of data) {
      if (!/^[\w./-]+$/.test(name) || name.split('/').includes('..'))
        throw Error('Unsupported source path');
      const dest = path.join(dir, name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, text);
    }
    return await new Promise<Result>((resolve, reject) => {
      execFile(
        path.join(__dirname, '../tools/run-proof-trial.sh'),
        [toolchain, dir, ...args],
        { timeout: 120000, maxBuffer: 8 * 1024 * 1024 },
        (error, stdout, stderr) => {
          const goals = readGoals(stdout, prefix, file);
          if (error && (error.code !== 1 || !goals.length))
            return reject(
              Error('Trial failed · ' + (stderr.trim() || error.message).slice(0, 800)),
            );
          resolve({ status: 'Compiler trial', goals });
        },
      );
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export class ProofGoals {
  private queue = Promise.resolve();
  private cache?: { key: string; data: Map<string, string>; result: Promise<Result> };

  async query(
    root: string,
    files: Source[],
    file: string,
    prefix: string,
    remaining: boolean,
    line: number,
  ): Promise<Result> {
    const toolchain = process.env.PROOFLINE_TOOLCHAIN;
    if (
      !toolchain ||
      !path.isAbsolute(toolchain) ||
      !fs.existsSync(path.join(toolchain, 'goal-reader'))
    )
      return { status: 'Run tools/install-goals.sh and set PROOFLINE_TOOLCHAIN', goals: [] };
    try {
      const {
        data,
        args: [crate, ...deps],
      } = inputs(root, files);
      if (!data.has('app/' + file)) throw Error('Open a Rattle file under src/');
      const args = [crate, prefix, remaining ? 'remaining' : 'generated', ...deps];
      const key = JSON.stringify([file, ...args]);
      if (!this.cache || this.cache.key !== key || !sameSnapshot(data, this.cache.data)) {
        const result = this.queue.then(() => {
          if (this.cache?.data !== data) throw Error('Trial superseded');
          return run(toolchain, data, args, file, prefix);
        });
        this.queue = result.then(
          () => {},
          () => {},
        );
        this.cache = { key, data, result };
      }
      const entry = this.cache;
      const result = await entry.result.catch((error) => {
        if (entry === this.cache) this.cache = undefined;
        throw error;
      });
      const latest = inputs(root, files);
      if (
        !sameSnapshot(data, latest.data) ||
        JSON.stringify([crate, ...deps]) !== JSON.stringify(latest.args)
      )
        throw Error('Dependencies changed, retry');
      const goals = result.goals.filter((g) => g.line === line);
      return {
        status:
          (goals.length ? result.status : 'No goals reported') +
          ' · line ' +
          line +
          ' · no proof verdict',
        goals,
      };
    } catch (error) {
      return { status: String(error), goals: [] };
    }
  }
}
