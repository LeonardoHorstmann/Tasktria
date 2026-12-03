// Synthetic transport with atomic revision and receipt updates. All data stays in memory.
import assert from 'node:assert/strict';
import test from 'node:test';
import { completeWork, emptyState, removeItem, resolveConflict, SyncSession, synchronizeOnce } from '../packages/core/dist/index.js';
import { SqliteStore } from '../packages/local-node/dist/index.js';
import { id, item } from './fixtures.mjs';

function device(t) {
  const store = new SqliteStore(':memory:');
  t.after(() => store.close());
  return store;
}

function remote() {
  let revision = 0;
  let snapshot = emptyState();
  const receipts = new Set();
  return {
    async pull() {
      return { revision: String(revision), state: globalThis.structuredClone(snapshot), receipts: [...receipts] };
    },
    async push(base, next, ids) {
      if (String(revision) !== base) return 'retry';
      snapshot = globalThis.structuredClone(next);
      for (const id of ids) receipts.add(id);
      revision++;
      return 'accepted';
    },
  };
}

const create = (store, n) => store.commit(() => ({ entity: 'item', value: item(n) }));
const rename = (store, title) => store.commit(state => ({ entity: 'item', value: { ...state.items[0], title } }));

test('two offline completions of the same occurrence advance the shared work item once', async t => {
  const a = device(t), b = device(t), shared = remote();
  await a.commit(() => ({ entity: 'item', value: item(1, {
    deadline: '2028-01-31', startDate: '2028-01-29', alertAt: '2028-01-30T09:00:00Z',
    repeat: { frequency: 'monthly', interval: 1, anchorDay: 31 },
  }) }));
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  const complete = store => store.commit(state => ({ entity: 'item', value: completeWork(state.items[0]) }));
  const first = await complete(a);
  const second = await complete(b);
  assert.equal((await synchronizeOnce(a, shared)).kind, 'current');
  assert.equal((await synchronizeOnce(b, shared)).kind, 'current');
  const incoming = await shared.pull();
  assert.equal(incoming.state.items[0].deadline, '2028-02-29');
  assert.equal(incoming.state.items[0].repeat.lastCompletedDeadline, '2028-01-31');
  assert.equal(incoming.state.items[0].alertAt, undefined);
  assert.ok(incoming.receipts.includes(first.id) && incoming.receipts.includes(second.id));
});

const patchItem = (store, number, patch) => store.commit(state => ({
  entity: 'item', value: { ...state.items.find(row => row.id === id(number)), ...patch },
}));

test('sync preserves dependencies and start dates across independent edits and compares dependency contents', async t => {
  const a = device(t), b = device(t), shared = remote();
  for (const number of [1, 2, 3]) await create(a, number);
  await patchItem(a, 1, { dependencyIds: [id(2)] });
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  await patchItem(a, 1, { dependencyIds: [id(3), id(2)] });
  await patchItem(b, 1, { startDate: '2028-02-29' });
  await synchronizeOnce(a, shared);
  assert.deepEqual(await synchronizeOnce(b, shared), { kind: 'current' });
  const [saved] = (await shared.pull()).state.items;
  assert.deepEqual(saved.dependencyIds, [id(2), id(3)]);
  assert.equal(saved.startDate, '2028-02-29');
  await synchronizeOnce(a, shared);
  await patchItem(a, 1, { dependencyIds: [id(3)] });
  await patchItem(b, 1, { dependencyIds: [id(2)] });
  await synchronizeOnce(a, shared);
  assert.equal((await synchronizeOnce(b, shared)).kind, 'conflict');
  assert.deepEqual((await b.checkpoint()).reviews[0].outcomes.local.value.dependencyIds, [id(2)]);
});

