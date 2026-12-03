// SPDX-License-Identifier: GPL-3.0-only
import type { Change, ConflictReview, Side } from '@tasktria/core';

function label(change: Change) {
  switch (change.entity) {
    case 'item': return change.value.title;
    case 'comment': return 'Comment';
    case 'remove-item': return 'Remove work item';
    case 'remove-category': return 'Remove category';
    default: return change.value.name;
  }
}

function comparable(change: Change | null | undefined) {
  if (!change) return {};
  const values: Record<string, unknown> = { ...change.value };
  delete values.id;
  return values;
}

function readable(change: Change | null | undefined, fields: readonly string[]) {
  if (change === undefined) return 'This option would make the workspace invalid.';
  if (change === null) return 'No record';
  if (change.entity === 'remove-item' || change.entity === 'remove-category') return label(change);
  const values = comparable(change);
  return fields.map(field => {
    const value = values[field];
    const heading = field.replace(/([a-z])([A-Z])/g, '$1 $2');
    return heading.charAt(0).toUpperCase() + heading.slice(1) + ': ' +
      (value === undefined ? '—' : typeof value === 'string' ? value : JSON.stringify(value));
  }).join('\n') || label(change);
}

export function renderConflicts(
  list: HTMLElement,
  reviews: readonly ConflictReview[],
  choose: (reviewId: string, side: Side) => void,
) {
  if (reviews.length === 0) {
    const text = document.createElement('p');
    text.textContent = 'There are no pending conflicts.';
    list.replaceChildren(text);
    return;
  }
  list.replaceChildren(...reviews.map(review => {
    const article = document.createElement('article');
    article.className = 'conflict';
    const heading = document.createElement('h3');
    heading.textContent = review.local.entity.startsWith('remove-') && review.base
      ? label(review.local) + ' · ' + label(review.base)
      : label(review.local);
    const reason = document.createElement('p');
    reason.textContent = review.reason;
    const previews = document.createElement('div');
    previews.className = 'conflict-preview';
    const local = comparable(review.outcomes.local ?? review.local);
    const remote = comparable(review.outcomes.remote);
    const fields = [...new Set([...Object.keys(local), ...Object.keys(remote)])]
      .filter(key => JSON.stringify(local[key]) !== JSON.stringify(remote[key]));
    const controls = document.createElement('div');
    controls.className = 'conflict-controls';

    for (const [side, name] of [['local', 'Keep local'], ['remote', 'Keep GitHub']] as const) {
      const section = document.createElement('section');
      const title = document.createElement('h4');
      title.textContent = side === 'local' ? 'Local outcome' : 'GitHub outcome';
      const content = document.createElement('pre');
      content.textContent = readable(review.outcomes[side], fields);
      section.append(title, content);
      previews.append(section);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.dataset.side = side;
      button.textContent = name;
      button.disabled = review.choice !== undefined || review.outcomes[side] === undefined;
      button.addEventListener('click', () => choose(review.id, side));
      controls.append(button);
    }

    if (review.choice) {
      const staged = document.createElement('p');
      staged.textContent = 'Choice saved. Waiting for synchronization.';
      controls.append(staged);
    }
    article.append(heading, reason, previews, controls);
    return article;
  }));
}
