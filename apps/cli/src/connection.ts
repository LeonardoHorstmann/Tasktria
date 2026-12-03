// SPDX-License-Identifier: GPL-3.0-only
import type { Command } from 'commander';
import { rateLimitIssue, SyncIssue, SyncSession, synchronizeOnce, type SyncResult } from '@tasktria/core';
import { discoverGitHubTarget, GitHubTransport, gitHubTargetSchema, type GitHubTarget } from '@tasktria/github';
import type { SqliteStore } from '@tasktria/local-node';

type Options = { offline?: boolean };
type WithStore = <T>(action: (store: SqliteStore) => Promise<T>) => Promise<T>;

export function targetOf(store: SqliteStore): GitHubTarget | undefined {
  const stored = store.syncTarget();
  return stored === undefined ? undefined : gitHubTargetSchema.parse(JSON.parse(stored));
}

function tokenFromEnvironment() {
  const token = process.env.TASKTRIA_GITHUB_TOKEN;
  if (!token) throw new SyncIssue('access', 'Set TASKTRIA_GITHUB_TOKEN to connect to GitHub.');
  return token;
}

function transportFor(target: GitHubTarget) {
  return new GitHubTransport(target, tokenFromEnvironment);
}

function deferred(error: unknown) {
  const message = error instanceof Error ? error.message : 'Synchronization unavailable';
  process.stderr.write('Tasktria sync deferred. ' + JSON.stringify(message) + '\n');
}

function report(result: SyncResult) {
  if (result.kind === 'conflict') process.stderr.write('Tasktria sync needs review. Run tasktria sync conflicts.\n');
  if (result.kind === 'retry') process.stderr.write('Tasktria sync will retry after a concurrent update.\n');
  if (result.kind === 'deferred') {
    const until = result.retryAt === undefined ? '' : ' Retry after ' + new Date(result.retryAt).toISOString() + '.';
    deferred(new Error(result.message + until));
  }
}

/** Keep a failed sync attempt independent from the result of the local command. */
export async function trySync(store: SqliteStore, offline: boolean) {
  if (offline) return;
  try {
    const target = targetOf(store);
    if (target) report(await synchronizeOnce(store, transportFor(target)));
  } catch (error) {
    deferred(error);
  }
}

export function addConnectionCommands(program: Command, sync: Command, withStore: WithStore, emit: (value: unknown) => void) {
  function requireOnline() {
    if (program.opts<Options>().offline) throw new Error('This sync command requires an online invocation');
  }

  function connected(store: SqliteStore) {
    const target = targetOf(store);
    if (!target) throw new Error('Connect a private data repository with tasktria sync connect');
    return transportFor(target);
  }

  sync.command('connect <owner/repository>')
    .description('Bind a fresh local data directory to an initialized private data repository')
    .option('--repo-id <id>', 'expected numeric GitHub repository ID, looked up if omitted')
    .option('--branch <branch>', 'data branch', 'tasktria-data')
    .action(async (name: string, options: { repoId?: string; branch: string }) => {
      requireOnline();
      const [owner, repository, ...extra] = name.split('/');
      if (!owner || !repository || extra.length) throw new Error('Expected OWNER/REPOSITORY');
      if (options.repoId !== undefined && !/^\d+$/.test(options.repoId)) throw new Error('Expected a numeric repository ID');
      const address = { owner: owner.toLowerCase(), repository: repository.toLowerCase(), branch: options.branch };
      const target = await withStore(async store => {
        if (store.syncTarget() !== undefined) throw new Error('This data directory already has a sync target');
        const { retryAt } = (await store.checkpoint()).progress;
        if (retryAt !== undefined && retryAt > Date.now()) throw rateLimitIssue(retryAt);
        try {
          const target = options.repoId === undefined
            ? await discoverGitHubTarget(address, tokenFromEnvironment)
            : gitHubTargetSchema.parse({ ...address, repositoryId: Number(options.repoId) });
          const remote = await transportFor(target).pull();
          store.bindSyncTarget(JSON.stringify(target), remote.state, remote.revision);
          return target;
        } catch (error) {
          if (error instanceof SyncIssue && error.retryAt !== undefined) await store.deferUntil(error.retryAt);
          throw error;
        }
      });
      emit({ status: 'connected', target });
    });

  sync.command('run').description('Synchronize once and report the outcome').action(async () => {
    requireOnline();
    const result = await withStore(store => synchronizeOnce(store, connected(store)));
    emit(result);
    if (result.kind !== 'current') process.exitCode = 1;
  });

  sync.command('watch').description('Poll and retry synchronization until interrupted').action(async () => {
    requireOnline();
    await withStore(async store => {
      const transport = connected(store);
      const session = new SyncSession(store, transport, (delay, work) => {
        const timer = setTimeout(() => { void work(); }, delay);
        return () => clearTimeout(timer);
      }, result => {
        if (result.kind === 'offline') deferred(result.error);
        else process.stdout.write(JSON.stringify(result) + '\n');
      }, { pollConflicts: true });
      let stop!: () => void;
      const stopped = new Promise<void>(resolve => { stop = resolve; });
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      try {
        await stopped;
      } finally {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
        await session.close();
      }
    });
  });
}
