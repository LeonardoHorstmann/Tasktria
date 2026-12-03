// SPDX-License-Identifier: GPL-3.0-only
import { z } from 'zod';
import { deadlineSchema, executions, importances, overallStatuses, type CustomField, type FieldValue, type State, type WorkItem } from './model.js';
import { ganttTimeline, workSchedules, type WorkSchedule } from './schedule.js';
import { buildCalendar, calendarSettingsSchema } from './calendar.js';

type Operator = '=' | '!=' | '<' | '<=' | '>' | '>=';
type Value = FieldValue | undefined;
type Column = { type: CustomField['type']; values?: readonly string[]; get(item: WorkItem): Value };
type Filter = (item: WorkItem) => boolean;
export const builtInViews = ['all', 'soon', 'ongoing', 'late'] as const;
const fieldKey = z.string().regex(/^[\w.-]+$/);
export const viewPresetSchema = z.strictObject({
  view: z.enum(builtInViews).optional(),
  days: z.union([z.literal(3), z.literal(7)]).optional(),
  categoryId: z.uuid().optional(),
  where: z.string().trim().min(1).optional(),
  sortBy: fieldKey.optional(),
  sortDirection: z.enum(['asc', 'desc']).optional(),
  groupBy: fieldKey.optional(),
  layout: z.enum(['list', 'gantt', 'calendar']).optional(),
  calendar: calendarSettingsSchema.optional(),
}).refine(preset => preset.days === undefined || preset.view === 'soon', 'Days can only be applied to Finishing Soon')
  .refine(preset => preset.calendar === undefined || preset.layout === 'calendar', 'Calendar settings require the calendar layout')
  .refine(preset => preset.sortDirection === undefined || preset.sortBy !== undefined, 'Sort direction requires a sort field');
export type ViewPreset = z.infer<typeof viewPresetSchema>;
export interface QueryGroup {
  value?: FieldValue;
  label: string;
  items: WorkItem[];
}
const columns = new Map<string, Column>([
  ['id', { type: 'text', get: item => item.id }],
  ['title', { type: 'text', get: item => item.title }],
  ['description', { type: 'text', get: item => item.description }],
  ['kind', { type: 'text', values: ['task', 'project'], get: item => item.kind }],
  ['categoryId', { type: 'text', get: item => item.categoryId }],
  ['parentId', { type: 'text', get: item => item.parentId }],
  ['execution', { type: 'text', values: executions, get: item => item.execution }],
  ['overall', { type: 'text', values: overallStatuses, get: item => item.overall }],
  ['importance', { type: 'text', values: importances, get: item => item.importance }],
  ['startDate', { type: 'date', get: item => item.startDate }],
  ['deadline', { type: 'date', get: item => item.deadline }],
  ['dependencyBlocked', { type: 'boolean', get: () => undefined }],
  ['estimatedHours', { type: 'number', get: item => item.estimatedHours }],
]);

const columnLabels: Record<string, string> = {
  id: 'ID', title: 'Title', description: 'Description', kind: 'Type', categoryId: 'Category',
  parentId: 'Parent project', execution: 'Execution', overall: 'Overall', importance: 'Importance',
  startDate: 'Start date', deadline: 'Deadline', dependencyBlocked: 'Blocked by dependencies', estimatedHours: 'Estimated hours',
};

export function queryFields(fields: readonly CustomField[]) {
  return [
    ...Array.from(columns, ([id, column]) => ({ id, name: columnLabels[id] ?? id, type: column.type })),
    ...fields.map(field => ({ id: 'custom.' + field.id, name: 'Custom · ' + field.name, type: field.type })),
  ];
}

function queryColumn(name: string, fields: readonly CustomField[], schedules?: ReadonlyMap<string, WorkSchedule>): Column {
  const field = name.startsWith('custom.') ? fields.find(field => field.id === name.slice(7)) : undefined;
  if (field) return { type: field.type, get: item => item.customFields[field.id] };
  const column = columns.get(name);
  if (!column) throw new Error(`Unknown query field: ${name}`);
  if (schedules) {
    if (name === 'startDate' || name === 'deadline') return { ...column, get: item => schedules.get(item.id)?.[name] };
    if (name === 'dependencyBlocked') return { ...column, get: item => !!schedules.get(item.id)?.unfinishedDependencyIds.length };
  }
  return column;
}

export function parseFieldValue(type: CustomField['type'], raw: string): Exclude<FieldValue, null> {
  switch (type) {
    case 'text': return raw;
    case 'date': return deadlineSchema.parse(raw);
    case 'number': {
      if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) && Number.isFinite(Number(raw))) return Number(raw);
      break;
    }
    case 'boolean':
      if (raw === 'true' || raw === 'false') return raw === 'true';
  }
  throw new Error(`Expected a ${type} value`);
}

function compare(value: Value, expected: FieldValue, op: Operator): boolean {
  if (op === '=') return value === expected;
  if (op === '!=') return value !== undefined && value !== expected;
  if (value === undefined || value === null || expected === null) return false;
  switch (op) {
    case '<': return value < expected;
    case '<=': return value <= expected;
    case '>': return value > expected;
    case '>=': return value >= expected;
  }
}

