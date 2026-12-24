import { compareTerms, guide, instantiate } from '../engine/portable.js';

type Goal = { name: string; claim: string; facts: string[]; operation: string };
type Answer = { field: string; line: number; term: string };
type Trial = { goals: Goal[]; given: string[]; answers: Answer[] };
const descriptions: Record<string, string> = {
  'at-requires': 'The index must be in bounds before the vector can return a child.',
  'sum-requires': 'Before the recursive call, show that this child’s sum also fits in a u8.',
  'sum-smaller': 'The recursive call must work on a smaller node. This is the second goal for sum().',
  'overflow_add-total': 'The sum must fit in a u8. Adding the child’s result to the running total must give a value below 256.',
};
const byId = (id: string) => document.getElementById(id)!;

async function start() {
  const [wasm, input] = await Promise.all([fetch('sidefang.wasm'), fetch('vec.json')]);
  if (!wasm.ok || !input.ok) throw Error('Missing example data');
  const run = instantiate(await WebAssembly.compile(await wasm.arrayBuffer()));
  const { goals, given, answers }: Trial = await input.json();
  const names = goals.map(goal => goal.name);
  const operations = document.querySelectorAll<HTMLButtonElement>('#operation button');
  const link = byId('proof-link') as HTMLAnchorElement;
  const prev = byId('prev') as HTMLButtonElement;
  const next = byId('next') as HTMLButtonElement;
  const fields = answers.map(answer => answer.field);
  const matches = names.map(name => answers[guide(run, name, fields).focus]);
  if (matches.some(answer => !answer) || goals.length !== 4) throw Error('Missing or ambiguous proof field');
  const changes = goals.map((goal, i) =>
    i ? compareTerms(run, goals[i - 1].facts, goal.facts).added : []);
  let current = 3;

  function select(index: number) {
    current = (index + goals.length) % goals.length;
    const goal = goals[current];
    const answer = matches[current];
    for (const button of operations) button.setAttribute('aria-pressed', String(button.textContent === goal.operation));
    byId('counter').textContent = 'Goal ' + (current + 1) + ' / ' + goals.length;
    byId('field').textContent = answer.field;
    byId('goal').textContent = goal.name;
    byId('answer').textContent = answer.term;
    byId('claim').textContent = goal.claim;
    byId('meaning').textContent = descriptions[goal.name];
    link.hash = 'L' + answer.line;
    link.textContent = 'Line ' + answer.line + ' ↗';
    const added = changes[current];
    const diff = byId('change');
    diff.hidden = false;
    diff.textContent = current === 0 ? 'First goal on this line.' : added.length
      ? 'New since goal ' + current + ' · ' + added.map(f => f.split(' : ')[0]).join(', ')
      : 'Same assumptions as goal ' + current + '.';
    byId('fact-count').textContent = goal.facts.length + ' assumptions · ' + given.length + ' givens';
    byId('context').hidden = false;
    byId('facts').replaceChildren(...[...goal.facts, ...given].map(text => {
      const code = document.createElement('code');
      code.textContent = text;
      if (added.includes(text)) code.className = 'added';
      return code;
    }));
  }

  function followHash() {
    const index = names.indexOf(location.hash.slice(1));
    select(index < 0 ? 3 : index);
  }
  function move(index: number) {
    select(index);
    history.replaceState(null, '', '#' + names[current]);
  }
  for (const button of operations) {
    const indices = goals.flatMap((goal, i) => goal.operation === button.textContent ? [i] : []);
    if (!indices.length) throw Error('Missing operation');
    if (indices.length > 1) {
      button.title = 'Two goals. Select again to switch between them.';
      button.setAttribute('aria-label', button.textContent + '. ' + button.title);
    }
    button.disabled = false;
    button.onclick = () => move(indices[(indices.indexOf(current) + 1) % indices.length]);
  }
  prev.onclick = () => move(current - 1);
  next.onclick = () => move(current + 1);
  prev.disabled = next.disabled = false;
  document.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    move(current + (event.key === 'ArrowLeft' ? -1 : 1));
  });
  window.addEventListener('hashchange', followHash);
  followHash();
  byId('status').textContent = 'Select sum() twice to see both call goals. Use ← and → to step through all four.';
}

start().catch(() => {
  byId('runtime').textContent = 'Static example · no proof verdict';
});
