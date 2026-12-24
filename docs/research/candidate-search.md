# Candidate search in a small AnTT project

[Issue 31](https://github.com/Maokami/sidefang/issues/31) starts with a comparison of written signatures and concrete applications. In this fixture the exact conclusion query misses three declarations that AnTT can use. It also finds a private helper that the caller cannot name. The same spelling can pass or fail when only the caller's scope changes.

## Reproduce

Run from the Sidefang root with the lockfile dependencies installed. Source-only mode uses the [production search](../../proofSearch.ts) and requires no checker.

```sh
npm run build
node dist/test/searchCorpus.js --source-only
export RATTLE_ROOT=/absolute/path/to/rattle
export ANTT_BIN=/absolute/path/to/antt
node dist/test/searchCorpus.js
```

The [runner](../../test/searchCorpus.ts) requires upstream checkout HEAD `3237c1496bb7566637d2bacf51c67d8c984d4e56`. The reference run used the existing macOS debug AnTT binary with SHA-256 `01e3830c52094092c6f1fa0f4815a4cfb3581b1a9713cb1b4263164bfb56ae9e`. For another trusted build from this pin, pass its independently recorded digest as `ANTT_SHA256`. The runner checks executable bytes before and after the batch. A checkout and a digest alone cannot establish build provenance.

The [Node matrix](../../.github/workflows/ci.yml) runs the source-only assertions on every change. When the search fixture or its implementation changes, [engine CI](../../.github/workflows/engine.yml) also runs the checker comparison using the digest of the binary built from the pinned checkout. The digest check detects a change during the batch.

Each run prints JSON. `catalog` lists all hits with one-based declaration lines, the exact target source, and the two same-name lookup results. Query order matches the `queries` array. The checker section gives the original goal and context for each scope, then candidate strings, source hashes, module verdicts, declaration reads and diagnostic byte ranges. It is null in source-only mode.

## What changed in the checker

[The fixture](../../research/search/Lib.antt) has no imports, axioms or native extensions. Its record field `selected` needs `Box on on`. Each candidate replaces only `?candidate` in a private module copy. The four scopes are original, opening `sealed` in the target body, shadowing `direct` with a local `Bit`, and breaking the adjacent `neighbor` field. Each has the same expected type at the hole, confirmed by `antt report --no-cache`.

The three columns below record whether the relevant **declaration** appears under `conclusion:` with the indicated pattern. They concern signatures before application. Search strips leading arrows, treats each underscore independently and requires repeated pattern variables to match identical written subtrees.

| Application and scope | `Box on on` | `Box ?x ?x` | `Box _ _` | Full module result |
| --- | --- | --- | --- | --- |
| `direct` | yes | yes | yes | Accepted |
| `converted` with `abbrev alias` | no | no | yes | Accepted |
| `opaque` | no | no | yes | Type mismatch |
| `opaque` with `unfolding sealed` | no | no | yes | Accepted |
| `implicit on` | no | yes | yes | Accepted |
| `implicit {x = off} on` | no | yes | yes | Type mismatch |
| `different` | no | no | yes | Type mismatch |
| `Left.shared` | yes | yes | yes | Accepted |
| `Right.shared` | no | no | no | Type mismatch |
| Bare `shared` | Left only | Left only | Left only | Scope error |
| `Left.hidden` | yes | yes | yes | Scope error |
| `direct` under a local binder of that name | yes | yes | yes | Type mismatch |
| `direct` beside an invalid field | yes | yes | yes | Type mismatch at `neighbor` only |

The index also finds the `selected` field itself. Name lookup for `Right.shared` returns both declarations because it uses the final component. The qualified applications test two homonyms in distinct modules. They do not exercise every form of overload resolution.

**19 fresh reports** cover four holes, thirteen replacements and two controls. Five replacements passed with the target admitted and kernel-checked. Five produced a type mismatch at the candidate and two a scope error there. The remaining replacement produced only the neighbor error. The runner checks each error's exact field span. It then puts `{! direct !}` and `{! different !}` beside the broken neighbor. Both report `probe-not-judged` with a null probe. Silence at the candidate cannot establish local fit.

This comparison observes whole-module results for a standalone AnTT fixture. It does not measure normalization steps, solver assignments, tactic effects or application in generated Rattle modules. It grants no editor action. [ADR 0004](../adr/0004-candidate-evidence.md) still governs candidate previews.
