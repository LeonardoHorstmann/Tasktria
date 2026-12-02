# Tasktria implementation progress

This tracker follows the stages named in the supplied README. The checkout initially contained the README, CODEX_PROMPT.md, BRANDING.md and three root SVG masters. AGENTS.md and the referenced specification directory, including IMPLEMENTATION.md, were absent. The first-session prompt supplies executable criteria for the terminal increment. Formal stage acceptance against the missing roadmap remains open. The tracking dates below use local time.

| Stage | Status | Completed | In progress | Remaining and next step | Automated validation | Decisions, limitations and blockers |
| --- | --- | --- | --- | --- | --- | --- |
| Shared core, data model and query engine | Ongoing | Strict pnpm workspace, unified work items, hierarchy, categories, independent statuses and comments, reusable typed fields, filters and built-in views | Acceptance review | Compare schema, date boundaries and query behavior with the original data-model specification | 28 domain and query tests passed, 0 failed. Chrome core smoke passed | Date-only deadlines and field types are provisional. Saved views, user-defined sorting and grouping remain open |
| Local persistence and Linux CLI | Ongoing | Canonical executable, create/edit/show, filters, SQLite snapshot and transactional outbox, source-tree path checks | Formal acceptance review | Reconcile the verified CLI workflow with the original stage criteria | 8 storage and CLI tests passed, 0 failed, including rollback and concurrent writers | Node 24 with SQLite required. Tested on one Linux host |
| Automatic synchronization and conflict handling | Ongoing | Transport port, preimages, revision comparison, operation receipts, local generation check, synthetic two-device reconciliation, automatic scheduling and retry, field-level merge, durable conflict review, simulated GitHub adapter | Live client integration pending | Validate against a dedicated private sandbox repository and add device-local configuration and activation | 19 shared sync cases, 1 local Git case and 6 simulated provider cases passed. CLI and browser restart checks passed | Terminal remains local-only. Provisional protocol assumes append-only branch history |
| Recurrence, alerts and notification center | Pending | No implementation | None | Verify recurrence rules, time zones and reminder acceptance criteria, then implement recurrence in the shared core | 0 executed, 0 passed, 0 failed | Alert and backup specification absent |
| Linux interactive TUI | Pending | Plain-text CLI provides the underlying workflows | None | Confirm keyboard workflows and terminal fallback criteria, then build the first interactive view | 0 TUI tests executed, 0 passed, 0 failed | Supported terminal matrix unverified |
| Responsive Web PWA | Ongoing | IndexedDB adapter implements both shared storage ports, supplied SVGs available | None | Build the first browser work-item workflow on the verified adapter | 10 storage and core checks passed in each of Chrome and WebKitGTK, 0 failed. PWA UI tests pending | Installation, offline caching and permissions remain open |
| Android APK and native integration | Pending | Platform-independent core and SVG masters available | None | Test an Android storage round trip and shared-core query in a WebView | 0 Android tests executed, 0 passed, 0 failed | Device runtime, signing, packaging and application ID unverified |
| Optional backup, cross-platform testing and release automation | Pending | GPL-3.0-only license and package metadata, reproducible workspace lockfile | None | Verify backup format and restore invariants, then test import/export on synthetic data | 0 backup or release tests executed, 0 passed, 0 failed | Backup specification absent. Release targets and credential flows remain open |

## Validation history

| Date | Check | Outcome |
| --- | --- | --- |
| 2026-12-02 | Initial TypeScript build | Passed across all three packages |
| 2026-12-02 | Initial lint before test files existed | Failed on the empty tests directory. Lint passed after the tests were added |
| 2026-12-02 | First sandboxed end-to-end run | Child-process output capture hit EPERM. Running the unchanged suite with subprocess support yielded 33 passed, 0 failed |
| 2026-12-02 | Two-device sync rehearsal and local suite | 38 passed, 0 failed, 0 skipped |
| 2026-12-02 | Browser compatibility | Local-file trials did not report completion. Serving the compiled ES modules to a fresh headless Chrome profile over loopback returned PASS |
| 2026-12-02 | Typecheck and lint after adding session scheduling | Both passed. An intermediate lint run flagged two undeclared test globals, corrected before rerunning |
| 2026-12-02 | Frozen install | `pnpm install --offline --frozen-lockfile` passed using the local pnpm store |
| 2026-12-02 | Forced rebuild, typecheck, lint and final Node suite | All three packages compiled. Lint passed. 42 tests executed, 42 passed, 0 failed and 0 skipped |
| 2026-12-02 | Final browser check | Shared core created and queried a synthetic work item in Google Chrome 144.0.7559.132 on Linux. 1 passed, 0 failed |
| 2026-12-02 | Canonical executable and branding | From a fresh external data directory, created a category and a task, filtered the task by importance and estimate, and observed exactly two pending operations. SHA-256 checks matched all three supplied SVG masters |
| 2026-12-02 | IndexedDB compatibility probe | Two connections committed independent synthetic edits. A forced outbox constraint failure rolled back the third edit. After reopening the database, both item IDs matched the two durable operations. Combined Chrome harness passed, 0 failures. Lint passed |

