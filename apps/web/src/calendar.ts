// SPDX-License-Identifier: GPL-3.0-only
import { weekdays, type Calendar } from '@tasktria/core';
import { workItemButton, type OpenWorkItem } from './work-focus.js';

const compactDate = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

export function renderCalendar(list: HTMLElement, calendar: Calendar, today: string, openItem: OpenWorkItem) {
  const content = document.createDocumentFragment();
  if (calendar.period === 'month' || calendar.period === 'week') {
    for (let index = 0; index < (calendar.days[0]?.weekday ?? 0); index++) {
      const spacer = document.createElement('li');
      spacer.className = 'calendar-spacer';
      spacer.setAttribute('aria-hidden', 'true');
      content.append(spacer);
    }
  }
  for (const day of calendar.days) {
    if (calendar.period === 'custom' && day.entries.length === 0) continue;
    const cell = document.createElement('li');
    cell.className = 'calendar-day';
    cell.classList.toggle('calendar-vacant', day.entries.length === 0);
    const heading = document.createElement('h2');
    const date = document.createElement('time');
    date.dateTime = day.date;
    date.textContent = compactDate.format(new Date(day.date + 'T00:00:00Z'));
    if (day.date === today) date.setAttribute('aria-current', 'date');
    heading.append(date);
    cell.append(heading);
    if (day.entries.length) {
      const entries = document.createElement('ul');
      for (const { item, starts, due, group } of day.entries) {
        const row = document.createElement('li');
        const button = workItemButton(item, 'calendar-entry', openItem);
        button.dataset.calendarDate = day.date;
        const title = document.createElement('strong');
        title.textContent = item.title;
        button.append(title);
        const milestone = starts && due ? 'Starts and due' : starts ? 'Starts' : due ? 'Due' : '';
        const details = [item.kind === 'project' && 'Project', milestone, group].filter(Boolean).join(' · ');
        if (details) {
          const subtitle = document.createElement('small');
          subtitle.textContent = details;
          button.append(subtitle);
        }
        row.append(button);
        entries.append(row);
      }
      cell.append(entries);
    }
    content.append(cell);
  }
  list.replaceChildren(content);
}

export function renderWeekdays(heading: HTMLElement) {
  heading.replaceChildren(...weekdays.map(day => {
    const label = document.createElement('span');
    label.textContent = day;
    return label;
  }));
}
