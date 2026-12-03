// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import test from 'node:test';
import { URL } from 'node:url';
import { discoverGitHubTarget, GitHubTransport } from '../packages/github/dist/index.js';
import { emptyState, synchronizeOnce } from '../packages/core/dist/index.js';
import { SqliteStore } from '../packages/local-node/dist/index.js';
import { id, item } from './fixtures.mjs';

const { Response } = globalThis;
const base = 'a'.repeat(40);
const next = 'b'.repeat(40);
const tree = 'c'.repeat(40);
const ref = 'refs/heads/tasktria-data';
const target = { owner: 'example', repository: 'tasktria-data', repositoryId: 123, branch: 'tasktria-data' };

function provider(options = {}) {
  const history = [];
  const snapshots = new Map([[base, { format: 'tasktria-sync-v1', state: emptyState(), receipts: [id(2)] }]]);
  let head = base;
  let pending;
  const transport = new GitHubTransport(target, () => 'synthetic-token', async (url, request) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://api.github.com');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, 'Bearer synthetic-token');
    assert.equal(request.cache, 'no-store');
    const path = parsed.pathname.replace(/^\/repos\/example\/tasktria-data/, '');
    const method = request.method;
    const body = request.body ? JSON.parse(request.body) : undefined;
    history.push({ method, path, query: parsed.search, body });
    if (options.limitStatus) return Response.json({ message: options.limitMessage ?? 'Slow down' }, {
      status: options.limitStatus, headers: options.limitHeaders,
    });
    if (method === 'GET' && path === '') {
      return Response.json({ id: options.repositoryId ?? 123, full_name: 'example/tasktria-data', private: !options.public });
    }
    if (method === 'GET' && path === '/git/ref/heads/tasktria-data') {
      return Response.json({ ref: options.unexpectedBranch ?? ref, object: { sha: options.head ?? head, type: 'commit' } });
    }
    if (method === 'GET' && path === '/contents/tasktria-state.json') {
      assert.equal(request.headers.Accept, 'application/vnd.github.raw+json');
      if (options.missing) return new Response(null, { status: 404 });
      if (options.malformed) return new Response(options.malformed);
      const revision = parsed.searchParams.get('ref');
      assert.ok(snapshots.has(revision), 'Read must pin a commit');
      const snapshot = snapshots.get(revision);
      return Response.json(options.missingReceipts && revision === next ? { ...snapshot, receipts: [] } : snapshot);
    }
    if (method === 'GET' && path.startsWith('/compare/')) {
      const [before] = path.slice('/compare/'.length).split('...');
      assert.equal(parsed.search, '?per_page=1&page=2');
      return Response.json({ status: options.historyStatus ?? 'ahead', behind_by: 0, merge_base_commit: { sha: before } });
    }
    if (method === 'GET' && path === '/git/commits/' + base) {
      return Response.json({ sha: base, tree: { sha: tree } });
    }
    if (method === 'POST' && path === '/git/trees') {
      assert.equal(body.base_tree, tree);
      assert.deepEqual(body.tree.map(({ path, mode, type }) => ({ path, mode, type })),
        [{ path: 'tasktria-state.json', mode: '100644', type: 'blob' }]);
      pending = JSON.parse(body.tree[0].content);
      return Response.json({ sha: tree }, { status: 201 });
    }
    if (method === 'POST' && path === '/git/commits') {
      assert.deepEqual(body.parents, [base]);
      assert.equal(body.tree, tree);
      return Response.json({ sha: next }, { status: 201 });
    }
    if (method === 'PATCH' && path === '/git/refs/heads/tasktria-data') {
      assert.deepEqual(body, { sha: next, force: false });
      if (options.patchStatus) {
        if (options.race) head = 'f'.repeat(40);
        return new Response(null, { status: options.patchStatus });
      }
      snapshots.set(next, pending);
      head = next;
      if (options.loseResponse) throw new Error('Connection lost after update');
      return Response.json({ ref, object: { type: 'commit', sha: options.wrongSha ? base : next } });
    }
    throw new Error('Unexpected mock GitHub request: ' + method + ' ' + path);
  });
  return { transport, history };
}

test('GitHub publication preserves prior receipts and writes one fast-forward commit', async () => {
  const { transport, history } = provider();
  const snapshot = await transport.pull();
  assert.deepEqual(snapshot, { revision: base, state: emptyState(), receipts: [id(2)] });
  const state = { ...emptyState(), items: [item(1)] };
  assert.deepEqual(await transport.push(base, state, [id(3)]), { revision: next });
  assert.deepEqual(await transport.pull(), { revision: next, state, receipts: [id(2), id(3)] });
  assert.equal(history.filter(request => request.method === 'PATCH').length, 1);
});

test('GitHub rate limits respect retry headers, quota reset and headerless secondary limits', async t => {
  const now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  for (const [options, wait] of [
    [{ limitStatus: 429, limitHeaders: { 'Retry-After': '90' } }, 90_000],
    [{ limitStatus: 403, limitHeaders: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(now / 1000 + 180) } }, 180_000],
    [{ limitStatus: 403, limitMessage: 'You exceeded a secondary rate limit.' }, 60_000],
  ]) {
    await assert.rejects(provider(options).transport.pull(), error =>
      error.reason === 'rate-limit' && error.retryAt === now + wait);
  }
  await assert.rejects(provider({ limitStatus: 403 }).transport.pull(), error => error.reason === 'access' && !error.retryAt);
});

