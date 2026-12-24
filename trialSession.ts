import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type BundleKey, reuseBundle } from './engine/host';

// The pinned installation is local and read-only in the container. Track the
// compiler and the actual inputs of its theorem step, not just the goal reader.
export function toolchainIdentity(toolchain: string) {
  const hash = createHash('sha256');
  function stamp(file: string) {
    const s = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
    hash.update(JSON.stringify([file, s && [s.dev, s.ino, s.size, s.ctimeNs, s.mtimeNs].map(String)]));
  }
  const args = path.join(toolchain, 'toolchain/steps/theorem.args');
  for (const file of ['bin/rattle', 'goal-reader', 'field-reader', 'UPSTREAM_COMMIT', 'SHA256SUMS'])
    stamp(path.join(toolchain, file));
  if (process.env.ANTT_BIN && path.isAbsolute(process.env.ANTT_BIN)) stamp(process.env.ANTT_BIN);
  for (const script of ['proof-trial.sh', 'run-proof-trial.sh', 'read-fields.sh'])
    stamp(path.join(__dirname, '../tools', script));
  stamp(args);
  if (fs.existsSync(args)) {
    for (const line of fs.readFileSync(args, 'utf8').split('\n')) {
      if (!line.startsWith('bazel-out/')) continue;
      const file = path.join(toolchain, 'toolchain/root', line);
      stamp(file);
      if (line.endsWith('.contracts')) stamp(file + '.below');
    }
  }
  return hash.digest('hex');
}

// One private in-memory bundle per server. The container can write only to
// tmpfs. On a hit the artifacts travel back inside the read-only snapshot.
export class TrialSession {
  private bundle?: { key: BundleKey; files: Map<string, Buffer> };

  prepare(toolchain: string, data: Map<string, string>, args: string[], dir: string) {
    const [crate, , mode, ...deps] = args;
    if (!deps.length || (mode !== 'generated' && mode !== 'remaining')) return;
    const hash = createHash('sha256');
    for (const [name, source] of data) {
      if (name.startsWith('deps/') || name.startsWith('graph/'))
        hash.update(JSON.stringify([name, source]));
    }
    const key: BundleKey = [
      toolchainIdentity(toolchain),
      createHash('sha256').update(JSON.stringify([crate, deps])).digest('hex'),
      hash.digest('hex'),
    ];
    if (this.bundle && reuseBundle(mode, this.bundle.key, key)) {
      fs.mkdirSync(path.join(dir, 'artifacts'));
      for (const [name, bytes] of this.bundle.files)
        fs.writeFileSync(path.join(dir, 'artifacts', name), bytes);
      return;
    }

    return (stdout: string) => {
      const files = new Map<string, Buffer>();
      let offset = 0;
      for (const name of deps) {
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) return stdout;
        for (const suffix of ['.rti', '.contracts', '.contracts.below']) {
          const file = name + suffix;
          const tag = 'artifact\t' + file + '\t';
          if (!stdout.startsWith(tag, offset)) return stdout;
          const end = stdout.indexOf('\n', offset);
          if (end < 0 || end > 17 * 1024 * 1024) return stdout;
          const text = stdout.slice(offset + tag.length, end);
          const bytes = Buffer.from(text, 'base64');
          if (!bytes.length || bytes.toString('base64') !== text) return stdout;
          files.set(file, bytes);
          offset = end + 1;
        }
      }
      this.bundle = { key, files };
      return stdout.slice(offset);
    };
  }
}
