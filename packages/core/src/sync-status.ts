// SPDX-License-Identifier: GPL-3.0-only
import { z } from 'zod';

export const syncProgressSchema = z.strictObject({
  revision: z.string().min(1).optional(),
  retryAt: z.int().nonnegative().optional(),
});
export type SyncProgress = z.infer<typeof syncProgressSchema>;

export type SyncIssueReason = 'rate-limit' | 'access' | 'history' | 'snapshot' | 'repository';
export type DeferredSync = { kind: 'deferred'; reason: SyncIssueReason; message: string; retryAt?: number | undefined };

export class SyncIssue extends Error {
  constructor(readonly reason: SyncIssueReason, message: string, readonly retryAt?: number) {
    super(message);
  }
}

export function rateLimitIssue(retryAt: number) {
  return new SyncIssue('rate-limit', 'GitHub asked Tasktria to wait before retrying. Local edits are kept.', retryAt);
}
