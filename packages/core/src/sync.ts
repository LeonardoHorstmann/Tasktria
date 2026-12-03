// SPDX-License-Identifier: GPL-3.0-only
import { itemSchema, operationSchema, sameDependencies, validateState, type Change, type FieldValue, type Operation, type RecordChange, type State, type WorkItem } from './model.js';
import { type ConflictReview, type Side } from './review.js';
import { applyChange, previousChange } from './storage.js';
import { rateLimitIssue, SyncIssue, type DeferredSync, type SyncProgress } from './sync-status.js';

export interface SyncStore {
  checkpoint(): Promise<{ generation: string; pending: Operation[]; reviews: ConflictReview[]; progress: SyncProgress }>;
  saveReviews(generation: string, reviews: ConflictReview[]): Promise<boolean>;
  /** Install the reconciled snapshot and acknowledge the checkpoint in one local transaction. */
  accept(generation: string, state: State, revision?: string): Promise<boolean>;
  deferUntil(retryAt: number): Promise<void>;
}

export interface SyncTransport {
  /** State and receipt IDs must come from the same immutable revision. */
  pull(previousRevision?: string): Promise<{ revision: string; state: State; receipts: readonly string[] }>;
  /** Atomically replace the expected revision and append the supplied receipts. */
  push(expectedRevision: string, state: State, operationIds: readonly string[]): Promise<'accepted' | 'retry' | { revision: string }>;
  /** Cancel network activity when a connected session closes. */
  stop?(): void;
}

export type SyncResult = { kind: 'current' | 'retry' } |
  { kind: 'conflict'; operationId: string; reason: string } | DeferredSync;

function canonical(value: unknown) {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (nested === null || typeof nested !== 'object' || Array.isArray(nested)) return nested;
    return Object.fromEntries(Object.entries(nested).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  });
}

type Property = FieldValue | undefined | object;
type Properties = Record<string, Property>;

function equalProperty(a: Property, b: Property) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (Array.isArray(a) || a === undefined) && (Array.isArray(b) || b === undefined) && sameDependencies(a, b);
  }
  return a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && canonical(a) === canonical(b);
}

function mergeProperties(base: Properties, local: Properties, remote: Properties, side?: Side, prefix = ''): Properties {
  const merged = { ...remote };
  for (const key of new Set([...Object.keys(base), ...Object.keys(local)])) {
    const edited = local[key];
    if (equalProperty(edited, base[key])) continue;
    if (!equalProperty(remote[key], base[key]) && !equalProperty(remote[key], edited)) {
      if (side === undefined) throw new Error(`Concurrent edits to ${prefix}${key}`);
      if (side === 'remote') continue;
    }
    if (edited === undefined) delete merged[key];
    else merged[key] = edited;
  }
  return merged;
}

function nativeProperties(item: Omit<WorkItem, 'customFields'>, groupsDates: boolean): Properties {
  if (!groupsDates) return item;
  const { startDate, deadline, repeat, ...properties } = item;
  return {
    ...properties,
    recurringSchedule: { ...(startDate && { startDate }), ...(deadline && { deadline }), ...(repeat && { repeat }) },
  };
}

export function mergeWorkItemChanges(previous: WorkItem, edited: WorkItem, incoming: WorkItem, side?: Side): WorkItem {
  const { customFields: baseFields, ...base } = previous;
  const { customFields: localFields, ...local } = edited;
  const { customFields: remoteFields, ...remote } = incoming;
  const groupsDates = !!(base.repeat || local.repeat || remote.repeat);
  const { recurringSchedule, ...merged } = mergeProperties(
    nativeProperties(base, groupsDates), nativeProperties(local, groupsDates), nativeProperties(remote, groupsDates), side,
  );
  return itemSchema.parse({
    ...merged, ...(recurringSchedule as Pick<WorkItem, 'startDate' | 'deadline' | 'repeat'> | undefined),
    customFields: mergeProperties(baseFields, localFields, remoteFields, side, 'custom.'),
  });
}

function reconcile(op: Operation, remote: RecordChange | null, side?: Side): Change | null {
  if ((op.change.entity === 'remove-item' || op.change.entity === 'remove-category') && remote === null) {
    return op.change;
  }
  if (op.previous === undefined && !side) throw new Error('Operation has no preimage');
  if (canonical(op.previous) === canonical(remote)) return op.change;
  if (op.previous?.entity !== 'item' || op.change.entity !== 'item' || remote?.entity !== 'item') {
    if (side) return side === 'local' ? op.change : remote;
    throw new Error('Entity changed since the local edit');
  }
  return { entity: 'item', value: mergeWorkItemChanges(op.previous.value, op.change.value, remote.value, side) };
}

function preview(op: Operation, incoming: RecordChange | null, state: State, side: Side) {
  try {
    const change = reconcile(op, incoming, side);
    if (change) applyChange(state, change);
    return change;
  } catch {
    // Retaining the incoming entity is always valid. Offer a local outcome only if it validates.
    return side === 'remote' ? incoming : undefined;
  }
}

