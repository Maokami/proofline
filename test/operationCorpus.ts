// Source-side labels, independent of the goal report and driver spans.
// Positions use one-based lines and literal expression occurrences on those lines.
export const pinned = '3237c1496bb7566637d2bacf51c67d8c984d4e56';
export type Site = {
  name: string;
  line: number;
  expression: string;
  cursor: string;
  occurrence?: number;
  generated?: boolean;
};
export type Fixture = {
  program: string;
  file: string;
  hash: string;
  owner: string;
  sites: Site[];
};

export const corpus: Fixture[] = [
  {
    program: 'vec/app', file: 'src/main.rt', owner: 'impl-Node-sum',
    hash: '13d9cbb427a7a59290b6ef7af75e2bb391f6365384e041b1f4c7df60ad90958f',
    sites: [
      { name: 'at-requires', line: 47, expression: 'self.children.at(index)', cursor: 'at(' },
      { name: 'sum-requires', line: 47, expression: 'self.children.at(index).sum()', cursor: 'sum(' },
      { name: 'sum-smaller', line: 47, expression: 'self.children.at(index).sum()', cursor: 'sum(' },
      { name: 'overflow_add-total', line: 47, expression: 'total += self.children.at(index).sum()', cursor: '+=' },
      { name: 'overflow_add-index', line: 48, expression: 'index += 1', cursor: '+=' },
      { name: 'returns', line: 50, expression: 'total', cursor: 'total' },
    ],
  },
  {
    program: 'separate/a', file: 'src/lib.rt', owner: 'max',
    hash: '3358c5f6822314498de226de4d22d1182e9aa808eed7e2214ea9990f88a4cf13',
    sites: [{ name: 'returns', line: 28, expression: 'if x < y { y } else { x }', cursor: 'if' }],
  },
  {
    program: 'macros', file: 'src/main.rt', owner: 'double_of_next',
    hash: 'be4489029ecf5ed6386cafca811f97f3b6e96d316e21eff3617fc77dbe5e5fb4',
    sites: [
      { name: 'check!abort-then-not-value-lt120-ends', line: 43, expression: 'check!(value < 120)', cursor: 'check!', generated: true },
      { name: 'check!abort-then-not-value-lt120-allowed', line: 43, expression: 'check!(value < 120)', cursor: 'check!', generated: true },
      { name: 'let_double!overflow_add-twice', line: 44, expression: 'value + 1', cursor: '+' },
      { name: 'let_double!overflow_add-twice-2', line: 44, expression: 'let_double!(twice = value + 1)', cursor: 'let_double!', generated: true },
      { name: 'prove', line: 45, expression: 'prove! { twice ≡ 2 * value + 2 }', cursor: 'prove!' },
      { name: 'returns', line: 46, expression: 'twice', cursor: 'twice' },
    ],
  },
  {
    program: 'probe', file: 'src/lib.rt', owner: 'repeat',
    hash: '792ceaf599469ee71bc97968b591bcdeee04ddee4098614f7529088be8b13be2',
    sites: [
      { name: 'child-requires', line: 5, expression: 'child(a)', cursor: 'child' },
      { name: 'child-2-requires', line: 5, expression: 'child(a)', cursor: 'child', occurrence: 2 },
      { name: 'overflow_add-n', line: 5, expression: 'n += child(a)', cursor: '+=' },
      { name: 'overflow_add-n-2', line: 5, expression: 'n += child(a)', cursor: '+=', occurrence: 2 },
      { name: 'child-3-requires', line: 6, expression: 'child(\n        b)', cursor: 'b)' },
      { name: 'overflow_add-n-3', line: 6, expression: 'n += child(\n        b)', cursor: '+=' },
    ],
  },
];
