import assert from 'node:assert/strict';
import test from 'node:test';
import { applyChange, compileFilter, emptyState, executeView, query, removeItem, validateState, workSchedules } from '../packages/core/dist/index.js';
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

test('typed sorting and grouping preserve zero, explicit null, and absent values', () => {
  const state = fixture();
  state.items[2].customFields[id(200)] = 0;
  state.items[3].customFields[id(200)] = null;
  const field = 'custom.' + id(200);
  const { items, groups } = executeView(state, { sortBy: field, sortDirection: 'desc', groupBy: field }, '2028-02-27');
  assert.deepEqual(items.slice(0, 3).map(row => row.id), [2, 3, 4].map(id));
  assert.deepEqual(groups.map(group => [group.label, group.value]), [
    ['0', 0], ['10', 10], ['No value', null], ['Not set', undefined],
  ]);
  assert.deepEqual(executeView(state, { groupBy: 'categoryId' }, '2028-02-27').groups.map(group => group.label),
    ['Sample category', 'Uncategorized']);
  assert.throws(() => executeView(state, { categoryId: id(999) }, '2028-02-27'), /no longer exists/);
});

test('project bounds include all descendants and explicit dates override each bound separately', () => {
  const items = [
    item(1, { kind: 'project' }),
    item(2, { kind: 'project', parentId: id(1), startDate: '2028-03-02' }),
    item(3, { parentId: id(2), startDate: '2028-02-28', deadline: '2028-03-06' }),
    item(4, { parentId: id(1), deadline: '2028-03-10' }),
    item(5, { kind: 'project', parentId: id(1), deadline: '2028-03-07' }),
  ];
  const state = validateState({ ...emptyState(), items });
  const schedules = workSchedules(state.items);
  assert.deepEqual(schedules.get(id(1)), { startDate: '2028-02-28', deadline: '2028-03-10', unfinishedDependencyIds: [] });
  assert.deepEqual(schedules.get(id(2)), { startDate: '2028-03-02', deadline: '2028-03-06', unfinishedDependencyIds: [] });
  assert.equal(state.items[0].startDate, undefined);
  assert.deepEqual(query(state, { view: 'soon', days: 3, today: '2028-03-07', where: 'kind = project AND startDate < 2028-03-01' })
    .map(row => row.id), [id(1)]);
});

test('dependency validation rejects missing, duplicate, self, cyclic, and invalid project links', () => {
  const state = validateState({ ...emptyState(), items: [
    item(1, { kind: 'project', dependencyIds: [id(2)] }), item(2, { kind: 'project' }),
    item(3, { dependencyIds: [id(2), id(4)] }), item(4),
  ] });
  const change = (index, patch) => ({ entity: 'item', value: { ...state.items[index], ...patch } });
  for (const [index, dependencyIds, error] of [
    [0, [id(999)], /existing/], [0, [id(2), id(2)], /unique/], [0, [id(1)], /itself/],
    [1, [id(1)], /cycle/], [3, [id(3)], /cycle/], [0, [id(3)], /only depend on projects/],
  ]) assert.throws(() => applyChange(state, change(index, { dependencyIds })), error);
  assert.throws(() => applyChange(state, change(1, { kind: 'task' })), /only depend on projects/);
  assert.throws(() => applyChange(state, removeItem(state, id(2))), /dependents/);
  assert.throws(() => applyChange(state, change(3, { startDate: '2028-03-01', deadline: '2028-02-29' })), /on or before/);
  assert.throws(() => applyChange(state, change(3, { startDate: '2028-02-30' })));
  const done = applyChange(state, change(1, { execution: 'done' }));
  assert.deepEqual(query(done, { today: '2028-03-07', where: 'dependencyBlocked = true' }).map(row => row.id), [id(3)]);
  assert.deepEqual(workSchedules(done.items).get(id(3)).unfinishedDependencyIds, [id(4)]);
});

