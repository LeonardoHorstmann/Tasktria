// SPDX-License-Identifier: GPL-3.0-only
import { deadlineSchema, executions, importances, overallStatuses, type CustomField, type FieldValue, type State, type WorkItem } from './model.js';

type Operator = '=' | '!=' | '<' | '<=' | '>' | '>=';
type Value = FieldValue | undefined;
type Column = { type: CustomField['type']; values?: readonly string[]; get(item: WorkItem): Value };
type Filter = (item: WorkItem) => boolean;
type View = 'all' | 'soon' | 'ongoing' | 'late';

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
  ['deadline', { type: 'date', get: item => item.deadline }],
  ['estimatedHours', { type: 'number', get: item => item.estimatedHours }],
]);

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

export function compileFilter(expression: string, fields: readonly CustomField[]): Filter {
  const filters: Filter[] = [];
  let remaining = expression.trim();
  while (true) {
    const match = /^([\w.-]+)\s*(<=|>=|!=|=|<|>)\s*("(?:[^"\\]|\\.)*"|[^\s"]+)(?=\s|$)/.exec(remaining);
    if (!match) throw new Error('Expected a comparison, optionally joined by AND');
    const name = match[1]!;
    const operator = match[2] as Operator;
    const raw = match[3]!;
    const field = name.startsWith('custom.') ? fields.find(field => field.id === name.slice(7)) : undefined;
    const column: Column | undefined = field
      ? { type: field.type, get: item => item.customFields[field.id] }
      : columns.get(name);
    if (!column) throw new Error(`Unknown query field: ${name}`);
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

export function query(state: State, options: {
  view?: View;
  today: string;
  days?: 3 | 7;
  categoryId?: string;
  where?: string;
}): WorkItem[] {
  const today = deadlineSchema.parse(options.today);
  const view = options.view ?? 'all';
  const filter = options.where === undefined ? undefined : compileFilter(options.where, state.fields);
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
    const due = item.deadline;
    if (view === 'late') return item.execution === 'late' || (due !== undefined && due < today);
    return due !== undefined && (through === undefined || (due >= today && due <= through));
  });
  if (view === 'soon') result.sort((a, b) => (a.deadline ?? '').localeCompare(b.deadline ?? ''));
  return result;
}
