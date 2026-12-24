"""Add bounded, opt-in timing scopes to a private export of the pinned compiler."""
from pathlib import Path
import os
import shutil

root = Path(os.environ["CHECKER_BUILD"]).resolve() / "upstream/antt/crates"
elab = root / "antt-elab"
src = elab / "src"


def replace(file, old, new):
    text = file.read_text()
    if text.count(old) != 1:
        raise ValueError((file, old))
    file.write_text(text.replace(old, new))


def instrument(path, name, phase):
    file = src / (path + ".rs")
    text = file.read_text()
    prefix = f"fn {name}("
    start = text.index(prefix)
    end = text.index(" {\n", start) + 3
    header = text[start:end]
    replace(file, header, header + f'    let _timing = crate::phase::begin("{phase}");\n')


replace(elab / "Cargo.toml", "[dependencies]\n",
        '[dependencies]\nantt-process-sys = { path = "../antt-process-sys" }\n')
with (root / "antt-process-sys/src/lib.rs").open("a") as sys:
    sys.write("""
pub fn thread_cpu_ns() -> u64 {
    let mut t = libc::timespec { tv_sec: 0, tv_nsec: 0 };
    // SAFETY: t is writable and clock_gettime stores no pointer to it.
    assert_eq!(unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut t) }, 0);
    (t.tv_sec as u64) * 1_000_000_000 + t.tv_nsec as u64
}
""")
replace(src / "lib.rs", "mod appended;", "mod phase;\nmod appended;")
shutil.copyfile(Path(__file__).with_name("phase.rs"), src / "phase.rs")
instrument("session/checks", "check_modules", "coordinator")
instrument("session/texts", "parse_module", "parse")
instrument("session/files", "read_for_the_visit", "cache-read")
instrument("session/files", "load_on_trust", "load-whole")
instrument("by_need", "bring_in", "load-demand")
instrument("session/groups", "admit_group_here", "admit")
instrument("session/walks", "make", "walk")
replace(src / "session/walks.rs", "let filled = entry::fill(",
        'let _fill = crate::phase::begin("generated");\n            let filled = entry::fill(')
