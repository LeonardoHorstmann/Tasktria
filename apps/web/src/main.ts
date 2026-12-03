// SPDX-License-Identifier: GPL-3.0-only
import {
  builtInViews, createWorkItem, executeView, executions, fieldSchema, fieldTypes, importances, itemSchema, overallStatuses, queryFields,
  removeItem, resolveConflict, sameDependencies, SyncSession, workSchedules, type ConflictReview, type Removal, type SavedView, type Side,
  type State, type SyncResult, type ViewPreset, type WorkItem, type WorkSchedule,
} from '@tasktria/core';
import { discoverGitHubTarget, GitHubTransport, gitHubTargetSchema, type GitHubTarget } from '@tasktria/github';
import { IndexedDbStore } from '@tasktria/local-web';
import { renderConflicts } from './conflicts.js';
import { renderComments } from './comments.js';
import { ItemFields, mergeItemFields } from './item-fields.js';
import { renderGantt } from './gantt.js';
import { canRememberToken, isAndroid, recoverToken, rememberToken, removeToken } from './credentials.js';

function element<T extends HTMLElement>(selector: string): T {
  const match = document.querySelector<T>(selector);
  if (!match) throw new Error('Missing UI element ' + selector);
  return match;
}

const selector = '#views [data-view]';
const viewButtons = document.querySelectorAll<HTMLButtonElement>(selector);
const heading = element('#heading');
const profile = element('#profile');
const status = element('#sync-status');
const category = element<HTMLSelectElement>('#category');
const days = element<HTMLSelectElement>('#days');
const filterField = element<HTMLSelectElement>('#filter-field');
const filterOperator = element<HTMLSelectElement>('#filter-operator');
const filterValue = element<HTMLInputElement>('#filter-value');
const filterExpression = element<HTMLInputElement>('#filter-expression');
const sortField = element<HTMLSelectElement>('#sort-field');
const sortDirection = element<HTMLSelectElement>('#sort-direction');
const groupField = element<HTMLSelectElement>('#group-field');
const savedView = element<HTMLSelectElement>('#saved-view');
const removeView = element<HTMLButtonElement>('#remove-view');
const viewName = element<HTMLInputElement>('#view-name');
const viewError = element('#view-error');
const items = element('#items');
const listHeading = element('#list-heading');
const toggleGantt = element('#toggle-gantt');
const empty = element('#empty');
const create = element<HTMLButtonElement>('#create');
const createCategory = element<HTMLButtonElement>('#create-category');
const renameCategory = element<HTMLButtonElement>('#rename-category');
const removeCategoryButton = element<HTMLButtonElement>('#remove-category');
const categoryEditor = element<HTMLDialogElement>('#category-editor');
const categoryForm = element<HTMLFormElement>('#category-form');
const categoryError = element('#category-error');
const settingsButton = element<HTMLButtonElement>('#connection');
const workspaceError = element('#workspace-error');
const editor = element<HTMLDialogElement>('#editor');
const itemForm = element<HTMLFormElement>('#item-form');
const saveItem = element<HTMLButtonElement>('#save-item');
const promoteItem = element<HTMLButtonElement>('#promote-item');
const editorError = element('#editor-error');
const itemFieldSection = element<HTMLDetailsElement>('#item-fields');
const itemFields = new ItemFields(element('#item-field-list'));
const dependencySection = element<HTMLDetailsElement>('#item-dependencies');
const dependencyList = element('#dependency-list');
const projectSchedule = element('#project-schedule');
const manageFields = element<HTMLButtonElement>('#manage-fields');
const fieldEditor = element<HTMLDialogElement>('#field-editor');
const fieldForm = element<HTMLFormElement>('#field-form');
const fieldDefinitions = element('#field-definitions');
const fieldError = element('#field-error');
const openComments = element<HTMLButtonElement>('#open-comments');
const removeItemButton = element<HTMLButtonElement>('#remove-item');
const removalEditor = element<HTMLDialogElement>('#removal-editor');
const removalForm = element<HTMLFormElement>('#removal-form');
const removalError = element('#removal-error');
const commentEditor = element<HTMLDialogElement>('#comment-editor');
const commentForm = element<HTMLFormElement>('#comment-form');
const commentList = element('#comment-list');
const commentError = element('#comment-error');
const settings = element<HTMLDialogElement>('#settings');
const syncForm = element<HTMLFormElement>('#sync-form');
const settingsError = element('#settings-error');
const disconnect = element<HTMLButtonElement>('#disconnect');
const remember = element<HTMLInputElement>('#remember-token');
element('#remember-token-label').hidden = !canRememberToken;
if (canRememberToken) {
  element('#token-help').textContent = 'You can save the token in encrypted storage on this Android device.';
}

