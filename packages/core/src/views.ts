// SPDX-License-Identifier: GPL-3.0-only
import { z } from 'zod';
import { viewPresetSchema } from './query.js';

export const savedViewSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1),
  preset: viewPresetSchema,
});

export type SavedView = z.infer<typeof savedViewSchema>;

export interface SavedViewStore {
  listViews(): Promise<SavedView[]>;
  saveView(view: SavedView): Promise<SavedView>;
  removeView(id: string): Promise<void>;
}
