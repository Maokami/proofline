import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { relative, isAbsolute } from 'node:path';
import { URI } from 'vscode-uri';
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

export class Compiler {
  private process?: ChildProcessWithoutNullStreams;
  private previous = new Map<string, string>();
  private serial = Promise.resolve();
  constructor(private readonly executable: string) {}
  stop() {
    this.process?.kill();
    this.process = undefined;
    this.previous.clear();
  }
  check(files: Map<string, string>) {
    const task = this.serial.then(() => this.request(files));
    this.serial = task.then(
      () => {},
      () => {
        this.stop();
      },
    );
    return task;
  }
  private request(files: Map<string, string>) {
    const roots = ['src/lib.rt', 'src/main.rt'].filter((r) => files.has(r));
    if (roots.length !== 1) throw Error('Expected one crate root in src/');
    if (!this.process) {
      const child = (this.process = spawn(this.executable, [], { stdio: 'pipe' }));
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
        if (['ok', 'failed', 'load-error'].includes(line)) {
          this.previous = files;
          finish();
        }
      });
      child.stdin.write(delta(this.previous, files, roots[0]));
    });
  }
}
