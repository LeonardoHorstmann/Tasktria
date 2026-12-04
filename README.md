<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/logo-dark.svg">
    <img src="assets/branding/logo-light.svg" alt="Tasktria" width="300">
  </picture>
</p>

<h3 align="center">Your tasks. Your data. Everywhere.</h3>

<p align="center">
  A local-first, cross-platform task and project manager for Android, Web and the Linux terminal.
</p>

<p align="center">
  <strong><a href="https://leonardohorstmann.github.io/Tasktria/index.html">Open Tasktria Workspace</a></strong>
</p>

<p align="center">
  <img alt="Language: TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white">
  <img alt="Platforms: Linux, Android and Web" src="https://img.shields.io/badge/platforms-Linux%20%7C%20Android%20%7C%20Web-0D9488">
  <a href="LICENSE"><img alt="License: GPLv3" src="https://img.shields.io/badge/license-GPLv3-blue.svg"></a>
  <img alt="Status: Early development" src="https://img.shields.io/badge/status-early%20development-64748b">
</p>

## About

Tasktria is designed for people who want to manage their work from anywhere without surrendering control of their data to a proprietary productivity platform.

Inspired by the flexibility of tools such as Notion and ClickUp, Tasktria brings together a responsive graphical interface, a native Android application and a keyboard-driven Linux terminal interface. All clients share the same data model, query engine and synchronization protocol.

The goal is simple: create a task on your phone, edit it in your terminal, and manage it in your browser — using your own data repository, without requiring a dedicated server or mandatory paid infrastructure.

> **Development status:** The shared core and local Linux CLI are available from source. The CLI stores work offline and queues every edit for synchronization. The CLI GitHub connection has passed simulated end-to-end tests. A local Web build supports task editing and GitHub token entry. The Web workspace supports offline launch and conflict review. Live Web synchronization and the Android app remain in development. [Implementation tracker](docs/PROGRESS.md)

## Features

The planned feature set includes:

- **Categories and projects:** organize independent tasks and hierarchical projects. Projects are super-tasks with the same fields and capabilities as ordinary tasks.
- **Independent statuses:** track execution (Backlog, Planned, Ongoing, Blocked, Done, Late) separately from overall status (Open, Closed).
- **Work management:** deadlines, importance, estimated hours, descriptions, comments and recurring activities.
- **Reusable custom fields:** define typed fields once and optionally attach them to any task or project.
- **Universal filtering:** filter, sort and group tasks and projects by native or custom fields; save reusable views.
- **Built-in views:** All, Finishing Soon (all deadlines, next 3 days or next 7 days), Ongoing and Late, globally or by category.
- **Scheduling:** start dates, deadlines, dependencies, a filtered Gantt view, and a calendar with day, week, month and custom periods.
- **Automatic synchronization:** publish committed edits to a user-configured GitHub data repository and retrieve changes from other devices.
- **Offline operation:** persist edits locally, retry synchronization automatically and handle concurrent changes without silently discarding data.
- **Alerts:** deadline reminders, scheduled alerts and an integrated notification center, with configurable popup notifications on Android and Web.
- **Optional backup:** portable JSON export and restore, with optional Google Drive backup integration.

## One application, three platforms

| Platform | Interface | Planned capabilities |
| --- | --- | --- |
| Linux | CLI and interactive TUI | Full task and project management, keyboard navigation, scripting, SSH and explicit notification access |
| Android | Installable APK | Full editing, offline access and native reminders |
| Web | Progressive Web App (PWA) | Responsive interface, offline access, filtering and browser notifications |

The Linux client is designed to be independent of the distribution, shell, desktop environment and terminal emulator, subject to supported runtime and terminal capabilities. A plain-text CLI remains available when interactive terminal features are unavailable.

The Android APK is compiled outside the device. The preview reuses the Web UI and adds encrypted token storage. Build commands and verification status are documented in the [Android preview guide](docs/ANDROID.md).

## Run the local CLI

Run the installer once from the checkout with Node.js 24 and pnpm 10.28.2 available. It builds the CLI and installs a launcher in `~/.local/bin`. Keep the checkout in place. If your shell needs a PATH update, the installer prints the line to add to your shell startup file.

```sh
./scripts/install-linux.sh
tasktria --help
tasktria category add Research
tasktria add "Review manuscript" --category Research --importance high --estimated-hours 1
tasktria list --where 'importance = high AND estimatedHours <= 1'
tasktria sync status
```

