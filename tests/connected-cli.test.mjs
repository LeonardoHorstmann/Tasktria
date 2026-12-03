// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import test from 'node:test';
import { emptyState } from '../packages/core/dist/index.js';

const node = process.execPath;
const cli = new globalThis.URL('../bin/tasktria', import.meta.url).pathname;
const mock = new globalThis.URL('./mock-github.mjs', import.meta.url).href;
const exec = promisify(execFile);

function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'tasktria-connected-cli-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  const remote = join(folder, 'remote.json');
  const read = () => JSON.parse(readFileSync(remote, 'utf8'));
  const write = state => writeFileSync(remote, JSON.stringify(state));
  write({ head: 'a'.repeat(40), state: emptyState(), receipts: [] });
  function args(dir, values) { return ['--import', mock, cli, '--data-dir', join(folder, dir), ...values]; }
  function env(auth) {
    return { ...process.env, TASKTRIA_TEST_PROVIDER: remote, TASKTRIA_GITHUB_TOKEN: auth ? 'synthetic-token' : '' };
  }
  async function run(dir, values, auth = true) {
    const { stdout, stderr } = await exec(node, args(dir, values), { env: env(auth), timeout: 8000 });
    return { data: JSON.parse(stdout), stderr };
  }
  const connect = (dir, id) => run(dir, ['sync', 'connect', 'example/tasktria-data', ...(id ? ['--repo-id', id] : [])]);
  const status = async dir => (await run(dir, ['sync', 'status'])).data;
  return { args, env, run, connect, status, read, write };
}

test('binding pulls an existing remote and ordinary CLI edits synchronize across devices', async t => {
  const mock = fixture(t);
  const connection = (await mock.connect('a')).data;
  assert.equal(connection.status, 'connected');
  assert.equal(connection.target.repositoryId, 42);
  assert.deepEqual((await mock.status('a')).target, connection.target);
  assert.deepEqual(mock.read().receipts, []);
  const { data: item } = await mock.run('a', ['add', 'Connected example']);
  assert.equal(mock.read().state.items[0].title, 'Connected example');
  assert.equal(mock.read().receipts.length, 1);
  assert.equal((await mock.status('a')).pending, 0);
  await mock.connect('b', '42');
  assert.deepEqual((await mock.run('b', ['--offline', 'show', item.id])).data.title, item.title);
  await mock.run('a', ['edit', item.id, '--execution', 'ongoing']);
  assert.equal((await mock.run('b', ['show', item.id])).data.execution, 'ongoing');

  const binding = (await mock.status('b')).target;
  await assert.rejects(mock.connect('b'), /already has a sync target/);
  assert.deepEqual((await mock.status('b')).target, binding);
});

test('sync setup refuses pre-existing work and mismatched repository identity', async t => {
  const mock = fixture(t);
  await assert.rejects(mock.connect('wrong', '99'), /configured identity/);
  assert.deepEqual(await mock.status('wrong'), { status: 'local-only', pending: 0 });
  const { data: item } = await mock.run('existing', ['add', 'Prior local work']);
  await assert.rejects(mock.connect('existing'), /fresh data directory/);
  assert.equal((await mock.run('existing', ['show', item.id])).data.title, item.title);
  assert.deepEqual(await mock.status('existing'), { status: 'local-only', pending: 1 });
  assert.deepEqual(mock.read().state, emptyState());
});

test('network failure, missing credentials and offline mode preserve edits until an ordinary read can synchronize', async t => {
  const mock = fixture(t);
  await mock.connect('a');
  mock.write({ ...mock.read(), unavailable: true });
  const offline = await mock.run('a', ['--offline', 'add', 'Explicit offline']);
  assert.doesNotMatch(offline.stderr, /sync deferred/);
  const failed = await mock.run('a', ['add', 'Network unavailable']);
  assert.match(failed.stderr, /Simulated connection failure/);
  const missing = await mock.run('a', ['add', 'No token'], false);
  assert.match(missing.stderr, /Set TASKTRIA_GITHUB_TOKEN/);
  assert.equal((await mock.status('a')).pending, 3);
  assert.deepEqual(mock.read().state, emptyState());
  mock.write({ ...mock.read(), unavailable: false });
  assert.equal((await mock.run('a', ['all'])).data.length, 3);
  assert.equal((await mock.status('a')).pending, 0);
  assert.equal(mock.read().receipts.length, 3);
});

test('rate-limited CLI invocations keep editing and preserve the retry window across processes', async t => {
  const mock = fixture(t);
  await mock.connect('a');
  mock.write({ ...mock.read(), rateLimit: true });
  const first = await mock.run('a', ['add', 'During the rate limit']);
  assert.match(first.stderr, /asked Tasktria to wait/);
  const status = await mock.status('a');
  assert.equal(status.pending, 1);
  assert.ok(Date.parse(status.retryAt) > Date.now());
  assert.equal(status.revision, mock.read().head);
  mock.write({ ...mock.read(), rateLimit: false, unavailable: true });
  const next = await mock.run('a', ['add', 'Still queued']);
  assert.match(next.stderr, /asked Tasktria to wait/);
  assert.equal((await mock.status('a')).pending, 2);
  assert.deepEqual(mock.read().receipts, []);
});

test('sync watcher publishes queued work and exits cleanly on SIGTERM', { timeout: 10000 }, async t => {
  const mock = fixture(t);
  await mock.connect('watch');
  await mock.run('watch', ['--offline', 'add', 'Ready to publish']);
  const child = spawn(node, mock.args('watch', ['sync', 'watch']), { env: mock.env(true), stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  t.after(() => { child.kill('SIGKILL'); });
  const lines = createInterface({ input: child.stdout });
  const [line] = await globalThis.Promise.race([
    once(lines, 'line'),
    closed.then(([code]) => { throw new Error('Watcher stopped early with status ' + code); }),
  ]);
  assert.deepEqual(JSON.parse(line), { kind: 'current' });
  child.kill('SIGTERM');
  assert.deepEqual(await closed, [0, null]);
  assert.equal(mock.read().state.items[0].title, 'Ready to publish');
  assert.equal((await mock.status('watch')).pending, 0);
});
