// Per-thread exclusive times. A nested load must not count twice as elaboration.
use std::cell::Cell;
use std::collections::HashMap;
use std::io::Write;
use std::sync::{LazyLock, Mutex};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::{self, ThreadId};
use std::time::Instant;
use antt_process_sys::thread_cpu_ns;

static ENABLED: LazyLock<bool> = LazyLock::new(|| std::env::var_os("SIDEFANG_PHASES").is_some());
static ACTIVE: AtomicBool = AtomicBool::new(false);
type Totals = HashMap<(ThreadId, &'static str), (u64, u64, u64)>;
static TOTALS: LazyLock<Mutex<Totals>> = LazyLock::new(|| Mutex::new(HashMap::new()));
thread_local! { static CHILDREN: Cell<(u64,u64)> = const { Cell::new((0,0)) }; }

pub(crate) struct Span {
    name: &'static str,
    wall: Instant,
    cpu: u64,
    before: (u64,u64),
}

pub(crate) fn begin(name: &'static str) -> Option<Span> {
    if !*ENABLED {
        return None;
    }
    if name == "coordinator" {
        assert!(!ACTIVE.swap(true, Ordering::AcqRel), "overlapping sessions");
    } else if !ACTIVE.load(Ordering::Acquire) {
        return None;
    }
    Some(Span {
        name,
        before: CHILDREN.get(),
        wall: Instant::now(),
        cpu: thread_cpu_ns(),
    })
}

impl Drop for Span {
    fn drop(&mut self) {
        let cpu = thread_cpu_ns() - self.cpu;
        let wall = self.wall.elapsed().as_nanos() as u64;
        let (nested_wall, nested_cpu) = CHILDREN.replace((self.before.0 + wall, self.before.1 + cpu));
        let mut totals = TOTALS.lock().unwrap();
        let entry = totals.entry((thread::current().id(), self.name)).or_default();
        entry.0 += 1;
        entry.1 += wall - (nested_wall - self.before.0);
        entry.2 += cpu - (nested_cpu - self.before.1);
        if self.name == "coordinator" {
            let mut out = std::fs::OpenOptions::new().create(true).append(true)
                .open("/tmp/sidefang-phases.tsv").unwrap();
            for ((id, phase), (calls, wall, cpu)) in totals.drain() {
                writeln!(out, "{id:?}\t{phase}\t{calls}\t{wall}\t{cpu}").unwrap();
            }
            writeln!(out, "end\t{:?}\t{wall}\t{cpu}", thread::current().id()).unwrap();
            ACTIVE.store(false, Ordering::Release);
        }
    }
}
