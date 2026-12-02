// SPDX-License-Identifier: GPL-3.0-only
import { z } from 'zod';
import { changeSchema } from './model.js';

export const sides = ['local', 'remote'] as const;
export type Side = typeof sides[number];

export const reviewSchema = z.strictObject({
  id: z.string().min(1),
  operationId: z.uuid(),
  revision: z.string(),
  reason: z.string(),
  base: changeSchema.nullable().optional(),
  local: changeSchema,
  incoming: changeSchema.nullable(),
  outcomes: z.strictObject({
    local: changeSchema.optional(),
    remote: changeSchema.nullable(),
  }),
  choice: z.enum(sides).optional(),
});
export type ConflictReview = z.infer<typeof reviewSchema>;
