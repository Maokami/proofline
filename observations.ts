import { isDeepStrictEqual } from 'node:util';
import type { Range } from 'vscode-languageserver/node';

type Context = {
  revision: number;
  crate: string;
  owner: string;
  file: string;
  mode: 'generated' | 'remaining';
};

type Row = { name: string; line: number; missingSource?: boolean };
export type Observation = Context & {
  schema: 'proofline.goal-link.v1';
  occurrence: number;
  name: string;
  line: number;
};

// The ordinal is local to this complete, source-ordered trial. It identifies
// a displayed occurrence, never a compiler point or an identity across edits.
export class Observations {
  private revision = -1;
  private issued = new Map<string, Map<string, Observation>>();

  record(context: Context, scope: Range, rows: Row[]) {
    const unique = new Map<string, Observation>();
    if (context.revision < this.revision) return unique;
    if (context.revision !== this.revision) {
      this.issued.clear();
      this.revision = context.revision;
    }
    const seen = new Set<string>();
    rows.forEach(({ name, line, missingSource }, i) => {
      if (seen.has(name)) {
        unique.delete(name);
        return;
      }
      seen.add(name);
      if (!context.crate || !name || missingSource || line <= scope.start.line || line > scope.end.line + 1) return;
      unique.set(name, { schema: 'proofline.goal-link.v1', ...context, occurrence: i + 1, name, line });
    });
    this.issued.set(JSON.stringify([context.owner, context.mode]), unique);
    return unique;
  }

  matches(revision: number, owner: string, name: string, value?: Observation) {
    if (!value || this.revision !== revision) return false;
    const issued = this.issued.get(JSON.stringify([owner, value.mode]))?.get(name);
    return !!issued && isDeepStrictEqual(issued, value);
  }
}
