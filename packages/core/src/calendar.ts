// SPDX-License-Identifier: GPL-3.0-only
import { z } from 'zod';
import { dateLabel, dayNumber } from './dates.js';
import { deadlineSchema, type WorkItem } from './model.js';
import type { WorkSchedule } from './schedule.js';

export const calendarPeriods = ['day', 'week', 'month', 'custom'] as const;
export const calendarSettingsSchema = z.union([
  z.strictObject({ period: z.enum(['day', 'week', 'month']), date: deadlineSchema.optional() }),
  z.strictObject({ period: z.literal('custom'), from: deadlineSchema, to: deadlineSchema, page: z.int().min(1).optional() })
    .refine(({ from, to }) => from <= to, { message: 'The calendar end date must be on or after its start date', path: ['to'] }),
]);
export type CalendarSettings = z.infer<typeof calendarSettingsSchema>;
export const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const firstDay = dayNumber('0000-01-01');
const lastDay = dayNumber('9999-12-31');
const customPageDays = 31;
const mondayOffset = (day: number) => ((day + 3) % 7 + 7) % 7;

function calendarWindow(settings: CalendarSettings, today: string) {
  if (settings.period === 'custom') {
    const from = dayNumber(settings.from);
    const to = dayNumber(settings.to);
    const page = settings.page ?? 1;
    const pages = Math.ceil((to - from + 1) / customPageDays);
    if (page > pages) throw new Error('Calendar page is outside the selected date range.');
    const start = from + (page - 1) * customPageDays;
    return {
      start, end: Math.min(to, start + customPageDays - 1), page, pages,
      previous: page > 1 ? { ...settings, page: page - 1 } : undefined,
      next: page < pages ? { ...settings, page: page + 1 } : undefined,
    };
  }

  const date = settings.date ?? today;
  const anchor = dayNumber(date);
  let start = anchor;
  let end = anchor;
  if (settings.period === 'week') {
    start = anchor - mondayOffset(anchor);
    end = start + 6;
  } else if (settings.period === 'month') {
    start = dayNumber(date.slice(0, 7) + '-01');
    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7));
    const monthEnd = new Date(0);
    monthEnd.setUTCFullYear(year, month, 0);
    end = dayNumber(monthEnd.toISOString().slice(0, 10));
  }
  return {
    start: Math.max(start, firstDay), end: Math.min(end, lastDay),
    previous: start > firstDay ? { ...settings, date: dateLabel(start - 1) } : undefined,
    next: end < lastDay ? { ...settings, date: dateLabel(end + 1) } : undefined,
  };
}

export interface CalendarEntry {
  item: WorkItem;
  starts: boolean;
  due: boolean;
  group?: string;
}

interface CalendarItem {
  item: WorkItem;
  group?: string;
}

export function buildCalendar(
  settings: CalendarSettings,
  today: string,
  items: readonly CalendarItem[],
  schedules: ReadonlyMap<string, WorkSchedule>,
) {
  const window = calendarWindow(settings, today);
  const days = Array.from({ length: window.end - window.start + 1 }, (_, index) => {
    const day = window.start + index;
    return { date: dateLabel(day), weekday: mondayOffset(day), entries: [] as CalendarEntry[] };
  });
  let count = 0;
  for (const { item, group } of items) {
    const schedule = schedules.get(item.id);
    const first = schedule?.startDate ?? schedule?.deadline;
    const last = schedule?.deadline ?? schedule?.startDate;
    if (!first || !last) continue;
    const start = Math.max(dayNumber(first), window.start);
    const end = Math.min(dayNumber(last), window.end);
    if (start > end) continue;
    count++;
    for (let day = start; day <= end; day++) {
      const cell = days[day - window.start]!;
      cell.entries.push({
        item, starts: cell.date === schedule?.startDate, due: cell.date === schedule?.deadline,
        ...(group !== undefined && { group }),
      });
    }
  }
  return {
    period: settings.period, from: days[0]!.date, to: days[days.length - 1]!.date,
    days, count, previous: window.previous, next: window.next, page: window.page, pages: window.pages,
  };
}

export type Calendar = ReturnType<typeof buildCalendar>;
