// SPDX-License-Identifier: GPL-3.0-only
import type { WorkItem } from './model.js';

export interface WorkSchedule {
  startDate?: string | undefined;
  deadline?: string | undefined;
  unfinishedDependencyIds: string[];
}

interface Dates {
  startDate?: string;
  deadline?: string;
}

export function workSchedules(items: readonly WorkItem[]): Map<string, WorkSchedule> {
  const byId = new Map(items.map(item => [item.id, item]));
  const remainingChildren = new Map<string, number>();
  for (const { parentId } of items) {
    if (parentId) remainingChildren.set(parentId, (remainingChildren.get(parentId) ?? 0) + 1);
  }
  const remaining = items.filter(item => !remainingChildren.has(item.id));
  const descendants = new Map<string, Dates>();
  const schedules = new Map<string, WorkSchedule>();
  for (let index = 0; index < remaining.length; index++) {
    const item = remaining[index]!;
    const dates = descendants.get(item.id) ?? {};
    schedules.set(item.id, {
      startDate: item.startDate ?? dates.startDate,
      deadline: item.deadline ?? dates.deadline,
      unfinishedDependencyIds: (item.dependencyIds ?? []).filter(id => byId.get(id)?.execution !== 'done'),
    });
    const parent = item.parentId ? byId.get(item.parentId) : undefined;
    if (!parent) continue;
    const bounds = descendants.get(parent.id) ?? {};
    for (const start of [item.startDate, dates.startDate]) {
      if (start && (!bounds.startDate || start < bounds.startDate)) bounds.startDate = start;
    }
    for (const end of [item.deadline, dates.deadline]) {
      if (end && (!bounds.deadline || end > bounds.deadline)) bounds.deadline = end;
    }
    descendants.set(parent.id, bounds);
    const count = remainingChildren.get(parent.id)! - 1;
    remainingChildren.set(parent.id, count);
    if (count === 0) remaining.push(parent);
  }
  return schedules;
}

const dayMs = 86_400_000;
const dayNumber = (date: string) => Date.parse(date + 'T00:00:00Z') / dayMs;
const dateLabel = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);

export type GanttBar = { offset: number; width: number; marker: boolean };
export interface GanttRow extends WorkSchedule {
  item: WorkItem;
  invalidRange: boolean;
  bar?: GanttBar;
}

export function ganttTimeline(items: readonly WorkItem[], schedules: ReadonlyMap<string, WorkSchedule>) {
  const rows: GanttRow[] = items.map(item => {
    const dates = schedules.get(item.id)!;
    return { item, ...dates, invalidRange: !!(dates.startDate && dates.deadline && dates.startDate > dates.deadline) };
  });
  let first = Infinity;
  let last = -Infinity;
  for (const { startDate, deadline, invalidRange } of rows) {
    if (invalidRange) continue;
    for (const date of [startDate, deadline]) {
      if (!date) continue;
      const day = dayNumber(date);
      first = Math.min(first, day);
      last = Math.max(last, day);
    }
  }
  if (!Number.isFinite(first)) return { rows, range: undefined };
  const days = last - first + 1;
  for (const row of rows) {
    const start = row.startDate ?? row.deadline;
    const end = row.deadline ?? start;
    if (!start || !end || row.invalidRange) continue;
    row.bar = {
      offset: (dayNumber(start) - first) / days,
      width: (dayNumber(end) - dayNumber(start) + 1) / days,
      marker: !row.startDate || !row.deadline,
    };
  }
  const tickCount = Math.min(5, days);
  const ticks = Array.from({ length: tickCount }, (_, index) => {
    const elapsed = Math.round(index * (days - 1) / Math.max(1, tickCount - 1));
    return { date: dateLabel(first + elapsed), offset: (elapsed + 0.5) / days };
  });
  return { rows, range: { startDate: dateLabel(first), deadline: dateLabel(last), days, ticks } };
}
