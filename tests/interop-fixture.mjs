// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createWorkItem } from '../packages/core/dist/index.js';
import { SqliteStore } from '../packages/local-node/dist/index.js';

// The harness sends two SQLite revisions as JSON to a real browser and checks its merged reply.
export async function interopFixture() {
  const store = new SqliteStore(':memory:');
  try {
    const created = await store.commit(() => ({ entity: 'item', value: createWorkItem(randomUUID(), 'Before edits') }));
    const base = { revision: '1', state: await store.read(), receipts: [created.id] };
    await store.acknowledge(base.receipts);
    const edited = await store.commit(state => ({
      entity: 'item', value: { ...state.items[0], execution: 'ongoing', estimatedHours: 0 },
    }));
    const latest = { revision: '2', state: await store.read(), receipts: [...base.receipts, edited.id] };
    await store.acknowledge([edited.id]);
    const checkpoint = await store.checkpoint();
    return {
      snapshots: { base, latest },
      async verify(reply) {
        const expected = { ...latest.state.items[0], title: 'Edited in browser' };
        assert.deepEqual(reply.state.items, [expected]);
        assert.equal(new Set(reply.receipts).size, 3);
        for (const id of latest.receipts) assert.ok(reply.receipts.includes(id));
        assert.equal(await store.accept(checkpoint.generation, reply.state), true);
        assert.deepEqual((await store.read()).items, [expected]);
      },
      close() { store.close(); },
    };
  } catch (error) {
    store.close();
    throw error;
  }
}
