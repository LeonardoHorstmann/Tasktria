// SPDX-License-Identifier: GPL-3.0-only
import { changeSchema, operationSchema, targetEntity, validateState, type Change, type RecordChange, type Removal, type Operation, type State } from './model.js';

export interface LocalStore {
  read(): Promise<State>;
  /** Evaluate against the latest state and atomically persist the validated change and its outbox entry. */
  commit(propose: (state: State) => Change): Promise<Operation>;
  pending(): Promise<Operation[]>;
  /** Remove only the operations durably acknowledged by a transport. */
  acknowledge(ids: readonly string[]): Promise<void>;
}

export function previousChange(state: State, change: Change): RecordChange | null {
  const id = change.value.id;
  switch (targetEntity(change)) {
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

export function removeItem(state: State, id: string): Extract<Removal, { entity: 'remove-item' }> {
  return { entity: 'remove-item', value: { id, comments: state.comments.filter(comment => comment.itemId === id) } };
}

function removeItemAndComments(state: State, change: Extract<Removal, { entity: 'remove-item' }>): State {
  const { id, comments } = change.value;
  if (!state.items.some(item => item.id === id)) return validateState(state);
  if (state.items.some(item => item.parentId === id)) throw new Error('Move this project’s children before removing it.');
  if (state.items.some(item => item.dependencyIds?.includes(id))) {
    throw new Error('Remove this work item from its dependents before removing it.');
  }
  const reviewed = new Map(comments.map(comment => [comment.id, comment]));
  const attached = state.comments.filter(comment => comment.itemId === id);
  if (attached.length !== comments.length || reviewed.size !== comments.length || attached.some(comment => {
    const prior = reviewed.get(comment.id);
    return !prior || prior.body !== comment.body || prior.createdAt !== comment.createdAt || prior.itemId !== id;
  })) throw new Error('Comments changed after this removal was prepared.');
  return validateState({
    ...state,
    items: state.items.filter(item => item.id !== id),
    comments: state.comments.filter(comment => comment.itemId !== id),
  });
}

export function applyChange(state: State, input: Change): State {
  const change = changeSchema.parse(input);
  switch (change.entity) {
    case 'category': return validateState({ ...state, categories: upsert(state.categories, change.value) });
    case 'item': return validateState({ ...state, items: upsert(state.items, change.value) });
    case 'field': return validateState({ ...state, fields: upsert(state.fields, change.value) });
    case 'comment': return validateState({ ...state, comments: upsert(state.comments, change.value) });
    case 'remove-item': return removeItemAndComments(state, change);
    case 'remove-category':
      if (state.items.some(item => item.categoryId === change.value.id)) {
        throw new Error('Reassign or uncategorize this category’s items before removing it.');
      }
      return validateState({ ...state, categories: state.categories.filter(category => category.id !== change.value.id) });
  }
}

/** Construct the snapshot and outbox entry together for a platform transaction. */
export function prepareCommit(state: State, change: Change, id: string, createdAt: string) {
  const operation = operationSchema.parse({ id, createdAt, change, previous: previousChange(state, change) });
  return { next: applyChange(state, operation.change), operation };
}
