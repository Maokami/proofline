import type { Range } from 'vscode-languageserver/node';
import { anttBoundary, type TextDiagnostic } from './language';

export type TrialIssue = { file: string; diagnostic: TextDiagnostic };
export type CandidateEvidence = {
  kind: 'atCandidate' | 'otherHoles' | 'inconclusive';
  // These ranges refer to the temporary overlay, never the open buffer.
  issues: TrialIssue[];
};

export function isHole(line: string, start: number, end: number) {
  return Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end &&
    end <= line.length && line[start] === '?' && anttBoundary(line[start - 1]) &&
    anttBoundary(line[end]) && [...line.slice(start, end)].every(
      (ch) => !anttBoundary(ch) && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(ch),
    );
}

// A proof expression is confined to one line. LSP columns and JS string
// lengths both count UTF-16 code units, including for the replacement.
export function replacementRange(original: string, overlay: string, { start, end }: Range): Range {
  const lines = original.split('\n');
  const before = lines[start.line];
  const after = overlay.split('\n')[start.line];
  const limit = end.character + overlay.length - original.length;
  if (
    start.line !== end.line ||
    !before ||
    !after ||
    limit <= start.character ||
    !isHole(before, start.character, end.character)
  )
    throw Error('Expected a single proof hole');
  lines[start.line] =
    before.slice(0, start.character) +
    after.slice(start.character, limit) +
    before.slice(end.character);
  if (lines.join('\n') !== overlay) throw Error('Candidate changed outside the selected hole');
  return { start: { ...start }, end: { line: start.line, character: limit } };
}

// The CLI prints one-based Unicode scalar columns. Only match files and
// excerpts from the submitted snapshot. LSP columns count UTF-16 code units.
function readIssue(
  block: string,
  data: Map<string, string>,
  strict: boolean,
): TrialIssue | undefined {
  const [message, site, gutter, excerpt, pointer, ...notes] = block.split('\n');
  if (!message || /^`[^`]+` has goals that /.test(message)) return;
  const match = site?.match(/^ +--> \/input\/app\/([\w./-]+):([1-9]\d*):([1-9]\d*)$/);
  const marker = pointer?.match(/^ +\| ( *)(\^+)$/);
  if (!match || !marker) return;
  const [, file, line, column] = match;
  const row = Number(line) - 1;
  const start = Number(column) - 1;
  const text = data.get('app/' + file)?.split('\n')[row];
  if (
    text === undefined ||
    marker[1].length !== start ||
    excerpt?.trimStart() !==
      line + ' | ' + text.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/[\x80-\x9f]/g, '\xa0')
  )
    return;
  const chars = [...text];
  const end = start + marker[2].length;
  if (start > chars.length) return;
  if (
    strict &&
    (end > chars.length || !/^ +\|$/.test(gutter) || notes.some((s) => !s.startsWith('    ')))
  )
    return;
  const pos = (n: number) => ({ line: row, character: chars.slice(0, n).join('').length });
  const detail = notes
    .filter((s) => s.startsWith('    '))
    .map((s) => s.trim())
    .join('\n');
  const full = message + (detail ? '\n' + detail : '');
  return {
    file,
    diagnostic: {
      message: strict ? full : full.slice(0, 4096),
      range: { start: pos(start), end: pos(end) },
      code: message.startsWith('this hole needs ') ? 'hole' : 'trial',
      severity: 1,
      source: 'Rattle theorem',
    },
  };
}

export function trialIssues(report: string, data: Map<string, string>): TrialIssue[] {
  return report
    .split(/^error: /m)
    .slice(1)
    .flatMap((block) => readIssue(block, data, false) ?? []);
}

// Rattle prints up to 100 diagnostics. The runner forwards up to 256 KiB.
// Attribution requires every block, including the final count, before display clipping.
function completeIssues(report: string, data: Map<string, string>) {
  if (Buffer.byteLength(report) >= 262144 || !report.startsWith('error: ')) return;
  const trailer = /\n\nfound ([1-9]\d*) (errors?)\n?$/.exec(report);
  if (!trailer) return;
  const count = Number(trailer[1]);
  const blocks = report.slice('error: '.length, trailer.index).split('\n\nerror: ');
  if (count > 100 || count !== blocks.length || trailer[2] !== (count === 1 ? 'error' : 'errors'))
    return;
  const issues: TrialIssue[] = [];
  for (const block of blocks) {
    const issue = readIssue(block, data, true);
    if (!issue) return;
    issues.push(issue);
  }
  return issues;
}

export function candidateEvidence(
  report: string,
  data: Map<string, string>,
  file: string,
  edit: Range,
): CandidateEvidence {
  const issues = completeIssues(report, data);
  if (!issues) return { kind: 'inconclusive', issues: [] };
  const overlaps = (issue: TrialIssue) => {
    const { start, end } = issue.diagnostic.range;
    return (
      issue.file === file &&
      start.line === edit.start.line &&
      start.character < edit.end.character &&
      end.character > edit.start.character
    );
  };
  const local = issues.find((issue) => issue.diagnostic.code !== 'hole' && overlaps(issue));
  if (local) return { kind: 'atCandidate', issues: [local, ...issues.filter((i) => i !== local)] };
  const otherHoles = issues.every((issue) => {
    const {
      range: { start, end },
      code,
      message,
    } = issue.diagnostic;
    if (code !== 'hole' || overlaps(issue) || !/^this hole needs `.+`(\n|$)/.test(message))
      return false;
    const line = data.get('app/' + issue.file)!.split('\n')[start.line];
    return isHole(line, start.character, end.character);
  });
  return { kind: otherHoles ? 'otherHoles' : 'inconclusive', issues };
}
