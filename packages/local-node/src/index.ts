// SPDX-License-Identifier: GPL-3.0-only
import { randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  emptyNotifications, emptyState, notificationStateSchema, operationSchema, reviewSchema, savedViewSchema, syncProgressSchema,
  prepareCommit, validateState, type Change, type ConflictReview, type LocalStore, type NotificationState,
  type NotificationStore, type Operation, type SavedView, type SavedViewStore, type State, type SyncProgress, type SyncStore,
} from '@tasktria/core';

function outsideSource(directory: string, source: string) {
  const fromSource = relative(source, directory);
  if (fromSource === '' || (!isAbsolute(fromSource) && fromSource !== '..' && !fromSource.startsWith(`..${sep}`))) {
    throw new Error('Tasktria data must be stored outside the application source tree');
  }
}

export function dataFile(sourceDirectory: string, configured?: string): string {
  const xdg = process.env.XDG_DATA_HOME;
  const requested = resolve(configured ?? join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.local/share'), 'tasktria'));
  const source = realpathSync(sourceDirectory);
  outsideSource(requested, source);
  // Check the real location before mkdir, including existing ancestor symlinks.
  let ancestor = requested;
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  outsideSource(resolve(realpathSync(ancestor), relative(ancestor, requested)), source);
  mkdirSync(requested, { recursive: true, mode: 0o700 });
  const directory = realpathSync(requested);
  outsideSource(directory, source);
  const info = statSync(directory);
  if ((info.mode & 0o022) !== 0 || (process.getuid && info.uid !== process.getuid())) {
    throw new Error('Choose a data directory owned by you and writable only by you');
  }
  const database = join(directory, 'tasktria.sqlite');
  for (const file of [database, `${database}-journal`, `${database}-wal`, `${database}-shm`]) {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink > 1)) throw new Error('Expected a private, regular SQLite file');
  }
  // SQLite's default create mode follows the user's umask. Start with an owner-only file.
  const fd = openSync(database, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  closeSync(fd);
  return database;
}

