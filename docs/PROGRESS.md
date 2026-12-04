# Tasktria implementation progress

This tracker follows the stages named in the supplied README. The checkout initially contained the README, CODEX_PROMPT.md, BRANDING.md and three root SVG masters. AGENTS.md and the referenced specification directory, including IMPLEMENTATION.md, were absent. The first-session prompt supplies executable criteria for the terminal increment. Formal stage acceptance against the missing roadmap remains open. The tracking dates below use local time.

| Stage | Status | Completed | In progress | Remaining and next step | Automated validation | Decisions, limitations and blockers |
| --- | --- | --- | --- | --- | --- | --- |
| Shared core, data model and query engine | Ongoing | Strict pnpm workspace, unified work items, hierarchy, categories, statuses, comments, reusable typed fields, sorting, grouping, saved views, scheduling and Gantt | Acceptance review | Compare schema, date boundaries and query behavior with the original data-model specification | 32 domain and query tests passed, 0 failed. Shared query exercised in Chrome and WebKitGTK | Date inputs use calendar dates. Saved views are local to each workspace |
| Local persistence and Linux CLI | Ongoing | Canonical executable, create/edit/show, filters, SQLite snapshot and transactional outbox, source-tree path checks | Formal acceptance review | Reconcile the verified CLI workflow with the original stage criteria | 8 storage and CLI tests passed, 0 failed, including rollback and concurrent writers | Node 24 with SQLite required. Tested on one Linux host |
| Automatic synchronization and conflict handling | Ongoing | Transport port, preimages, revision comparison, operation receipts, local generation check, synthetic two-device reconciliation, automatic scheduling and retry, field-level merge, durable conflict review, GitHub adapter and opt-in CLI sync | Live CLI connection confirmed | Verify a synthetic write and pull from a second local directory | 19 shared sync cases, 1 local Git case, 7 simulated provider cases and 4 connected CLI cases passed | Initial live pull verified. Live publication and second-client pull remain unverified. Provisional protocol assumes append-only branch history |
| Recurrence, alerts and notification center | Done | Shared recurrence and time-zone rules, CLI alerts, offline Web and Android notification center, permission-based popups and Android alarm bridge | Ready for device use | Check Android timing and reboot delivery on a device as part of native validation | 89 Node tests and 26 checks in each browser passed. APK signature and reminder assets verified | Native execution remains unverified. Web popups require an open app |
| Linux interactive TUI | Pending | Plain-text CLI provides the underlying workflows | None | Confirm keyboard workflows and terminal fallback criteria, then build the first interactive view | 0 TUI tests executed, 0 passed, 0 failed | Supported terminal matrix unverified |
| Responsive Web PWA | Ongoing | Branded editor, named filtered views, Gantt, Calendar, keyboard focus retention, GitHub settings, conflict review, install controls, resilient offline launch and upgrades | Static deployment package ready | Verify release deployment, interactive installation and live GitHub sync | 25 checks passed in each browser. Chrome reported zero installability errors on the production preview | Release deployment and device installation remain open |
| Android APK and native integration | Ongoing | Capacitor host, offline assets, Android Keystore token bridge, signed debug APK | Device validation pending | Run credential instrumentation and the first authenticated GitHub round trip on Android | App and instrumentation APKs built. Signature and package settings verified. Simulated bridge passed in both browsers. No native device tests executed | Preview package ID is provisional. Device, ADB and release signing are pending |
| Optional backup, cross-platform testing and release automation | Pending | GPL-3.0-only license and package metadata, reproducible workspace lockfile | None | Verify release targets and cross-platform acceptance. Backup is deferred by user request | 0 backup or release tests executed, 0 passed, 0 failed | Backup specification absent. Release targets and credential flows remain open |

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
| Full Node regression suite | 72 executed, 72 passed, 0 failed, 0 skipped. Includes CLI rename and removal plus three removal synchronization cases |
| Chrome 144 browser suite | Previous build passed 19 checks. The everyday-editing run timed out before the first check |
| WebKitGTK 2.48.5 browser suite | 20 executed, 20 passed, 0 failed |

Work-item reconciliation now merges independent fields and preserves competing changes for review. Tests cover optional field removal, explicit null, a zero estimate, identical concurrent edits and changes that would create a hierarchy cycle. The sync stage stays **Ongoing**. Conflict inspection and resolution are verified against a synthetic remote. The initial branch commit is verified over SSH and the CLI saved a verified live connection. Live publication and an authenticated Web round trip remain open.

