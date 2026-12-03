#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Command, Option } from 'commander';
import {
  builtInViews, calendarPeriods, calendarSettingsSchema, completeWork, createWorkItem, executeView, executions, fieldTypes, importances,
  itemSchema, overallStatuses, parseFieldValue, removeItem,
  planAlerts, recurrenceFrequencies, repeatAfterEdit, resolveConflict, sides, visibleAlerts, type Side, type State, type ViewPreset, type WorkItem,
  workSchedules,
} from '@tasktria/core';
import { dataFile, SqliteStore } from '@tasktria/local-node';
import { addConnectionCommands, targetOf, trySync } from './connection.js';
import { printTimeline } from './gantt.js';
import { printCalendar } from './calendar.js';

const version = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
const program = new Command().name('tasktria').description('Tasktria local task and project manager').version(`Tasktria ${version}`);
const source = fileURLToPath(new URL('../../../', import.meta.url));
program.option('--data-dir <directory>', 'directory for local data', process.env.TASKTRIA_DATA_DIR)
  .option('--offline', 'skip network synchronization for this invocation');

async function withStore<T>(action: (store: SqliteStore) => Promise<T>, syncMode?: 'before' | 'after'): Promise<T> {
  const { dataDir, offline = false } = program.opts<{ dataDir?: string; offline?: boolean }>();
  const store = new SqliteStore(dataFile(source, dataDir));
  try {
    if (syncMode === 'before') await trySync(store, offline);
    const value = await action(store);
    if (syncMode === 'after') await trySync(store, offline);
    return value;
  } finally {
    store.close();
  }
}

function lookup<T extends { id: string; name: string }>(rows: T[], key: string): T {
  const row = rows.find(row => row.id === key) ?? rows.find(row => row.name.toLowerCase() === key.toLowerCase());
  if (!row) throw new Error(`Unknown name or ID: ${key}`);
  return row;
}

function getItem(state: State, id: string): WorkItem {
  const item = state.items.find(item => item.id === id);
  if (!item) throw new Error(`Unknown work item: ${id}`);
  return item;
}