test('Gantt shares filters, grouping and sort, and plots date markers with a filtered domain', () => {
  const state = validateState({ ...fixture(), items: [
    item(1, { kind: 'project', categoryId: id(100) }),
    item(2, { parentId: id(1), startDate: '2028-02-29', deadline: '2028-03-02' }),
    item(3, { startDate: '2028-03-04', categoryId: id(100), dependencyIds: [id(2)] }),
    item(4, { startDate: '1900-01-01', deadline: '2080-01-01' }),
    item(5, { categoryId: id(100) }),
  ] });
  const { timeline } = executeView(state, {
    layout: 'gantt', categoryId: id(100), sortBy: 'startDate', sortDirection: 'desc', groupBy: 'categoryId',
  }, '2028-03-01');
  assert.deepEqual(timeline.rows.map(row => row.item.id), [3, 1, 5].map(id));
  assert.deepEqual(timeline.rows.map(row => row.bar), [
    { offset: 0.8, width: 0.2, marker: true }, { offset: 0, width: 0.6, marker: false }, undefined,
  ]);
  assert.deepEqual(timeline.rows[0].unfinishedDependencyIds, [id(2)]);
  assert.equal(timeline.range.days, 5);
  assert.equal(timeline.range.startDate, '2028-02-29');
  assert.equal(timeline.range.deadline, '2028-03-04');
  assert.deepEqual(executeView(state, { layout: 'gantt', where: 'title = "Missing"' }, '2028-03-01').timeline.rows, []);
  const inverted = applyChange(state, { entity: 'item', value: { ...state.items[0], startDate: '2028-03-07' } });
  const row = executeView(inverted, { layout: 'gantt', where: 'kind = project' }, '2028-03-01').timeline.rows[0];
  assert.equal(row.invalidRange, true);
  assert.equal(row.bar, undefined);
});

test('calendar day, Monday week and month cover leap days and year boundaries', () => {
  const calendar = (period, today) => executeView(emptyState(), { layout: 'calendar', calendar: { period } }, today).calendar;
  const day = calendar('day', '2028-02-29');
  assert.deepEqual(day.days, [{ date: '2028-02-29', weekday: 1, entries: [] }]);
  const week = calendar('week', '2028-01-01');
  assert.equal(week.from, '2027-12-27');
  assert.equal(week.to, '2028-01-02');
  const month = calendar('month', '2028-02-29');
  assert.equal(month.days.length, 29);
  assert.deepEqual(month.previous, { period: 'month', date: '2028-01-31' });
  assert.deepEqual(month.next, { period: 'month', date: '2028-03-01' });
  const last = calendar('month', '9999-12-31');
  assert.equal(last.to, '9999-12-31');
  assert.equal(last.next, undefined);
  assert.equal(calendar('week', '0000-01-01').previous, undefined);
});

test('calendar places filtered work on every active date, including derived project dates', () => {
  const state = validateState({ ...fixture(), items: [
    item(1, { kind: 'project', categoryId: id(100), customFields: { [id(200)]: 5 } }),
    item(2, { parentId: id(1), startDate: '2028-02-28', deadline: '2028-03-02' }),
    item(3, { startDate: '2028-02-29', categoryId: id(100), customFields: { [id(200)]: 7 } }),
    item(4, { deadline: '2028-03-02', categoryId: id(100), customFields: { [id(200)]: 4 } }),
    item(5, { categoryId: id(100), customFields: { [id(200)]: 1 } }),
    item(6, { deadline: '2028-03-01', categoryId: id(100), customFields: { [id(200)]: 0 } }),
  ] });
  const { calendar } = executeView(state, {
    layout: 'calendar', calendar: { period: 'custom', from: '2028-02-29', to: '2028-03-02' },
    categoryId: id(100), where: 'custom.' + id(200) + ' >= 1', groupBy: 'categoryId',
    sortBy: 'title', sortDirection: 'desc',
  }, '2028-06-01');
  assert.equal(calendar.count, 3);
  assert.deepEqual(calendar.days.map(day => day.entries.map(({ item, starts, due, group }) => [item.id, starts, due, group])), [
    [[id(3), true, false, 'Sample category'], [id(1), false, false, 'Sample category']],
    [[id(1), false, false, 'Sample category']],
    [[id(4), false, true, 'Sample category'], [id(1), false, true, 'Sample category']],
  ]);
});

test('custom calendar pages cover the inclusive range and reject reverse dates or invalid pages', () => {
  const today = '2028-02-29';
  const show = calendar => executeView(emptyState(), { layout: 'calendar', calendar }, today).calendar;
  const first = show({ period: 'custom', from: '2028-02-01', to: '2028-03-03' });
  assert.equal(first.days.length, 31);
  assert.equal(first.to, '2028-03-02');
  assert.equal(first.previous, undefined);
  const second = show(first.next);
  assert.equal(second.page, 2);
  assert.equal(second.pages, 2);
  assert.deepEqual(second.days.map(day => day.date), ['2028-03-03']);
  assert.equal(second.next, undefined);
  assert.deepEqual(show(second.previous).days, first.days);
  assert.throws(() => show({ ...first.next, page: 3 }), /outside/);
  assert.throws(() => show({ period: 'custom', from: '2028-03-03', to: '2028-03-02' }), /on or after/);
});