test('GitHub defers reconciliation after a rewind or missing receipts without replacing local work', async t => {
  for (const rewritten of [true, false]) {
    const options = { loseResponse: !rewritten };
    const { transport, history } = provider(options);
    const local = new SqliteStore(':memory:');
    t.after(() => local.close());
    assert.equal((await synchronizeOnce(local, transport)).kind, 'current');
    const edit = await local.commit(() => ({ entity: 'item', value: item(1) }));
    if (rewritten) {
      assert.equal((await synchronizeOnce(local, transport)).kind, 'current');
      assert.equal((await local.checkpoint()).progress.revision, next);
      options.head = base;
      options.historyStatus = 'behind';
    } else {
      await assert.rejects(synchronizeOnce(local, transport), /Connection lost/);
      options.missingReceipts = true;
    }

    const result = await synchronizeOnce(local, transport);
    assert.equal(result.kind, 'deferred');
    assert.equal(result.reason, 'history');
    assert.deepEqual((await local.read()).items, [item(1)]);
    assert.deepEqual(await local.pending(), rewritten ? [] : [edit]);
    assert.equal(history.filter(request => request.method === 'PATCH').length, 1);
  }
});

test('GitHub refuses a public or substituted repository before accessing its branch or sending payloads', async () => {
  for (const options of [{ public: true }, { repositoryId: 999 }]) {
    const { transport, history } = provider(options);
    await assert.rejects(transport.pull(), /private.*identity/);
    await assert.rejects(transport.push(base, emptyState(), [id(3)]), /private.*identity/);
    assert.deepEqual(history.map(request => request.method + request.path), ['GET', 'GET']);
  }
});

test('missing, malformed, oversized or wrongly addressed snapshots do not permit writes', async () => {
  for (const options of [
    { missing: true }, { malformed: '{"format":"unknown"}' },
    { malformed: 'z'.repeat(1024 * 1024 + 1) }, { unexpectedBranch: 'refs/heads/main' },
  ]) {
    const { transport, history } = provider(options);
    await assert.rejects(transport.pull());
    await assert.rejects(transport.push(base, emptyState(), [id(3)]));
    assert.ok(history.every(request => request.method === 'GET'));
  }
});

test('GitHub concurrency failures only trigger a retry if the head has advanced', async () => {
  for (const patchStatus of [409, 422]) {
    const raced = provider({ patchStatus, race: true });
    assert.equal(await raced.transport.push(base, emptyState(), [id(3)]), 'retry');
    const denied = provider({ patchStatus });
    await assert.rejects(denied.transport.push(base, emptyState(), [id(3)]), new RegExp('HTTP ' + patchStatus));
  }
  const stale = provider();
  assert.equal(await stale.transport.push(next, emptyState(), [id(3)]), 'retry');
  assert.ok(stale.history.every(request => request.method === 'GET'));
});

test('GitHub lost responses and mismatched acknowledgments keep the outbox until receipts are pulled', async t => {
  for (const [options, error] of [[{ loseResponse: true }, /Connection lost/], [{ wrongSha: true }, /acknowledge/]]) {
    const { transport, history } = provider(options);
    const local = new SqliteStore(':memory:');
    t.after(() => local.close());
    const operation = await local.commit(() => ({ entity: 'item', value: item(1) }));
    await assert.rejects(synchronizeOnce(local, transport), error);
    assert.deepEqual(await local.pending(), [operation]);
    assert.equal((await synchronizeOnce(local, transport)).kind, 'current');
    assert.deepEqual(await local.pending(), []);
    const { receipts } = await transport.pull();
    assert.deepEqual(receipts, [id(2), operation.id]);
    assert.equal(history.filter(request => request.method === 'PATCH').length, 1);
  }
});

test('GitHub rejects path injection, invalid commit IDs, and duplicate receipts', async () => {
  for (const changes of [{ owner: '..' }, { repository: '..' }, { branch: 'refs/../main' }, { branch: 'test.lock' }]) {
    assert.throws(() => new GitHubTransport({ ...target, ...changes }, () => 'synthetic-token'), /Invalid GitHub/);
  }
  const { transport, history } = provider();
  await assert.rejects(transport.push('../', emptyState(), [id(3)]));
  assert.deepEqual(history, []);
  await assert.rejects(transport.push(base, emptyState(), [id(2)]), /Duplicate receipt/);
  assert.ok(history.every(request => request.method === 'GET'));
});

test('repository discovery pins only private metadata matching the requested name', async () => {
  const address = { owner: target.owner, repository: target.repository, branch: target.branch };
  const seen = [];
  const lookup = (fullName, isPrivate) => async (url, request) => {
    seen.push({ url, method: request.method });
    assert.equal(request.headers.Authorization, 'Bearer synthetic-token');
    return Response.json({ id: target.repositoryId, full_name: fullName, private: isPrivate });
  };
  const token = () => 'synthetic-token';
  assert.deepEqual(await discoverGitHubTarget(address, token, lookup('Example/Tasktria-Data', true)), target);
  await assert.rejects(discoverGitHubTarget(address, token, lookup('example/other', true)), /configured identity/);
  await assert.rejects(discoverGitHubTarget(address, token, lookup('example/tasktria-data', false)), /private/);
  await assert.rejects(discoverGitHubTarget({ ...address, owner: '..' }, token, lookup('example/tasktria-data', true)));
  assert.deepEqual(seen, Array.from({ length: 3 }, () => ({
    url: 'https://api.github.com/repos/example/tasktria-data', method: 'GET',
  })));
});
