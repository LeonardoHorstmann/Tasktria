#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Command, Option } from 'commander';
import {
  createWorkItem, resolveConflict, sides, type Side, executions, fieldTypes, importances, itemSchema, overallStatuses, parseFieldValue, query,
  type State, type WorkItem,
} from '@tasktria/core';
import { dataFile, SqliteStore } from '@tasktria/local-node';
import { addConnectionCommands, targetOf, trySync } from './connection.js';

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
    .option('--deadline <date>', 'YYYY-MM-DD, or - to clear')
    .option('--estimated-hours <hours>', 'nonnegative number, or - to clear');
}

type ItemOptions = Partial<Pick<WorkItem, 'kind' | 'execution' | 'overall' | 'importance' | 'description'>> & {
  category?: string;
  parent?: string;
  deadline?: string;
  estimatedHours?: string;
};

function editItem(state: State, item: WorkItem, options: ItemOptions): WorkItem {
  const { category, parent, deadline, estimatedHours, ...properties } = options;
  const updated = { ...item, ...properties };
  if (category !== undefined) updated.categoryId = category === '-' ? undefined : lookup(state.categories, category).id;
  if (parent !== undefined) updated.parentId = parent === '-' ? undefined : parent;
  if (deadline !== undefined) updated.deadline = deadline === '-' ? undefined : deadline;
  if (estimatedHours !== undefined) {
    updated.estimatedHours = estimatedHours === '-' ? undefined : Number(parseFieldValue('number', estimatedHours));
  }
  return itemSchema.parse(updated);
}

const category = program.command('category').description('Manage categories');
category.command('add <name>').action(async (name: string) => {
  const operation = await withStore(store => store.commit(() => ({
    entity: 'category', value: { id: randomUUID(), name },
  })), 'after');
  emit(operation.change.value);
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

program.command('show <id>').description('Show a task or project with comments').action(async (id: string) => {
  const state = await withStore(store => store.read(), 'before');
  emit({ ...getItem(state, id), comments: state.comments.filter(comment => comment.itemId === id) });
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

for (const name of ['all', 'list', 'soon', 'ongoing', 'late'] as const) {
  const command = program.command(name).option('--category <name-or-id>').option('--where <expression>');
  if (name === 'soon') command.addOption(new Option('--days <days>').choices(['3', '7']));
  command.action(async (options: { category?: string; where?: string; days?: '3' | '7' }) => {
    const state = await withStore(store => store.read(), 'before');
    emit(query(state, {
      view: name === 'list' ? 'all' : name,
      today: localDate(new Date()),
      ...(options.category !== undefined && { categoryId: lookup(state.categories, options.category).id }),
      ...(options.where !== undefined && { where: options.where }),
      ...(options.days !== undefined && { days: options.days === '3' ? 3 : 7 }),
    }));
  });
}

const sync = program.command('sync').description('Inspect synchronization and resolve queued conflicts');
sync.command('status').description('Show the local queue and connection settings').action(async () => {
  emit(await withStore(async store => {
    const target = targetOf(store);
    const checkpoint = await store.checkpoint();
    return target
      ? { status: 'connected', pending: checkpoint.pending.length, reviews: checkpoint.reviews.length, target }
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
