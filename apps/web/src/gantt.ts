// SPDX-License-Identifier: GPL-3.0-only
import type { ganttTimeline, QueryGroup, WorkItem } from '@tasktria/core';

export function renderGantt(
  list: HTMLElement,
  timeline: ReturnType<typeof ganttTimeline>,
  groups: QueryGroup[] | undefined,
  workspace: WorkItem[],
  openItem: (item: WorkItem) => void,
) {
  const nodes: HTMLElement[] = [];
  const names = new Map(workspace.map(item => [item.id, item.title]));
  const groupStarts = new Map(groups?.map(group => [group.items[0]!.id, group.label]));
  if (timeline.range) {
    const header = document.createElement('li');
    header.className = 'gantt-axis';
    header.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = 'Work item';
    const ticks = document.createElement('div');
    ticks.className = 'gantt-ticks';
    for (const tick of timeline.range.ticks) {
      const entry = document.createElement('time');
      entry.dateTime = tick.date;
      entry.textContent = tick.date;
      entry.style.left = tick.offset * 100 + '%';
      ticks.append(entry);
    }
    header.append(label, ticks);
    nodes.push(header);
  }
  for (const row of timeline.rows) {
    const group = groupStarts.get(row.item.id);
    if (group) {
      const section = document.createElement('li');
      const title = document.createElement('h2');
      title.textContent = group;
      section.append(title);
      nodes.push(section);
    }
    const entry = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gantt-row';
    button.addEventListener('click', () => openItem(row.item));
    const identity = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = row.item.title;
    const dates = document.createElement('small');
    dates.textContent = row.invalidRange ? 'Start follows deadline'
      : [row.startDate, row.deadline].filter(Boolean).join(' → ') || 'Unscheduled';
    identity.append(title, dates);
    if (row.item.dependencyIds?.length) {
      const unfinished = new Set(row.unfinishedDependencyIds);
      const dependencies = document.createElement('small');
      dependencies.textContent = 'Dependencies: ' + row.item.dependencyIds.map(id => {
        const name = names.get(id) ?? id;
        return unfinished.has(id) ? name + ' (waiting)' : name + ' (done)';
      }).join(', ');
      identity.append(dependencies);
    }
    const track = document.createElement('span');
    track.className = 'gantt-track';
    track.setAttribute('aria-hidden', 'true');
    if (row.bar) {
      const bar = document.createElement('span');
      bar.className = row.bar.marker ? 'gantt-bar marker' : 'gantt-bar';
      bar.dataset.kind = row.item.kind;
      bar.style.left = (row.bar.offset + (row.bar.marker ? row.bar.width / 2 : 0)) * 100 + '%';
      bar.style.width = row.bar.width * 100 + '%';
      track.append(bar);
    }
    button.append(identity, track);
    entry.append(button);
    nodes.push(entry);
  }
  list.replaceChildren(...nodes);
}