Commands write JSON to stdout. Gantt plots and calendars use plain text by default and also support `--json`. Use the returned work-item ID for edits, comments and field assignments. For example, after setting `item_id` to the returned UUID, run the following commands.

```sh
tasktria edit "$item_id" --execution ongoing
tasktria comment "$item_id" "First review complete"
tasktria field add Reviewed --type boolean
tasktria field set "$item_id" Reviewed true
tasktria show "$item_id"
```

Create a project with `add --kind project` and attach a child with `--parent <project-id>`. Set `--start-date` and `--deadline` with calendar dates in YYYY-MM-DD format. Set `--depends-on` to one ID or a comma-separated list of predecessor IDs. Use `-` to clear any of these fields, an estimate, a parent or a category. Inspect `field list` for the UUID used in a `custom.<uuid>` filter.

```sh
tasktria edit "$item_id" --start-date 2028-02-28 --deadline 2028-03-03
tasktria edit "$item_id" --depends-on "$predecessor_id"
tasktria gantt --category Research --where 'overall = open' --sort startDate --group parentId
tasktria view save "Waiting for work" --gantt --where 'dependencyBlocked = true' --sort deadline
tasktria view list
tasktria view run "Waiting for work"
```

Tasks can depend on tasks or projects. Projects can depend on projects. Each unset project date uses its descendants' earliest start or latest deadline. Open `tasktria show <id>` to see the effective schedule. Dependencies report unfinished predecessors until those items are marked Done. Dates and execution status remain under your control.

The calendar shows work during its effective start-to-deadline span. A single date is shown on that day. Weeks begin on Monday. Custom dates are inclusive and longer ranges can be browsed with `--page`.

```sh
tasktria calendar --period day
tasktria calendar --period week --date 2028-02-29 --category Research
tasktria calendar --period month --where 'overall = open'
tasktria calendar --from 2028-02-29 --to 2028-03-15
tasktria view save "Review week" --calendar --period week --where 'overall = open'
```

Local storage defaults to `$XDG_DATA_HOME/tasktria` or `~/.local/share/tasktria`. Use `--data-dir` or `TASKTRIA_DATA_DIR` to select another private directory outside the source checkout. The CLI works offline. An optional GitHub connection uses a device-local token and a dedicated data branch. Setup, conflict commands and live test requirements are described in the [synchronization guide](docs/SYNC_PROTOCOL.md).

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm test:browser         # Chrome, with an optional CHROME_BIN override
pnpm test:browser webkit  # WebKitGTK 4.1, GTK 3, Python GObject bindings and a display
```

The tests create synthetic data in memory or in temporary directories. The Node suite uses Git for the local synchronization test. The browser suite starts a loopback server and an isolated browser profile. Both engines run the same checks, including an edit from each platform to the same work item. Set `PYTHON_BIN` to the interpreter with the GObject bindings for the offscreen WebKitGTK test.

## Recurrence and reminders

Set a deadline and a repeat frequency to make work recur on completion. Tasktria keeps the work item's ID, moves its dates forward by one occurrence and records the last completed deadline. Monthly and yearly rules use the original day of the month and use the last valid day in shorter months.

```sh
tasktria edit "$item_id" --deadline 2028-01-31 --repeat monthly --repeat-every 1 \
  --remind-days 1 --remind-time 09:00 --remind-zone America/Sao_Paulo