const conflicts = element<HTMLDialogElement>('#conflicts');
const reviewButton = element<HTMLButtonElement>('#review-conflicts');
const list = element('#conflict-list');
const conflictError = element('#conflict-error');
let shownReviews = '';
const connectionChoice = 'tasktria.web.target.v1';

let preset: ViewPreset = { view: 'all' };
let soonDays: ViewPreset['days'];
let savedViews: SavedView[] = [];
let savedViewId = '';
let base: WorkItem | undefined;
let categoryBase: State['categories'][number] | undefined;
let commentItemId: string | undefined;
let removal: { change: Removal; reviewed: WorkItem | State['categories'][number] } | undefined;
let state: State | undefined;
let store: IndexedDbStore | undefined;
let target: GitHubTarget | undefined;
let session: SyncSession | undefined;
let forgetToken: (() => void) | undefined;
let busy = false;

function formControl<T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(form: HTMLFormElement, name: string): T {
  const input = form.elements.namedItem(name);
  if (!(input instanceof HTMLElement)) throw new Error('Missing field ' + name);
  return input as T;
}

function message(error: unknown) {
  if (!(error instanceof Error)) return 'Operation failed. Try again.';
  return error.name === 'ZodError' ? 'Check the supplied values and try again.' : error.message;
}

function replaceOptions(select: HTMLSelectElement, rows: { id: string; name: string }[], placeholder?: string) {
  const value = select.value;
  const options = rows.map(row => new Option(row.name, row.id));
  if (placeholder !== undefined) options.unshift(new Option(placeholder, ''));
  select.replaceChildren(...options);
  if ([...select.options].some(option => option.value === value)) select.value = value;
}

function titleCase(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function dateToday() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function renderFieldDefinitions() {
  if (!state) return;
  const entries = state.fields.map(field => {
    const entry = document.createElement('li');
    entry.textContent = field.name + ' · ' + titleCase(field.type);
    return entry;
  });
  fieldDefinitions.replaceChildren(...entries);
}

function renderWorkItem(item: WorkItem, names: Map<string, string>, schedule?: WorkSchedule) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'work-item';
    button.addEventListener('click', () => openEditor(item));
    const identity = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = item.title;
    const detail = document.createElement('small');
    detail.textContent = [titleCase(item.kind), item.categoryId && names.get(item.categoryId), item.overall === 'closed' && 'Closed',
      schedule?.unfinishedDependencyIds.length && 'Waiting for dependencies']
      .filter(Boolean).join(' · ');
    identity.append(title, detail);
    const execution = document.createElement('span');
    execution.textContent = titleCase(item.execution);
    const deadline = document.createElement('time');
    if (schedule?.deadline) deadline.dateTime = schedule.deadline;
    deadline.textContent = schedule?.deadline ?? '—';
    button.append(identity, execution, deadline);
    li.append(button);
    return li;
}

