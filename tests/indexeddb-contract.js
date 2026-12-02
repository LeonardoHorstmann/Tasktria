// SPDX-License-Identifier: GPL-3.0-only
import { createWorkItem, emptyState, resolveConflict, synchronizeOnce } from '@tasktria/core';
import { IndexedDbStore } from '@tasktria/local-web';

function check(ok, message) {
  if (!ok) throw new Error(message);
}

async function rejects(action, message, expectedName) {
  try {
    await action();
  } catch (error) {
    if (expectedName && error.name !== expectedName) throw error;
    return;
  }
  throw new Error(message);
}

function create(store, title) {
  return store.commit(() => ({ entity: 'item', value: createWorkItem(globalThis.crypto.randomUUID(), title) }));
}

function openRaw(name, version) {
  const request = globalThis.indexedDB.open(name, version);
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const cases = {
  async 'reopen retains ordered operations and their preimages'(open) {
    const store = await open();
    const first = await create(store, 'Sample A');
    const edit = await store.commit(state => {
      state.items[0].title = 'Renamed';
      return { entity: 'item', value: state.items[0] };
    });
    store.close();
    const reopened = await open();
    const ops = await reopened.pending();
    check(ops.length === 2 && ops[0].id === first.id && ops[1].id === edit.id, 'Incorrect replay order');
    check(ops[0].previous === null && ops[1].previous.value.title === 'Sample A', 'Incorrect preimage');
    check((await reopened.read()).items[0].title === 'Renamed', 'Lost edit on reopen');
  },

  async 'concurrent connections preserve both edits to one item'(open) {
    const a = await open(), b = await open();
    await create(a, 'Sample B');
    await Promise.all([
      a.commit(state => ({ entity: 'item', value: { ...state.items[0], importance: 'high' } })),
      b.commit(state => ({ entity: 'item', value: { ...state.items[0], execution: 'ongoing' } })),
    ]);
    const item = (await a.read()).items[0];
    check(item.execution === 'ongoing' && item.importance === 'high', 'Concurrent edit lost');
    check((await b.pending()).length === 3, 'Concurrent operation lost');
  },

  async 'outbox write failure rolls back snapshot and generation'(open) {
    const store = await open();
    const first = await create(store, 'Baseline');
    const initial = await store.checkpoint();
    const prototype = globalThis.IDBObjectStore.prototype;
    const add = prototype.add;
    try {
      // Force a real unique-index failure after the transaction has queued its snapshot write.
      prototype.add = function(value, ...args) {
        return add.call(this, this.name === 'outbox' ? { ...value, id: first.id } : value, ...args);
      };
      await rejects(() => create(store, 'Should roll back'), 'Duplicate receipt ID accepted', 'ConstraintError');
    } finally {
      prototype.add = add;
    }
    store.close();
    const reopened = await open();
    const checkpoint = await reopened.checkpoint();
    check(checkpoint.generation === initial.generation && checkpoint.pending.length === 1, 'Partial outbox write');
    check((await reopened.read()).items.length === 1, 'Partial snapshot write');
  },

  async 'acknowledgments are selective and checkpoint acceptance is conditional'(open) {
    const store = await open();
    const first = await create(store, 'First');
    const second = await create(store, 'Second');
    const old = await store.checkpoint();
    await store.acknowledge([first.id, first.id]);
    check(!await store.accept(old.generation, emptyState()), 'Stale checkpoint accepted');
    const current = await store.checkpoint();
    check(current.pending.length === 1 && current.pending[0].id === second.id, 'Wrong operation removed');
    await rejects(() => store.accept(current.generation, { version: 2 }), 'Invalid remote snapshot accepted');
    check((await store.checkpoint()).generation === current.generation, 'Invalid snapshot changed generation');
    check(await store.accept(current.generation, await store.read()), 'Current checkpoint rejected');
    check((await store.pending()).length === 0 && (await store.read()).items.length === 2, 'Failed atomic acceptance');
  },

  async 'shared sync retries safely when another connection edits during publication'(open) {
    const a = await open(), b = await open();
    await create(a, 'Offline');
    let remote = { revision: '0', state: emptyState(), receipts: [] };
    const transport = {
      async pull() { return remote; },
      async push(revision, state, receipts) {
        check(revision === remote.revision, 'Incorrect expected revision');
        remote = { revision: String(Number(revision) + 1), state, receipts: [...remote.receipts, ...receipts] };
        if (remote.revision === '1') await create(b, 'During publication');
        return 'accepted';
      },
    };
    check((await synchronizeOnce(a, transport)).kind === 'retry', 'Newer local edit overwritten');
    check((await synchronizeOnce(a, transport)).kind === 'current', 'Retry failed');
    check(remote.state.items.length === 2 && new Set(remote.receipts).size === 2, 'Lost or duplicated publication');
    check((await a.pending()).length === 0, 'Acknowledged operations still pending');
  },

  async 'conflict review and decision survive browser connection restarts'(open) {
    const first = await open();
    const created = await create(first, 'Browser');
    const incoming = { ...created.change.value, title: 'Remote' };
    let remote = { revision: '1', receipts: [], state: { ...emptyState(), items: [incoming] } };
    const transport = {
      async pull() { return remote; },
      async push(revision, state, receipts) {
        check(revision === remote.revision, 'Unexpected revision');
        remote = { revision: '2', state, receipts };
        return 'accepted';
      },
    };
    check((await synchronizeOnce(first, transport)).kind === 'conflict', 'Missing review');
    first.close();
    const second = await open();
    const [review] = (await second.checkpoint()).reviews;
    check(review.incoming.value.title === 'Remote', 'Missing incoming value');
    await resolveConflict(second, review.id, 'local');
    second.close();
    const third = await open();
    check((await third.checkpoint()).reviews[0].choice === 'local', 'Decision lost');
    check((await synchronizeOnce(third, transport)).kind === 'current', 'Resolution failed');
    check(remote.state.items[0].title === 'Browser' && remote.receipts.includes(created.id), 'Wrong outcome');
    const checkpoint = await third.checkpoint();
    check(!checkpoint.reviews.length && !checkpoint.pending.length, 'Resolved review retained');
  },

  async 'corrupt snapshot stops reads, writes and reconciliation'(open, name) {
    const store = await open();
    await create(store, 'Survives corruption');
    const checkpoint = await store.checkpoint();
    const raw = await openRaw(name);
    try {
      const tx = raw.transaction('snapshot', 'readwrite');
      tx.objectStore('snapshot').put({ generation: checkpoint.generation, state: { version: 99 } }, 'current');
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
    } finally {
      raw.close();
    }
    await rejects(() => store.read(), 'Corrupt snapshot read');
    await rejects(() => create(store, 'Invalid'), 'Corrupt snapshot overwritten');
    await rejects(() => store.checkpoint(), 'Corrupt checkpoint issued');
    await rejects(() => store.accept(checkpoint.generation, emptyState()), 'Corrupt snapshot replaced');
    check((await store.pending()).length === 1, 'Pending work discarded');
  },

  async 'version changes release open connections and reject unknown versions'(open, name) {
    const store = await open();
    const upgraded = await openRaw(name, 2);
    upgraded.close();
    await rejects(() => store.read(), 'Old connection still open', 'InvalidStateError');
    await rejects(() => open(), 'Unknown database version accepted', 'VersionError');
  },
};

export async function verifyIndexedDB() {
  const passed = [];
  for (const [title, run] of Object.entries(cases)) {
    const name = 'tasktria-test-' + globalThis.crypto.randomUUID();
    const opened = [];
    async function open() {
      const store = await IndexedDbStore.open(name);
      opened.push(store);
      return store;
    }
    try {
      await run(open, name);
      passed.push(title);
    } catch (error) {
      throw new Error(title + ': ' + error.message);
    } finally {
      for (const store of opened) store.close();
    }
  }
  return passed;
}

export async function sqliteRoundTrip({ base, latest }) {
  const store = await IndexedDbStore.open('tasktria-interop-' + globalThis.crypto.randomUUID());
  try {
    let remote = base;
    const transport = {
      async pull() { return remote; },
      async push(revision, state, receipts) {
        check(revision === latest.revision, 'Outdated revision offered for publication');
        remote = { state, revision: '3', receipts: [...remote.receipts, ...receipts] };
        return 'accepted';
      },
    };
    await synchronizeOnce(store, transport);
    await store.commit(state => ({ entity: 'item', value: { ...state.items[0], title: 'Edited in browser' } }));
    remote = latest;
    check((await synchronizeOnce(store, transport)).kind === 'current', 'Cross-platform edit failed to merge');
    check((await store.pending()).length === 0, 'Browser failed to acknowledge the merged edit');
    return { state: await store.read(), receipts: remote.receipts };
  } finally {
    store.close();
  }
}