## Conflict review increment

**Done** against local acceptance. Both reviewed choices preserve independent changes. CLI and browser restart checks confirmed review and choice persistence. Revision changes require another review. Invalid graphs cannot publish, several conflicts can be reviewed in one batch, and a lost acknowledgment recovers from receipts. Typecheck and lint passed. The full suite reached 56 Node passes and 10 passes in each browser before adding the Git checks.

## GitHub transport increment

**Ongoing.** The local bare Git test confirmed stale-writer rejection and preserved earlier history after resolution. Six simulated GitHub tests cover immutable reads, private repository identity, malformed or missing initialization, fast-forward pushes, races and lost acknowledgments. An initial lint run flagged undeclared test globals and passed after those references were corrected. Live provider behavior, device-local credentials and automatic CLI activation remain to be verified. Repository preparation uses the empty seed in [the synchronization prototype](SYNC_PROTOCOL.md).

## Connected CLI and shared authentication increment

**Done** against simulated provider acceptance. A fresh local database adopts the configured private repository snapshot and pins its identity. Ordinary commands synchronize automatically when connected. Offline edits remain queued, and the watcher publishes pending work and shuts down cleanly. The first full run exposed multiline JSON in the watcher, which was corrected to one event per line. The rerun passed all 67 Node cases.

The shared token provider contract passed in Chrome and WebKitGTK with simulated credentials. The public GitHub CORS preflight returned HTTP 204 and allowed Authorization, Content-Type and X-GitHub-Api-Version for PATCH. The supplied private repository responded to read-only SSH and advertised no branch heads. Live synchronization stays **Ongoing** while the seed branch and device-local token are prepared. Android credential entry remains pending. The Web increment below adds a session-only token form.

Repository setup now looks up the numeric ID with the configured token and pins it after checking the private repository identity. The CLI no longer requires a separate GitHub CLI metadata command. An explicit repository ID remains supported. The Node and Chrome acceptance runs passed.

## Live repository setup

The supplied private repository was empty. With user authorization, its `tasktria-data` branch was initialized over the existing SSH connection with one validated empty snapshot. A separate SSH query matched local seed commit `a251145` to both the default HEAD and the task-data branch. No credentials or task records are in the seed. A read-only SQLite check after the user ran the connection command confirmed that the CLI saved the GitHub binding on the `tasktria-data` branch. The connection path validates the remote snapshot before saving that binding. The local check found zero pending edits and zero conflicts. Live publication and a second-client pull remain pending.

## Web workspace increment

**Done** for the local browser increment. The static build uses the shared TypeScript workspace and supplied SVG masters. Users can create and edit tasks and projects, apply built-in views, and configure a repository and branch with a session-only token. Separate IndexedDB workspaces survive reloads. Chrome and WebKitGTK each passed 13 checks, including synthetic publication and a credential-free reload. All 68 Node tests passed. The localhost server returned the HTML, a bundled module and the supplied brand asset. The broader PWA stage stays **Ongoing**. Live GitHub browser sync, conflict review UI, custom fields, comments, PWA installation and Android integration remain open.

## Web offline launch and conflict review

**Done** against browser acceptance. Both engines forced the app server to return HTTP 503, reopened Tasktria from the static cache and recovered its IndexedDB workspace. Conflict tests surfaced both versions, retained the queued edit before review and applied the selected outcome through the shared engine. The cache contained only same-origin application assets and no Authorization headers. The build generated the 192px and 512px PNGs and a maskable launcher icon from the supplied SVG.

The first Chrome installability probe evaluated before the page was ready. Waiting until the service worker took control yielded an empty error list on the production localhost server. This verifies Chrome's reported criteria. An interactive installation and device launch remain unverified. Final checks passed 68 Node tests, 15 checks in each browser, TypeScript and lint.

## Android host and credential increment

**Done for debug packaging.** The pinned Capacitor 8 generator packages the shared Web application and the native Android credential bridge in a generated host. Its provisional app ID is `org.tasktria.preview`. The credential bridge stores opt-in tokens with AES-GCM in the app's no-backup directory. Native logging and WebView debugging are disabled. Chrome and WebKitGTK each passed the simulated bridge workflow for remember, restore and forget. Native credential instrumentation is ready for a device.