function emit(value: unknown) {
  process.stdout.write(JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n');
}

function itemOptions(command: Command) {
  return command
    .addOption(new Option('--kind <kind>').choices(['task', 'project']))
    .addOption(new Option('--execution <status>').choices(executions))
    .addOption(new Option('--overall <status>').choices(overallStatuses))
    .addOption(new Option('--importance <level>').choices(importances))
    .option('--description <text>')
    .option('--category <name-or-id>', 'category, or - to clear')
    .option('--parent <id>', 'parent project, or - to clear')
    .option('--start-date <date>', 'YYYY-MM-DD, or - to clear')
    .option('--deadline <date>', 'YYYY-MM-DD, or - to clear')
    .option('--depends-on <ids>', 'comma-separated predecessor IDs, or - to clear')
    .addOption(new Option('--repeat <frequency>', 'repeat on completion, or - to clear').choices([...recurrenceFrequencies, '-']))
    .option('--repeat-every <count>', 'number of units between occurrences')
    .option('--remind-days <days>', 'days before the deadline, or - to clear')
    .option('--remind-time <time>', 'deadline reminder time in HH:MM')
    .option('--remind-zone <zone>', 'deadline reminder IANA time zone')
    .option('--alert-at <time>', 'one-time alert as ISO date and time with UTC offset, or - to clear')
    .option('--estimated-hours <hours>', 'nonnegative number, or - to clear');
}

type ItemOptions = Partial<Pick<WorkItem, 'kind' | 'execution' | 'overall' | 'importance' | 'description'>> & {
  category?: string;
  parent?: string;
  startDate?: string;
  deadline?: string;
  dependsOn?: string;
  estimatedHours?: string;
  repeat?: typeof recurrenceFrequencies[number] | '-';
  repeatEvery?: string;
  remindDays?: string;
  remindTime?: string;
  remindZone?: string;
  alertAt?: string;
};

function editItem(state: State, item: WorkItem, options: ItemOptions): WorkItem {
  const { category, parent, startDate, deadline, dependsOn, estimatedHours, repeat, repeatEvery,
    remindDays, remindTime, remindZone, alertAt, ...properties } = options;
  const updated = { ...item, ...properties };
  if (category !== undefined) updated.categoryId = category === '-' ? undefined : lookup(state.categories, category).id;
  if (parent !== undefined) updated.parentId = parent === '-' ? undefined : parent;
  if (startDate !== undefined) updated.startDate = startDate === '-' ? undefined : startDate;
  if (deadline !== undefined) updated.deadline = deadline === '-' ? undefined : deadline;
  if (dependsOn !== undefined) updated.dependencyIds = dependsOn === '-' ? undefined : dependsOn.split(',').map(id => id.trim());
  if (estimatedHours !== undefined) {
    updated.estimatedHours = estimatedHours === '-' ? undefined : Number(parseFieldValue('number', estimatedHours));
  }
  const frequency = repeat === '-' ? undefined : repeat ?? item.repeat?.frequency;
  if (!frequency && repeatEvery !== undefined) throw new Error('Set a repeat frequency before setting its interval.');
  updated.repeat = repeatAfterEdit(item, updated.deadline, frequency ? {
    frequency, interval: repeatEvery === undefined ? item.repeat?.interval ?? 1 : Number(parseFieldValue('number', repeatEvery)),
  } : undefined);
  if (remindDays === '-') updated.deadlineReminder = undefined;
  else if (remindDays !== undefined || remindTime !== undefined || remindZone !== undefined) {
    updated.deadlineReminder = {
      daysBefore: remindDays === undefined ? item.deadlineReminder?.daysBefore ?? 0 : Number(parseFieldValue('number', remindDays)),
      time: remindTime ?? item.deadlineReminder?.time ?? '09:00',
      zone: remindZone ?? item.deadlineReminder?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  }
  if (alertAt !== undefined) updated.alertAt = alertAt === '-' ? undefined : alertAt;
  return itemSchema.parse(updated);
}

const category = program.command('category').description('Manage categories');
category.command('add <name>').action(async (name: string) => {
  const operation = await withStore(store => store.commit(() => ({
    entity: 'category', value: { id: randomUUID(), name },
  })), 'after');
  emit(operation.change.value);
});
category.command('rename <name-or-id> <new-name>').action(async (categoryKey: string, name: string) => {
  const operation = await withStore(store => store.commit(state => ({
    entity: 'category', value: { ...lookup(state.categories, categoryKey), name },
  })), 'after');
  emit(operation.change.value);
});
category.command('remove <name-or-id>').description('Remove an unused category')
  .requiredOption('--confirm', 'confirm permanent removal')
  .action(async (categoryKey: string) => {
    const operation = await withStore(store => store.commit(state => ({
      entity: 'remove-category', value: { id: lookup(state.categories, categoryKey).id },
    })), 'after');
    emit({ removed: operation.change.value.id });
  });
category.command('list').action(async () => emit((await withStore(store => store.read(), 'before')).categories));

itemOptions(program.command('add <title>').description('Create a task or project')).action(async (title: string, options: ItemOptions) => {
  const operation = await withStore(store => store.commit(state => ({
    entity: 'item', value: editItem(state, createWorkItem(randomUUID(), title), options),
  })), 'after');
  emit(operation.change.value);
});

itemOptions(program.command('edit <id>').description('Edit a task or project'))
  .option('--title <title>').action(async (id: string, options: ItemOptions & { title?: string }) => {
    const { title, ...properties } = options;
    if (!Object.keys(options).length) throw new Error('Specify at least one change');
    const operation = await withStore(store => store.commit(state => {
      const item = getItem(state, id);
      return { entity: 'item', value: editItem(state, { ...item, title: title ?? item.title }, properties) };
    }), 'after');
    emit(operation.change.value);
  });

program.command('remove <id>').description('Remove a task or leaf project and its comments')
  .requiredOption('--confirm', 'confirm permanent removal of the item and comments')
  .action(async (id: string) => {
    const operation = await withStore(store => store.commit(state => removeItem(state, getItem(state, id).id)), 'after');
    emit({ removed: operation.change.value.id });
  });

program.command('complete <id>').description('Complete work and advance a recurring item')
  .option('--expect-deadline <date>', 'only complete the occurrence with this deadline')
  .action(async (id: string, options: { expectDeadline?: string }) => {
    const operation = await withStore(store => store.commit(state => {
      const item = getItem(state, id);
      if (options.expectDeadline !== undefined && item.deadline !== options.expectDeadline) {
        throw new Error('The deadline changed. Inspect the current occurrence before completing it.');
      }
      return { entity: 'item', value: completeWork(item) };
    }), 'after');
    emit(operation.change.value);
  });

program.command('show <id>').description('Show a task or project with comments').action(async (id: string) => {
  const state = await withStore(store => store.read(), 'before');
  const item = getItem(state, id);
  emit({ ...item, schedule: workSchedules(state.items).get(id), comments: state.comments.filter(comment => comment.itemId === id) });
});

program.command('comment <id> <text>').action(async (id: string, body: string) => {
  const operation = await withStore(store => store.commit(() => ({
    entity: 'comment', value: { id: randomUUID(), itemId: id, body, createdAt: new Date().toISOString() },
  })), 'after');
  emit(operation.change.value);
});

const field = program.command('field').description('Manage reusable custom fields');
field.command('add <name>')
  .addOption(new Option('--type <type>').choices(fieldTypes).makeOptionMandatory())
  .action(async (name: string, options: { type: typeof fieldTypes[number] }) => {
    const operation = await withStore(store => store.commit(() => ({
      entity: 'field', value: { id: randomUUID(), name, type: options.type },
    })), 'after');
    emit(operation.change.value);
  });
field.command('list').action(async () => emit((await withStore(store => store.read(), 'before')).fields));
field.command('set <item-id> <field> <value>').description('Attach a field and set its value')
  .action(async (itemId: string, key: string, raw: string) => {
    const operation = await withStore(store => store.commit(state => {
      const item = getItem(state, itemId);
      const definition = lookup(state.fields, key);
      return { entity: 'item', value: {
        ...item, customFields: { ...item.customFields, [definition.id]: parseFieldValue(definition.type, raw) },
      } };
    }), 'after');
    emit(operation.change.value);
  });
field.command('detach <item-id> <field>').action(async (itemId: string, key: string) => {
  const operation = await withStore(store => store.commit(state => {
    const item = getItem(state, itemId);
    const definition = lookup(state.fields, key);
    const customFields = { ...item.customFields };
    delete customFields[definition.id];
    return { entity: 'item', value: { ...item, customFields } };
  }), 'after');
  emit(operation.change.value);
});

function localDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

type ViewOptions = {
  base?: ViewPreset['view'];
  category?: string;
  where?: string;
  days?: '3' | '7';
  sort?: string;
  direction?: ViewPreset['sortDirection'];
  group?: string;
  gantt?: boolean;
  calendar?: boolean;
  period?: typeof calendarPeriods[number];
  date?: string;
  from?: string;
  to?: string;
  page?: string;
  json?: boolean;
};

function viewOptions(command: Command) {
  return command.option('--category <name-or-id>').option('--where <expression>')
    .option('--sort <field>', 'sort by a built-in field or custom.<field-id>')
    .addOption(new Option('--direction <direction>', 'sort direction').choices(['asc', 'desc']))
    .option('--group <field>', 'group by a built-in field or custom.<field-id>');
}

function makePreset(state: State, view: ViewPreset['view'], options: ViewOptions): ViewPreset {
  const { date, from, to, page } = options;
  const custom = from !== undefined || to !== undefined || page !== undefined;
  const period = options.period ?? (custom ? 'custom' : 'month');
  if (!options.calendar && (options.period || date !== undefined || custom)) {
    throw new Error('Use --calendar to save a view with calendar options.');
  }
  if (options.calendar && ((period === 'custom' && date !== undefined) || (period !== 'custom' && custom))) {
    throw new Error('Use --date for day, week or month. Use --from and --to for a custom period.');
  }
  const calendar = options.calendar ? calendarSettingsSchema.parse(period === 'custom'
    ? { period, from, to, ...(page !== undefined && { page: Number(page) }) }
    : { period, date }) : undefined;
  return {
    view,
    categoryId: options.category === undefined ? undefined : lookup(state.categories, options.category).id,
    where: options.where,
    days: options.days === undefined ? undefined : options.days === '3' ? 3 : 7,
    sortBy: options.sort,
    sortDirection: options.direction,
    groupBy: options.group,
    layout: options.calendar ? 'calendar' : options.gantt ? 'gantt' : undefined,
    calendar,
  };
}

function runView(state: State, preset: ViewPreset, json = false) {
  const result = executeView(state, preset, localDate(new Date()));
  if (result.calendar) {
    if (json) emit(result.calendar);
    else printCalendar(result.calendar);
  } else if (!result.timeline) emit(result.groups ?? result.items);
  else if (json) emit({ ...result.timeline, groups: result.groups?.map(({ label, value, items }) => ({
    label, value, itemIds: items.map(item => item.id),
  })) });
  else printTimeline(result.timeline, result.groups, state.items);
}

for (const name of [...builtInViews, 'list'] as const) {
  const command = viewOptions(program.command(name));
  if (name === 'soon') command.addOption(new Option('--days <days>').choices(['3', '7']));
  command.action(async (options: ViewOptions) => {
    const state = await withStore(store => store.read(), 'before');
    runView(state, makePreset(state, name === 'list' ? 'all' : name, options));
  });
}

function withBaseView(command: Command) {
  return viewOptions(command)
    .addOption(new Option('--base <view>', 'built-in view').choices([...builtInViews]).default('all'))
    .addOption(new Option('--days <days>', 'deadline window for Finishing Soon').choices(['3', '7']));
}

withBaseView(program.command('gantt').description('Plot the filtered schedule'))
  .option('--json', 'emit timeline data as JSON').action(async (options: ViewOptions) => {
    const state = await withStore(store => store.read(), 'before');
    runView(state, makePreset(state, options.base, { ...options, gantt: true }), options.json);
  });

function withCalendarOptions(command: Command) {
  return command.addOption(new Option('--period <period>', 'calendar period').choices([...calendarPeriods]))
    .option('--date <date>', 'anchor date for day, week or month, defaults to today')
    .option('--from <date>', 'inclusive start date of a custom period')
    .option('--to <date>', 'inclusive end date of a custom period')
    .option('--page <number>', '31-day page in a custom period');
}

withCalendarOptions(withBaseView(program.command('calendar').description('Show scheduled work by date')))
  .option('--json', 'emit calendar days as JSON')
  .action(async (options: ViewOptions) => {
    const state = await withStore(store => store.read(), 'before');
    runView(state, makePreset(state, options.base, { ...options, calendar: true }), options.json);
  });

const views = program.command('view').description('Manage saved views for this local workspace');
withCalendarOptions(withBaseView(views.command('save <name>')))
  .option('--gantt', 'save as a Gantt view')
  .addOption(new Option('--calendar', 'save as a calendar view').conflicts('gantt'))
  .action(async (name: string, options: ViewOptions) => {
    emit(await withStore(async store => {
      const state = await store.read();
      const preset = makePreset(state, options.base, options);
      executeView(state, preset, localDate(new Date()));
      return store.saveView({ id: randomUUID(), name, preset });
    }, 'before'));
  });
views.command('list').action(async () => emit(await withStore(store => store.listViews())));
views.command('run <name-or-id>').option('--json', 'emit a Gantt timeline or calendar as JSON')
  .action(async (key: string, options: ViewOptions) => {
  await withStore(async store => {
    const saved = lookup(await store.listViews(), key);
    runView(await store.read(), saved.preset, options.json);
  }, 'before');
});
views.command('remove <name-or-id>').action(async (key: string) => {
  emit(await withStore(async store => {
    const saved = lookup(await store.listViews(), key);
    await store.removeView(saved.id);
    return { id: saved.id };
  }));
});

const notifications = program.command('notifications').description('List reminders for open work on this device');
notifications.option('--upcoming', 'include future reminders').action(async (options: { upcoming?: boolean }) => {
  emit(await withStore(async store => {
    const [state, settings] = await Promise.all([store.read(), store.readNotifications()]);
    const now = new Date().toISOString();
    return visibleAlerts(planAlerts(state), settings).filter(alert => options.upcoming || alert.at <= now);
  }, 'before'));
});
notifications.command('dismiss <id>').action(async (id: string) => {
  await withStore(async store => {
    if (!planAlerts(await store.read()).some(alert => alert.id === id)) throw new Error('Unknown reminder ID');
    await store.updateNotifications(state => ({ ...state, dismissed: [...new Set([...state.dismissed, id])] }));
  });
  emit({ dismissed: id });
});

const sync = program.command('sync').description('Inspect synchronization and resolve queued conflicts');
sync.command('status').description('Show the local queue and connection settings').action(async () => {
  emit(await withStore(async store => {
    const target = targetOf(store);
    const checkpoint = await store.checkpoint();
    const { revision, retryAt } = checkpoint.progress;
    return target
      ? {
        status: 'connected', pending: checkpoint.pending.length, reviews: checkpoint.reviews.length, target,
        ...(revision && { revision }), ...(retryAt !== undefined && retryAt > Date.now() && { retryAt: new Date(retryAt).toISOString() }),
      }
      : { status: 'local-only', pending: checkpoint.pending.length };
  }));
});

sync.command('conflicts').description('Show saved conflict reviews, previews and staged choices')
  .action(async () => emit((await withStore(store => store.checkpoint())).reviews));
sync.command('resolve <review-id>').description('Stage a reviewed outcome for the next synchronization attempt')
  .addOption(new Option('--keep <side>', 'choose the local or remote preview').choices(sides).makeOptionMandatory())
  .action(async (id: string, options: { keep: Side }) => {
    await withStore(store => resolveConflict(store, id, options.keep), 'after');
    emit({ reviewId: id, staged: options.keep });
  });

addConnectionCommands(program, sync, withStore, emit);

await program.parseAsync().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Tasktria: ${JSON.stringify(message)}\n`);
  process.exitCode = 1;
});
