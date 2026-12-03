// SPDX-License-Identifier: GPL-3.0-only
import type { State } from '@tasktria/core';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function renderComments(container: HTMLElement, state: State, itemId: string) {
  const comments = state.comments.filter(comment => comment.itemId === itemId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  if (!comments.length) {
    const text = document.createElement('li');
    text.className = 'aux';
    text.textContent = 'No comments yet.';
    container.replaceChildren(text);
    return;
  }
  container.replaceChildren(...comments.map(comment => {
    const entry = document.createElement('li');
    const body = document.createElement('p');
    body.textContent = comment.body;
    const time = document.createElement('time');
    time.dateTime = comment.createdAt;
    time.textContent = dateFormat.format(new Date(comment.createdAt));
    entry.append(body, time);
    return entry;
  }));
}