function render() {
  if (!state) return;
  replaceOptions(category, state.categories, 'All categories');
  category.value = preset.categoryId ?? '';
  if (!category.value) category.value = '';
  renameCategory.hidden = !category.value;
  removeCategoryButton.hidden = !category.value;
  const fields = queryFields(state.fields);
  replaceOptions(filterField, fields, 'Choose a field');
  replaceOptions(sortField, fields, 'Default order');
  replaceOptions(groupField, fields, 'No grouping');
  replaceOptions(savedView, savedViews, 'Choose a saved view');
  savedView.value = savedViews.some(row => row.id === savedViewId) ? savedViewId : '';
  removeView.disabled = !savedView.value;
  if (fieldEditor.open) renderFieldDefinitions();
  if (commentEditor.open && commentItemId) renderComments(commentList, state, commentItemId);
  viewError.textContent = '';
  const isGantt = preset.layout === 'gantt';
  listHeading.hidden = isGantt;
  toggleGantt.setAttribute('aria-pressed', String(isGantt));
  items.classList.toggle('gantt', isGantt);
  items.setAttribute('aria-label', isGantt ? 'Gantt schedule' : 'Work items');
  try {
    const result = executeView(state, preset, dateToday());
    const names = new Map(state.categories.map(entry => [entry.id, entry.name]));
    const row = (item: WorkItem) => renderWorkItem(item, names, result.schedules.get(item.id));
    if (result.timeline) {
      renderGantt(items, result.timeline, result.groups, state.items, openEditor);
    } else if (result.groups) {
      items.replaceChildren(...result.groups.map(group => {
        const section = document.createElement('li');
        const title = document.createElement('h2');
        title.textContent = group.label;
        const rows = document.createElement('ul');
        rows.className = 'group-items';
        rows.append(...group.items.map(row));
        section.append(title, rows);
        return section;
      }));
    } else {
      items.replaceChildren(...result.items.map(row));
    }
    empty.hidden = result.items.length > 0;
    empty.textContent = state.items.length === 0 ? 'No work items yet. Create your first task or project.' : 'No work items match this view.';
  } catch (error) {
    items.replaceChildren();
    empty.hidden = true;
    viewError.textContent = message(error);
  }
}

function showPreset(next: ViewPreset, id = '') {
  preset = next;
  if (next.view === 'soon') soonDays = next.days;
  savedViewId = id;
  for (const button of viewButtons) {
    if (button.dataset.view === (next.view ?? 'all')) {
      button.setAttribute('aria-current', 'page');
      heading.textContent = button.textContent;
    } else {
      button.removeAttribute('aria-current');
    }
  }
  days.hidden = next.view !== 'soon';
  element('#days-label').hidden = days.hidden;
  days.value = next.days?.toString() ?? '';
  filterExpression.value = next.where ?? '';
  sortField.value = next.sortBy ?? '';
  sortDirection.value = next.sortDirection ?? 'asc';
  groupField.value = next.groupBy ?? '';
  render();
}

function updateConflicts(reviews: readonly ConflictReview[]) {
  reviewButton.hidden = reviews.length === 0;
  const serialized = JSON.stringify(reviews);
  if (shownReviews !== serialized) {
    shownReviews = serialized;
    renderConflicts(list, reviews, (id, side) => { void stageReview(id, side); });
  }
}

async function stageReview(id: string, side: Side) {
  if (!store || busy) return;
  busy = true;
  conflictError.textContent = '';
  try {
    await resolveConflict(store, id, side);
    session?.wake();
    await refresh();
  } catch (error) {
    conflictError.textContent = message(error);
  } finally {
    busy = false;
  }
}

reviewButton.addEventListener('click', () => {
  if (busy) return;
  conflictError.textContent = '';
  conflicts.showModal();
});

async function refresh() {
  const active = store;
  if (!active) return;
  const [next, checkpoint, views] = await Promise.all([active.read(), active.checkpoint(), active.listViews()]);
  if (active !== store) return;
  state = next;
  savedViews = views;
  updateConflicts(checkpoint.reviews);
  render();
}

function showWorkspace() {
  profile.textContent = target ? target.owner + '/' + target.repository + ' · ' + target.branch : 'Local workspace';
  status.textContent = session ? 'Checking GitHub…' : target ? 'Offline · sign in to sync' : 'Stored in this browser';
  disconnect.hidden = !session && !(canRememberToken && target);
  disconnect.textContent = canRememberToken ? 'Disconnect and forget token' : 'Disconnect';
}

function updateDependencyChoices() {
  const project = formControl(itemForm, 'kind').value === 'project';
  for (const option of dependencyList.querySelectorAll<HTMLInputElement>('input')) {
    option.disabled = project && option.dataset.kind !== 'project' && !option.checked;
  }
}

