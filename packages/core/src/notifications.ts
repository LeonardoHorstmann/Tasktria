// SPDX-License-Identifier: GPL-3.0-only
import { z } from 'zod';
import { dayNumber } from './dates.js';
import { itemSchema, type State, type WorkItem } from './model.js';
import { nextDeadline, reminderInstant, shiftedDate, type RepeatRule } from './reminder-rules.js';
import { workSchedules } from './schedule.js';

type RepeatSettings = Pick<RepeatRule, 'frequency' | 'interval'>;

export function repeatAfterEdit(item: WorkItem, deadline: string | undefined, rule: RepeatSettings | undefined): RepeatRule | undefined {
  if (!rule) return undefined;
  if (!deadline) throw new Error('Set a deadline before repeating this work item.');
  if (deadline === item.deadline && rule.frequency === item.repeat?.frequency && rule.interval === item.repeat.interval) {
    return item.repeat;
  }
  const completed = item.repeat?.lastCompletedDeadline;
  const oldAnchor = deadline === item.deadline ? item.repeat?.anchorDay : undefined;
  return {
    ...rule, anchorDay: oldAnchor ?? Number(deadline.slice(-2)),
    ...(completed && completed < deadline && { lastCompletedDeadline: completed }),
  };
}

export function completeWork(item: WorkItem): WorkItem {
  if (!item.repeat) return itemSchema.parse({ ...item, execution: 'done' });
  if (item.overall === 'closed') throw new Error('Reopen this work item before completing an occurrence.');
  const previous = item.deadline!;
  const deadline = nextDeadline(previous, item.repeat);
  if (!deadline) throw new Error('The next deadline is outside the supported calendar.');
  const elapsed = dayNumber(deadline) - dayNumber(previous);
  const startDate = item.startDate && shiftedDate(item.startDate, elapsed);
  const next = {
    ...item, ...(startDate && { startDate }), deadline, execution: 'planned',
    repeat: { ...item.repeat, lastCompletedDeadline: previous },
  };
  delete next.alertAt;
  return itemSchema.parse(next);
}

export type AlertKind = 'deadline' | 'scheduled';
export interface Alert {
  id: string;
  itemId: string;
  title: string;
  at: string;
  kind: AlertKind;
}

export function planAlerts(state: State): Alert[] {
  const schedules = workSchedules(state.items);
  const alerts: Alert[] = [];
  for (const item of state.items) {
    if (item.overall === 'closed' || item.execution === 'done') continue;
    const add = (kind: AlertKind, at: string) => {
      alerts.push({ id: `${item.id}/${kind}/${at}`, itemId: item.id, title: item.title, kind, at });
    };
    if (item.alertAt) add('scheduled', item.alertAt);
    const deadline = schedules.get(item.id)?.deadline;
    const reminder = item.deadlineReminder;
    if (!deadline || !reminder) continue;
    const date = shiftedDate(deadline, -reminder.daysBefore);
    const at = date && reminderInstant(date, reminder.time, reminder.zone);
    if (at) add('deadline', at);
  }
  return alerts.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : a.id.localeCompare(b.id));
}

const alertId = z.string().min(1);
export const notificationStateSchema = z.strictObject({
  popups: z.boolean(),
  dismissed: z.array(alertId),
  delivered: z.array(alertId),
});
export type NotificationState = z.infer<typeof notificationStateSchema>;
export const emptyNotifications = (): NotificationState => ({ popups: false, dismissed: [], delivered: [] });

export interface NotificationStore {
  readNotifications(): Promise<NotificationState>;
  updateNotifications(change: (state: NotificationState) => NotificationState): Promise<NotificationState>;
}

export function visibleAlerts(plan: readonly Alert[], state: NotificationState) {
  const dismissed = new Set(state.dismissed);
  return plan.filter(alert => !dismissed.has(alert.id));
}
