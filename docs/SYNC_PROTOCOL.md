# Tasktria synchronization prototype

The shared engine exchanges a validated snapshot and stable operation receipts through the transport port. Its current GitHub adapter has been exercised with simulated GitHub responses. A separate test exercises the concurrency contract with a temporary local Git repository. The CLI supports an opt-in GitHub connection. Its connected workflows are verified with simulated responses. An authenticated live round trip is pending.

## Repository preparation for a live test

The supplied repository `LeonardoHorstmann/Tasktria-InternalMem` is initialized. Its default branch is `tasktria-data`. SSH verification confirmed that it points to commit `a251145` with the empty `tasktria-state.json` shown below. The same seed can initialize a different dedicated private repository.

```json
{
  "format": "tasktria-sync-v1",
  "state": {
    "version": 1,
    "categories": [],
    "items": [],
    "fields": [],
    "comments": []
  },
  "receipts": []
}
```

## Scheduling fields

Updated clients read existing snapshots and queue entries without migration. New work-item records may include an optional `startDate` in YYYY-MM-DD format and optional `dependencyIds` containing predecessor UUIDs. Rollups, blocker status, Gantt plots and saved view recipes are computed or stored locally. The snapshot envelope stays at version 1. Update Linux, Web and Android before publishing the first scheduling edit. Earlier clients reject scheduling fields under their strict schema.

Start dates merge like other native scalar fields. The reconciliation engine compares dependency lists by IDs. Different concurrent edits to the same list go to conflict review. A proposed merge that creates a dependency cycle, leaves a dangling reference or violates the project dependency rule also goes to review. Its pending operations remain durable.

