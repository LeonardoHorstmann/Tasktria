// SPDX-License-Identifier: GPL-3.0-only
import {
  createWorkItem, executions, importances, itemSchema, overallStatuses, query, resolveConflict, SyncSession,
  type ConflictReview, type Side, type State, type SyncResult, type WorkItem,
} from '@tasktria/core';
import { discoverGitHubTarget, GitHubTransport, gitHubTargetSchema, type GitHubTarget } from '@tasktria/github';
import { IndexedDbStore } from '@tasktria/local-web';
import { renderConflicts } from './conflicts.js';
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
const items = element('#items');
const empty = element('#empty');
const create = element<HTMLButtonElement>('#create');
const createCategory = element<HTMLButtonElement>('#create-category');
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

let view: 'all' | 'ongoing' | 'soon' | 'late' = 'all';
let base: WorkItem | undefined;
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

function render() {
  if (!state) return;
  replaceOptions(category, state.categories, 'All categories');
  const daysValue = days.value === '3' ? 3 : days.value === '7' ? 7 : undefined;
  const rows = query(state, {
    view, today: dateToday(),
    ...(category.value && { categoryId: category.value }),
    ...(view === 'soon' && daysValue && { days: daysValue }),
  });
  const names = new Map(state.categories.map(entry => [entry.id, entry.name]));
  items.replaceChildren(...rows.map(item => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'work-item';
    button.addEventListener('click', () => openEditor(item));
    const identity = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = item.title;
    const detail = document.createElement('small');
    detail.textContent = [titleCase(item.kind), item.categoryId && names.get(item.categoryId), item.overall === 'closed' && 'Closed']
      .filter(Boolean).join(' · ');
    identity.append(title, detail);
    const execution = document.createElement('span');
    execution.textContent = titleCase(item.execution);
    const deadline = document.createElement('time');
    if (item.deadline) deadline.dateTime = item.deadline;
    deadline.textContent = item.deadline ?? '—';
    button.append(identity, execution, deadline);
    li.append(button);
    return li;
  }));
  empty.hidden = rows.length > 0;
  empty.textContent = view === 'all' && !category.value ? 'No work items yet. Create your first task or project.' : 'No work items match this view.';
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
  const [next, checkpoint] = await Promise.all([active.read(), active.checkpoint()]);
  if (active !== store) return;
  state = next;
  updateConflicts(checkpoint.reviews);
  render();
}

function showWorkspace() {
  profile.textContent = target ? target.owner + '/' + target.repository + ' · ' + target.branch : 'Local workspace';
  status.textContent = session ? 'Checking GitHub…' : target ? 'Offline · sign in to sync' : 'Stored in this browser';
  disconnect.hidden = !session && !(canRememberToken && target);
  disconnect.textContent = canRememberToken ? 'Disconnect and forget token' : 'Disconnect';
}

function openEditor(item?: WorkItem) {
  if (!state || busy) return;
  base = item;
  promoteItem.hidden = item?.kind !== 'task';
  element('#editor-title').textContent = item ? 'Edit item' : 'New item';
  editorError.textContent = '';
  itemForm.reset();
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
    'title', 'kind', 'execution', 'overall', 'importance', 'deadline', 'estimatedHours', 'description', 'parentId', 'categoryId',
  ] as const) {
    formControl(itemForm, name).value = name === 'title' && !item ? '' : String(initial[name] ?? '');
  }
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
    const draft = itemSchema.parse({
      ...(previous ?? createWorkItem(crypto.randomUUID(), String(values.get('title')))),
      ...Object.fromEntries(values),
      ...(event.submitter === promoteItem && { kind: 'project' }),
      estimatedHours: hours ? Number(hours) : undefined,
      deadline: values.get('deadline') || undefined,
      categoryId: values.get('categoryId') || undefined,
      parentId: values.get('parentId') || undefined,
    });
    await active.commit(current => {
      if (!previous) return { entity: 'item', value: draft };
      const latest = current.items.find(row => row.id === previous.id);
      if (!latest) throw new Error('This work item is no longer available.');
      const fields = ['title', 'kind', 'execution', 'overall', 'importance', 'deadline', 'estimatedHours', 'description',
        'categoryId', 'parentId'] as const;
      const patch = Object.fromEntries(fields.filter(key => draft[key] !== previous[key]).map(key => {
        if (latest[key] !== previous[key] && latest[key] !== draft[key]) {
          throw new Error('This item changed while you were editing. Reopen it to see the latest values.');
        }
        return [key, draft[key]];
      }));
      return { entity: 'item', value: itemSchema.parse({ ...latest, ...patch }) };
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

createCategory.addEventListener('click', () => {
  if (!store || busy) return;
  categoryForm.reset();
  categoryError.textContent = '';
  categoryEditor.showModal();
});

categoryForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!store || busy) return;
  const name = formControl<HTMLInputElement>(categoryForm, 'name').value.trim();
  if (!name) {
    categoryError.textContent = 'Enter a category name.';
    return;
  }

  const button = categoryForm.querySelector<HTMLButtonElement>('[type="submit"]')!;
  busy = true;
  button.disabled = true;
  categoryError.textContent = '';
  try {
    await store.commit(() => ({ entity: 'category', value: { id: crypto.randomUUID(), name } }));
    session?.wake();
    categoryEditor.close();
    await refresh();
  } catch (error) {
    (categoryEditor.open ? categoryError : workspaceError).textContent = message(error);
  } finally {
    busy = false;
    button.disabled = false;
  }
});

for (const button of viewButtons) {
  button.addEventListener('click', () => {
    const choice = button.dataset.view;
    if (choice !== 'all' && choice !== 'ongoing' && choice !== 'soon' && choice !== 'late') return;
    view = choice;
    for (const peer of viewButtons) peer.removeAttribute('aria-current');
    button.setAttribute('aria-current', 'page');
    heading.textContent = button.textContent;
    const showDays = view === 'soon';
    days.hidden = !showDays;
    element('#days-label').hidden = !showDays;
    render();
  });
}
category.addEventListener('change', render);
days.addEventListener('change', render);

for (const dialog of [settings, editor, categoryEditor, conflicts]) {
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
  try {
    const [loaded, checkpoint] = await Promise.all([next.read(), next.checkpoint()]);
    snapshot = loaded;
    reviews = checkpoint.reviews;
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
  category.value = '';
  workspaceError.textContent = '';
  updateConflicts(reviews);
  showWorkspace();
  render();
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
    if (!busy && ![editor, categoryEditor, conflicts, settings].some(dialog => dialog.open)) window.location.reload();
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
