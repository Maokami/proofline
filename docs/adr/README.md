# Architecture decisions

A decision record explains a choice future maintainers will need to understand. [The roadmap](../roadmap.md) links the work that implements these decisions. [The design notes](../design.md) describe the running system.

| Record | Status | Decision |
| --- | --- | --- |
| [0001](0001-evidence.md) | Accepted | Keep source, trial and theorem evidence separate |
| [0002](0002-analysis-boundaries.md) | Accepted | Put reusable analysis in Rattle and state its proof boundary in AnTT |
| [0003](0003-build-inputs.md) | Accepted | Preserve verified compiler inputs and pin the backend by commit |
| [0004](0004-candidate-evidence.md) | Accepted | Attribute candidate diagnostics without inferring local acceptance |
| [0005](0005-structured-report.md) | Accepted | Keep formatted observations separate from compiler-origin reports |
| [0006](0006-checker-lifetime.md) | Accepted | Keep proof checks fresh across edits and compiler replacements |
| [0007](0007-field-evidence.md) | Accepted | Attribute dependencies to source occurrences, group reads or printed field terms |
| [0008](0008-origin-producer.md) | Accepted | Inspect a generator observation in a separate, opt-in trial |

## When a record helps

Write one for a change that affects trust, the compiler protocol, state ownership, cache validity or another decision that would be expensive to reverse. Small interface refinements usually fit in the issue and PR.

1. Copy the [template](template.md) into the next free four-digit filename. Explain the problem with a concrete case, the options, the selected trade-off and how to test it. Link the issue and relevant source.
2. Start with **Proposed**. Review the decision alongside the experiment or implementation. Mark it **Accepted** in the merge that adopts it, or **Rejected** with the reason. Update this index in the same PR.
3. Correct factual errors in place. To change an accepted decision, write a new record, link both directions and mark the original **Superseded by** the new number. Preserve the original rationale.

A decision can be accepted before every implementation step ships. Use the issue and release notes to check availability.
