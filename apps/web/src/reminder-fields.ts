// SPDX-License-Identifier: GPL-3.0-only
import { deadlineReminderSchema, recurrenceFrequencies, repeatAfterEdit, type WorkItem } from '@tasktria/core';

function deviceTime(iso: string) {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export class ReminderFields {
  private readonly frequency: HTMLSelectElement;
  private readonly interval: HTMLInputElement;
  private readonly days: HTMLInputElement;
  private readonly time: HTMLInputElement;
  private readonly zone: HTMLInputElement;
  private readonly alert: HTMLInputElement;
  private readonly completed: HTMLElement;

  constructor(private readonly root: HTMLDetailsElement) {
    this.frequency = this.control('#repeat-frequency');
    this.interval = this.control('#repeat-interval');
    this.days = this.control('#reminder-days');
    this.time = this.control('#reminder-time');
    this.zone = this.control('#reminder-zone');
    this.alert = this.control('#one-time-alert');
    this.completed = this.control('#last-occurrence');
    this.frequency.addEventListener('change', () => { this.interval.disabled = !this.frequency.value; });
    this.days.addEventListener('input', () => { this.time.required = this.zone.required = !!this.days.value; });
  }

  private control<T extends HTMLElement>(selector: string): T {
    const element = this.root.querySelector<T>(selector);
    if (!element) throw new Error('Missing reminder control ' + selector);
    return element;
  }

  render(item: WorkItem) {
    this.root.open = !!(item.repeat || item.deadlineReminder || item.alertAt);
    this.frequency.value = item.repeat?.frequency ?? '';
    this.interval.value = String(item.repeat?.interval ?? 1);
    this.interval.disabled = !item.repeat;
    this.days.value = item.deadlineReminder?.daysBefore.toString() ?? '';
    this.time.value = item.deadlineReminder?.time ?? '09:00';
    this.zone.value = item.deadlineReminder?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    this.time.required = this.zone.required = !!item.deadlineReminder;
    this.alert.value = item.alertAt ? deviceTime(item.alertAt) : '';
    const completed = item.repeat?.lastCompletedDeadline;
    this.completed.hidden = !completed;
    this.completed.textContent = completed ? 'Last completed occurrence · ' + completed : '';
  }

  values(item: WorkItem, deadline?: string) {
    const frequency = recurrenceFrequencies.find(value => value === this.frequency.value);
    const repeat = repeatAfterEdit(item, deadline, frequency ? { frequency, interval: this.interval.valueAsNumber } : undefined);
    let alertAt = item.alertAt;
    if (!this.alert.value) alertAt = undefined;
    else if (!alertAt || this.alert.value !== deviceTime(alertAt)) {
      const date = new Date(this.alert.value);
      if (!Number.isFinite(date.getTime())) throw new Error('Enter a valid date and time for the alert.');
      alertAt = date.toISOString();
    }
    const reminder = this.days.value ? deadlineReminderSchema.safeParse({
      daysBefore: this.days.valueAsNumber, time: this.time.value, zone: this.zone.value.trim(),
    }) : undefined;
    if (reminder && !reminder.success) throw new Error(reminder.error.issues[0]?.message ?? 'Check the deadline reminder settings.');
    return { repeat, alertAt, deadlineReminder: reminder?.data };
  }
}
