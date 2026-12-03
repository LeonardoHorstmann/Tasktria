import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import test from 'node:test';
import { dataFile, SqliteStore } from '../packages/local-node/dist/index.js';
import { emptyState, synchronizeOnce } from '../packages/core/dist/index.js';
import { item } from './fixtures.mjs';

const run = promisify(execFile);
const root = resolve(import.meta.dirname, '..');
function temporary(t) {
  const path = mkdtempSync(join(tmpdir(), 'tasktria-test-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function cli(directory, ...args) {
  return run(join(root, 'bin/tasktria'), ['--data-dir', directory, ...args], { cwd: tmpdir() })
    .then(({ stdout }) => JSON.parse(stdout));
}

test('snapshot and ordered queue survive restart, selective acknowledgment and retry', async t => {
  const file = dataFile(root, temporary(t));
  assert.equal(statSync(file).mode & 0o077, 0);
  const first = new SqliteStore(file);
  const create = await first.commit(() => ({ entity: 'item', value: item(1) }));
  first.close();
  const second = new SqliteStore(file);
  t.after(() => second.close());
  const edit = await second.commit(state => ({ entity: 'item', value: { ...state.items[0], title: 'Edited' } }));
  assert.deepEqual(await second.pending(), [create, edit]);
  await second.acknowledge([create.id]);
  await second.acknowledge([create.id]);
  assert.deepEqual(await second.pending(), [edit]);
  assert.equal((await second.read()).items[0].title, 'Edited');
});

test('failure between snapshot and queue insertion rolls back the entire edit', async t => {
  const file = dataFile(root, temporary(t));
  const store = new SqliteStore(file);
  t.after(() => store.close());
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT, 'injected failure'); END");
  await assert.rejects(store.commit(() => ({ entity: 'item', value: item(1) })), /injected failure/);
  assert.deepEqual(await store.read(), emptyState());
  assert.deepEqual(await store.pending(), []);
});

test('malformed or future snapshots fail closed and preserve pending operations', async t => {
  const file = dataFile(root, temporary(t));
  const store = new SqliteStore(file);
  t.after(() => store.close());
  const saved = await store.commit(() => ({ entity: 'item', value: item(1) }));
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  for (const corrupt of ['{', JSON.stringify({ ...emptyState(), version: 2 })]) {
    db.prepare('UPDATE snapshot SET payload = ?').run(corrupt);
    await assert.rejects(store.commit(() => ({ entity: 'item', value: item(2) })));
    assert.deepEqual(await store.pending(), [saved]);
    assert.equal(db.prepare('SELECT payload FROM snapshot').get().payload, corrupt);
  }
});

test('deny source-tree data paths, linked ancestors and linked database files', t => {
  const directory = temporary(t);
  assert.throws(() => dataFile(root, root), /source tree/);
  symlinkSync(root, join(directory, 'linked'));
  assert.throws(() => dataFile(root, join(directory, 'linked', 'nested')), /source tree/);
  symlinkSync(join(root, 'README.md'), join(directory, 'tasktria.sqlite'));
  assert.throws(() => dataFile(root, directory), /regular SQLite file/);
});

test('CLI uses a project, child, category, custom field, comment and filtered view across processes', async t => {
  const directory = temporary(t);
  const category = await cli(directory, 'category', 'add', 'Sample');
  const project = await cli(directory, 'add', 'Example', '--kind', 'project', '--category', category.id);
  const child = await cli(directory, 'add', 'Review', '--category', 'Sample', '--parent', project.id,
    '--deadline', '2028-02-29', '--estimated-hours', '0');
  const field = await cli(directory, 'field', 'add', 'Reviewed', '--type', 'boolean');
  await cli(directory, 'field', 'set', child.id, 'Reviewed', 'false');
  await cli(directory, 'comment', child.id, 'First note');
  await cli(directory, 'edit', child.id, '--execution', 'ongoing', '--importance', 'high');
  assert.deepEqual((await cli(directory, 'ongoing', '--category', 'Sample', '--where',
    'custom.' + field.id + ' = false AND estimatedHours <= 1')).map(row => row.id), [child.id]);
  const shown = await cli(directory, 'show', child.id);
  assert.equal(shown.comments[0].body, 'First note');
  assert.equal(shown.parentId, project.id);
  const cleared = await cli(directory, 'edit', child.id, '--deadline', '-', '--estimated-hours', '-', '--category', '-', '--parent', '-');
  for (const key of ['deadline', 'estimatedHours', 'categoryId', 'parentId']) assert.equal(key in cleared, false);
  await cli(directory, 'field', 'detach', child.id, field.id);
  assert.deepEqual((await cli(directory, 'show', child.id)).customFields, {});
  await assert.rejects(cli(directory, 'field', 'set', child.id, field.id, 'invalid'), /boolean/);
  await assert.rejects(cli(directory, 'edit', child.id, '--deadline', 'never'));
  assert.deepEqual(await cli(directory, 'sync', 'status'), { status: 'local-only', pending: 9 });
});

test('concurrent CLI processes preserve independent edits to the same entity', async t => {
  const directory = temporary(t);
  const added = await cli(directory, 'add', 'Concurrent example');
  await Promise.all([
    cli(directory, 'edit', added.id, '--title', 'Renamed'),
    cli(directory, 'edit', added.id, '--description', 'Annotated'),
    cli(directory, 'edit', added.id, '--execution', 'blocked'),
    cli(directory, 'edit', added.id, '--importance', 'high'),
  ]);
  const shown = await cli(directory, 'show', added.id);
  assert.equal(shown.title, 'Renamed');
  assert.equal(shown.description, 'Annotated');
  assert.equal(shown.execution, 'blocked');
  assert.equal(shown.importance, 'high');
  assert.equal((await cli(directory, 'sync', 'status')).pending, 5);
});

test('CLI edits schedules and reopens a saved filtered Gantt without adding sync operations', async t => {
  const directory = temporary(t);
  const project = await cli(directory, 'add', 'Research', '--kind', 'project');
  const blocker = await cli(directory, 'add', 'Approval', '--kind', 'project', '--deadline', '2027-01-01');
  const task = await cli(directory, 'add', 'Review', '--parent', project.id, '--depends-on', blocker.id,
    '--start-date', '2028-02-29', '--deadline', '2028-03-03');
  assert.deepEqual((await cli(directory, 'show', project.id)).schedule,
    { startDate: '2028-02-29', deadline: '2028-03-03', unfinishedDependencyIds: [] });
  assert.deepEqual((await cli(directory, 'all', '--where', 'dependencyBlocked = true')).map(row => row.id), [task.id]);
  const saved = await cli(directory, 'view', 'save', 'Reviews', '--gantt', '--where', 'startDate >= 2028-02-29',
    '--sort', 'kind', '--group', 'parentId');
  assert.equal(saved.preset.layout, 'gantt');
  await assert.rejects(cli(directory, 'view', 'save', 'reviews'), /already exists/i);
  assert.deepEqual(await cli(directory, 'view', 'list'), [saved]);
  const plot = await cli(directory, 'view', 'run', 'REVIEWS', '--json');
  assert.deepEqual(plot.rows.map(row => row.item.id), [task.id, project.id]);
  assert.deepEqual(plot.groups.map(group => group.label), ['Research', 'No parent project']);
  assert.equal(plot.range.startDate, '2028-02-29');
  const { stdout } = await run(join(root, 'bin/tasktria'),
    ['--data-dir', directory, 'gantt', '--where', 'dependencyBlocked = true'], { cwd: tmpdir() });
  assert.match(stdout, /\|=+\| Review .*waiting for Approval/);
  assert.doesNotMatch(stdout, /2027-01-01/);
  await cli(directory, 'view', 'remove', saved.id);
  assert.deepEqual(await cli(directory, 'view', 'list'), []);
  await assert.rejects(cli(directory, 'remove', blocker.id, '--confirm'), /dependents/);
  assert.equal((await cli(directory, 'sync', 'status')).pending, 3);
  await cli(directory, 'edit', task.id, '--start-date', '-', '--depends-on', '-');
  const cleared = await cli(directory, 'show', task.id);
  assert.equal(cleared.startDate, undefined);
  assert.equal(cleared.dependencyIds, undefined);
  await cli(directory, 'remove', blocker.id, '--confirm');
});

test('CLI calendar respects filters and restores a saved custom range', async t => {
  const directory = temporary(t);
  const start = await cli(directory, 'add', 'Review', '--start-date', '2028-02-29', '--deadline', '2028-03-02', '--execution', 'ongoing');
  await cli(directory, 'add', 'Draft', '--deadline', '2028-03-01');
  const { stdout } = await run(join(root, 'bin/tasktria'),
    ['--data-dir', directory, 'calendar', '--period', 'day', '--date', '2028-02-29'], { cwd: tmpdir() });
  assert.match(stdout, /Tue 2028-02-29\n {2}Review \(task · starts\)/);
  const week = await cli(directory, 'calendar', '--period', 'week', '--date', '2028-03-02', '--base', 'ongoing', '--json');
  assert.equal(week.count, 1);
  assert.equal(week.from, '2028-02-28');
  const saved = await cli(directory, 'view', 'save', 'Review schedule', '--calendar',
    '--from', '2028-02-29', '--to', '2028-03-03', '--where', 'execution = ongoing');
  const opened = await cli(directory, 'view', 'run', saved.name, '--json');
  assert.deepEqual(opened.days.flatMap(day => day.entries.map(entry => entry.item.id)), [start.id, start.id, start.id]);
  assert.equal(opened.days.length, 4);
  assert.equal((await cli(directory, 'sync', 'status')).pending, 2);
  await assert.rejects(cli(directory, 'calendar', '--from', '2028-02-29', '--to', '2028-03-02', '--page', '2', '--json'), /outside/);
});

test('CLI advances recurring work and persists notification dismissal without a sync edit', async t => {
  const directory = temporary(t);
  const item = await cli(directory, 'add', 'Inventory', '--deadline', '2028-01-31', '--repeat', 'monthly',
    '--remind-days', '1', '--remind-time', '09:00', '--remind-zone', 'UTC', '--alert-at', '2000-01-01T12:00:00Z');
  const plan = await cli(directory, 'notifications', '--upcoming');
  assert.deepEqual(plan.map(entry => entry.kind), ['scheduled', 'deadline']);
  assert.equal(plan[1].at, '2028-01-30T09:00:00.000Z');
  await cli(directory, 'notifications', 'dismiss', plan[0].id);
  assert.deepEqual((await cli(directory, 'notifications', '--upcoming')).map(entry => entry.id), [plan[1].id]);
  assert.equal((await cli(directory, 'sync', 'status')).pending, 1);
  const next = await cli(directory, 'complete', item.id, '--expect-deadline', '2028-01-31');
  assert.equal(next.deadline, '2028-02-29');
  await assert.rejects(cli(directory, 'complete', item.id, '--expect-deadline', '2028-01-31'), /deadline changed/);
  assert.equal((await cli(directory, 'notifications', '--upcoming'))[0].at, '2028-02-28T09:00:00.000Z');
});

test('CLI help works without storage and from a different working directory', async t => {
  const directory = join(temporary(t), 'absent');
  const { stdout } = await run(join(root, 'bin/tasktria'), ['--data-dir', directory, '--help'], { cwd: tmpdir() });
  assert.match(stdout, /Tasktria/);
  assert.equal(existsSync(directory), false);
});

test('concurrent first use initializes one database and retains every creation', async t => {
  const directory = join(temporary(t), 'fresh');
  const created = await Promise.all(['Sample A', 'Sample B', 'Sample C'].map(title => cli(directory, 'add', title)));
  assert.deepEqual(new Set((await cli(directory, 'all')).map(row => row.id)), new Set(created.map(row => row.id)));
  assert.equal((await cli(directory, 'sync', 'status')).pending, 3);
});

test('CLI inspects a durable review and stages a choice across process restarts', async t => {
  const directory = temporary(t);
  const file = dataFile(root, directory);
  const first = new SqliteStore(file);
  const op = await first.commit(() => ({ entity: 'item', value: item(1) }));
  const incoming = item(1, { title: 'Existing remote item' });
  let remote = { revision: 'a', receipts: [], state: { ...emptyState(), items: [incoming] } };
  const transport = {
    async pull() { return remote; },
    async push(revision, state, receipts) {
      assert.equal(revision, remote.revision);
      remote = { revision: 'b', state, receipts };
      return 'accepted';
    },
  };
  try {
    assert.equal((await synchronizeOnce(first, transport)).kind, 'conflict');
  } finally { first.close(); }
  const [review] = await cli(directory, 'sync', 'conflicts');
  assert.equal(review.operationId, op.id);
  assert.equal(review.base, null);
  assert.deepEqual(review.outcomes.remote.value, incoming);
  await assert.rejects(cli(directory, 'sync', 'resolve', 'old-review', '--keep', 'remote'), /stale/);
  const staged = await cli(directory, 'sync', 'resolve', review.id, '--keep', 'remote');
  assert.equal(staged.staged, 'remote');
  assert.equal((await cli(directory, 'sync', 'conflicts'))[0].choice, 'remote');
  const reopened = new SqliteStore(file);
  try {
    assert.equal((await synchronizeOnce(reopened, transport)).kind, 'current');
    assert.deepEqual(await reopened.pending(), []);
  } finally { reopened.close(); }
  assert.deepEqual(await cli(directory, 'sync', 'conflicts'), []);
  assert.deepEqual(await cli(directory, 'all'), [incoming]);
});

test('CLI keeps references on rename and guards confirmed removal of work and categories', async t => {
  const directory = temporary(t);
  const category = await cli(directory, 'category', 'add', 'Example category');
  const project = await cli(directory, 'add', 'Project', '--kind', 'project', '--category', category.id);
  const task = await cli(directory, 'add', 'Child', '--parent', project.id);
  await cli(directory, 'comment', task.id, 'First note');
  const renamed = await cli(directory, 'category', 'rename', category.id, 'Renamed category');
  assert.equal(renamed.id, category.id);
  assert.equal((await cli(directory, 'all', '--category', 'Renamed category'))[0].id, project.id);
  await assert.rejects(cli(directory, 'remove', task.id), /--confirm/);
  await assert.rejects(cli(directory, 'category', 'remove', category.id, '--confirm'), /uncategorize/);
  await assert.rejects(cli(directory, 'remove', project.id, '--confirm'), /children/);
  await cli(directory, 'remove', task.id, '--confirm');
  await cli(directory, 'remove', project.id, '--confirm');
  await cli(directory, 'category', 'remove', category.id, '--confirm');
  assert.deepEqual(await cli(directory, 'all'), []);
  const store = new SqliteStore(dataFile(root, directory));
  try {
    const { comments, categories } = await store.read();
    assert.deepEqual(comments, []);
    assert.deepEqual(categories, []);
    const queue = await store.pending();
    const removal = queue.find(op => op.change.entity === 'remove-item' && op.change.value.id === task.id);
    assert.equal(removal.change.value.comments[0].body, 'First note');
  } finally { store.close(); }
});
