// SPDX-License-Identifier: GPL-3.0-only
import type { Change, State } from './model.js';
import type { LocalStore } from './storage.js';
import { type Side } from './review.js';
import { resolveConflict, synchronizeOnce, type SyncResult, type SyncStore, type SyncTransport } from './sync.js';

type Schedule = (delayMs: number, work: () => Promise<void>) => () => void;

/** A connected client supplies its timer, transport and conflict/status UI. */
export class SyncSession {
  private cancel: (() => void) | undefined;
  private active: Promise<void> | undefined;
  private changed = false;
  private closed = false;
  private retryDelay = 1000;
  private retryNotBefore = 0;

  constructor(
    private readonly store: LocalStore & SyncStore,
    private readonly transport: SyncTransport,
    private readonly schedule: Schedule,
    private readonly report: (result: SyncResult | { kind: 'offline'; error: unknown }) => void,
    private readonly options: { pollConflicts?: boolean } = {},
  ) {
    this.scheduleAttempt(0);
  }

  async commit(propose: (state: State) => Change) {
    if (this.closed) throw new Error('Sync session is closed');
    const operation = await this.store.commit(propose);
    this.wake();
    return operation;
  }

  async resolve(reviewId: string, choice: Side) {
    if (this.closed) throw new Error('Sync session is closed');
    await resolveConflict(this.store, reviewId, choice);
    this.wake();
  }

  /** Invoke on connectivity recovery or after resolving a conflict. */
  wake() {
    if (this.active) this.changed = true;
    else this.scheduleAttempt(0);
  }

  async close() {
    this.closed = true;
    this.cancel?.();
    this.transport.stop?.();
    await this.active;
  }

  private scheduleAttempt(delayMs: number) {
    if (this.closed) return;
    this.cancel?.();
    const wait = Math.min(2_147_483_647, Math.max(delayMs, this.retryNotBefore - Date.now()));
    this.cancel = this.schedule(wait, async () => {
      this.cancel = undefined;
      this.active = this.attempt();
      try {
        await this.active;
      } finally {
        this.active = undefined;
      }
    });
  }

  private async attempt() {
    let result: SyncResult | { kind: 'offline'; error: unknown };
    try {
      result = await synchronizeOnce(this.store, this.transport);
    } catch (error) {
      result = { kind: 'offline', error };
    }
    if (this.closed) return;
    if (result.kind === 'deferred') this.retryNotBefore = result.retryAt ?? (Date.now() + 60_000);
    else this.retryNotBefore = 0;
    this.report(result);
    const editedDuringAttempt = this.changed;
    this.changed = false;
    if (result.kind === 'deferred') {
      this.scheduleAttempt(0);
    } else if (result.kind === 'retry' || result.kind === 'offline') {
      this.scheduleAttempt(this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, 60000);
    } else {
      this.retryDelay = 1000;
      if (editedDuringAttempt) this.scheduleAttempt(0);
      else if (result.kind === 'current' || this.options.pollConflicts) this.scheduleAttempt(60000);
    }
  }
}