function renderDependencyChoices(items: WorkItem[], current?: WorkItem) {
  const selected = new Set(current?.dependencyIds);
  const choices = items.filter(item => item.id !== current?.id).map(item => {
    const label = document.createElement('label');
    label.className = 'checkbox';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'dependencyIds';
    input.value = item.id;
    input.checked = selected.has(item.id);
    input.dataset.kind = item.kind;
    label.append(input, document.createTextNode(item.title + ' · ' + titleCase(item.kind) +
      (item.execution === 'done' ? ' · Done' : '')));
    return label;
  });
  dependencyList.replaceChildren(...choices);
  if (!choices.length) dependencyList.textContent = 'No other work items yet.';
  dependencySection.open = selected.size > 0;
  updateDependencyChoices();
}

formControl(itemForm, 'kind').addEventListener('change', updateDependencyChoices);
dependencyList.addEventListener('change', updateDependencyChoices);

function openEditor(item?: WorkItem) {
  if (!state || busy) return;
  base = item;
  promoteItem.hidden = item?.kind !== 'task';
  openComments.hidden = item === undefined;
  removeItemButton.hidden = item === undefined;
  element('#editor-title').textContent = item ? 'Edit item' : 'New item';
  editorError.textContent = '';
  itemForm.reset();
  itemFieldSection.open = item !== undefined && Object.keys(item.customFields).length > 0;
  itemFields.render(state.fields, item?.customFields ?? {});
  const fields = [
    ['execution', executions], ['overall', overallStatuses], ['importance', importances],
  ] as const;
  for (const [name, values] of fields) {
    replaceOptions(formControl(itemForm, name), values.map(value => ({ id: value, name: titleCase(value) })));
  }
  replaceOptions(formControl(itemForm, 'categoryId'), state.categories, 'No category');
  replaceOptions(formControl(itemForm, 'parentId'),
    state.items.filter(row => row.kind === 'project' && row.id !== item?.id).map(row => ({ id: row.id, name: row.title })),
    'No parent');
  const initial = item ?? createWorkItem(crypto.randomUUID(), 'New item');
  for (const name of [
    'title', 'kind', 'execution', 'overall', 'importance', 'startDate', 'deadline', 'estimatedHours', 'description', 'parentId', 'categoryId',
  ] as const) {
    formControl(itemForm, name).value = name === 'title' && !item ? '' : String(initial[name] ?? '');
  }
  renderDependencyChoices(state.items, item);
  const schedule = item?.kind === 'project' ? workSchedules(state.items).get(item.id) : undefined;
  const inherited = [!item?.startDate && schedule?.startDate && 'start ' + schedule.startDate,
    !item?.deadline && schedule?.deadline && 'deadline ' + schedule.deadline].filter(Boolean);
  projectSchedule.hidden = !inherited.length;
  projectSchedule.textContent = inherited.length ? 'From descendants · ' + inherited.join(' · ') : '';
  editor.showModal();
}

