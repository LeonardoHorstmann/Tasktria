// SPDX-License-Identifier: GPL-3.0-only
import {
  builtInViews, calendarSettingsSchema, completeWork, createWorkItem, executeView, executions, fieldSchema, fieldTypes, importances,
  itemSchema, mergeWorkItemChanges, overallStatuses, queryFields, rateLimitIssue, removeItem, resolveConflict, SyncIssue, SyncSession, viewPresetSchema, workSchedules,
  type ConflictReview, type Removal, type SavedView, type Side,
  type Calendar, type CalendarSettings, type State, type SyncResult, type ViewPreset, type WorkItem, type WorkSchedule,
} from '@tasktria/core';
import { discoverGitHubTarget, GitHubTransport, gitHubTargetSchema, type GitHubTarget } from '@tasktria/github';
import { IndexedDbStore } from '@tasktria/local-web';
import { renderConflicts } from './conflicts.js';
import { renderComments } from './comments.js';
import { ItemFields } from './item-fields.js';
import { ReminderFields } from './reminder-fields.js';
import { NotificationCenter } from './notification-center.js';
import { renderGantt } from './gantt.js';
import { renderCalendar, renderWeekdays } from './calendar.js';
import { canRememberToken, isAndroid, recoverToken, rememberToken, removeToken } from './credentials.js';
import { restoreWorkFocus, workItemButton } from './work-focus.js';
import { prepareWebApp } from './web-app.js';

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
const syncDetails = element('#sync-details');
const syncNow = element<HTMLButtonElement>('#sync-now');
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
const resultsError = element('#results-error');
const resultsStatus = element('#results-status');
const listHeading = element('#list-heading');
const showList = element('#show-list');
const toggleGantt = element('#toggle-gantt');
const toggleCalendar = element('#toggle-calendar');
const calendarControls = element<HTMLFormElement>('#calendar-controls');
const calendarPeriod = element<HTMLSelectElement>('#calendar-period');
const calendarDate = element<HTMLInputElement>('#calendar-date');
const calendarFrom = element<HTMLInputElement>('#calendar-from');
const calendarTo = element<HTMLInputElement>('#calendar-to');
const calendarPrev = element<HTMLButtonElement>('#calendar-prev');
const calendarNext = element<HTMLButtonElement>('#calendar-next');
const calendarToday = element<HTMLButtonElement>('#calendar-today');
const calendarRange = element('#calendar-range');
const calendarWeekdays = element('#calendar-weekdays');
renderWeekdays(calendarWeekdays);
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
const completeOccurrence = element<HTMLButtonElement>('#complete-occurrence');
const promoteItem = element<HTMLButtonElement>('#promote-item');
const editorError = element('#editor-error');
const itemFieldSection = element<HTMLDetailsElement>('#item-fields');
const itemFields = new ItemFields(element('#item-field-list'));
const reminderFields = new ReminderFields(element('#item-reminders'));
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
const notificationsDialog = element<HTMLDialogElement>('#notifications');
const notificationButton = element<HTMLButtonElement>('#open-notifications');
const notifications = new NotificationCenter({
  open: notificationButton, dialog: notificationsDialog, popups: element('#notification-popups'),
  list: element('#notification-list'), help: element('#notification-help'), error: element('#notification-error'),
}, id => {
  const item = state?.items.find(row => row.id === id);
  if (item) openEditor(item, notificationButton);
});
let shownReviews = '';
const connectionChoice = 'tasktria.web.target.v1';
const reloadView = 'tasktria.web.reload-view.v1';

let preset: ViewPreset = { view: 'all' };
let calendarChoice: CalendarSettings = { period: 'month' };
let displayedCalendar: Calendar | undefined;
let soonDays: ViewPreset['days'];
let savedViews: SavedView[] = [];
let savedViewId = '';
let base: WorkItem | undefined;
let editorOpener: HTMLButtonElement | undefined;
let categoryBase: State['categories'][number] | undefined;
let commentItemId: string | undefined;
let removal: { change: Removal; reviewed: WorkItem | State['categories'][number] } | undefined;
let state: State | undefined;
let store: IndexedDbStore | undefined;
let target: GitHubTarget | undefined;
let session: SyncSession | undefined;
let forgetToken: (() => void) | undefined;
let busy = false;
let pendingSync = 0;
let syncIssue = '';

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
  const choices = placeholder === undefined ? rows : [{ id: '', name: placeholder }, ...rows];
  if (select.options.length === choices.length && choices.every(({ id, name }, index) =>
    select.options[index]?.value === id && select.options[index]?.text === name)) return;
  const value = select.value;
  select.replaceChildren(...choices.map(row => new Option(row.name, row.id)));
  if ([...select.options].some(option => option.value === value)) select.value = value;
}