test('sync retains pending work if two valid offline links would form a dependency cycle', async t => {
  const a = device(t), b = device(t), shared = remote();
  await create(a, 1);
  await create(a, 2);
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  await patchItem(a, 1, { dependencyIds: [id(2)] });
  const second = await patchItem(b, 2, { dependencyIds: [id(1)] });
  await synchronizeOnce(a, shared);
  const result = await synchronizeOnce(b, shared);
  assert.equal(result.kind, 'conflict');
  assert.match(result.reason, /cycle/);
  assert.equal((await b.checkpoint()).reviews[0].outcomes.local, undefined);
  assert.deepEqual(await b.pending(), [second]);
  assert.equal((await shared.pull()).state.items[1].dependencyIds, undefined);
});

test('independent offline creates merge and a second device can pull them', async t => {
  const a = device(t), b = device(t), shared = remote();
  await create(a, 1);
  await create(b, 2);
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  assert.deepEqual(await synchronizeOnce(a, shared), { kind: 'current' });
  assert.deepEqual(await a.read(), await b.read());
  assert.equal((await a.read()).items.length, 2);
  assert.deepEqual(await b.pending(), []);
});

test('divergent edits retain both versions and the losing operation', async t => {
  const a = device(t), b = device(t), shared = remote();
  await create(a, 1);
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  await rename(a, 'First edit');
  const second = await rename(b, 'Second edit');
  await synchronizeOnce(a, shared);
  const result = await synchronizeOnce(b, shared);
  assert.equal(result.kind, 'conflict');
  assert.equal(result.operationId, second.id);
  assert.equal((await shared.pull()).state.items[0].title, 'First edit');
  assert.equal((await b.read()).items[0].title, 'Second edit');
  assert.deepEqual(await b.pending(), [second]);
});

test('retry after lost response recognizes the committed operation ID', async t => {
  const a = device(t), shared = remote();
  const saved = await create(a, 1);
  const unreliable = {
    pull: shared.pull,
    async push(...args) {
      await shared.push(...args);
      throw new Error('Connection lost');
    },
  };
  await assert.rejects(synchronizeOnce(a, unreliable), /Connection lost/);
  assert.deepEqual(await a.pending(), [saved]);
  await synchronizeOnce(a, shared);
  assert.equal((await shared.pull()).revision, '1');
  assert.deepEqual(await a.pending(), []);
});

test('an edit during remote I/O survives the local checkpoint update', async t => {
  const a = device(t), shared = remote();
  await create(a, 1);
  const result = await synchronizeOnce(a, {
    pull: shared.pull,
    async push(...args) {
      await rename(a, 'During network I/O');
      return shared.push(...args);
    },
  });
  assert.deepEqual(result, { kind: 'retry' });
  assert.equal((await a.pending()).length, 2);
  assert.equal((await a.read()).items[0].title, 'During network I/O');
  await synchronizeOnce(a, shared);
  assert.equal((await shared.pull()).state.items[0].title, 'During network I/O');
});

test('a stale remote revision preserves the entire local queue', async t => {
  const a = device(t), b = device(t), shared = remote();
  await create(a, 1);
  await create(b, 2);
  const result = await synchronizeOnce(a, {
    pull: shared.pull,
    async push(...args) {
      await synchronizeOnce(b, shared);
      return shared.push(...args);
    },
  });
  assert.equal(result.kind, 'retry');
  assert.equal((await a.pending()).length, 1);
  assert.equal((await shared.pull()).state.items[0].title, 'Sample 2');
  await synchronizeOnce(a, shared);
  assert.equal((await shared.pull()).state.items.length, 2);
});

