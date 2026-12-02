# Tasktria synchronization prototype

The shared engine exchanges a validated snapshot and stable operation receipts through the transport port. Its current GitHub adapter has been exercised with simulated GitHub responses. A separate test exercises the concurrency contract with a temporary local Git repository. The CLI uses the local queue today. Live configuration and activation are pending.

## Repository preparation for a live test

1. In GitHub, choose **New repository** and create a **private** repository named `tasktria-data` under your account. Initialize it with a README. Use a dedicated repository separate from the Tasktria source. [GitHub repository creation guide](https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-new-repository)
2. Create a branch named `tasktria-data` from the default branch. On that branch, create `tasktria-state.json` at the root with this empty seed.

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

3. Record the repository owner, name, and branch. The numeric repository ID is returned by GitHub's authenticated repository metadata endpoint. For the future live test, provide the `OWNER/tasktria-data` name and branch. Keep any access token on the test device. [GitHub repository metadata API](https://docs.github.com/en/rest/repos/repos#get-a-repository)

These steps prepare the remote prototype. They contain no task records and require no SQLite upload. Use a synthetic task and a separate local data directory for initial live testing.

## Publication and retry

- The client configures the owner, repository name, pinned numeric repository ID and branch. It supplies a device-local token provider to the transport. The adapter checks repository privacy and identity before reading or writing snapshots. It sends credentials only to the fixed GitHub API host and rejects redirects.
- The branch points to a commit whose snapshot holds both the state and receipt IDs. The transport resolves the head once and reads that immutable commit. Each operation receipt identifies an already handled operation and survives a lost network response.
- Publication prepares a tree based on the existing tree, then creates a commit whose sole parent is the revision read by the client. A non-forcing reference update publishes the commit. If another writer advanced the head, reconciliation reads the new head before attempting another publication. This relies on append-only branch history. A reset or force push can invalidate receipt history and the fast-forward concurrency guarantee. [GitHub tree API](https://docs.github.com/en/rest/git/trees#create-a-tree) · [GitHub commit API](https://docs.github.com/en/rest/git/commits#create-a-commit) · [GitHub reference update API](https://docs.github.com/en/rest/git/refs#update-a-reference)
- Missing initialization, unsupported formats, receipt collisions and invalid graphs surface errors. The provisional snapshot and receipt envelope has a 1 MiB size limit. Retention, rate limiting, credential storage, safe target reconfiguration and browser authentication remain open.

## Conflict review

A conflict records the operation, base entity, incoming entity, previews and remote revision in the local database. The preview keeps independently mergeable changes. If retaining the local edit would make the graph invalid, that outcome is unavailable. For such a graph conflict, retaining incoming can discard the entire conflicting operation. Read the previews before selecting an outcome.

```sh
tasktria sync conflicts
tasktria sync resolve "$review_id" --keep local
```

Use `--keep remote` to stage the other preview. Staging persists the choice for the next connected synchronization attempt. A changed remote revision generates a new review. The local snapshot and queue are updated after remote acknowledgment. Several conflicting operations can require separate reviews before the batch can publish. Current CLI tests seed reviews through the shared engine with a synthetic remote.
