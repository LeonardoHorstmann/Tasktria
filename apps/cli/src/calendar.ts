// SPDX-License-Identifier: GPL-3.0-only
import { weekdays, type Calendar } from '@tasktria/core';
import { terminalText } from './output.js';

export function printCalendar(calendar: Calendar) {
  const range = calendar.from === calendar.to ? calendar.from : calendar.from + ' to ' + calendar.to;
  const page = calendar.pages && calendar.pages > 1 ? ` · Page ${calendar.page} of ${calendar.pages}` : '';
  const lines = [range + page];
  if (calendar.count === 0) lines.push('No scheduled work in this period.');
  for (const day of calendar.days) {
    if (!day.entries.length) continue;
    lines.push('', `${weekdays[day.weekday]} ${day.date}`);
    for (const { item, group, starts, due } of day.entries) {
      const label = starts && due ? 'starts and due' : starts ? 'starts' : due ? 'due' : '';
      const details = [item.kind, label, group].filter(Boolean).join(' · ');
      lines.push(`  ${terminalText(item.title)} (${terminalText(details)})`);
    }
  }
  process.stdout.write(lines.join('\n') + '\n');
}
