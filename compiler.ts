import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { relative, isAbsolute } from 'node:path';
import { URI } from 'vscode-uri';
import { project, sameSnapshot } from './workspace';
import type { Source } from './language';

export function snapshot(root: string, files: Source[]) {
  const map = new Map<string, string>();
  for (const file of files) {
    const path = relative(root, URI.parse(file.doc.uri).fsPath);
    if (
      URI.parse(file.doc.uri).scheme !== 'file' ||
      !file.rt ||
      !path.startsWith('src/') ||
      path.startsWith('../') ||
      isAbsolute(path) ||
      /[\r\n\t]/.test(path)
    )
      continue;
    map.set(path, file.doc.getText().replaceAll('\r\n', '\n'));
  }
  return map;
}

export function delta(old: Map<string, string>, next: Map<string, string>, root: string) {
  const rows = [];
  for (const path of old.keys()) if (!next.has(path)) rows.push('remove\t' + path);
  for (const [path, text] of next) {
    if (old.get(path) === text) continue;
    rows.push(text.split('\n').length + '\t' + path, text);
  }
  rows.push('check\t' + root);
  return rows.join('\n') + '\n';
}

export function driverProject(root: string, src: Map<string, string>) {
  const { crate, detached, graph, deps, locations } = project(root, src);
  for (const key of deps.keys()) {
    if (!key.endsWith('.rt')) {
      deps.delete(key);
      locations.delete(key);
    }
  }
  const args: string[] = [];
  for (const [name, direct] of graph) {
    const label = name === crate ? '@root=' + crate : name + '=deps/' + name + '/src/lib.rt';
    args.push(label + ',' + direct.join(','));
  }
  return { args, deps, locations, detached };
}

type DriverProject = ReturnType<typeof driverProject>;

export function sameProject(a: DriverProject, b: DriverProject) {
  return a.detached === b.detached && a.args.join('\n') === b.args.join('\n') &&
    sameSnapshot(a.deps, b.deps) && sameSnapshot(a.locations, b.locations);
}

export class Compiler {
  private process?: ChildProcessWithoutNullStreams;
  private previous = new Map<string, string>();
  private project?: DriverProject;
  private serial = Promise.resolve();
  constructor(
    private readonly executable: string,
    private readonly args: string[] = [],
  ) {}
  get running() {
    return !!this.process && !this.process.killed && this.process.exitCode === null;
  }
  stop() {
    this.process?.stdin.end();
    this.process?.kill();
    this.process = undefined;
    this.previous.clear();
  }
  check(files: Map<string, string>, input: DriverProject = {
    args: [], deps: new Map(), locations: new Map(), detached: true,
  }) {
    const task = this.serial.then(() => this.request(files, input));
    this.serial = task.then(
      () => {},
      () => {
        this.stop();
      },
    );
    return task;
  }
  private request(files: Map<string, string>, input: DriverProject) {
    const roots = ['src/lib.rt', 'src/main.rt'].filter((r) => files.has(r));
    if (roots.length !== 1) throw Error('Expected one crate root in src/');
    if (this.project && !sameProject(this.project, input)) this.stop();
    this.project = input;
    files = new Map([...input.deps, ...files]);
    if (!this.process) {
      const args = [...this.args, ...input.args];
      const child = (this.process = spawn(this.executable, args, { stdio: 'pipe' }));
      child.once('exit', () => {
        if (this.process === child) this.stop();
      });
      child.stderr.resume();
      child.stdin.on('error', () => child.kill());
    }
    const child = this.process;
    const lines = createInterface({ input: child.stdout });
    return new Promise<string[]>((resolve, reject) => {
      const result: string[] = [];
      const timer = setTimeout(() => finish(Error('Compiler timeout')), 30000);
      const closed = () => finish(Error('Compiler disconnected'));
      function finish(err?: Error) {
        clearTimeout(timer);
        lines.close();
        child.off('error', finish);
        child.off('exit', closed);
        if (err) reject(err);
        else resolve(result);
      }
      child.once('error', finish);
      child.once('exit', closed);
      lines.on('line', (line) => {
        result.push(line);
        if (line === 'dependency-error') return finish(Error('Could not load dependencies'));
        if (['ok', 'failed', 'load-error'].includes(line)) {
          this.previous = files;
          finish();
        }
      });
      child.stdin.write(delta(this.previous, files, roots[0]));
    });
  }
}

// Driver and trial snapshots normalize CRLF but retain the original UTF-8 in comments and strings.
export function byteOffset(file: Source, at: number) {
  return Buffer.byteLength(file.doc.getText().slice(0, at).replaceAll('\r\n', '\n'));
}

export function byteRange(source: string, start: number, end: number) {
  const bytes = Buffer.from(source);
  function position(offset: number) {
    const before = bytes.toString('utf8', 0, offset);
    return {
      line: before.split('\n').length - 1,
      character: before.length - before.lastIndexOf('\n') - 1,
    };
  }
  return { start: position(start), end: position(end) };
}

export function compilerDiagnostics(rows: string[], name: string, source: string) {
  const size = Buffer.byteLength(source);
  return rows.flatMap((row) => {
    const [kind, path, start, length, ...detail] = row.split('\t');
    const end = Number(start) + Number(length);
    if (
      kind !== 'error' ||
      path !== name ||
      !Number.isSafeInteger(end) ||
      !Number.isSafeInteger(Number(start)) ||
      Number(start) < 0 ||
      end < Number(start) ||
      end > size
    )
      return [];
    return [
      {
        source: 'rattle',
        severity: 1 as const,
        range: byteRange(source, Number(start), end),
        message: detail.join('\t'),
      },
    ];
  });
}
