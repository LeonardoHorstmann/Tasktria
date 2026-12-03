# Tasktria continuation prompt

Continue developing Tasktria in the existing checkout. Start implementing **everyday editing** in this session. Follow the five active stages below in order and work in small, usable increments. Keep broader synchronization work in stage 5. Backup is deferred by user request until explicitly resumed.

## Start from the current checkout

Read `AGENTS.md` if present, `README.md`, `docs/PROGRESS.md`, `docs/DECISIONS.md`, and the documentation relevant to the stage. Inspect Git status and recent commits before changing anything. The previous preview shipped category creation, task-to-project promotion, an offline Web app, a Linux CLI, and a signed Android debug APK. Preserve those workflows and the user's current changes. Use `CODEX_PROMPT.md` for historical context. Use the sequence in this prompt for the remaining development.

## Development order

1. **Everyday editing.** Bring Web and Android up to the CLI's support for comments and reusable custom fields. Add category renaming and a safe way to remove tasks, projects, and categories. Define what happens to children, comments, references, and queued offline edits before implementing removal. Keep edits atomic with their outbox entries and preserve the identity of existing work items.
2. **Views and filters.** Extend the shared query engine and expose it across Linux, Web and Android. Add native and custom-field filters, configurable sorting and grouping, and saved views. Preserve the existing All, Ongoing, Late, and Finishing Soon views, including the 3- and 7-day presets. Add start dates, dependencies, derived project dates, a Gantt layout, and a calendar with day, week, month and custom periods. Apply the active filters to both layouts.
3. **Consolidate the Web app.** Make the implemented workflows coherent on desktop and mobile. Close gaps in navigation, keyboard accessibility, error feedback, offline launch, installation, and upgrade handling. Keep Android aligned through the shared UI and make the Web build ready for static hosting.
4. **Reminders.** Implement recurring work, deadline reminders, scheduled alerts, and the notification center. Keep recurrence and scheduling rules in the shared core and adapt delivery to each platform. Document time-zone behavior and background delivery limits.
5. **Synchronization.** Harden the existing GitHub connection. Use evidence from everyday operation to address retry behavior, offline replay, conflict resolution, and recovery after interrupted requests. Treat GitHub as trusted for backup only after a real write from one client is confirmed on another and offline and conflicting edits are reconciled without silent loss. Keep this gate open while that evidence is missing.
**Deferred future work — backup and restore.** Resume only on explicit request and after the GitHub trust gate is met. Implement portable, validated JSON export and restore first. Preserve work and pending edits during restore, and exclude credentials from exports. Add optional Google Drive backup as a follow-on within this final stage.

## Working agreement

Preserve the shared TypeScript architecture, the unified task and project model, and separation between application source and user data. Keep credentials device-local and use synthetic data for automated checks. The user will exercise live workflows during normal operation and report what happens. Run the relevant automated checks and builds as you develop, and record observed live behavior separately from simulated results.

Make routine engineering decisions autonomously. Use commentary for significant progress, and update `docs/PROGRESS.md` when a milestone or validation step changes the status. Record material assumptions in `docs/DECISIONS.md`. Keep each change scoped to the active stage, resolve recoverable failures, and leave a runnable build when handing back an increment.
