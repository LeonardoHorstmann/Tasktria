// SPDX-License-Identifier: GPL-3.0-only
import { z } from 'zod';

export const executions = ['backlog', 'planned', 'ongoing', 'blocked', 'done', 'late'] as const;
export const overallStatuses = ['open', 'closed'] as const;
export const importances = ['low', 'normal', 'high'] as const;
export const fieldTypes = ['text', 'number', 'boolean', 'date'] as const;

const id = z.uuid();
const label = z.string().trim().min(1);
export const deadlineSchema = z.iso.date();
export const categorySchema = z.strictObject({ id, name: label });
export const fieldSchema = z.strictObject({ id, name: label, type: z.enum(fieldTypes) });
export const fieldValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const itemSchema = z.strictObject({
  id,
  kind: z.enum(['task', 'project']),
  title: label,
  description: z.string(),
  categoryId: id.optional(),
  parentId: id.optional(),
  execution: z.enum(executions),
  overall: z.enum(overallStatuses),
  importance: z.enum(importances),
  deadline: deadlineSchema.optional(),
  estimatedHours: z.number().nonnegative().optional(),
  customFields: z.record(id, fieldValueSchema),
});
export const commentSchema = z.strictObject({ id, itemId: id, body: label, createdAt: z.iso.datetime() });
export const changeSchema = z.discriminatedUnion('entity', [
  z.strictObject({ entity: z.literal('category'), value: categorySchema }),
  z.strictObject({ entity: z.literal('item'), value: itemSchema }),
  z.strictObject({ entity: z.literal('field'), value: fieldSchema }),
  z.strictObject({ entity: z.literal('comment'), value: commentSchema }),
]);
export const operationSchema = z.strictObject({
  id, createdAt: z.iso.datetime(), change: changeSchema,
  // Older local queue entries without a preimage require explicit reconciliation.
  previous: changeSchema.nullable().optional(),
}).refine(op => !op.previous ||
  (op.previous.entity === op.change.entity && op.previous.value.id === op.change.value.id),
{ message: 'Operation preimage must reference the same entity' });
export const stateSchema = z.strictObject({
  version: z.literal(1),
  categories: z.array(categorySchema),
  items: z.array(itemSchema),
  fields: z.array(fieldSchema),
  comments: z.array(commentSchema),
});

export type WorkItem = z.infer<typeof itemSchema>;
export type CustomField = z.infer<typeof fieldSchema>;
export type FieldValue = z.infer<typeof fieldValueSchema>;
export type State = z.infer<typeof stateSchema>;
export type Change = z.infer<typeof changeSchema>;
export type Operation = z.infer<typeof operationSchema>;

export function createWorkItem(id: string, title: string): WorkItem {
  return itemSchema.parse({
    id, title, kind: 'task', description: '', execution: 'backlog', overall: 'open',
    importance: 'normal', customFields: {},
  });
}

export function emptyState(): State {
  return { version: 1, categories: [], items: [], fields: [], comments: [] };
}

function indexById<T extends { id: string }>(rows: T[]) {
  const index = new Map(rows.map(row => [row.id, row]));
  if (index.size !== rows.length) throw new Error('Duplicate entity ID');
  return index;
}

function validateNames(rows: { name: string }[]) {
  if (new Set(rows.map(row => row.name.toLowerCase())).size !== rows.length) {
    throw new Error('Names must be unique within their entity type');
  }
}

export function validateFieldValue(type: CustomField['type'], value: FieldValue): void {
  if (value === null) return;
  switch (type) {
    case 'date': if (deadlineSchema.safeParse(value).success) return; break;
    case 'number': if (typeof value === 'number' && Number.isFinite(value)) return; break;
    case 'boolean': if (typeof value === 'boolean') return; break;
    case 'text': if (typeof value === 'string') return; break;
  }
  throw new Error(`Invalid ${type} field value`);
}

export function validateState(input: unknown): State {
  const state = stateSchema.parse(input);
  const categories = indexById(state.categories);
  const fields = indexById(state.fields);
  const items = indexById(state.items);
  indexById(state.comments);
  validateNames(state.categories);
  validateNames(state.fields);

  const checked = new Set<string>();
  for (const item of state.items) {
    if (item.categoryId && !categories.has(item.categoryId)) throw new Error('Unknown category');
    const path = new Set<string>();
    let ancestor: WorkItem | undefined = item;
    while (ancestor && !checked.has(ancestor.id)) {
      if (path.has(ancestor.id)) throw new Error('Project hierarchy contains a cycle');
      path.add(ancestor.id);
      if (!ancestor.parentId) break;
      ancestor = items.get(ancestor.parentId);
      if (ancestor?.kind !== 'project') throw new Error('Parent must be an existing project');
    }
    for (const id of path) checked.add(id);
    for (const [id, value] of Object.entries(item.customFields)) {
      const field = fields.get(id);
      if (!field) throw new Error('Unknown custom field');
      validateFieldValue(field.type, value);
    }
  }
  for (const comment of state.comments) {
    if (!items.has(comment.itemId)) throw new Error('Unknown comment work item');
  }
  return state;
}