tasktria edit "$item_id" --alert-at 2028-01-28T10:00:00-03:00
tasktria notifications
tasktria notifications --upcoming
tasktria complete "$item_id" --expect-deadline 2028-01-31
```

In Web and Android, open **Repeat and reminders** in the editor, then use **Complete occurrence** to advance repeating work. The **Notifications** center lists due and upcoming alerts for open work. Dismissals and popup preferences stay on the current device and workspace. Use **Show device notifications** to opt in. Deadline reminders use the configured time zone and one-time alerts use the entered device time. The Linux CLI lists notifications on demand. Web delivery is checked while Tasktria is open. Android schedules approximate system alarms for the active workspace. [Scheduling details and limitations](docs/DECISIONS.md#recurrence-and-reminders)

## Run the Web workspace

From the checkout, run `pnpm web` and open [Tasktria on localhost](http://127.0.0.1:4173/). If the local build already exists, `node apps/web/serve.mjs` starts it directly.

Create or edit work in the local workspace. Use **New category** next to the category filter, then assign it in a work item. Select an existing category to rename it. Open **Custom fields** to define fields for reuse, then attach values from the item editor. Open a saved item to add or read **Comments**. Open an existing task and choose **Promote to project** to keep its details and let it become a parent. To connect, open **GitHub settings**, enter the private repository in `OWNER/REPOSITORY` form, enter the `tasktria-data` branch and paste your token into the password field. The GitHub workspace is separate from the standalone local workspace. The app remembers the selected workspace and its data on this browser. Reenter the token after a reload to resume network synchronization. [Synchronization setup](docs/SYNC_PROTOCOL.md)

In Web and Android, edit **Start date**, **Deadline**, and **Dependencies** on an item. Select **Gantt** to plot the current view. **Filters, sort & group** applies native and custom-field conditions to either layout. Save the current configuration by name to reopen it later. Saved views stay in the local workspace on each client. Update all clients before syncing the first item with a start date or dependencies. [Synchronization compatibility](docs/SYNC_PROTOCOL.md#scheduling-fields)

Select **Calendar** and choose **Day**, **Week**, **Month**, or **Custom range**. Use **Previous**, **Today**, or **Next** to navigate, or choose dates and select **Show dates**. The calendar follows the active filters, and selecting a work item opens its editor.

Open the app once while the server is available and wait for **Ready to open offline**. Use **Install Tasktria** when the browser offers it, or use your browser's installation menu. The same address reopens the cached app and its workspace when the server is unavailable. When **Reload to update** appears, finish any open editor and select it to load the replacement build and return to your current view. Use **Review conflicts** to review competing values and choose the result to sync.

### Host the Web app

Run `pnpm build:web` and publish the contents of `apps/web/dist/` to an HTTPS static site such as GitHub Pages. Serve the directory at the site root or a subdirectory URL that ends in a slash. Publish the entire build together, including `sw.js`, the manifest, the branding files and the modules. Serve `sw.js` with revalidation so clients can find new builds. Workspace data stays in the browser. Use the same origin to retain an existing browser workspace. Browsers that implement installation use the manifest and rendered icons. ImageMagick produces the PNG launcher icons at build time.

For the Tasktria source repository, the default Pages address is [leonardohorstmann.github.io/Tasktria](https://leonardohorstmann.github.io/Tasktria/). Once the workflow is on `main`, choose **GitHub Actions** under **Settings → Pages → Source**, then run **Deploy Tasktria Web** from **Actions**. The deployment job reports the published URL. It uploads the static build from the source repository. Configure **GitHub settings** in the app on each browser to sync with your private data repository. The Pages origin has its own browser storage, so work held only at localhost stays there. [GitHub Pages publishing setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)


To remove a task, leaf project or unused category, use its **Remove** action and review the confirmation. Move project children, clear dependency references or reassign items in the category as needed. Removing a work item also removes the comments shown in its confirmation. The CLI equivalents are `tasktria remove <id> --confirm` and `tasktria category remove <name-or-id> --confirm`.

### Browser storage

A browser client in this workspace can use `@tasktria/local-web` in a secure context such as HTTPS or localhost. Each successful commit persists the validated change and queues its synchronization operation.

```ts
import { createWorkItem } from '@tasktria/core';
import { IndexedDbStore } from '@tasktria/local-web';

const store = await IndexedDbStore.open();
try {
  const item = createWorkItem(crypto.randomUUID(), 'Review manuscript');
  await store.commit(() => ({ entity: 'item', value: item }));
} finally {
  store.close();
}
```

## Example terminal workflow

The following commands illustrate the planned CLI syntax:

```bash
# Browse work
tasktria all
tasktria soon --days 3
tasktria soon --days 7 --category Research
tasktria ongoing
tasktria late

# Create and update tasks
tasktria add "Review manuscript" --category Research
tasktria edit <id> --execution ongoing
tasktria edit <id> --overall closed

# Filter by any field
tasktria list --where 'importance = high AND overall = open'
tasktria list --where 'estimatedHours <= 1'