function planOperation(state: State, op: Operation, saved?: ConflictReview) {
  const incoming = previousChange(state, op.change);
  try {
    const change = reconcile(op, incoming);
    const next = change ? applyChange(state, change) : state;
    if (!saved) return { kind: 'apply' as const, next };
    // The earlier conflict disappeared. Show both alternatives again before publishing the queued edit.
    const outcomes = { ...(change && { local: change }), remote: incoming };
    return { kind: 'review' as const, incoming, outcomes, reason: 'Operation can now be merged. Review the updated outcomes.' };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const local = preview(op, incoming, state, 'local');
    const remote = preview(op, incoming, state, 'remote') ?? null;
    return { kind: 'review' as const, incoming, reason, outcomes: { ...(local && { local }), remote } };
  }
}

/** Stage the exact preview reviewed by the user. Publication still requires the remote revision check. */
export async function resolveConflict(store: SyncStore, reviewId: string, choice: Side) {
  const checkpoint = await store.checkpoint();
  const review = checkpoint.reviews.find(entry => entry.id === reviewId);
  if (!review) throw new Error('Review is stale or unknown. Inspect the current conflicts.');
  if (review.outcomes[choice] === undefined) throw new Error('This outcome violates a domain constraint');
  if (review.choice === choice) return;
  if (review.choice) throw new Error('A choice has already been staged for this review');
  const reviews = checkpoint.reviews.map(entry => entry === review ? { ...entry, choice } : entry);
  if (!await store.saveReviews(checkpoint.generation, reviews)) throw new Error('Local state changed. Inspect the current conflicts.');
}

/** One bounded reconciliation attempt. A transport error leaves unacknowledged work durable. */
export async function synchronizeOnce(store: SyncStore, transport: SyncTransport): Promise<SyncResult> {
  const checkpoint = await store.checkpoint();
  try {
    if (checkpoint.progress.retryAt !== undefined && checkpoint.progress.retryAt > Date.now()) {
      throw rateLimitIssue(checkpoint.progress.retryAt);
    }
    return await synchronizeCheckpoint(store, transport, checkpoint);
  } catch (error) {
    if (!(error instanceof SyncIssue)) throw error;
    if (error.retryAt !== undefined && error.retryAt !== checkpoint.progress.retryAt) await store.deferUntil(error.retryAt);
    return { kind: 'deferred', reason: error.reason, message: error.message, ...(error.retryAt !== undefined && { retryAt: error.retryAt }) };
  }
}

async function synchronizeCheckpoint(store: SyncStore, transport: SyncTransport, checkpoint: Awaited<ReturnType<SyncStore['checkpoint']>>): Promise<SyncResult> {
  const remote = await transport.pull(checkpoint.progress.revision);
  let merged = validateState(remote.state);
  const receipts = new Set(remote.receipts);
  const publish: string[] = [];
  for (const raw of checkpoint.pending) {
    const op = operationSchema.parse(raw);
    if (receipts.has(op.id)) continue;
    const saved = checkpoint.reviews.find(entry => entry.operationId === op.id);
    const plan = planOperation(merged, op, saved);
    if (plan.kind === 'apply') {
      merged = plan.next;
    } else {
      const { reason, incoming, outcomes } = plan;
      // Always recompute the previews, including graph validation, before honoring a decision.
      const current = saved && saved.revision === remote.revision &&
        canonical(saved.incoming) === canonical(incoming) && canonical(saved.outcomes) === canonical(outcomes);
      if (!current) {
        const review: ConflictReview = {
          id: op.id + '.' + checkpoint.generation, operationId: op.id, revision: remote.revision,
          reason, local: op.change, base: op.previous, incoming, outcomes,
        };
        const reviews = checkpoint.reviews.filter(entry => entry.operationId !== op.id);
        if (!await store.saveReviews(checkpoint.generation, [...reviews, review])) return { kind: 'retry' };
      }
      if (!current || !saved.choice) return { kind: 'conflict', operationId: op.id, reason };
      const selected = outcomes[saved.choice];
      if (selected === undefined) throw new Error('Invalid stored conflict choice');
      if (selected) merged = applyChange(merged, selected);
    }
    publish.push(op.id);
  }
  let revision = remote.revision;
  if (publish.length) {
    const result = await transport.push(remote.revision, merged, publish);
    if (result === 'retry') return { kind: 'retry' };
    if (result !== 'accepted') {
      if (!result || typeof result !== 'object' || typeof result.revision !== 'string' || !result.revision) {
        throw new Error('Transport did not acknowledge the batch');
      }
      revision = result.revision;
    }
  }
  return { kind: await store.accept(checkpoint.generation, merged, revision) ? 'current' : 'retry' };
}
