// SPDX-License-Identifier: GPL-3.0-only
import type { ganttTimeline, GanttBar, QueryGroup, WorkItem } from '@tasktria/core';

function terminalText(value: string) {
  return value.replace(/[\p{Cc}\u2028-\u202e\u2066-\u2069]/gu, ' ');
}

function plot(bar?: GanttBar) {
  const columns = 32;
  if (!bar) return ' '.repeat(columns);
  const start = Math.floor(bar.offset * columns);
  const end = Math.min(columns, Math.max(start + 1, Math.ceil((bar.offset + bar.width) * columns - 1e-9)));
  const shape = bar.marker ? ' '.repeat(Math.floor((end - start - 1) / 2)) + '*' : '='.repeat(end - start);
  return (' '.repeat(start) + shape).padEnd(columns);
}

export function printTimeline(timeline: ReturnType<typeof ganttTimeline>, groups: QueryGroup[] | undefined, items: WorkItem[]) {
  const lines: string[] = [];
  const names = new Map(items.map(item => [item.id, item.title]));
  const groupStarts = new Map(groups?.map(group => [group.items[0]!.id, group.label]));
  if (timeline.range) lines.push(`${timeline.range.startDate}            ${timeline.range.deadline}`);
  for (const row of timeline.rows) {
    const group = groupStarts.get(row.item.id);
    if (group) lines.push(terminalText(group));
    const dates = row.invalidRange ? 'Start follows deadline' : `${row.startDate ?? '—'} to ${row.deadline ?? '—'}`;
    const blockers = row.unfinishedDependencyIds.map(id => names.get(id) ?? id);
    const status = blockers.length ? ' | waiting for ' + blockers.join(', ') : '';
    lines.push(`|${plot(row.bar)}| ${terminalText(row.item.title)} (${dates})${terminalText(status)}`);
  }
  process.stdout.write((lines.join('\n') || 'No work items match this view.') + '\n');
}
