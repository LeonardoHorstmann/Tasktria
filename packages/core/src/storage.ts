// SPDX-License-Identifier: GPL-3.0-only
import { changeSchema, operationSchema, validateState, type Change, type Operation, type State } from './model.js';

export interface LocalStore {
  read(): Promise<State>;
  /** Evaluate against the latest state and atomically persist the validated change and its outbox entry. */
  commit(propose: (state: State) => Change): Promise<Operation>;
  pending(): Promise<Operation[]>;
  /** Remove only the operations durably acknowledged by a transport. */
  acknowledge(ids: readonly string[]): Promise<void>;
}

export function previousChange(state: State, change: Change): Change | null {
  const id = change.value.id;
  switch (change.entity) {
    case 'item': {
      const value = state.items.find(row => row.id === id);
      return value ? { entity: 'item', value } : null;
    }
    case 'category': {
      const value = state.categories.find(row => row.id === id);
      return value ? { entity: 'category', value } : null;
    }
    case 'field': {
      const value = state.fields.find(row => row.id === id);
      return value ? { entity: 'field', value } : null;
    }
    case 'comment': {
      const value = state.comments.find(row => row.id === id);
      return value ? { entity: 'comment', value } : null;
    }
  }
}

function upsert<T extends { id: string }>(rows: T[], value: T): T[] {
  if (!rows.some(row => row.id === value.id)) return [...rows, value];
  return rows.map(row => row.id === value.id ? value : row);
}

export function applyChange(state: State, input: Change): State {
  const change = changeSchema.parse(input);
  switch (change.entity) {
    case 'category': return validateState({ ...state, categories: upsert(state.categories, change.value) });
    case 'item': return validateState({ ...state, items: upsert(state.items, change.value) });
    case 'field': return validateState({ ...state, fields: upsert(state.fields, change.value) });
    case 'comment': return validateState({ ...state, comments: upsert(state.comments, change.value) });
  }
}

/** Construct the snapshot and outbox entry together for a platform transaction. */
export function prepareCommit(state: State, change: Change, id: string, createdAt: string) {
  const operation = operationSchema.parse({ id, createdAt, change, previous: previousChange(state, change) });
  return { next: applyChange(state, operation.change), operation };
}
