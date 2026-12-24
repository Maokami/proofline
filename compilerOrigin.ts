import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { URI } from 'vscode-uri';
import { byteRange } from './compiler';
import type { Observation } from './observations';

const run = promisify(execFile);
const pin = '3237c1496bb7566637d2bacf51c67d8c984d4e56';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const hash = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const integer = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0 && Number(n) < 2 ** 32;
const text = (s: unknown): s is string => typeof s === 'string' && s.length <= 65536;

type Binder = { entry: number; binder: number; name: string; display: string; type: number };
type Request = {
  root: string; args: string[]; data: Map<string, string>; goal: Observation;
  bodyStart: number; bodyEnd: number;
};

export function fingerprint(data: Map<string, string>) {
  const h = createHash('sha256');
  // Match the observer's Unicode code point order, including non-BMP file names.
  const names = [...data.keys()].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  for (const name of names) h.update(name + '\0' + sha(data.get(name)!) + '\0');
  return h.digest('hex');
}

export function statementRange(input: string, start: number, length: number) {
  if (!integer(start) || !integer(length) || !length) return;
  const bytes = Buffer.from(input);
  const end = start + length;
  if (end > bytes.length || (bytes[start] & 192) === 128 || (bytes[end] & 192) === 128) return;
  return byteRange(input, start, end);
}

function source(request: Request, file: string | undefined, start: number, length: number) {
  if (file !== '/input/app/' + request.goal.file) return;
  const input = request.data.get('app/' + request.goal.file);
  if (!input || start < request.bodyStart || start + length > request.bodyEnd) return;
  const range = statementRange(input, start, length);
  if (!range) return;
  const line = request.goal.line - 1;
  if (line < range.start.line || line > range.end.line ||
      (line === range.end.line && !range.end.character)) return;
  return { uri: URI.file(path.join(request.root, request.goal.file)).toString(), range };
}

// The local decoder validates the full expression graph before returning this
// single ordinary goal. Keep this view separate from the release trial's links.
export function readOrigin(json: string, request: Request) {
  const { goal, args } = request;
  const report = JSON.parse(json);
  if (report.schema !== 'sidefang.origins.v2' || report.pin !== pin ||
      report.host !== 'linux/amd64' || report.avx512 !== false ||
      report.snapshot !== fingerprint(request.data) || report.scope !== 'selected' ||
      !hash(report.compiler) || !hash(report.inputs) || !hash(report.stream) ||
      report.selection !== 'trial-no-callees' || args[0] !== goal.crate ||
      !isDeepStrictEqual(report.args, [goal.crate, goal.owner, goal.mode, ...args.slice(1)]))
    throw Error('Mismatched producer or inputs');
  const timing: { control: number; producer: number; total: number } = report.timing;
  if (!timing || ![timing.control, timing.producer, timing.total].every(t => Number.isFinite(t) && t >= 0))
    throw Error('Missing trial timings');
  const g = report.goal;
  if (g === null) return;
  if (report.coverage !== 'observed' || g.owner !== goal.owner || g.name !== goal.name || !integer(g.point) ||
      !text(g.item) || !/^(0|[1-9]\d{0,19})$/.test(g.item) || BigInt(g.item) >= 2n ** 64n || !text(g.display) ||
      !text(g.route) || !/^(whole|written|unselected|tactic|generator-default|shared:\d+:.+)$/.test(g.route) ||
      !integer(g.root) || !integer(g.nodeCount) || g.nodeCount < 1 || g.nodeCount > 16384 || !integer(g.binder))
    throw Error('Invalid origin selection');
  const context: Binder[] | null = g.context;
  if (context !== null && (!Array.isArray(context) || context.length > 1024 ||
      context.some(b => !integer(b.entry) || !integer(b.binder) || !integer(b.type) ||
        !text(b.name) || !text(b.display)) || new Set(context.map(b => b.entry)).size !== context.length))
    throw Error('Invalid binder context');
  const site = g.site;
  if (site !== null && [site.raw, site.placed].some(p =>
    !Array.isArray(p) || p.length !== 3 || !p.every(integer)))
    throw Error('Invalid statement point');
  const placed = site?.placed;
  const location = placed && source(request, report.files[placed[0]], placed[1], placed[2]);
  return {
    compiler: report.compiler as string, inputs: report.inputs as string, stream: report.stream as string,
    mode: goal.mode, owner: goal.owner, name: goal.name, item: g.item, point: g.point as number,
    route: g.route, claim: g.display, context, nodes: g.nodeCount as number, root: g.root as number,
    location, timing, expansion: !!site && !isDeepStrictEqual(site.raw, placed),
  };
}

export async function observeOrigin(
  toolchain: string, folder: string, request: Request, signal: AbortSignal,
) {
  const work = process.env.SIDEFANG_ORIGIN_BUILD;
  const checker = process.env.SIDEFANG_CHECKER_BUILD;
  if (!work || !checker || !path.isAbsolute(work) || !path.isAbsolute(checker)) return;
  const { goal, args } = request;
  const observer = path.join(__dirname, '../tools/observe-origin.py');
  const reply = await run('python3', ['-IB', observer, work, checker, toolchain, folder,
    goal.name, goal.crate, goal.owner, goal.mode, ...args.slice(1)],
    { cwd: folder, timeout: 300000, signal, maxBuffer: 1024 * 1024 });
  return readOrigin(reply.stdout, request);
}