A temporary JDK 21, Gradle 8.14.3, Android SDK platform 36 and build tools 35.0.0 were used. The first native builds identified the missing JDK and SDK. A broad instrumentation build also hit duplicate Kotlin classes in Capacitor's own test module. The app-specific commands `:app:assembleDebug` and `:app:assembleDebugAndroidTest` both passed. The APK signature verified and the packaged manifest and Capacitor configuration retained the security settings. The Android roadmap stage remains **Ongoing** until a device runs the app, credential instrumentation and live sync. All 68 Node tests passed, and Chrome and WebKitGTK each passed 16 checks.

## Category creation on Web and Android

**Done.** Web and Android expose **New category** beside the category filter. The form uses the existing category validation, commits offline and queues the change for sync. The browser suites checked blank and duplicate names, assignment, filtering, reopening, and simulated publication from both clients. All 68 Node tests and 17 checks in each browser passed. The Android debug APK was rebuilt and its signature verified. Physical Android validation remains pending.

## Task promotion and Web update

**Done** for Web and Android packaging. The task editor has an explicit **Promote to project** action. It saves the existing item, retains its ID and details, and makes it available as a parent. The browser tests also published a promotion with the same ID. A replacement Web build now activates after precaching, even if an older page is open. The open editor retains unsaved text and a **Reload to update** action lets the user choose when to refresh. The local server includes **New category** and the update behavior. Native device execution and a live GitHub round trip still need verification.

## Everyday editing

**Done.** The continuation prompt governs the remaining order. Implemented comments and reusable custom fields in the shared Web and Android screen, category renaming in all clients, and confirmed removal of work and unused categories. Removal preserves children and category references, and a concurrent comment blocks an older removal. Removal operations in local outboxes require the updated client.

The initial Web build, typecheck, lint, 72 Node tests and 20 WebKitGTK checks passed. The browser suite caught custom-field controls resetting on reopen. The editor now resets its form before populating those controls. Chrome initially timed out and passed the complete suite during views and filters verification. The signed Android debug APK was rebuilt with the tested assets. Native Android and live GitHub usage remain in the respective platform and synchronization stages.

## Views and filters

**Done.** Linux, Web and Android use shared native and custom-field filters, configurable typed sorting and grouping, named workspace-local views, and a Gantt layout. Work items have optional start dates and predecessor IDs. Project date inheritance uses the full descendant hierarchy, while chart rows and chart extents follow the active filters. The dependency checks prevent cycles and dangling references, including during reconciliation. The built-in views and both deadline windows passed the existing query suite.

**Automated validation.** Typecheck and lint passed. The first Node run passed 78 of 79 tests. The duplicate saved-name assertion was corrected to match the actual message, and the final run passed 79 of 79. Chrome and WebKitGTK each passed 22 of 22 checks, including offline saved view persistence and a filtered Gantt with derived project dates. The Android debug build succeeded, its signature verified, and the packaged HTML and Gantt module matched the tested Web assets. The localhost preview served the new controls.