function setText(element: HTMLElement, text: string) {
  if (element.textContent !== text) element.textContent = text;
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
    const button = workItemButton(item, 'work-item', openEditor);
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
  const focused = document.activeElement;
  const focusedWork = focused instanceof HTMLElement && items.contains(focused) && focused.dataset.itemId ? focused : undefined;
  const isGantt = preset.layout === 'gantt';
  const isCalendar = preset.layout === 'calendar';
  listHeading.hidden = isGantt || isCalendar;
  showList.setAttribute('aria-pressed', String(!isGantt && !isCalendar));
  toggleGantt.setAttribute('aria-pressed', String(isGantt));
  toggleCalendar.setAttribute('aria-pressed', String(isCalendar));
  calendarControls.hidden = !isCalendar;
  calendarWeekdays.hidden = true;
  items.classList.toggle('gantt', isGantt);
  items.classList.remove('calendar-grid');
  items.setAttribute('aria-label', isGantt ? 'Gantt schedule' : isCalendar ? 'Calendar' : 'Work items');
  displayedCalendar = undefined;
  try {
    const today = dateToday();
    const result = executeView(state, preset, today);
    const names = new Map(state.categories.map(entry => [entry.id, entry.name]));
    const row = (item: WorkItem) => renderWorkItem(item, names, result.schedules.get(item.id));
    if (result.calendar) {
      displayedCalendar = result.calendar;
      const grid = result.calendar.period === 'month' || result.calendar.period === 'week';
      calendarWeekdays.hidden = !grid;
      items.classList.toggle('calendar-grid', grid);
      renderCalendar(items, result.calendar, today, openEditor);
    } else if (result.timeline) {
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
    const count = result.calendar?.count ?? result.items.length;
    empty.hidden = count > 0;
    setText(empty, isCalendar ? 'No scheduled work in this period.' : state.items.length === 0
      ? 'No work items yet. Create your first task or project.' : 'No work items match this view.');
    setText(resultsStatus, count ? `${count} ${isCalendar ? 'scheduled ' : ''}item${count === 1 ? '' : 's'}` : '');
    setText(resultsError, '');
  } catch (error) {
    items.replaceChildren();
    empty.hidden = true;
    setText(resultsStatus, '');
    setText(resultsError, message(error));
  }
  if (focusedWork) restoreWorkFocus(items, focusedWork);
  updateCalendarNavigation();
}

function updateCalendarNavigation() {
  calendarPrev.disabled = !displayedCalendar?.previous;
  calendarNext.disabled = !displayedCalendar?.next;
  if (!displayedCalendar) {
    setText(calendarRange, '');
    return;
  }
  const { from, to, page, pages } = displayedCalendar;
  setText(calendarRange, (from === to ? from : from + ' to ' + to) + (pages && pages > 1 ? ` · Page ${page} of ${pages}` : ''));
}

function showCalendarInputs(settings: CalendarSettings) {
  calendarPeriod.value = settings.period;
  const custom = settings.period === 'custom';
  element('#calendar-date-label').hidden = calendarDate.disabled = custom;
  element('#calendar-from-label').hidden = calendarFrom.disabled = !custom;
  element('#calendar-to-label').hidden = calendarTo.disabled = !custom;
  calendarToday.hidden = custom;
  if (settings.period === 'custom') {
    calendarFrom.value = settings.from;
    calendarTo.value = settings.to;
  } else {
    calendarDate.value = settings.date ?? dateToday();
  }
}

function showPreset(next: ViewPreset, id = '') {
  viewError.textContent = '';
  preset = next;
  if (next.layout === 'calendar') {
    calendarChoice = next.calendar ?? { period: 'month' };
    showCalendarInputs(calendarChoice);
  }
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
  pendingSync = checkpoint.pending.length;
  savedViews = views;
  notifications.use(active, workspaceName(target), next);
  updateConflicts(checkpoint.reviews);
  showSyncDetails();
  render();
}

function showWorkspace() {
  profile.textContent = target ? target.owner + '/' + target.repository + ' · ' + target.branch : 'Local workspace';
  setText(status, session ? 'Checking GitHub…' : target ? 'Offline · sign in to sync' : 'Stored on this device');
  syncNow.hidden = !session;
  syncIssue = '';
  showSyncDetails();
  disconnect.hidden = !session && !(canRememberToken && target);
  disconnect.textContent = canRememberToken ? 'Disconnect and forget token' : 'Disconnect';
}

function showSyncDetails() {
  const pending = pendingSync ? `${pendingSync} pending edit${pendingSync === 1 ? '' : 's'}` : '';
  const details = target ? [pending, syncIssue].filter(Boolean).join(' · ') : '';
  syncDetails.hidden = !details;
  setText(syncDetails, details);
}

syncNow.addEventListener('click', () => session?.wake());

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

function openEditor(item?: WorkItem, opener = create) {
  if (!state || busy) return;
  base = item;
  editorOpener = opener;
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
  reminderFields.render(initial);
  completeOccurrence.hidden = !initial.repeat;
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
editor.addEventListener('close', () => {
  const opener = editorOpener;
  if (!opener || editor.open) return;
  editorOpener = undefined;
  if (opener.dataset.itemId) restoreWorkFocus(items, opener);
  else opener.focus({ preventScroll: true });
});
itemForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !store) return;
  saveItem.disabled = true;
  promoteItem.disabled = true;
  completeOccurrence.disabled = true;
  busy = true;
  editorError.textContent = '';
  try {
    const active = store;
    const previous = base;
    const values = new FormData(itemForm);
    const initial = previous ?? createWorkItem(crypto.randomUUID(), String(values.get('title')));
    const hours = values.get('estimatedHours');
    const startDate = String(values.get('startDate') ?? '');
    const deadline = String(values.get('deadline') ?? '');
    if (startDate && deadline && startDate > deadline) throw new Error('Start date must be on or before the deadline.');
    const dependencies = values.getAll('dependencyIds').map(String);
    const draft = itemSchema.parse({
      ...initial,
      ...Object.fromEntries(values),
      ...(event.submitter === promoteItem && { kind: 'project' }),
      estimatedHours: hours ? Number(hours) : undefined,
      startDate: startDate || undefined,
      deadline: deadline || undefined,
      dependencyIds: dependencies.length ? dependencies : undefined,
      categoryId: values.get('categoryId') || undefined,
      parentId: values.get('parentId') || undefined,
      customFields: itemFields.values(),
      ...reminderFields.values(initial, deadline || undefined),
    });
    await active.commit(current => {
      if (!previous) return { entity: 'item', value: draft };
      const latest = current.items.find(row => row.id === previous.id);
      if (!latest) throw new Error('This work item is no longer available.');
      const merged = mergeWorkItemChanges(previous, draft, latest);
      if (event.submitter !== completeOccurrence) return { entity: 'item', value: merged };
      if (!merged.repeat || latest.deadline !== previous.deadline || JSON.stringify(latest.repeat) !== JSON.stringify(previous.repeat)) {
        throw new Error('The recurrence changed. Review the current occurrence before completing it.');
      }
      return { entity: 'item', value: completeWork(merged) };
    });
    session?.wake();
    try {
      await refresh();
    } finally {
      editor.close();
    }
  } catch (error) {
    (editor.open ? editorError : workspaceError).textContent = message(error);
  } finally {
    busy = false;
    saveItem.disabled = false;
    promoteItem.disabled = false;
    completeOccurrence.disabled = false;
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
showList.addEventListener('click', () => showPreset({ ...preset, layout: undefined, calendar: undefined }));
toggleGantt.addEventListener('click', () => showPreset({ ...preset, calendar: undefined, layout: preset.layout === 'gantt' ? undefined : 'gantt' }));
toggleCalendar.addEventListener('click', () => {
  if (preset.layout === 'calendar') showPreset({ ...preset, layout: undefined, calendar: undefined });
  else showPreset({ ...preset, layout: 'calendar', calendar: calendarChoice });
});

function openCalendar(settings: CalendarSettings) {
  showPreset({ ...preset, layout: 'calendar', calendar: settings });
}

calendarPeriod.addEventListener('change', () => {
  const period = calendarPeriod.value;
  const date = calendarChoice.period === 'custom' ? calendarChoice.from : calendarChoice.date;
  if (period === 'custom') {
    const today = dateToday();
    openCalendar({ period, from: displayedCalendar?.from ?? today, to: displayedCalendar?.to ?? today });
  } else if (period === 'day' || period === 'week' || period === 'month') {
    openCalendar({ period, date });
  }
});
calendarControls.addEventListener('submit', event => {
  event.preventDefault();
  const period = calendarPeriod.value;
  const settings = calendarSettingsSchema.safeParse(period === 'custom'
    ? { period, from: calendarFrom.value, to: calendarTo.value }
    : { period, date: calendarDate.value });
  if (settings.success) openCalendar(settings.data);
  else viewError.textContent = period === 'custom' && calendarFrom.value > calendarTo.value
    ? 'The calendar end date must be on or after its start date.' : 'Enter valid calendar dates.';
});
calendarPrev.addEventListener('click', () => { if (displayedCalendar?.previous) openCalendar(displayedCalendar.previous); });
calendarNext.addEventListener('click', () => { if (displayedCalendar?.next) openCalendar(displayedCalendar.next); });
calendarToday.addEventListener('click', () => {
  if (calendarChoice.period !== 'custom') openCalendar({ period: calendarChoice.period });
});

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
  showPreset({ view: preset.view, days: preset.days, categoryId: category.value || undefined, layout: preset.layout, calendar: preset.calendar });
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

for (const dialog of [settings, editor, categoryEditor, fieldEditor, commentEditor, removalEditor, conflicts, notificationsDialog]) {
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
      deferred: 'Sync paused · local edits kept',
    };
    syncIssue = result.kind === 'deferred' ? result.message : '';
    if (result.kind === 'deferred' && result.retryAt !== undefined) {
      syncIssue += ' Retry after ' + new Date(result.retryAt).toLocaleString() + '.';
    }
    setText(status, result.kind === 'offline' ? 'Sync paused · local edits kept' : labels[result.kind]);
    showSyncDetails();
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

function workspaceName(workspace?: GitHubTarget) {
  return workspace ? 'tasktria-github:' + workspace.repositoryId + ':' + workspace.branch : 'tasktria-web-local';
}

async function switchWorkspace(nextTarget?: GitHubTarget, rememberChoice = true) {
  const next = await IndexedDbStore.open(workspaceName(nextTarget));
  let snapshot: State;
  let reviews: ConflictReview[];
  let views: SavedView[];
  let pending: number;
  try {
    const [loaded, checkpoint, saved] = await Promise.all([next.read(), next.checkpoint(), next.listViews()]);
    snapshot = loaded;
    reviews = checkpoint.reviews;
    pending = checkpoint.pending.length;
    views = saved;
    if (rememberChoice) {
      if (nextTarget) localStorage.setItem(connectionChoice, JSON.stringify(nextTarget));
      else localStorage.removeItem(connectionChoice);
    }
  } catch (error) {
    next.close();
    throw error;
  }
  await stopSession();
  store?.close();
  store = next;
  create.disabled = false;
  createCategory.disabled = false;
  manageFields.disabled = false;
  target = nextTarget;
  state = snapshot;
  pendingSync = pending;
  savedViews = views;
  notifications.use(next, workspaceName(nextTarget), snapshot);
  soonDays = undefined;
  calendarChoice = { period: 'month' };
  viewName.value = '';
  filterField.value = '';
  filterValue.value = '';
  workspaceError.textContent = '';
  updateConflicts(reviews);
  showWorkspace();
  showPreset({ view: 'all' });
}

async function verifyConnection(nextTarget: GitHubTarget, token: string) {
  const next = await IndexedDbStore.open(workspaceName(nextTarget));
  try {
    const { progress } = await next.checkpoint();
    if (progress.retryAt !== undefined && progress.retryAt > Date.now()) throw rateLimitIssue(progress.retryAt);
    try {
      await new GitHubTransport(nextTarget, () => token).pull(progress.revision);
    } catch (error) {
      if (error instanceof SyncIssue && error.retryAt !== undefined) await next.deferUntil(error.retryAt);
      throw error;
    }
  } finally {
    next.close();
  }
}

settingsButton.addEventListener('click', () => {
  if (busy) return;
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
    await verifyConnection(nextTarget, token);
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

if (!isAndroid) {
  prepareWebApp({
    install: element('#install-app'), update: element('#update-app'), status: element('#app-status'),
  }, () => {
    if (busy || [editor, categoryEditor, fieldEditor, commentEditor, removalEditor, conflicts, settings, notificationsDialog]
      .some(dialog => dialog.open)) return false;
    try {
      sessionStorage.setItem(reloadView, JSON.stringify({ workspace: workspaceName(target), preset, savedViewId }));
    } catch {
      // Apply the app update even when temporary browser storage is unavailable.
    }
    return true;
  });
}

function restoreViewAfterUpdate(snapshot: State) {
  try {
    const serialized = sessionStorage.getItem(reloadView);
    if (!serialized) return;
    sessionStorage.removeItem(reloadView);
    const saved = JSON.parse(serialized) as { workspace?: unknown; preset?: unknown; savedViewId?: unknown } | null;
    if (saved?.workspace !== workspaceName(target)) return;
    const next = viewPresetSchema.safeParse(saved.preset);
    if (!next.success) return;
    executeView(snapshot, next.data, dateToday());
    const id = savedViews.find(view => view.id === saved.savedViewId)?.id;
    showPreset(next.data, id);
  } catch {
    // The standard view remains usable if the previous view is unavailable.
  }
}

try {
  let remembered: GitHubTarget | undefined;
  let preferenceWarning = '';
  try {
    const serialized = localStorage.getItem(connectionChoice);
    if (serialized) remembered = gitHubTargetSchema.parse(JSON.parse(serialized));
  } catch {
    preferenceWarning = 'The previous workspace selection could not be read. Use GitHub settings to reconnect.';
  }
  await switchWorkspace(remembered, false);
  if (state) restoreViewAfterUpdate(state);
  if (preferenceWarning) workspaceError.textContent = preferenceWarning;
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
