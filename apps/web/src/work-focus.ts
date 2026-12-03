// SPDX-License-Identifier: GPL-3.0-only
import type { WorkItem } from '@tasktria/core';

export type OpenWorkItem = (item: WorkItem, opener: HTMLButtonElement) => void;

export function workItemButton(item: WorkItem, className: string, open: OpenWorkItem) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.dataset.itemId = item.id;
  button.addEventListener('click', () => open(item, button));
  return button;
}

export function restoreWorkFocus(list: HTMLElement, previous: HTMLElement) {
  const { itemId, calendarDate } = previous.dataset;
  const matches = Array.from(list.querySelectorAll<HTMLButtonElement>('button[data-item-id]'))
    .filter(button => button.dataset.itemId === itemId);
  const matchingDate = matches.find(button => button.dataset.calendarDate === calendarDate);
  (matchingDate ?? matches[0] ?? list).focus({ preventScroll: true });
}
