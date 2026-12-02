import assert from 'node:assert/strict';
import test from 'node:test';
import { applyChange, compileFilter, emptyState, query, validateState } from '../packages/core/dist/index.js';
import { fixture, id, item } from './fixtures.mjs';

test('tasks and nested projects use the same schema and independent statuses', () => {
  const state = fixture();
  state.items.push(item(10, { kind: 'project', parentId: id(1), execution: 'done', overall: 'open' }));
  state.items.push(item(11, { parentId: id(10), execution: 'planned', overall: 'closed' }));
  assert.deepEqual(validateState(state), state);
});

for (const [label, patch] of Object.entries({
  'blank title': { title: ' ' }, 'negative estimate': { estimatedHours: -1 },
  'infinite estimate': { estimatedHours: Infinity }, 'impossible date': { deadline: '2027-02-29' },
  'unknown status': { execution: 'paused' }, 'unknown overall status': { overall: 'done' },
  'unknown category': { categoryId: id(404) }, 'unknown parent': { parentId: id(404) },
  'task parent': { parentId: id(2) }, 'unknown field': { customFields: { [id(404)]: false } },
  'wrong custom type': { customFields: { [id(200)]: '10' } }, 'typo': { deadlne: '2027-02-28' },
})) {
  test('reject ' + label, () => {
    assert.throws(() => applyChange(fixture(), { entity: 'item', value: item(10, patch) }));
  });
}

test('reject hierarchy cycles and invalid project demotion', () => {
  const state = fixture();
  state.items.push(item(10, { kind: 'project', parentId: id(1) }));
  for (const patch of [{ parentId: id(10) }, { parentId: id(1) }, { kind: 'task' }]) {
    assert.throws(() => applyChange(state, { entity: 'item', value: { ...state.items[0], ...patch } }));
  }
});

test('category and field definitions are reusable and unambiguous', () => {
  const state = fixture();
  assert.throws(() => applyChange(state, { entity: 'category', value: { id: id(101), name: 'SAMPLE CATEGORY' } }));
  assert.throws(() => validateState({ ...state, items: [...state.items, state.items[0]] }));
  const next = applyChange(state, { entity: 'item', value: item(10, { customFields: { [id(200)]: null } }) });
  assert.equal(next.fields.length, 1);
  assert.equal(next.items[1].customFields[id(200)], 10);
  assert.equal(next.items.at(-1).customFields[id(200)], null);
  assert.equal(state.items.length, 9);
});

test('comments have stable identities and must reference an existing item', () => {
  const value = { id: id(300), itemId: id(1), body: 'Synthetic comment', createdAt: '2028-02-27T00:00:00Z' };
  assert.throws(() => applyChange(emptyState(), { entity: 'comment', value }));
  const next = applyChange(fixture(), { entity: 'comment', value });
  assert.deepEqual(next.comments, [value]);
  assert.deepEqual(next.items, fixture().items);
});

for (const [view, days, categoryId, expected] of [
  ['all', undefined, undefined, [1, 2, 3, 4, 5, 6, 7, 8, 9]],
  ['all', undefined, id(100), [1]],
  ['ongoing', undefined, undefined, [1]],
  ['late', undefined, undefined, [5, 6]],
  ['soon', undefined, undefined, [5, 1, 2, 3, 4]],
  ['soon', 3, undefined, [1, 2]], ['soon', 7, undefined, [1, 2, 3]],
  ['soon', 7, id(100), [1]],
]) {
  test([view, days, categoryId].filter(Boolean).join(' ') + ' selects documented items', () => {
    const rows = query(fixture(), { view, today: '2028-02-27', days, categoryId });
    assert.deepEqual(rows.map(row => row.id), expected.map(id));
  });
}

test('numeric, enum and quoted text filters retain their types', () => {
  const state = fixture();
  for (const [where, expected] of [
    ['estimatedHours <= 1 AND overall = open', [2]],
    ['title = "Review AND revise"', [9]],
    ['custom.' + id(200) + ' >= 2', [2]],
    ['execution = done AND overall != closed', [7]],
    ['deadline >= 2028-03-06', [4]],
  ]) {
    assert.deepEqual(state.items.filter(compileFilter(where, state.fields)).map(row => row.id), expected.map(id));
  }
});

test('invalid filters fail even on an empty view', () => {
  for (const where of ['', 'unknown = 1', 'execution = invented', 'estimatedHours = NaN',
    'deadline = 2028-13-01', 'title = "unfinished', 'overall = open OR overall = closed', 'id = ok AND']) {
    assert.throws(() => query(emptyState(), { today: '2028-02-27', where }));
  }
});

test('date fields, booleans and explicit null values distinguish attached from absent fields', () => {
  const state = fixture();
  state.fields.push({ id: id(201), name: 'Review date', type: 'date' }, { id: id(202), name: 'Approved', type: 'boolean' });
  state.items[0].customFields = { [id(200)]: null, [id(201)]: '2028-02-29', [id(202)]: false };
  const rows = validateState(state);
  for (const where of ['custom.' + id(200) + ' = null', 'custom.' + id(201) + ' > 2028-02-28',
    'custom.' + id(202) + ' = false']) {
    assert.deepEqual(query(rows, { today: '2028-02-27', where }).map(row => row.id), [id(1)]);
  }
  assert.throws(() => compileFilter('custom.' + id(202) + ' > false', state.fields));
  assert.throws(() => compileFilter('custom.' + id(201) + ' = 2028-02-30', state.fields));
});

test('deadline presets include deadlines at the end of the supported calendar range', () => {
  const state = { ...emptyState(), items: [item(1, { deadline: '9999-12-31' })] };
  assert.equal(query(state, { view: 'soon', today: '9999-12-30', days: 7 }).length, 1);
});
