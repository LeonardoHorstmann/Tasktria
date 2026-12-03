// SPDX-License-Identifier: GPL-3.0-only
import { z } from 'zod';
import { dateLabel, dayNumber } from './dates.js';

export const recurrenceFrequencies = ['daily', 'weekly', 'monthly', 'yearly'] as const;
export const repeatRuleSchema = z.strictObject({
  frequency: z.enum(recurrenceFrequencies),
  interval: z.int().positive(),
  anchorDay: z.int().min(1).max(31),
  lastCompletedDeadline: z.iso.date().optional(),
});
export type RepeatRule = z.infer<typeof repeatRuleSchema>;

const wallClock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Enter a time in HH:MM format');
const formatter = (zone: string) => new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
  timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric', era: 'short',
  hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
});
const zone = z.string().min(1).refine(value => {
  try { formatter(value); return !/^[+-]/.test(value); } catch { return false; }
}, 'Enter an IANA time zone such as America/Sao_Paulo or UTC');

export const deadlineReminderSchema = z.strictObject({
  daysBefore: z.int().nonnegative(),
  time: wallClock,
  zone,
});
export const alertTimeSchema = z.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value)), 'Enter a valid alert time')
  .transform(value => new Date(value).toISOString())
  .pipe(z.iso.datetime());

const firstDay = dayNumber('0000-01-01');
const lastDay = dayNumber('9999-12-31');
export function shiftedDate(date: string, days: number): string | undefined {
  const shifted = dayNumber(date) + days;
  return shifted >= firstDay && shifted <= lastDay ? dateLabel(shifted) : undefined;
}

export function nextDeadline(deadline: string, rule: RepeatRule): string | undefined {
  if (rule.frequency === 'daily' || rule.frequency === 'weekly') {
    return shiftedDate(deadline, rule.interval * (rule.frequency === 'weekly' ? 7 : 1));
  }
  const month = Number(deadline.slice(0, 4)) * 12 + Number(deadline.slice(5, 7)) - 1 +
    rule.interval * (rule.frequency === 'yearly' ? 12 : 1);
  if (month >= 120_000) return undefined;
  const year = Math.floor(month / 12);
  const monthIndex = month % 12;
  const next = new Date(0);
  next.setUTCFullYear(year, monthIndex + 1, 0);
  next.setUTCDate(Math.min(next.getUTCDate(), rule.anchorDay));
  return next.toISOString().slice(0, 10);
}

export function reminderInstant(date: string, time: string, zone: string): string | undefined {
  const display = formatter(zone);
  const target = Date.parse(date + 'T' + time + ':00Z');
  const localMillis = (instant: number) => {
    const parts = Object.fromEntries(display.formatToParts(instant).map(({ type, value }) => [type, value]));
    const local = new Date(0);
    const year = Number(parts.year);
    local.setUTCFullYear(parts.era === 'BC' ? 1 - year : year, Number(parts.month) - 1, Number(parts.day));
    local.setUTCHours(Number(parts.hour), Number(parts.minute), Number(parts.second));
    return local.getTime();
  };
  // Compare both sides of transitions. Choose the earlier instant in a fold and move forward through a gap.
  const samples = [target - 172_800_000, target, target + 172_800_000];
  const candidates = samples.map(sample => target - (localMillis(sample) - sample))
    .map(instant => ({ instant, local: localMillis(instant) }))
    .filter(candidate => candidate.local >= target)
    .sort((a, b) => a.local - b.local || a.instant - b.instant);
  const instant = candidates[0]?.instant;
  if (instant === undefined) return undefined;
  const parsed = alertTimeSchema.safeParse(new Date(instant).toISOString());
  return parsed.success ? parsed.data : undefined;
}