test('connected sessions schedule edits automatically, back off offline and resume polling after success', async t => {
  const store = device(t), shared = remote(), reports = [];
  let online = false;
  let scheduled;
  const session = new SyncSession(store, {
    async pull() {
      if (!online) throw new Error('Unavailable');
      return shared.pull();
    },
    push: shared.push,
  }, (delay, work) => {
    scheduled = { delay, work };
    return () => { scheduled = undefined; };
  }, result => reports.push(result.kind));
  await session.commit(() => ({ entity: 'item', value: item(1) }));
  assert.equal(scheduled.delay, 0);
  await scheduled.work();
  assert.equal(scheduled.delay, 1000);
  await scheduled.work();
  assert.equal(scheduled.delay, 2000);
  assert.equal((await store.pending()).length, 1);
  online = true;
  await scheduled.work();
  assert.equal(scheduled.delay, 60000);
  await session.commit(() => ({ entity: 'item', value: item(2) }));
  assert.equal(scheduled.delay, 0);
  await scheduled.work();
  assert.deepEqual(reports, ['offline', 'offline', 'current', 'current']);
  assert.equal((await shared.pull()).state.items.length, 2);
  await session.close();
  assert.equal(scheduled, undefined);
  await assert.rejects(session.commit(() => ({ entity: 'item', value: item(3) })), /closed/);
});

test('closing a session cancels active network work while keeping the edit queued', async t => {
  const store = device(t);
  const saved = await create(store, 1);
  const attempts = [];
  const reports = [];
  let cancelPull;
  let pullStarted;
  const started = new Promise(resolve => { pullStarted = resolve; });
  const session = new SyncSession(store, {
    pull() {
      pullStarted();
      return new Promise((_resolve, reject) => { cancelPull = () => reject(new Error('Canceled request')); });
    },
    push() { throw new Error('Canceled attempts cannot publish'); },
    stop() { cancelPull(); },
  }, (_delay, work) => {
    attempts.push(work);
    return () => {};
  }, report => reports.push(report));
  const active = attempts[0]();
  await started;
  await session.close();
  await active;
  assert.deepEqual(await store.pending(), [saved]);
  assert.equal(attempts.length, 1);
  assert.deepEqual(reports, []);
});

async function sharedItem(t, extra = {}) {
  const a = device(t), b = device(t), shared = remote();
  await a.commit(() => ({ entity: 'item', value: item(1, extra) }));
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  return { a, b, shared };
}

const modify = (store, edit) => store.commit(state => ({ entity: 'item', value: edit(state.items[0]) }));

test('different native fields merge across a chain of queued edits, including removal and zero', async t => {
  const { a, b, shared } = await sharedItem(t, { deadline: '2028-10-01', estimatedHours: 1 });
  await modify(a, value => ({ ...value, execution: 'ongoing', estimatedHours: 0 }));
  await modify(b, value => {
    delete value.deadline;
    return { ...value, overall: 'closed' };
  });
  await rename(b, 'Revised');
  await synchronizeOnce(a, shared);
  assert.deepEqual(await synchronizeOnce(b, shared), { kind: 'current' });
  await synchronizeOnce(a, shared);
  assert.deepEqual(await a.read(), await b.read());
  assert.deepEqual((await a.read()).items[0], item(1, { title: 'Revised', overall: 'closed', execution: 'ongoing', estimatedHours: 0 }));
  assert.deepEqual(await b.pending(), []);
});

test('independent custom field edits merge by definition ID, including null and detach', async t => {
  const { a, b, shared } = await sharedItem(t);
  const first = item(2).id, second = item(3).id;
  for (const [id, name] of [[first, 'One'], [second, 'Two']]) {
    await a.commit(() => ({ entity: 'field', value: { id, name, type: 'number' } }));
  }
  await modify(a, value => ({ ...value, customFields: { [first]: 1, [second]: 2 } }));
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  await modify(a, value => ({ ...value, customFields: { ...value.customFields, [first]: null } }));
  await modify(b, value => { delete value.customFields[second]; return value; });
  await synchronizeOnce(a, shared);
  assert.deepEqual(await synchronizeOnce(b, shared), { kind: 'current' });
  assert.deepEqual((await b.read()).items[0].customFields, { [first]: null });
});

