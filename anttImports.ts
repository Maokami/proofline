export function* imports(text: string) {
  const start = /^[ \t]*((?:(?:pub|unfoldable|instance|private)\s+)*)(?=(?:from|use)\s)/gm;
  for (const head of text.matchAll(start)) {
    const exported = /\bpub\b/.test(head[1]);
    // AnTT accepts module arguments between the path and `use`. Treat
    // unrecognized trees as wildcard imports so they cannot hide an answer.
    const statement = text.slice(head.index + head[0].length);
    const standalone = /^use[ \t]+([^\s{}]+)(?:[ \t]*\{[^{}\n]*\})*(?:[ \t]+as[ \t]+(\S+))?[ \t]*(?=\r?\n|$)/
      .exec(statement);
    if (standalone) {
      const name = standalone[2] ?? standalone[1].split('.').at(-1)!;
      // Whole modules remain a conservative wildcard for scaffolding.
      yield { exported, module: standalone[1], original: '*', name, whole: true };
      continue;
    }
    const line = /^from\s+([^\s{}]+)\s+(?:\{[^{}]*\}\s*)*use\s+([^,\n]+(?:,[ \t]*(?:\r?\n[ \t]+)?[^,\n]+)*)/
      .exec(statement);
    const unknown = { exported, module: '', original: '*', name: '*' };
    if (!line) {
      yield unknown;
      continue;
    }
    for (const entry of line[2].split(',')) {
      const item = /^([^\s{}«»]+)(?:\s+as\s+([^\s{}«»]+))?$/.exec(entry.trim());
      if (!item) yield unknown;
      else yield { exported, module: line[1], original: item[1], name: item[2] || item[1] };
    }
  }
}
