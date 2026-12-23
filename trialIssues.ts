import type { Diagnostic } from 'vscode-languageserver/node';

export type TrialIssue = { file: string; diagnostic: Diagnostic };

// The CLI prints one-based Unicode scalar columns. Only match files and
// excerpts from the submitted snapshot. LSP columns count UTF-16 code units.
export function trialIssues(report: string, data: Map<string, string>): TrialIssue[] {
  const issues: TrialIssue[] = [];
  for (const block of report.split(/^error: /m).slice(1)) {
    const [message, site, , excerpt, pointer, ...notes] = block.split('\n');
    if (/^`[^`]+` has goals that /.test(message)) continue;
    const match = site?.match(/^\s*--> \/input\/app\/([\w./-]+):(\d+):(\d+)$/);
    if (!match || !pointer) continue;
    const [, file, line, column] = match;
    const row = Number(line) - 1;
    const start = Number(column) - 1;
    const text = data.get('app/' + file)?.split('\n')[row];
    const marker = /^\s*\| ( *)(\^+)$/.exec(pointer);
    if (text === undefined || !marker || marker[1].length !== start ||
        excerpt?.trimStart() !== line + ' | ' + text.replace(/[\x00-\x1f\x7f]/g, ' ')) continue;
    const chars = [...text];
    if (start > chars.length) continue;
    const pos = (n: number) => ({ line: row, character: chars.slice(0, n).join('').length });
    const detail = notes.filter((s) => s.startsWith('    ')).map((s) => s.trim()).join('\n');
    issues.push({ file, diagnostic: {
      message: (message + (detail ? '\n' + detail : '')).slice(0, 4096),
      range: { start: pos(start), end: pos(start + marker[2].length) },
      code: message.startsWith('this hole needs ') ? 'hole' : 'trial',
      severity: 1, source: 'Rattle theorem',
    } });
  }
  return issues;
}