test('detaching and updating the same custom field reports a conflict and preserves the batch', async t => {
  const { a, b, shared } = await sharedItem(t);
  const field = item(4).id;
  await a.commit(() => ({ entity: 'field', value: { id: field, name: 'Check', type: 'boolean' } }));
  await modify(a, value => ({ ...value, customFields: { [field]: false } }));
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  await modify(a, value => ({ ...value, customFields: { [field]: true } }));
  const earlier = await rename(b, 'Queued rename');
  const conflicting = await modify(b, value => ({ ...value, customFields: {} }));
  await synchronizeOnce(a, shared);
  const before = await shared.pull();
  const result = await synchronizeOnce(b, shared);
  assert.deepEqual(result, { kind: 'conflict', operationId: conflicting.id, reason: 'Concurrent edits to custom.' + field });
  assert.deepEqual(await shared.pull(), before);
  assert.deepEqual(await b.pending(), [earlier, conflicting]);
  assert.deepEqual((await b.read()).items[0].customFields, {});
});

test('matching edits on two devices converge and record both receipts', async t => {
  const { a, b, shared } = await sharedItem(t);
  const left = await rename(a, 'Common title');
  const right = await rename(b, 'Common title');
  await synchronizeOnce(a, shared);
  assert.deepEqual(await synchronizeOnce(b, shared), { kind: 'current' });
  const { state, receipts } = await shared.pull();
  assert.equal(state.items[0].title, 'Common title');
  assert.ok(receipts.includes(left.id) && receipts.includes(right.id));
});

test('individually valid concurrent changes that form a hierarchy cycle stay in conflict', async t => {
  const { a, b, shared } = await sharedItem(t, { kind: 'project' });
  await a.commit(() => ({ entity: 'item', value: item(2, { kind: 'project' }) }));
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  await modify(a, value => ({ ...value, parentId: item(2).id }));
  const pending = await b.commit(state => ({ entity: 'item', value: { ...state.items[1], parentId: item(1).id } }));
  await synchronizeOnce(a, shared);
  const remoteBefore = await shared.pull();
  const result = await synchronizeOnce(b, shared);
  assert.equal(result.kind, 'conflict');
  assert.match(result.reason, /cycle/);
  assert.deepEqual(await shared.pull(), remoteBefore);
  assert.deepEqual(await b.pending(), [pending]);
});

async function conflictingTitles(t) {
  const { a, b, shared } = await sharedItem(t);
  await modify(a, value => ({ ...value, title: 'From A', importance: 'high' }));
  const operation = await modify(b, value => ({ ...value, title: 'From B', estimatedHours: 0 }));
  await synchronizeOnce(a, shared);
  assert.equal((await synchronizeOnce(b, shared)).kind, 'conflict');
  const [review] = (await b.checkpoint()).reviews;
  return { a, b, shared, operation, review };
}

for (const side of ['local', 'remote']) {
  test('keeping ' + side + ' retains independent fields and publishes the reviewed preview', async t => {
    const { b, shared, operation, review } = await conflictingTitles(t);
    assert.equal(review.operationId, operation.id);
    assert.deepEqual([review.base.value.title, review.local.value.title, review.incoming.value.title],
      ['Sample 1', 'From B', 'From A']);
    const before = await shared.pull();
    await resolveConflict(b, review.id, side);
    await resolveConflict(b, review.id, side);
    await assert.rejects(resolveConflict(b, review.id, side === 'local' ? 'remote' : 'local'), /already/);
    assert.deepEqual(await shared.pull(), before);
    assert.deepEqual(await b.pending(), [operation]);
    assert.equal((await synchronizeOnce(b, shared)).kind, 'current');
    const expected = item(1, { title: side === 'local' ? 'From B' : 'From A', importance: 'high', estimatedHours: 0 });
    assert.deepEqual(review.outcomes[side].value, expected);
    assert.deepEqual((await b.read()).items[0], expected);
    assert.deepEqual((await shared.pull()).state.items[0], expected);
    assert.ok((await shared.pull()).receipts.includes(operation.id));
    assert.deepEqual((await b.checkpoint()).reviews, []);
  });
}

