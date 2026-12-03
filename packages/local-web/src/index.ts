// SPDX-License-Identifier: GPL-3.0-only
import {
  emptyNotifications, emptyState, notificationStateSchema, operationSchema, reviewSchema, savedViewSchema, syncProgressSchema,
  prepareCommit, validateState,
  type Change, type ConflictReview, type LocalStore, type NotificationState, type NotificationStore,
  type Operation, type SavedView, type SavedViewStore, type State, type SyncProgress, type SyncStore,
} from '@tasktria/core';

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function snapshot(tx: IDBTransaction) {
  const row: unknown = await result(tx.objectStore('snapshot').get('current'));
  if (!row || typeof row !== 'object' || !('generation' in row) || typeof row.generation !== 'string' ||
      !row.generation || !('state' in row)) throw new Error('Invalid Tasktria snapshot');
  return { generation: row.generation, state: validateState(row.state) };
}

function saveSnapshot(tx: IDBTransaction, state: State) {
  tx.objectStore('snapshot').put({ generation: crypto.randomUUID(), state }, 'current');
}

async function queue(tx: IDBTransaction): Promise<Operation[]> {
  const rows: unknown[] = await result(tx.objectStore('outbox').getAll());
  return rows.map(row => operationSchema.parse(row));
}

async function readReviews(tx: IDBTransaction): Promise<ConflictReview[]> {
  const raw: unknown = await result(tx.objectStore('snapshot').get('reviews'));
  return raw === undefined ? [] : reviewSchema.array().parse(raw);
}

async function readViews(tx: IDBTransaction): Promise<SavedView[]> {
  const raw: unknown = await result(tx.objectStore('snapshot').get('views'));
  return raw === undefined ? [] : savedViewSchema.array().parse(raw);
}

async function readNotificationState(tx: IDBTransaction) {
  const raw: unknown = await result(tx.objectStore('snapshot').get('notifications'));
  return raw === undefined ? emptyNotifications() : notificationStateSchema.parse(raw);
}

async function readSyncProgress(tx: IDBTransaction): Promise<SyncProgress> {
  const raw: unknown = await result(tx.objectStore('snapshot').get('sync-progress'));
  return raw === undefined ? {} : syncProgressSchema.parse(raw);
}

function saveSyncProgress(tx: IDBTransaction, progress: SyncProgress) {
  tx.objectStore('snapshot').put(syncProgressSchema.parse(progress), 'sync-progress');
}

export class IndexedDbStore implements LocalStore, SyncStore, SavedViewStore, NotificationStore {
  private constructor(private readonly db: IDBDatabase) {
    db.onversionchange = () => db.close();
  }