create.addEventListener('click', () => openEditor());
itemForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !store) return;
  saveItem.disabled = true;
  promoteItem.disabled = true;
  busy = true;
  editorError.textContent = '';
  try {
    const active = store;
    const previous = base;
    const values = new FormData(itemForm);
    const hours = values.get('estimatedHours');
    const startDate = String(values.get('startDate') ?? '');
    const deadline = String(values.get('deadline') ?? '');
    if (startDate && deadline && startDate > deadline) throw new Error('Start date must be on or before the deadline.');
    const dependencies = values.getAll('dependencyIds').map(String);
    const draft = itemSchema.parse({
      ...(previous ?? createWorkItem(crypto.randomUUID(), String(values.get('title')))),
      ...Object.fromEntries(values),
      ...(event.submitter === promoteItem && { kind: 'project' }),
      estimatedHours: hours ? Number(hours) : undefined,
      startDate: startDate || undefined,
      deadline: deadline || undefined,
      dependencyIds: dependencies.length ? dependencies : undefined,
      categoryId: values.get('categoryId') || undefined,
      parentId: values.get('parentId') || undefined,
      customFields: itemFields.values(),
    });
    await active.commit(current => {
      if (!previous) return { entity: 'item', value: draft };
      const latest = current.items.find(row => row.id === previous.id);
      if (!latest) throw new Error('This work item is no longer available.');
      const fields = ['title', 'kind', 'execution', 'overall', 'importance', 'startDate', 'deadline', 'estimatedHours', 'description',
        'categoryId', 'parentId'] as const;
      const patch = Object.fromEntries(fields.filter(key => draft[key] !== previous[key]).map(key => {
        if (latest[key] !== previous[key] && latest[key] !== draft[key]) {
          throw new Error('This item changed while you were editing. Reopen it to see the latest values.');
        }
        return [key, draft[key]];
      }));
      let dependencyIds = latest.dependencyIds;
      if (!sameDependencies(draft.dependencyIds, previous.dependencyIds)) {
        if (!sameDependencies(latest.dependencyIds, previous.dependencyIds) && !sameDependencies(latest.dependencyIds, draft.dependencyIds)) {
          throw new Error('Dependencies changed while you were editing. Reopen this item to see the latest dependencies.');
        }
        dependencyIds = draft.dependencyIds;
      }
      const customFields = mergeItemFields(previous.customFields, draft.customFields, latest.customFields);
      return { entity: 'item', value: itemSchema.parse({ ...latest, ...patch, dependencyIds, customFields }) };
    });
    session?.wake();
    editor.close();
    await refresh();
  } catch (error) {
    (editor.open ? editorError : workspaceError).textContent = message(error);
  } finally {
    busy = false;
    saveItem.disabled = false;
    promoteItem.disabled = false;
  }
});

function editForm(
  form: HTMLFormElement,
  dialog: HTMLDialogElement,
  errorElement: HTMLElement,
  save: (store: IndexedDbStore, values: FormData) => Promise<void>,
) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!store || busy) return;
    const button = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
    busy = true;
    button.disabled = true;
    errorElement.textContent = '';
    try {
      await save(store, new FormData(form));
      session?.wake();
      await refresh();
    } catch (error) {
      (dialog.open ? errorElement : workspaceError).textContent = message(error);
    } finally {
      busy = false;
      button.disabled = false;
    }
  });
}

function requiredText(values: FormData, name: string, error: string) {
  const value = String(values.get(name) ?? '').trim();
  if (!value) throw new Error(error);
  return value;
}

function openCategory(selected?: State['categories'][number]) {
  if (!store || busy) return;
  categoryBase = selected;
  categoryForm.reset();
  formControl(categoryForm, 'name').value = selected?.name ?? '';
  element('#category-title').textContent = selected ? 'Rename category' : 'New category';
  categoryError.textContent = '';
  categoryEditor.showModal();
}

createCategory.addEventListener('click', () => openCategory());
renameCategory.addEventListener('click', () => {
  const selected = state?.categories.find(row => row.id === category.value);
  if (selected) openCategory(selected);
});
editForm(categoryForm, categoryEditor, categoryError, async (active, values) => {
  const name = requiredText(values, 'name', 'Enter a category name.');
  const previous = categoryBase;
  await active.commit(current => {
    if (!previous) return { entity: 'category', value: { id: crypto.randomUUID(), name } };
    const latest = current.categories.find(row => row.id === previous.id);
    if (!latest || (latest.name !== previous.name && latest.name !== name)) {
      throw new Error('This category changed. Reopen it to see the latest name.');
    }
    return { entity: 'category', value: { ...latest, name } };
  });
  categoryEditor.close();
});

manageFields.addEventListener('click', () => {
  if (!store || busy) return;
  fieldForm.reset();
  replaceOptions(formControl(fieldForm, 'type'), fieldTypes.map(value => ({ id: value, name: titleCase(value) })));
  fieldError.textContent = '';
  renderFieldDefinitions();
  fieldEditor.showModal();
});
editForm(fieldForm, fieldEditor, fieldError, async (active, values) => {
  const name = requiredText(values, 'name', 'Enter a field name.');
  const value = fieldSchema.parse({ id: crypto.randomUUID(), name, type: values.get('type') });
  await active.commit(() => ({ entity: 'field', value }));
  formControl(fieldForm, 'name').value = '';
});

