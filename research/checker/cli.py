"""Instrument a disposable copy only. No changes to the embedded Rust image."""
from pathlib import Path
import os

scratch = Path(os.environ["CHECKER_CLI"]).resolve()
if scratch == Path(os.environ["CHECKER_BUILD"]).resolve() or not (scratch / "image").is_file():
    raise ValueError("expected a separate copy prepared by prepare-cli.sh")
root = scratch / "upstream/rattle/compiler"
timer = r'''
use std::io::Write;
use std::time::Instant;

#[unconfined]
fn clock() -> Option<Instant> {
    if std::env::var_bytes(b"SIDEFANG_PHASES").is_some() {
        return Instant::try_now().ok();
    }
    None
}

#[unconfined]
fn mark(at: &mut Option<Instant>, name: &str) {
    let Some(started) = *at else { return; };
    let Ok(now) = Instant::try_now() else { return; };
    let ns = now.duration_since(started).as_nanos();
    let _ = std::io::stdout().write_all(format!("cli\t{name}\t{ns}\n").as_bytes());
    *at = Some(now);
}
'''


def edit(path, start, substitutions):
    file = root / path
    text = file.read_text()
    index = text.index(start)
    end = text.index("\n}", index) + 2
    body = text[index:end]
    for old, new in substitutions:
        if body.count(old) != 1:
            raise ValueError(old)
        body = body.replace(old, new)
    file.write_text(text[:index] + body + text[end:] + timer)


def before(anchor, label, indent="    "):
    return anchor, f'mark(&mut at, "{label}");\n{indent}' + anchor


edit("cli/rattle/src/proofs.rt", "pub fn theorem(", [
    ("let (prover, known) = start(arguments)?;", "let mut at = clock();\n    let (prover, known) = start(arguments)?;"),
    before("let (mut session, summed) = open_for_proofs(arguments, pool)?;", "start"),
    before("let batches = session.check(pool).map_err(", "open"),
    before("let mir = whole_crate(&batches);", "session"),
    before("let mut computed = Computed::new(&mir, session.built_constants());", "mir"),
    before("let (contracts, interfaces) = read_contracts(arguments, &known, &mut inputs, pool)?;", "inputs"),
    before("if !specs.is_empty()", "contracts"),
    before("let proved = prover", "interfaces"),
    ("""            arguments.limits.max_type_depth(),
            pool,
        )
        .map_err(""", """            arguments.limits.max_type_depth(),
            pool,
        );
    mark(&mut at, "theorem");
    let proved = proved.map_err("""),
    before("std::mem::forget(sources);", "render"),
])
edit("proving/prover/src/theorem.rt", "    pub fn check_theorem(", [
    ("    pub fn check_theorem(", "    #[unconfined]\n    pub fn check_theorem("),
    ("    fn prove_stated(", "    #[unconfined]\n    fn prove_stated("),
    ("check_inputs(&definitions, whole, &known)?;", "let mut at = clock();\n        check_inputs(&definitions, whole, &known)?;"),
    before("let solved = solve_all(definitions.items(), bodies, pool)?;", "authored", "        "),
    before("let all = state_crate(", "solve", "        "),
    before("let moved = move_linked_types(", "state", "        "),
    before("let proved = self.prove_stated(", "move", "        "),
    ("let StatedCrate {", "let mut at = clock();\n        let StatedCrate {"),
    before("let outcome = check_and_assemble(", "prepare", "        "),
    before("std::mem::forget((wanted,", "assemble", "        "),
])
edit("proving/prover/src/theorem/checking.rt", "pub(super) fn check_and_assemble(", [
    ("pub(super) fn check_and_assemble(", "#[unconfined]\npub(super) fn check_and_assemble("),
    ("let checked = match prover.check_on(project, pool) {", """let mut at = clock();
    let answer = prover.check_on(project, pool);
    mark(&mut at, "check-on");
    let checked = match answer {"""),
])