## First-session acceptance

The local terminal increment described in CODEX_PROMPT.md is **Done** against the available criteria below. The broader roadmap stages above retain their own status.

| Criterion | Verification |
| --- | --- |
| Strict shared TypeScript workspace with reproducible builds | Frozen pnpm lockfile, three referenced TypeScript projects, forced rebuild, lint and typecheck all passed |
| Unified task/project model with independent statuses, optional estimates/deadlines, categories, comments and fields | Shared-core tests validated creation, relations, illegal cycles, field reuse, types and optional values |
| Typed filters and built-in views | Fixed synthetic dates covered overdue/today, 3- and 7-day endpoints, leap day, category scope, status combinations and missing fields |
| Functional offline CLI with durable writes | Separate CLI processes created and edited data, reopened it, queried it and preserved concurrent changes |
| Transactional outbox and safe sync boundary | Fault injection rolled back both writes. Simulated clients preserved divergent edits and retried a lost acknowledgment without replaying the change |
| Source/data separation, licensing and identity | Tested direct and linked source-tree rejection. Verified owner-only database creation, canonical command, supplied art and GPL-3.0-only metadata |
| Early platform validation | Linux CLI and Chrome shared-core checks passed. Chrome IndexedDB rollback, reopen and concurrent writes passed. Android WebView, eviction, power-loss behavior and additional distributions remain unverified |
| Setup, decisions, limitations and progress | README contains runnable commands. DECISIONS.md records provisional semantics. This tracker records executed tests and open work |

The current implementation uses a provisional sync protocol. The original protocol was unavailable in this checkout. Local tests cover its concurrency and receipt assumptions.

## Browser storage increment

**Done.** Chrome and WebKitGTK passed the adapter acceptance checks for ordered replay after reopening, concurrent edits, transaction rollback, selective acknowledgments, stale checkpoints, retries, corrupt snapshots and database version changes. A separate cross-platform check pulled a SQLite-created task into IndexedDB, edited its title in the browser and reconciled changes to its execution status and estimate from SQLite. Both platforms retained all three values. The Web UI, browser eviction handling and Android WebView verification remain open.

## Latest validation

| Check | Outcome |
| --- | --- |
| Frozen offline install, forced five-package build, typecheck and lint | Passed |
| Full Node regression suite | 63 executed, 63 passed, 0 failed, 0 skipped. Includes 19 shared sync cases, seven Git and provider cases and the CLI conflict restart check |
| Chrome 144 browser suite | 10 executed, 10 passed, 0 failed |
| WebKitGTK 2.48.5 browser suite | 10 executed, 10 passed, 0 failed |

Work-item reconciliation now merges independent fields and preserves competing changes for review. Tests cover optional field removal, explicit null, a zero estimate, identical concurrent edits and changes that would create a hierarchy cycle. The sync stage stays **Ongoing**. Conflict inspection and resolution are verified against a synthetic remote. Live integration still needs client activation, authenticated access and a dedicated private test repository.

## Conflict review increment

**Done** against local acceptance. Both reviewed choices preserve independent changes. CLI and browser restart checks confirmed review and choice persistence. Revision changes require another review. Invalid graphs cannot publish, several conflicts can be reviewed in one batch, and a lost acknowledgment recovers from receipts. Typecheck and lint passed. The full suite reached 56 Node passes and 10 passes in each browser before adding the Git checks.

## GitHub transport increment

**Ongoing.** The local bare Git test confirmed stale-writer rejection and preserved earlier history after resolution. Six simulated GitHub tests cover immutable reads, private repository identity, malformed or missing initialization, fast-forward pushes, races and lost acknowledgments. An initial lint run flagged undeclared test globals and passed after those references were corrected. Live provider behavior, device-local credentials and automatic CLI activation remain to be verified. Repository preparation uses the empty seed in [the synchronization prototype](SYNC_PROTOCOL.md).