export class SqliteStore implements LocalStore, SyncStore, SavedViewStore, NotificationStore {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    try {
      this.db.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS saved_views (id TEXT PRIMARY KEY, name_key TEXT NOT NULL UNIQUE, payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS conflict_reviews (operation_id TEXT PRIMARY KEY, payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sync_target (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sync_guard (id INTEGER PRIMARY KEY CHECK (id = 1), generation TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sync_progress (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS outbox (sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL);
      `);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private transaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  syncTarget(): string | undefined {
    const row = this.db.prepare('SELECT payload FROM sync_target WHERE id = 1').get();
    return row ? String(row.payload) : undefined;
  }

  /** Adopt an initial remote snapshot only if the local database is still unbound and empty. */
  bindSyncTarget(target: string, state: State, revision?: string): void {
    this.transaction(() => {
      if (this.syncTarget() !== undefined) throw new Error('This data directory already has a sync target');
      const local = this.snapshot();
      if (local.items.length || local.categories.length || local.fields.length || local.comments.length ||
          this.db.prepare('SELECT 1 FROM outbox LIMIT 1').get() ||
          this.db.prepare('SELECT 1 FROM conflict_reviews LIMIT 1').get()) {
        throw new Error('Connect using a fresh data directory. Existing work is stored in this directory.');
      }
      this.db.prepare('INSERT INTO sync_target (id, payload) VALUES (1, ?)').run(target);
      this.saveSnapshot(state);
      if (revision !== undefined) this.saveProgress({ ...this.syncProgress(), revision });
      this.advanceGeneration();
    });
  }

  private saveSnapshot(state: State) {
    this.db.prepare('INSERT OR REPLACE INTO snapshot (id, payload) VALUES (1, ?)').run(JSON.stringify(validateState(state)));
  }

  private snapshot() {
    const row = this.db.prepare('SELECT payload FROM snapshot WHERE id = 1').get();
    return row ? validateState(JSON.parse(String(row.payload))) : emptyState();
  }

  async read() {
    return this.snapshot();
  }

  async commit(propose: (state: ReturnType<typeof emptyState>) => Change): Promise<Operation> {
    return this.transaction(() => {
      const state = this.snapshot();
      const change = propose(structuredClone(state));
      const { next, operation } = prepareCommit(state, change, randomUUID(), new Date().toISOString());
      this.saveSnapshot(next);
      this.db.prepare('INSERT INTO outbox (id, payload) VALUES (?, ?)').run(operation.id, JSON.stringify(operation));
      this.advanceGeneration();
      return operation;
    });
  }

  private queue(): Operation[] {
    return this.db.prepare('SELECT payload FROM outbox ORDER BY sequence').all()
      .map(row => operationSchema.parse(JSON.parse(String(row.payload))));
  }

  async pending(): Promise<Operation[]> {
    return this.queue();
  }

  private generation(): string {
    const row = this.db.prepare('SELECT generation FROM sync_guard WHERE id = 1').get();
    return row ? String(row.generation) : '';
  }

  private advanceGeneration() {
    this.db.prepare('INSERT OR REPLACE INTO sync_guard VALUES (1, ?)').run(randomUUID());
  }

  private syncProgress(): SyncProgress {
    const row = this.db.prepare('SELECT payload FROM sync_progress WHERE id = 1').get();
    return row ? syncProgressSchema.parse(JSON.parse(String(row.payload))) : {};
  }

  private saveProgress(progress: SyncProgress) {
    const payload = JSON.stringify(syncProgressSchema.parse(progress));
    this.db.prepare('INSERT OR REPLACE INTO sync_progress (id, payload) VALUES (1, ?)').run(payload);
  }

  async deferUntil(retryAt: number) {
    this.transaction(() => {
      const progress = this.syncProgress();
      if (retryAt > (progress.retryAt ?? 0)) this.saveProgress({ ...progress, retryAt });
    });
  }

  async checkpoint() {
    return this.transaction(() => {
      this.snapshot(); // Refuse to replace an unreadable local snapshot during a pull.
      const reviews = this.db.prepare('SELECT payload FROM conflict_reviews ORDER BY rowid').all()
        .map(row => reviewSchema.parse(JSON.parse(String(row.payload))));
      return { generation: this.generation(), pending: this.queue(), reviews, progress: this.syncProgress() };
    });
  }

  async saveReviews(generation: string, reviews: ConflictReview[]): Promise<boolean> {
    return this.transaction(() => {
      if (this.generation() !== generation) return false;
      this.db.exec('DELETE FROM conflict_reviews');
      const insert = this.db.prepare('INSERT INTO conflict_reviews VALUES (?, ?)');
      for (const entry of reviews) {
        const review = reviewSchema.parse(entry);
        insert.run(review.operationId, JSON.stringify(review));
      }
      this.advanceGeneration();
      return true;
    });
  }

  async accept(generation: string, state: State, revision?: string): Promise<boolean> {
    return this.transaction(() => {
      if (this.generation() !== generation) return false;
      this.saveSnapshot(state);
      if (revision !== undefined) this.saveProgress({ ...this.syncProgress(), revision });
      this.db.exec('DELETE FROM outbox; DELETE FROM conflict_reviews');
      this.advanceGeneration();
      return true;
    });
  }

  async acknowledge(ids: readonly string[]): Promise<void> {
    this.transaction(() => {
      const remove = this.db.prepare('DELETE FROM outbox WHERE id = ?');
      const removeReview = this.db.prepare('DELETE FROM conflict_reviews WHERE operation_id = ?');
      for (const id of ids) {
        remove.run(id);
        removeReview.run(id);
      }
      this.advanceGeneration();
    });
  }

  async listViews(): Promise<SavedView[]> {
    return this.db.prepare('SELECT payload FROM saved_views ORDER BY name_key').all()
      .map(row => savedViewSchema.parse(JSON.parse(String(row.payload))));
  }

  async saveView(input: SavedView): Promise<SavedView> {
    const view = savedViewSchema.parse(input);
    const nameKey = view.name.toLowerCase();
    return this.transaction(() => {
      if (this.db.prepare('SELECT id FROM saved_views WHERE name_key = ?').get(nameKey)) {
        throw new Error('A view with that name already exists.');
      }
      this.db.prepare('INSERT INTO saved_views VALUES (?, ?, ?)').run(view.id, nameKey, JSON.stringify(view));
      return view;
    });
  }

  async removeView(id: string): Promise<void> {
    this.db.prepare('DELETE FROM saved_views WHERE id = ?').run(id);
  }

  private notificationState() {
    const row = this.db.prepare('SELECT payload FROM notifications WHERE id = 1').get();
    return row ? notificationStateSchema.parse(JSON.parse(String(row.payload))) : emptyNotifications();
  }

  async readNotifications(): Promise<NotificationState> {
    return this.notificationState();
  }

  async updateNotifications(change: (state: NotificationState) => NotificationState) {
    return this.transaction(() => {
      const next = notificationStateSchema.parse(change(this.notificationState()));
      this.db.prepare('INSERT OR REPLACE INTO notifications (id, payload) VALUES (1, ?)').run(JSON.stringify(next));
      return next;
    });
  }

  close() {
    this.db.close();
  }
}
