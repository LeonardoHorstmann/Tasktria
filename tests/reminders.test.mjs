// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completeWork, emptyNotifications, emptyState, itemSchema, mergeWorkItemChanges, nextDeadline,
  planAlerts, reminderInstant, repeatAfterEdit, validateState, visibleAlerts,
} from '../packages/core/dist/index.js';
import { id, item } from './fixtures.mjs';

test('weekly, monthly and yearly recurrence preserve calendar rules and shift paired dates', () => {
  const original = item(1, {
    startDate: '2028-01-29', deadline: '2028-01-31', alertAt: '2028-01-30T10:00:00Z',
    repeat: { frequency: 'monthly', interval: 1, anchorDay: 31 },
    deadlineReminder: { daysBefore: 1, time: '09:00', zone: 'UTC' },
  });
  const next = completeWork(original);
  assert.equal(next.id, original.id);
  assert.equal(next.execution, 'planned');
  assert.equal(next.startDate, '2028-02-27');
  assert.equal(next.deadline, '2028-02-29');
  assert.equal(next.repeat.lastCompletedDeadline, original.deadline);
  assert.equal(next.alertAt, undefined);
  assert.deepEqual(next.deadlineReminder, original.deadlineReminder);
  assert.equal(completeWork(next).deadline, '2028-03-31');
  const changedInterval = repeatAfterEdit(next, next.deadline, { frequency: 'monthly', interval: 2 });
  assert.equal(nextDeadline(next.deadline, changedInterval), '2028-04-30');
  assert.equal(nextDeadline('2028-12-30', { frequency: 'daily', interval: 2, anchorDay: 30 }), '2029-01-01');
  assert.equal(nextDeadline('2028-12-30', { frequency: 'weekly', interval: 2, anchorDay: 30 }), '2029-01-13');
  const annual = { frequency: 'yearly', interval: 1, anchorDay: 29 };
  assert.equal(nextDeadline('2028-02-29', annual), '2029-02-28');
  assert.equal(nextDeadline('2031-02-28', annual), '2032-02-29');
  assert.equal(nextDeadline('9999-12-31', annual), undefined);
  assert.equal(completeWork(item(2)).execution, 'done');
  assert.throws(() => completeWork({ ...original, overall: 'closed' }), /Reopen/);
  assert.throws(() => itemSchema.parse({ ...original, deadline: undefined }), /needs a deadline/);
});

test('deadline reminders use the saved zone and resolve daylight-saving gaps and folds', () => {
  assert.equal(reminderInstant('2024-03-10', '02:30', 'America/New_York'), '2024-03-10T07:30:00.000Z');
  assert.equal(reminderInstant('2024-11-03', '01:30', 'America/New_York'), '2024-11-03T05:30:00.000Z');
  assert.equal(reminderInstant('2028-02-29', '09:00', 'America/Sao_Paulo'), '2028-02-29T12:00:00.000Z');
  assert.throws(() => itemSchema.parse(item(1, { deadlineReminder: { daysBefore: 0, time: '09:00', zone: 'No/SuchZone' } })), /time zone/);
  assert.throws(() => itemSchema.parse(item(2, { alertAt: '2028-01-01T12:00:00' })));
});

test('notification plans include inherited deadlines and keep dismissal identities stable', () => {
  const rule = { daysBefore: 1, time: '09:00', zone: 'UTC' };
  const state = validateState({ ...emptyState(), items: [
    item(1, { kind: 'project', deadlineReminder: rule, alertAt: '2028-03-01T09:00:00+02:00' }),
    item(2, { parentId: id(1), deadline: '2028-03-02', execution: 'done', deadlineReminder: rule }),
    item(3, { deadline: '2028-03-04', overall: 'closed', deadlineReminder: rule }),
    item(4, { deadlineReminder: rule }),
  ] });
  const plan = planAlerts(state);
  assert.deepEqual(plan.map(({ itemId, kind, at }) => [itemId, kind, at]), [
    [id(1), 'scheduled', '2028-03-01T07:00:00.000Z'], [id(1), 'deadline', '2028-03-01T09:00:00.000Z'],
  ]);
  const adjusted = { ...state, items: [{ ...state.items[0], title: 'Renamed' }, ...state.items.slice(1)] };
  const visible = visibleAlerts(planAlerts(adjusted), { ...emptyNotifications(), dismissed: [plan[0].id] });
  assert.equal(visible.length, 1);
  assert.equal(visible[0].title, 'Renamed');
});

test('merge preserves recurring dates as one edit and accepts unrelated changes', () => {
  const old = itemSchema.parse(item(1, { deadline: '2028-01-31', repeat: { frequency: 'monthly', interval: 1, anchorDay: 31 } }));
  const next = completeWork(old);
  const remote = { ...old, title: 'New title' };
  assert.deepEqual(mergeWorkItemChanges(old, next, remote), { ...next, title: 'New title' });
  assert.deepEqual(mergeWorkItemChanges(old, next, completeWork(old)), next);
  assert.throws(() => mergeWorkItemChanges(old, next, { ...old, deadline: '2028-02-15' }), /recurringSchedule/);
});