test('a newer remote revision requires another inspection even if the old conflict disappears', async t => {
  const { a, b, shared, review } = await conflictingTitles(t);
  await resolveConflict(b, review.id, 'remote');
  await rename(a, 'Sample 1');
  await synchronizeOnce(a, shared);
  const before = await shared.pull();
  assert.equal((await synchronizeOnce(b, shared)).kind, 'conflict');
  const [updated] = (await b.checkpoint()).reviews;
  assert.notEqual(updated.id, review.id);
  assert.equal(updated.choice, undefined);
  assert.equal(updated.incoming.value.title, 'Sample 1');
  assert.equal(updated.outcomes.remote.value.title, 'Sample 1');
  assert.equal(updated.outcomes.local.value.title, 'From B');
  await assert.rejects(resolveConflict(b, review.id, 'local'), /stale/);
  assert.deepEqual(await shared.pull(), before);
});

test('two pending conflicts are reviewed separately and published atomically', async t => {
  const { a, b, shared } = await sharedItem(t);
  await create(a, 2);
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  for (const [store, label] of [[a, 'A'], [b, 'B']]) {
    for (const index of [0, 1]) {
      await store.commit(state => ({ entity: 'item', value: { ...state.items[index], title: label + index } }));
    }
  }
  await synchronizeOnce(a, shared);
  const before = await shared.pull();
  await synchronizeOnce(b, shared);
  const [first] = (await b.checkpoint()).reviews;
  await resolveConflict(b, first.id, 'local');
  assert.equal((await synchronizeOnce(b, shared)).kind, 'conflict');
  assert.deepEqual(await shared.pull(), before);
  const { reviews } = await b.checkpoint();
  assert.equal(reviews.length, 2);
  await resolveConflict(b, reviews[1].id, 'remote');
  assert.equal((await synchronizeOnce(b, shared)).kind, 'current');
  assert.deepEqual((await b.read()).items.map(row => row.title), ['B0', 'A1']);
});

test('lost acknowledgment after resolution clears the review on retry without a second publication', async t => {
  const { b, shared, operation, review } = await conflictingTitles(t);
  await resolveConflict(b, review.id, 'remote');
  await assert.rejects(synchronizeOnce(b, { pull: shared.pull, async push(...args) {
    await shared.push(...args);
    throw new Error('lost response');
  } }), /lost response/);
  assert.deepEqual(await b.pending(), [operation]);
  const before = await shared.pull();
  assert.equal((await synchronizeOnce(b, shared)).kind, 'current');
  assert.deepEqual(await shared.pull(), before);
  assert.deepEqual((await b.checkpoint()).reviews, []);
});

test('the local preview is unavailable for an invalid graph, and retaining incoming is safe', async t => {
  const { a, b, shared } = await sharedItem(t, { kind: 'project' });
  await a.commit(() => ({ entity: 'item', value: item(2, { kind: 'project' }) }));
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  await modify(a, value => ({ ...value, parentId: item(2).id }));
  await b.commit(state => ({ entity: 'item', value: { ...state.items[1], parentId: item(1).id } }));
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  const [review] = (await b.checkpoint()).reviews;
  assert.equal(review.outcomes.local, undefined);
  await assert.rejects(resolveConflict(b, review.id, 'local'), /constraint/);
  await resolveConflict(b, review.id, 'remote');
  assert.equal((await synchronizeOnce(b, shared)).kind, 'current');
  assert.deepEqual(await a.read(), await b.read());
});

test('unrecognized transport responses leave a staged resolution and all queued work intact', async t => {
  const { b, shared, review, operation } = await conflictingTitles(t);
  await resolveConflict(b, review.id, 'local');
  await assert.rejects(synchronizeOnce(b, { pull: shared.pull, async push() { return undefined; } }), /acknowledge/);
  assert.deepEqual(await b.pending(), [operation]);
  assert.equal((await b.checkpoint()).reviews[0].choice, 'local');
});