  static async open(name = 'tasktria'): Promise<IndexedDbStore> {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('snapshot');
      // Generated integer keys preserve commit order even when device clocks change.
      const outbox = db.createObjectStore('outbox', { autoIncrement: true });
      outbox.createIndex('operationId', 'id', { unique: true });
      saveSnapshot(request.transaction!, emptyState());
    };
    return new IndexedDbStore(await result(request));
  }

  /**
   * Only await requests issued on this transaction inside the callback. External work may
   * let the browser commit early. Resolve callers after the transaction completion event.
   */
  private async transaction<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>) {
    const tx = this.db.transaction(stores, mode, { durability: mode === 'readwrite' ? 'strict' : 'default' });
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
    try {
      const value = await work(tx);
      await done;
      return value;
    } catch (error) {
      // Request failures can abort automatically. Validation and callback failures need an explicit abort.
      try { tx.abort(); } catch { /* Already finished. */ }
      await done.catch(() => undefined);
      throw error;
    }
  }

  async read(): Promise<State> {
    return this.transaction(['snapshot'], 'readonly', async tx => (await snapshot(tx)).state);
  }

  async commit(propose: (state: State) => Change): Promise<Operation> {
    return this.transaction(['snapshot', 'outbox'], 'readwrite', async tx => {
      const { state } = await snapshot(tx);
      const change = propose(structuredClone(state));
      const { next, operation } = prepareCommit(state, change, crypto.randomUUID(), new Date().toISOString());
      saveSnapshot(tx, next);
      tx.objectStore('outbox').add(operation);
      return operation;
    });
  }

  async pending(): Promise<Operation[]> {
    return this.transaction(['outbox'], 'readonly', queue);
  }

  async acknowledge(ids: readonly string[]): Promise<void> {
    await this.transaction(['snapshot', 'outbox'], 'readwrite', async tx => {
      const { state } = await snapshot(tx);
      const outbox = tx.objectStore('outbox');
      const index = outbox.index('operationId');
      for (const id of ids) {
        const key = await result(index.getKey(id));
        if (key !== undefined) outbox.delete(key);
      }
      const acknowledged = new Set(ids);
      const reviews = (await readReviews(tx)).filter(review => !acknowledged.has(review.operationId));
      tx.objectStore('snapshot').put(reviews, 'reviews');
      saveSnapshot(tx, state);
    });
  }

  async checkpoint() {
    return this.transaction(['snapshot', 'outbox'], 'readonly', async tx => {
      const [{ generation }, pending, reviews, progress] = await Promise.all([
        snapshot(tx), queue(tx), readReviews(tx), readSyncProgress(tx),
      ]);
      return { generation, pending, reviews, progress };
    });
  }

  async deferUntil(retryAt: number) {
    await this.transaction(['snapshot'], 'readwrite', async tx => {
      const progress = await readSyncProgress(tx);
      if (retryAt > (progress.retryAt ?? 0)) saveSyncProgress(tx, { ...progress, retryAt });
    });
  }

  async saveReviews(generation: string, reviews: ConflictReview[]): Promise<boolean> {
    return this.transaction(['snapshot'], 'readwrite', async tx => {
      const row = await snapshot(tx);
      if (row.generation !== generation) return false;
      tx.objectStore('snapshot').put(reviewSchema.array().parse(reviews), 'reviews');
      saveSnapshot(tx, row.state);
      return true;
    });
  }

  async accept(generation: string, state: State, revision?: string): Promise<boolean> {
    return this.transaction(['snapshot', 'outbox'], 'readwrite', async tx => {
      if ((await snapshot(tx)).generation !== generation) return false;
      saveSnapshot(tx, validateState(state));
      if (revision !== undefined) saveSyncProgress(tx, { ...await readSyncProgress(tx), revision });
      tx.objectStore('outbox').clear();
      tx.objectStore('snapshot').delete('reviews');
      return true;
    });
  }

  async listViews(): Promise<SavedView[]> {
    return this.transaction(['snapshot'], 'readonly', readViews);
  }

  async saveView(input: SavedView): Promise<SavedView> {
    const view = savedViewSchema.parse(input);
    return this.transaction(['snapshot'], 'readwrite', async tx => {
      const views = await readViews(tx);
      if (views.some(row => row.id === view.id || row.name.toLowerCase() === view.name.toLowerCase())) {
        throw new Error('A view with that name already exists.');
      }
      tx.objectStore('snapshot').put([...views, view], 'views');
      return view;
    });
  }

  async removeView(id: string): Promise<void> {
    await this.transaction(['snapshot'], 'readwrite', async tx => {
      const views = await readViews(tx);
      tx.objectStore('snapshot').put(views.filter(view => view.id !== id), 'views');
    });
  }

  async readNotifications(): Promise<NotificationState> {
    return this.transaction(['snapshot'], 'readonly', readNotificationState);
  }

  async updateNotifications(change: (state: NotificationState) => NotificationState) {
    return this.transaction(['snapshot'], 'readwrite', async tx => {
      const next = notificationStateSchema.parse(change(await readNotificationState(tx)));
      tx.objectStore('snapshot').put(next, 'notifications');
      return next;
    });
  }

  close(): void {
    this.db.close();
  }
}