Recurrence and reminder edits may add optional `repeat`, `deadlineReminder`, and `alertAt` fields to a work item. Update every client before syncing these fields. The date pair and recurrence rule merge together on recurring items. Deadline reminders merge as one configuration. The queue, popup settings and dismissals remain device-local. [Recurrence decisions](DECISIONS.md#recurrence-and-reminders)

## Shared token authentication

Tasktria authenticates to the GitHub REST API over HTTPS with a bearer token. In your GitHub account settings, create a **fine-grained personal access token** with the repository selected under **Only select repositories**. Give it **Contents: Read and write** for synchronization. GitHub handles repository access and token revocation. [GitHub token setup](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) · [GitHub reference permissions](https://docs.github.com/en/rest/git/refs#update-a-reference)

The shared TypeScript GitHub adapter takes a `GitHubTokenProvider` and handles authentication, repository validation and transport for all clients. The same token can work across the three clients. Separate tokens make it possible to revoke access for one client independently. Token values stay on the device that uses them. Task snapshots, receipts, backups and build artifacts exclude credentials.

| Client | Token source |
| --- | --- |
| Linux CLI | `TASKTRIA_GITHUB_TOKEN` in the local process environment. Implemented |
| Android | The Android preview supplies the same token in GitHub settings, with opt-in encrypted storage backed by Android Keystore. Device verification is pending. [Android preview](ANDROID.md). [Android Keystore](https://developer.android.com/privacy-and-security/keystore) |
| Web | Open **GitHub settings** and enter the repository, branch and token. The token stays in memory for the current page. The application bundle, IndexedDB and browser storage exclude the token. The public GitHub endpoint permitted the required CORS preflight. Private authenticated Web requests still need a live check |

## Connect the CLI

Use a fresh local data directory for the first test. Connection validates the private repository, branch and snapshot, then stores the repository ID and initial snapshot in the local database. The existing standalone database remains usable at its original path. Tasktria looks up the repository ID directly using the token. Pass an explicit `--repo-id` if you already know the numeric ID.

```bash
repo=LeonardoHorstmann/Tasktria-InternalMem
read -r -s -p 'GitHub token: ' TASKTRIA_GITHUB_TOKEN
printf '\n'
export TASKTRIA_GITHUB_TOKEN
export TASKTRIA_DATA_DIR="$HOME/.local/share/tasktria-sync-test"
./bin/tasktria sync connect "$repo" --branch tasktria-data
./bin/tasktria sync run
./bin/tasktria sync status
```

A successful connection adopts the initial snapshot. Subsequent edits commit locally and attempt to sync. Ordinary reads also attempt reconciliation so they can retrieve remote changes and retry queued edits. `--offline` skips network use for one command. `tasktria sync watch` runs foreground polling and retries. `sync status` reads the local queue and connection settings. Set up a separate fresh data directory on another device and use a synthetic task for the first round trip.

## Connect the Web workspace

Open the local Web workspace on [localhost](http://127.0.0.1:4173/) after starting `pnpm web`. In **GitHub settings**, enter `LeonardoHorstmann/Tasktria-InternalMem`, keep the `tasktria-data` branch, and enter the same scoped token you used for the CLI or another token scoped to the same repository. Click **Connect**. The Web app uses a separate IndexedDB workspace for each repository ID and branch. **Disconnect** forgets the token and keeps the selected workspace available offline. **Open local workspace** opens the standalone workspace.

## Publication and retry

- The client configures the owner, repository name, pinned numeric repository ID and branch. It supplies a device-local token provider to the transport. The adapter checks repository privacy and identity before reading or writing snapshots. It sends credentials only to the fixed GitHub API host and rejects redirects.
- The branch points to a commit whose snapshot holds both the state and receipt IDs. The transport resolves the head once and reads that immutable commit. Each operation receipt identifies an already handled operation and survives a lost network response.
- Publication prepares a tree based on the existing tree, then creates a commit whose sole parent is the revision read by the client. A non-forcing reference update publishes the commit. If another writer advanced the head, reconciliation reads the new head before attempting another publication. This relies on append-only branch history. A reset or force push can invalidate receipt history and the fast-forward concurrency guarantee. [GitHub tree API](https://docs.github.com/en/rest/git/trees#create-a-tree) · [GitHub commit API](https://docs.github.com/en/rest/git/commits#create-a-commit) · [GitHub reference update API](https://docs.github.com/en/rest/git/refs#update-a-reference)
- Missing initialization, unsupported formats, receipt collisions and invalid graphs surface errors. The provisional snapshot and receipt envelope has a 1 MiB size limit. Receipt retention, target migration and live browser authentication remain open.

The local workspace retains the last accepted commit across restarts. When the head changes, the GitHub adapter verifies that the accepted commit is its ancestor and that its receipts still exist. A failed check defers synchronization and preserves pending edits. The first connection establishes the baseline. Keep the branch append-only, including between the final head check and publication.

Provider retry deadlines are stored locally. Ordinary edits, manual retry and restarting the client honor the same deadline. For a recognized rate limit without a usable provider deadline the client waits one minute. CLI users can inspect the accepted revision and active deadline with `tasktria sync status`. [GitHub rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)

A work-item removal includes its reviewed comments. If a second device adds or changes a comment or attaches a new child before publication, the removal is blocked. Category removal is also blocked if another client has assigned work to it. Keep the remote record to review the new dependencies before trying again. See [removal decisions](DECISIONS.md#removing-work-and-categories) for compatibility with older clients.

## Conflict review

A conflict records the operation, base entity, incoming entity, previews and remote revision in the local database. The preview keeps independently mergeable changes. If retaining the local edit would make the graph invalid, that outcome is unavailable. For such a graph conflict, retaining incoming can discard the entire conflicting operation. Read the previews before selecting an outcome.

```sh
tasktria sync conflicts
tasktria sync resolve "$review_id" --keep local
```

Use `--keep remote` to stage the other preview. Staging persists the choice for the next connected synchronization attempt. A changed remote revision generates a new review. The local snapshot and queue are updated after remote acknowledgment. Several conflicting operations can require separate reviews before the batch can publish. The Web app shows the same durable reviews under **Review conflicts**, with the competing values shown side by side. It also accepts an offline choice and applies it when synchronization resumes. CLI and browser tests use a synthetic remote.

## Live acceptance check

Use a disposable category and task in the connected workspace on each device. Record the client versions and outcomes without including tokens or private task titles.

1. Create the category and task on Linux. Confirm that Web and Android receive the same task and category.
2. Take Web offline and edit the task. Change a different field on Android. Reconnect Web and confirm that all three clients show both changes after synchronization.
3. Repeat with competing edits to the same field. Review the conflict, choose an outcome, and confirm that all three clients converge on that value.
4. Restart the clients. Verify that the queue is empty, no duplicate task appears, and the accepted revision on Linux matches the data branch head after edits settle.

Record the results in the progress tracker before starting backup work.