test('a concurrent edit prevents an old checkpoint from installing a conflict review', async t => {
  const { a, b, shared } = await sharedItem(t);
  await rename(a, 'A');
  await rename(b, 'B');
  await synchronizeOnce(a, shared);
  const racing = { ...shared, async pull() {
    await create(b, 2);
    return shared.pull();
  } };
  assert.deepEqual(await synchronizeOnce(b, racing), { kind: 'retry' });
  assert.equal((await b.checkpoint()).reviews.length, 0);
  assert.equal((await b.pending()).length, 2);
  assert.equal((await synchronizeOnce(b, shared)).kind, 'conflict');
});

const commentChange = (n, itemId, body) => ({
  entity: 'comment', value: { id: id(n), itemId, body, createdAt: '2028-01-01T10:00:00Z' },
});

test('removing a leaf item publishes the whole change and concurrent duplicate removals converge', async t => {
  const a = device(t), b = device(t), shared = remote();
  await create(a, 1);
  await create(a, 2);
  await a.commit(() => commentChange(3, id(1), 'Reviewed note'));
  await a.commit(() => commentChange(4, id(2), 'Preserved note'));
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  const first = await a.commit(state => removeItem(state, id(1)));
  const second = await b.commit(state => removeItem(state, id(1)));
  assert.equal(first.previous.value.id, id(1));
  assert.equal(first.change.value.comments.length, 1);
  assert.deepEqual(await synchronizeOnce(a, shared), { kind: 'current' });
  assert.deepEqual(await synchronizeOnce(b, shared), { kind: 'current' });
  const remoteState = await shared.pull();
  assert.deepEqual(remoteState.state.items.map(row => row.id), [id(2)]);
  assert.deepEqual(remoteState.state.comments.map(row => row.id), [id(4)]);
  assert.ok(remoteState.receipts.includes(first.id) && remoteState.receipts.includes(second.id));
});

test('an offline removal cannot erase a comment added on another device', async t => {
  const a = device(t), b = device(t), shared = remote();
  await create(a, 1);
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  const removal = await a.commit(state => removeItem(state, id(1)));
  await b.commit(() => commentChange(2, id(1), 'Added elsewhere'));
  await synchronizeOnce(b, shared);
  const conflict = await synchronizeOnce(a, shared);
  assert.equal(conflict.kind, 'conflict');
  assert.equal(conflict.operationId, removal.id);
  assert.match(conflict.reason, /Comments changed/);
  const [review] = (await a.checkpoint()).reviews;
  assert.equal(review.outcomes.local, undefined);
  await assert.rejects(resolveConflict(a, review.id, 'local'), /constraint/);
  await resolveConflict(a, review.id, 'remote');
  assert.deepEqual(await synchronizeOnce(a, shared), { kind: 'current' });
  assert.equal((await a.read()).comments[0].body, 'Added elsewhere');
});

test('a category removal cannot discard an assignment made on another device', async t => {
  const a = device(t), b = device(t), shared = remote();
  await a.commit(() => ({ entity: 'category', value: { id: id(1), name: 'Sample category' } }));
  await synchronizeOnce(a, shared);
  await synchronizeOnce(b, shared);
  const removal = await a.commit(() => ({ entity: 'remove-category', value: { id: id(1) } }));
  await b.commit(() => ({ entity: 'item', value: item(2, { categoryId: id(1) }) }));
  await synchronizeOnce(b, shared);
  const conflict = await synchronizeOnce(a, shared);
  assert.equal(conflict.kind, 'conflict');
  assert.equal(conflict.operationId, removal.id);
  assert.match(conflict.reason, /uncategorize/);
  const [review] = (await a.checkpoint()).reviews;
  assert.equal(review.outcomes.local, undefined);
  assert.equal(review.outcomes.remote.value.id, id(1));
  assert.equal((await shared.pull()).state.items[0].categoryId, id(1));
});