openComments.addEventListener('click', () => {
  if (busy || !base || !state) return;
  commentItemId = base.id;
  element('#comment-item-title').textContent = base.title;
  commentForm.reset();
  commentError.textContent = '';
  renderComments(commentList, state, commentItemId);
  commentEditor.showModal();
});
editForm(commentForm, commentEditor, commentError, async (active, values) => {
  if (!commentItemId) return;
  const body = requiredText(values, 'body', 'Enter a comment.');
  const value = { id: crypto.randomUUID(), itemId: commentItemId, body, createdAt: new Date().toISOString() };
  await active.commit(() => ({ entity: 'comment', value }));
  formControl(commentForm, 'body').value = '';
});

removeCategoryButton.addEventListener('click', () => {
  const selected = state?.categories.find(row => row.id === category.value);
  if (busy || !selected) return;
  removal = { change: { entity: 'remove-category', value: { id: selected.id } }, reviewed: selected };
  element('#removal-title').textContent = 'Remove category';
  element('#removal-description').textContent = `Remove “${selected.name}”? Reassign or uncategorize its items first.`;
  removalError.textContent = '';
  removalEditor.showModal();
});

removeItemButton.addEventListener('click', () => {
  if (busy || !base || !state) return;
  const change = removeItem(state, base.id);
  removal = { change, reviewed: base };
  const count = change.value.comments.length;
  const comments = count === 1 ? ' and its 1 comment' : count > 1 ? ` and its ${count} comments` : '';
  element('#removal-title').textContent = base.kind === 'project' ? 'Remove project' : 'Remove task';
  element('#removal-description').textContent = `Remove “${base.title}”${comments}?` +
    (base.kind === 'project' ? ' Move any children first.' : '');
  removalError.textContent = '';
  removalEditor.showModal();
});

editForm(removalForm, removalEditor, removalError, async active => {
  const selection = removal;
  if (!selection) return;
  const { change, reviewed } = selection;
  await active.commit(current => {
    const latest = change.entity === 'remove-item'
      ? current.items.find(item => item.id === reviewed.id)
      : current.categories.find(entry => entry.id === reviewed.id);
    if (!latest || JSON.stringify(latest) !== JSON.stringify(reviewed)) {
      throw new Error('This record changed. Reopen it and review the current details before removing it.');
    }
    return change;
  });
  removalEditor.close();
  if (change.entity === 'remove-item') editor.close();
  else if (preset.categoryId === change.value.id) showPreset({ ...preset, categoryId: undefined });
});

for (const button of viewButtons) {
  button.addEventListener('click', () => {
    const view = builtInViews.find(value => value === button.dataset.view);
    if (view) showPreset({ ...preset, view, days: view === 'soon' ? soonDays : undefined });
  });
}
category.addEventListener('change', () => showPreset({ ...preset, categoryId: category.value || undefined }));
days.addEventListener('change', () => showPreset({ ...preset, days: days.value === '3' ? 3 : days.value === '7' ? 7 : undefined }));
toggleGantt.addEventListener('click', () => showPreset({ ...preset, layout: preset.layout === 'gantt' ? undefined : 'gantt' }));

element('#filter-add').addEventListener('click', () => {
  if (!state) return;
  const field = queryFields(state.fields).find(field => field.id === filterField.value);
  if (!field) {
    viewError.textContent = 'Choose a field for the condition.';
    return;
  }
  const value = filterValue.value;
  const condition = [field.id, filterOperator.value, field.type === 'text' ? JSON.stringify(value) : value.trim()].join(' ');
  filterExpression.value = [filterExpression.value.trim(), condition].filter(Boolean).join(' AND ');
  filterValue.value = '';
  viewError.textContent = '';
});

function draftPreset(): ViewPreset {
  return {
    ...preset,
    where: filterExpression.value.trim() || undefined,
    sortBy: sortField.value || undefined,
    sortDirection: sortField.value ? (sortDirection.value === 'desc' ? 'desc' : 'asc') : undefined,
    groupBy: groupField.value || undefined,
  };
}

