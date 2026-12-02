// Synthetic IDs and dates keep query boundaries reproducible across time zones.
import { emptyState } from '../packages/core/dist/index.js';

export function id(n) {
  return '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
}

export function item(n, fields = {}) {
  return {
    id: id(n), title: 'Sample ' + n, kind: 'task', description: '',
    execution: 'backlog', overall: 'open', importance: 'normal', customFields: {},
    ...fields,
  };
}

export function fixture() {
  return {
    ...emptyState(),
    categories: [{ id: id(100), name: 'Sample category' }],
    fields: [{ id: id(200), name: 'Effort', type: 'number' }],
    items: [
      item(1, { kind: 'project', deadline: '2028-02-27', categoryId: id(100), execution: 'ongoing' }),
      item(2, { deadline: '2028-03-01', estimatedHours: 0, parentId: id(1), customFields: { [id(200)]: 10 } }),
      item(3, { deadline: '2028-03-05' }),
      item(4, { deadline: '2028-03-06' }),
      item(5, { deadline: '2028-02-26' }),
      item(6, { execution: 'late' }),
      item(7, { deadline: '2028-02-26', execution: 'done' }),
      item(8, { deadline: '2028-02-27', execution: 'ongoing', overall: 'closed' }),
      item(9, { title: 'Review AND revise' }),
    ],
  };
}
