// SPDX-License-Identifier: GPL-3.0-only
// Test-only transport. The temporary repository contains synthetic snapshots and receipts.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { emptyState, resolveConflict, synchronizeOnce } from '../packages/core/dist/index.js';
import { SqliteStore } from '../packages/local-node/dist/index.js';
import { item } from './fixtures.mjs';

function bareRepository(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tasktria-git-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const ref = 'refs/heads/main';
  const env = {
    PATH: process.env.PATH, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Synthetic device', GIT_AUTHOR_EMAIL: 'device@example.invalid',
    GIT_COMMITTER_NAME: 'Synthetic device', GIT_COMMITTER_EMAIL: 'device@example.invalid',
  };
  function git(args, input) {
    const run = spawnSync('git', args, { cwd: directory, env, encoding: 'utf8', input });
    if (run.error) throw run.error;
    if (run.status !== 0) throw new Error(run.stderr);
    return run.stdout.trim();
  }
  function commit(state, receipts, parent) {
    const blob = git(['hash-object', '-w', '--stdin'], JSON.stringify({ state, receipts }));
    const tree = git(['mktree'], '100644 blob ' + blob + '\tfixture.json\n');
    return git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', 'Synthetic synchronization batch']);
  }
  git(['init', '--bare', '--initial-branch=main', '--template=', '.']);
  git(['update-ref', ref, commit(emptyState(), []), '']);
  const read = revision => JSON.parse(git(['show', revision + ':fixture.json']));
  const head = () => git(['rev-parse', ref]);
  return {
    async pull() {
      const revision = head();
      return { revision, ...read(revision) };
    },
    async push(expected, state, ids) {
      const next = commit(state, [...read(expected).receipts, ...ids], expected);
      try {
        git(['update-ref', ref, next, expected]);
      } catch (error) {
        if (head() !== expected) return 'retry';
        throw error;
      }
      return 'accepted';
    },
    read,
  };
}

test('local Git rejects stale publication and retains conflict history and operation receipts', async t => {
  const repository = bareRepository(t);
  const a = new SqliteStore(':memory:'), b = new SqliteStore(':memory:');
  t.after(() => { a.close(); b.close(); });
  await a.commit(() => ({ entity: 'item', value: item(1) }));
  await synchronizeOnce(a, repository);
  await synchronizeOnce(b, repository);
  const edit = (store, title) => store.commit(state => ({ entity: 'item', value: { ...state.items[0], title } }));
  const first = await edit(a, 'A');
  const second = await edit(b, 'B');
  const stale = await synchronizeOnce(b, {
    pull: repository.pull,
    async push(...args) {
      assert.equal((await synchronizeOnce(a, repository)).kind, 'current');
      return repository.push(...args);
    },
  });
  assert.equal(stale.kind, 'retry');
  const winner = await repository.pull();
  assert.equal(winner.state.items[0].title, 'A');
  assert.equal(winner.receipts.at(-1), first.id);
  assert.deepEqual(await b.pending(), [second]);

  assert.equal((await synchronizeOnce(b, repository)).kind, 'conflict');
  const [review] = (await b.checkpoint()).reviews;
  assert.equal(review.revision, winner.revision);
  await resolveConflict(b, review.id, 'local');
  assert.equal((await synchronizeOnce(b, repository)).kind, 'current');
  const resolved = await repository.pull();
  assert.notEqual(resolved.revision, winner.revision);
  assert.equal(resolved.state.items[0].title, 'B');
  assert.deepEqual(resolved.receipts, [...winner.receipts, second.id]);
  assert.equal(repository.read(winner.revision).state.items[0].title, 'A');
  assert.equal((await synchronizeOnce(a, repository)).kind, 'current');
  assert.deepEqual(await a.read(), await b.read());
});