element('#view-filters').addEventListener('submit', event => {
  event.preventDefault();
  if (!state) return;
  try {
    const next = draftPreset();
    executeView(state, next, dateToday());
    showPreset(next);
  } catch (error) {
    viewError.textContent = message(error);
  }
});
element('#clear-view').addEventListener('click', () => {
  showPreset({ view: preset.view, days: preset.days, categoryId: category.value || undefined, layout: preset.layout });
  filterField.value = '';
  filterValue.value = '';
});
savedView.addEventListener('change', () => {
  const entry = savedViews.find(view => view.id === savedView.value);
  if (entry) showPreset(entry.preset, entry.id);
  else {
    savedViewId = '';
    removeView.disabled = true;
  }
});
element('#save-view').addEventListener('submit', async event => {
  event.preventDefault();
  const active = store;
  if (!active || !state || busy) return;
  busy = true;
  try {
    const next = draftPreset();
    executeView(state, next, dateToday());
    const saved = await active.saveView({ id: crypto.randomUUID(), name: viewName.value, preset: next });
    savedViews = await active.listViews();
    viewName.value = '';
    showPreset(saved.preset, saved.id);
  } catch (error) {
    viewError.textContent = message(error);
  } finally {
    busy = false;
  }
});
removeView.addEventListener('click', async () => {
  const active = store;
  const id = savedView.value;
  if (!active || !id || busy) return;
  busy = true;
  try {
    await active.removeView(id);
    savedViews = await active.listViews();
    showPreset(preset);
  } catch (error) {
    viewError.textContent = message(error);
  } finally {
    busy = false;
  }
});

for (const dialog of [settings, editor, categoryEditor, fieldEditor, commentEditor, removalEditor, conflicts]) {
  dialog.querySelector('[data-close]')?.addEventListener('click', () => { if (!busy) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
}

function startSession(active: IndexedDbStore, transport: GitHubTransport) {
  return new SyncSession(active, transport, (delay, work) => {
    const timer = window.setTimeout(() => { void work(); }, delay);
    return () => window.clearTimeout(timer);
  }, result => {
    if (active !== store || !session) return;
    const labels: Record<SyncResult['kind'], string> = {
      current: 'Synced with GitHub', conflict: 'Sync conflict · local edits kept', retry: 'Retrying synchronization…',
    };
    status.textContent = result.kind === 'offline' ? 'Sync paused · local edits kept' : labels[result.kind];
    void refresh().catch(error => { workspaceError.textContent = message(error); });
  }, { pollConflicts: true });
}

function resumeSession(active: IndexedDbStore, connectedTarget: GitHubTarget, supplied: string) {
  let token = supplied;
  forgetToken = () => { token = ''; };
  session = startSession(active, new GitHubTransport(connectedTarget, () => token));
  showWorkspace();
}

async function stopSession() {
  const current = session;
  session = undefined;
  forgetToken?.();
  forgetToken = undefined;
  await current?.close();
}

async function switchWorkspace(nextTarget?: GitHubTarget) {
  const name = nextTarget ? 'tasktria-github:' + nextTarget.repositoryId + ':' + nextTarget.branch : 'tasktria-web-local';
  const next = await IndexedDbStore.open(name);
  let snapshot: State;
  let reviews: ConflictReview[];
  let views: SavedView[];
  try {
    const [loaded, checkpoint, saved] = await Promise.all([next.read(), next.checkpoint(), next.listViews()]);
    snapshot = loaded;
    reviews = checkpoint.reviews;
    views = saved;
    if (nextTarget) localStorage.setItem(connectionChoice, JSON.stringify(nextTarget));
    else localStorage.removeItem(connectionChoice);
  } catch (error) {
    next.close();
    throw error;
  }
  await stopSession();
  store?.close();
  store = next;
  target = nextTarget;
  state = snapshot;
  savedViews = views;
  soonDays = undefined;
  viewName.value = '';
  filterField.value = '';
  filterValue.value = '';
  workspaceError.textContent = '';
  updateConflicts(reviews);
  showWorkspace();
  showPreset({ view: 'all' });
}

settingsButton.addEventListener('click', () => {
  if (busy || !store) return;
  settingsError.textContent = '';
  formControl(syncForm, 'repository').value = target ? target.owner + '/' + target.repository : '';
  formControl(syncForm, 'branch').value = target?.branch ?? 'tasktria-data';
  formControl(syncForm, 'token').value = '';
  remember.checked = false;
  settings.showModal();
});

settings.addEventListener('close', () => { formControl(syncForm, 'token').value = ''; });

syncForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  const button = syncForm.querySelector<HTMLButtonElement>('[type="submit"]')!;
  button.disabled = true;
  settingsError.textContent = '';
  const password = formControl<HTMLInputElement>(syncForm, 'token');
  let token = password.value.trim();
  password.value = '';
  const saveOnDevice = remember.checked;
  try {
    const name = formControl(syncForm, 'repository').value.trim().toLowerCase();
    const branch = formControl(syncForm, 'branch').value.trim();
    const [owner, repository, ...rest] = name.split('/');
    if (!owner || !repository || rest.length) throw new Error('Enter a repository in OWNER/REPOSITORY format.');
    const known = target && [target.owner, target.repository].join('/').toLowerCase() === name;
    const nextTarget = known
      ? { ...target!, branch }
      : await discoverGitHubTarget({ owner, repository, branch }, () => token);
    await new GitHubTransport(nextTarget, () => token).pull();
    await switchWorkspace(nextTarget);
    if (!store) throw new Error('Workspace unavailable.');
    if (saveOnDevice) await rememberToken(nextTarget, token);
    else await removeToken(nextTarget);
    resumeSession(store, nextTarget, token);
    token = '';
    settings.close();
  } catch (error) {
    token = '';
    settingsError.textContent = message(error);
  } finally {
    busy = false;
    button.disabled = false;
  }
});