export function compileFilter(expression: string, fields: readonly CustomField[], schedules?: ReadonlyMap<string, WorkSchedule>): Filter {
  const filters: Filter[] = [];
  let remaining = expression.trim();
  while (true) {
    const match = /^([\w.-]+)\s*(<=|>=|!=|=|<|>)\s*("(?:[^"\\]|\\.)*"|[^\s"]+)(?=\s|$)/.exec(remaining);
    if (!match) throw new Error('Expected a comparison, optionally joined by AND');
    const name = match[1]!;
    const operator = match[2] as Operator;
    const raw = match[3]!;
    if (name === 'dependencyBlocked' && !schedules) throw new Error('Blocked by dependencies requires the workspace schedule');
    const column = queryColumn(name, fields, schedules);
    const expected: FieldValue = raw === 'null' ? null
      : parseFieldValue(column.type, raw.startsWith('"') ? JSON.parse(raw) as string : raw);
    if (column.values && (typeof expected !== 'string' || !column.values.includes(expected))) {
      throw new Error(`Expected one of: ${column.values.join(', ')}`);
    }
    if (operator !== '=' && operator !== '!=' && (expected === null || column.type === 'boolean' || column.values)) {
      throw new Error(`Unsupported ordered comparison for ${name}`);
    }
    filters.push(item => compare(column.get(item), expected, operator));
    remaining = remaining.slice(match[0].length).trimStart();
    if (!remaining) break;
    const conjunction = /^AND\s+/i.exec(remaining);
    if (!conjunction) throw new Error('Expected AND between comparisons');
    remaining = remaining.slice(conjunction[0].length);
  }
  return item => filters.every(filter => filter(item));
}

function comparePresent(a: Exclude<Value, null | undefined>, b: Exclude<Value, null | undefined>, column: Column) {
  if (column.values) return column.values.indexOf(String(a)) - column.values.indexOf(String(b));
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareColumn(a: Value, b: Value, column: Column, descending = false) {
  const missing = (value: Value) => value === undefined ? 2 : value === null ? 1 : 0;
  if (a === null || a === undefined || b === null || b === undefined) return missing(a) - missing(b);
  return comparePresent(a, b, column) * (descending ? -1 : 1);
}

export function query(state: State, options: ViewPreset & { today: string }): WorkItem[] {
  return filterItems(state, options, workSchedules(state.items));
}

function filterItems(state: State, options: ViewPreset & { today: string }, schedules: ReadonlyMap<string, WorkSchedule>) {
  const today = deadlineSchema.parse(options.today);
  const view = options.view ?? 'all';
  const filter = options.where === undefined ? undefined : compileFilter(options.where, state.fields, schedules);
  let through: string | undefined;
  if (options.days !== undefined) {
    if (view !== 'soon') throw new Error('Days can only be applied to Finishing Soon');
    const date = new Date(`${today}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + options.days);
    through = date.getUTCFullYear() > 9999 ? '9999-12-31' : date.toISOString().slice(0, 10);
  }
  const result = state.items.filter(item => {
    if (options.categoryId !== undefined && item.categoryId !== options.categoryId) return false;
    if (filter && !filter(item)) return false;
    if (view === 'all') return true;
    if (item.overall !== 'open') return false;
    if (view === 'ongoing') return item.execution === 'ongoing';
    if (item.execution === 'done') return false;
    const due = schedules.get(item.id)?.deadline;
    if (view === 'late') return item.execution === 'late' || (due !== undefined && due < today);
    return due !== undefined && (through === undefined || (due >= today && due <= through));
  });
  const sortBy = options.sortBy ?? (view === 'soon' ? 'deadline' : undefined);
  if (sortBy) {
    const column = queryColumn(sortBy, state.fields, schedules);
    result.sort((a, b) => compareColumn(column.get(a), column.get(b), column, options.sortDirection === 'desc'));
  }
  return result;
}

function groupLabel(state: State, field: string, value: Value): string {
  if (value === undefined) return field === 'categoryId' ? 'Uncategorized' : field === 'parentId' ? 'No parent project' : 'Not set';
  if (value === null) return 'No value';
  if (field === 'categoryId') return state.categories.find(category => category.id === value)?.name ?? String(value);
  if (field === 'parentId') return state.items.find(item => item.id === value)?.title ?? String(value);
  if (value === '') return 'Empty text';
  return String(value);
}

function groupItems(state: State, items: WorkItem[], field: string, schedules: ReadonlyMap<string, WorkSchedule>) {
  const column = queryColumn(field, state.fields, schedules);
  const byValue = new Map<Value, WorkItem[]>();
  for (const item of items) {
    const value = column.get(item);
    const group = byValue.get(value);
    if (group) group.push(item);
    else byValue.set(value, [item]);
  }
  return [...byValue.entries()].sort(([a], [b]) => compareColumn(a, b, column))
    .map(([value, grouped]) => ({
      ...(value !== undefined && { value }),
      label: groupLabel(state, field, value),
      items: grouped,
    })) satisfies QueryGroup[];
}

export function executeView(state: State, input: ViewPreset, today: string) {
  const preset = viewPresetSchema.parse(input);
  if (preset.categoryId && !state.categories.some(category => category.id === preset.categoryId)) {
    throw new Error('The selected category no longer exists.');
  }
  const schedules = workSchedules(state.items);
  const items = filterItems(state, { ...preset, today }, schedules);
  const groups = preset.groupBy ? groupItems(state, items, preset.groupBy, schedules) : undefined;
  const timeline = preset.layout === 'gantt' ? ganttTimeline(groups?.flatMap(group => group.items) ?? items, schedules) : undefined;
  const calendar = preset.layout === 'calendar' ? buildCalendar(
    preset.calendar ?? { period: 'month' }, today,
    groups?.flatMap(group => group.items.map(item => ({ item, group: group.label }))) ?? items.map(item => ({ item })),
    schedules,
  ) : undefined;
  return { items, groups, schedules, timeline, calendar };
}