**Decisions and remaining work.** Saved view recipes stay local to each workspace. Start and dependency fields are optional when reading older snapshots. Update all clients before first publication of these fields. Scheduling has been exercised on simulated providers and the Android UI packaged for the device. Native Android execution and live GitHub checks remain open. Web consolidation is next, followed by reminders and synchronization hardening. Backup remains gated on real synchronization evidence. [Scheduling decisions](DECISIONS.md#start-dates-dependencies-and-gantt)

## Calendar view

**Done.** The Linux CLI and shared Web and Android interface show scheduled tasks and projects by day, Monday-start week, month, and inclusive custom date ranges. Calendar follows active filters, sorting and grouping. The Web and Android screens offer date navigation, item editing and named local calendars. Week and month show a grid on wider screens and an agenda on narrow screens. Custom ranges use 31-day pages. Work appears on each day of its effective schedule. A single date gives it one placement.

**Automated validation.** Typecheck and lint passed. Node passed 83 of 83 tests. WebKitGTK and Chrome each passed 23 of 23 checks, including a calendar saved and reopened offline. Chrome's initial run timed out at startup and the retry passed using a temporary profile with the desktop keyring bypassed. The local Web preview serves the calendar. The Android debug APK rebuilt successfully, its signature verified, and its calendar assets match the Web build.

**Decisions and remaining work.** Calendar recipes stay local. Undated items and inverted inherited ranges have no placement. Native Android device execution remains unverified. This feature required no change to synchronized work records. Web consolidation is next. [Calendar behavior](DECISIONS.md#start-dates-dependencies-and-gantt)

## Web consolidation

**Done.** Unified List, Gantt, Calendar and saved view navigation. Added a keyboard skip link, focus retention through data refresh and editor closure, result feedback, and recovery from an unreadable workspace preference. The app reports offline launch readiness and exposes the browser install control when offered. Successful updates restore the current applied view. Incomplete updates leave the active cache available. Offline launch works on the app's scoped URLs, including links with query parameters.

**Automated validation.** Typecheck, lint, static build and all 83 Node tests passed. Chrome and WebKitGTK each passed all 25 browser checks, covering keyboard focus, a 320px layout, an incomplete then successful update, offline navigation and the browser install prompt. Chrome reported zero installability errors for the real localhost static build. The signed Android debug APK was rebuilt offline, and its consolidated UI and service worker assets matched the Web build.

**Decisions and remaining work.** The Web build supports static hosting at a site root or subdirectory. Deployment instructions are in the README. The selected workspace and browser data stay on the existing origin, and the applied view uses tab-local storage only for the update reload. Interactive PWA installation, production deployment, native Android execution and live GitHub sync remain open. Reminders are next in the continuation roadmap. [Static hosting instructions](../README.md#host-the-web-app)

## Recurrence and reminders

**Done.** Added completion-based recurrence, deadline reminders in a configured IANA time zone, and one-time alerts across clients. Implemented local dismissals, due and upcoming alert lists, permission-based Web popups and Android system alarm scheduling. Checking two offline completions verified that the same work item advances once, with both operations acknowledged.

**Automated validation.** Typecheck, lint and all 89 Node tests passed on the final build. The first Node run passed 87 of 88 cases and found different representations of cleared optional fields in new and merged records. Normalizing those fields resolved it. Chrome and WebKitGTK each passed 26 checks after the reminder editor's constructor initialization was corrected. The final offline Android build passed, the APK signature and required manifest entries verified, and its reminder assets match the Web build. The localhost preview serves the new controls.

**Decisions and remaining work.** Reminders recur on completion and shift the current work item's dates. Web popups require an open app. Android uses inexact alarms and still needs a physical device check, including permission, background timing, and delivery after reboot. Update all clients before syncing the new work-item fields. GitHub sync hardening is next. Backup remains gated on real synchronization evidence. [Recurrence and delivery details](DECISIONS.md#recurrence-and-reminders)

## GitHub sync hardening and Web publication

**Ongoing.** All three interfaces now retain the last accepted GitHub revision and provider retry deadline. Sync checks ancestry and operation receipts before adopting a changed head. The Web and Android interfaces expose manual retry and queued work. A manual Pages workflow packages the static Web build from the source repository. The intended public URL returned HTTP 404 during the availability check.

**Validation in progress.** Type checking, lint and Android asset preparation passed. The initial Chrome and WebKitGTK runs found an outdated request-count assertion. Reusing an immutable snapshot now takes two requests on the second pull, one for repository identity and one for branch head. The assertion now expects those requests and verifies the credential on each one.

**Remaining.** Verify the production Pages workflow after publication and test a live synthetic round trip on Linux, Web and a physical Android device, including reconnecting after conflicting offline edits. Backup is outside the current scope by user request.

**Final automated results.** Node passed 93 of 93 tests. Chrome and WebKitGTK each passed 27 of 27 on the final build. An intermediate Chrome run exposed a race when reopening an item immediately after saving and then posting a comment. The editor now closes after its pending workspace refresh finishes. Type checking, lint and static packaging passed. The Pages workflow structure and artifact path passed local checks. The Android debug APK built offline and its signature verified. Live acceptance is still pending. [Cross-client acceptance steps](SYNC_PROTOCOL.md#live-acceptance-check)

## Linux command installation and Android build scripts

**Done.** Installed the Linux CLI under `~/.local/bin/tasktria`. Verified version and help outside the checkout, repeated installation in a directory containing spaces, and confirmed that installation preserves a pre-existing unrelated command. The launcher uses the checkout and the Node executable selected during installation. This checkout keeps its build tools in the ignored `.build-tools/` directory.

The Android script prepared the shared assets and completed the offline Gradle debug build. Its final output line matched the absolute APK path and the Android SDK verified the APK signature. All script acceptance checks passed. Physical device testing and release signing remain in the Android stage.

## Landing page workspace link

**Done locally.** Added **Open Tasktria Workspace** below the introduction in the repository README. An automated check followed the link and confirmed the deployed page returned HTTP 200 and contained the workspace. Publishing the README change to GitHub is pending.