for (const [id, change] of [
  ['#local', () => switchWorkspace()],
  ['#disconnect', async () => {
    await stopSession();
    showWorkspace();
    if (target) await removeToken(target);
    await refresh();
  }],
] as const) {
  element(id).addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    settingsError.textContent = '';
    try {
      await change();
      settings.close();
    } catch (error) {
      settingsError.textContent = message(error);
    } finally {
      busy = false;
    }
  });
}
window.addEventListener('online', () => session?.wake());
window.addEventListener('focus', () => { if (!busy) void refresh().catch(error => { workspaceError.textContent = message(error); }); });

if (!isAndroid && 'serviceWorker' in navigator) {
  const worker = navigator.serviceWorker;
  const update = element<HTMLButtonElement>('#update-app');
  let controller = worker.controller;
  worker.addEventListener('controllerchange', () => {
    const next = worker.controller;
    if (controller && next && next !== controller) update.hidden = false;
    controller = next;
  });
  update.addEventListener('click', () => {
    if (!busy && ![editor, categoryEditor, fieldEditor, commentEditor, removalEditor, conflicts, settings].some(dialog => dialog.open)) window.location.reload();
  });

  void worker.register(new URL('../sw.js', import.meta.url), { updateViaCache: 'none' }).then(registration => {
    window.addEventListener('focus', () => { void registration.update().catch(() => undefined); });
  }).catch(() => { /* IndexedDB remains available when the browser cannot cache the app. */ });
}

try {
  const remembered = localStorage.getItem(connectionChoice);
  await switchWorkspace(remembered ? gitHubTargetSchema.parse(JSON.parse(remembered)) : undefined);
  create.disabled = false;
  createCategory.disabled = false;
  manageFields.disabled = false;
  const active = store;
  const savedTarget = target;
  if (active && savedTarget && canRememberToken) {
    try {
      const token = await recoverToken(savedTarget);
      if (token && store === active && !session && !busy) resumeSession(active, savedTarget, token);
    } catch {
      workspaceError.textContent = 'The saved token could not be opened. Enter a new token in GitHub settings.';
    }
  }
} catch (error) {
  status.textContent = 'Workspace unavailable';
  workspaceError.textContent = message(error);
}