# Inspect alerts and synchronization
tasktria notifications
tasktria sync status
```

`tt` is planned as an optional shorthand for `tasktria`. Commands and syntax may evolve during development. Ordinary edits automatically initiate synchronization; manual synchronization is not required during normal use.

## Architecture

```mermaid
flowchart TD
    L[Linux CLI / TUI] --> C[Shared TypeScript core]
    W[Web PWA] --> C
    A[Android app] --> C
    C --> S[Local storage and durable change queue]
    S <--> G[(Private GitHub data repository)]
    S -. Optional JSON backup .-> D[(Google Drive)]
```

The shared core implements task and project operations, custom fields, validation, filtering, recurrence, alerts and synchronization. Platform-specific adapters provide storage, credentials, notifications and user interfaces.

### Technology stack

| Component | Planned technology |
| --- | --- |
| Shared core | TypeScript, Zod |
| Web | React, Vite, PWA |
| Android | Capacitor, shared React UI |
| Linux terminal | Node.js, Commander.js, Ink |
| Local storage | IndexedDB / SQLite adapters |
| Remote synchronization | GitHub REST and Git Database APIs |
| Build and testing | pnpm workspaces, Vitest, Playwright, GitHub Actions |
| Web deployment | GitHub Pages |

The initial technology choices are subject to proof-of-concept validation. The core remains independent of the UI frameworks and synchronization provider.

## Your data belongs to you

Tasktria separates application source code from personal data:

| Repository | Purpose |
| --- | --- |
| `tasktria` | Application source, documentation, tests and build workflows |
| `tasktria-data` | User-configured private repository containing versioned task data |

Personal data, access tokens and signing credentials must never be included in the source repository or public web deployment. Credentials are device-local; backups exclude credentials.

The optional Google Drive integration is for backup, not primary synchronization. Shared file links can be used for supported restore operations, while automatic backup writes require authenticated access. Public links should only be used for non-sensitive or encrypted backups.

Tasktria targets zero mandatory recurring infrastructure costs for personal use within provider free-tier limits. Browser authentication, synchronization conflict handling and background web notification delivery are being validated; reliable web notifications when the application is closed may require additional infrastructure.

## Development roadmap

- [ ] Shared core, data model and query engine
- [ ] Local persistence and Linux CLI
- [ ] Automatic GitHub synchronization and conflict handling
- [ ] Recurrence, alerts and notification center
- [ ] Linux interactive TUI
- [ ] Responsive Web PWA
- [ ] Android APK and native integration
- [ ] Optional backup, cross-platform testing and release automation

## Documentation

The table lists the intended specification files. This checkout initially supplied the README, first-session prompt and branding brief. Availability and implementation assumptions are recorded in the [progress tracker](docs/PROGRESS.md).

| Document | Description |
| --- | --- |
| [Requirements](docs/REQUIREMENTS.md) | Functional and non-functional requirements |
| [Architecture](docs/ARCHITECTURE.md) | Platform architecture and technology choices |
| [Data model](docs/DATA_MODEL.md) | Entities, fields and query semantics |
| [Synchronization](docs/SYNC_PROTOCOL.md) | Persistence, synchronization and conflict resolution |
| [Alerts and backup](docs/ALERTS_BACKUP.md) | Reminder delivery and optional backups |
| [Design decisions](docs/DECISIONS.md) | Confirmed and unresolved architectural decisions |
| [Implementation plan](docs/IMPLEMENTATION.md) | Development stages and acceptance criteria |
| [Branding](docs/BRANDING.md) | Logo, colors and naming conventions |

For AI-assisted development, consult [AGENTS.md](AGENTS.md) and [CODEX_PROMPT.md](CODEX_PROMPT.md).

## Contributing

The project is currently in its initial implementation phase. Architectural changes should preserve the shared core, platform independence, data ownership, automatic synchronization and full editing capabilities across clients. New behavior should be documented and covered by automated tests.

## License

Tasktria is licensed under the **GNU General Public License, version 3 only (GPL-3.0-only)**. See [LICENSE](LICENSE) for the full license text.

You may use, study, modify and redistribute Tasktria, including commercially, subject to the license terms. Distribution of covered modified versions must preserve the applicable GPLv3 licensing and corresponding-source obligations.

This license applies to the application, not to private task data stored in a separate user repository. Third-party components retain their respective licenses.

---

<p align="center"><strong>Tasktria</strong> · Your tasks. Your data. Everywhere.</p>
