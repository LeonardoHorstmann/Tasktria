// SPDX-License-Identifier: GPL-3.0-only
import { rateLimitIssue, stateSchema, SyncIssue, validateState, type State, type SyncTransport } from '@tasktria/core';
import { z } from 'zod';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const objectId = z.object({ sha });
const reference = z.object({ ref: z.string(), object: objectId.extend({ type: z.literal('commit') }) });
const repository = z.object({ id: z.number().int().positive(), full_name: z.string(), private: z.literal(true) });
const gitCommit = objectId.extend({ tree: objectId });
const ancestry = z.object({ status: z.literal('ahead'), behind_by: z.literal(0), merge_base_commit: objectId });
const receiptIds = z.array(z.uuid()).refine(ids => new Set(ids).size === ids.length, 'Duplicate receipt IDs');
const envelope = z.strictObject({ format: z.literal('tasktria-sync-v1'), state: stateSchema, receipts: receiptIds });
const file = 'tasktria-state.json';
const maxBytes = 1024 * 1024;

const gitHubAddressSchema = z.strictObject({
  owner: z.string().regex(/^[a-z\d][a-z\d-]{0,38}$/i),
  repository: z.string().regex(/^[\w.-]{1,100}$/).refine(name => !['.', '..'].includes(name)),
  branch: z.string().regex(/^[\w-]+(?:[./][\w-]+)*$/)
    .refine(name => !name.split('/').some(part => part.endsWith('.lock'))),
});
const repositoryId = z.number().int().positive();
export const gitHubTargetSchema = gitHubAddressSchema.extend({ repositoryId });
export type GitHubTarget = z.infer<typeof gitHubTargetSchema>;
/** A device supplies credentials on demand. The adapter owns bearer authentication. */
export type GitHubTokenProvider = () => string | Promise<string>;

class GitHubStatusError extends Error {
  constructor(readonly status: number, method: string, path: string) {
    super(`GitHub returned HTTP ${status} for ${method} ${path}`);
  }
}

async function boundedText(response: Response, limit: number, reason: 'snapshot' | 'history' | 'repository') {
  const overflow = () => new SyncIssue(reason, 'GitHub response exceeds the supported size or has no body.');
  if (Number(response.headers.get('Content-Length')) > limit || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    throw overflow();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let content = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) throw overflow();
      content += decoder.decode(chunk.value, { stream: true });
    }
    return content + decoder.decode();
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

const safeDate = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 253402300799999;

async function readFailure(response: Response, method: string, path: string) {
  const { status, headers } = response;
  const error = new GitHubStatusError(status, method, path);
  const limitedStatus = status === 403 || status === 429;
  const retryAfter = headers.get('Retry-After');
  const exhausted = headers.get('X-RateLimit-Remaining') === '0';
  let secondary = false;
  if (status === 403 && !retryAfter && !exhausted && response.body) {
    try {
      const raw: unknown = JSON.parse(await boundedText(response, 16 * 1024, 'repository'));
      const detail = z.object({ message: z.string() }).safeParse(raw);
      secondary = detail.success && /\b(?:secondary rate limit|rate limit exceeded)\b/i.test(detail.data.message);
    } catch {
      // Error details are optional and are never displayed or persisted.
    }
  } else {
    await response.body?.cancel().catch(() => undefined);
  }
  if ((limitedStatus && (status === 429 || !!retryAfter || exhausted || secondary)) || (status === 503 && retryAfter)) {
    const now = Date.now();
    const hint = retryAfter && /^\d+$/.test(retryAfter) ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter ?? '');
    const resetText = headers.get('X-RateLimit-Reset') ?? '';
    const reset = exhausted && /^\d+$/.test(resetText) ? Number(resetText) * 1000 : NaN;
    const supplied = [hint, reset].filter(value => safeDate(value) && value > now);
    return rateLimitIssue(supplied.length ? Math.max(...supplied) : now + 60_000);
  }
  if (status === 401 || status === 403 || status === 404) {
    const reason = status === 404 && path !== '' ? 'repository' : 'access';
    return new SyncIssue(reason, `${error.message}. Check the private repository, branch and token permissions.`);
  }
  return error;
}

function repositoryRequest(name: string, tokenProvider: GitHubTokenProvider, fetchRequest: typeof fetch, session?: AbortSignal) {
  return async (method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, raw = false) => {
    const token = await tokenProvider();
    if (!token || /\s/.test(token)) throw new SyncIssue('access', 'A GitHub repository token is required.');
    const timeout = AbortSignal.timeout(15000);
    const response = await fetchRequest('https://api.github.com/repos/' + name + path, {
      method,
      redirect: 'error',
      cache: 'no-store',
      signal: session ? AbortSignal.any([session, timeout]) : timeout,
      headers: {
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw await readFailure(response, method, path);
    return response;
  };
}

async function readPrivateRepositoryId(name: string, request: ReturnType<typeof repositoryRequest>) {
  const value = repository.safeParse(await (await request('GET', '')).json());
  if (!value.success || value.data.full_name.toLowerCase() !== name.toLowerCase()) {
    throw new SyncIssue('repository', 'GitHub data repository must be private and match the configured identity.');
  }
  return value.data.id;
}

/** Resolve and verify the numeric repository identity before a client pins it. */
export async function discoverGitHubTarget(
  address: Omit<GitHubTarget, 'repositoryId'>,
  tokenProvider: GitHubTokenProvider,
  fetchRequest: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<GitHubTarget> {
  const target = gitHubAddressSchema.parse(address);
  const name = target.owner + '/' + target.repository;
  const id = await readPrivateRepositoryId(name, repositoryRequest(name, tokenProvider, fetchRequest));
  return { ...target, repositoryId: id };
}

/**
 * Provisional transport for a dedicated, initialized, append-only branch in a private
 * GitHub repository. A client supplies a device-local token provider.
 */
export class GitHubTransport implements SyncTransport {
  private readonly name: string;
  private readonly repositoryId: number;
  private readonly ref: string;
  private readonly refPath: string;
  private readonly request: ReturnType<typeof repositoryRequest>;
  private readonly aborter = new AbortController();
  private cached?: { revision: string; state: State; receipts: string[] };

  constructor(
    target: GitHubTarget,
    tokenProvider: GitHubTokenProvider,
    fetchRequest: typeof fetch = globalThis.fetch.bind(globalThis),
  ) {
    if (!gitHubTargetSchema.safeParse(target).success) throw new Error('Invalid GitHub data repository or branch');
    this.name = target.owner + '/' + target.repository;
    this.request = repositoryRequest(this.name, tokenProvider, fetchRequest, this.aborter.signal);
    this.repositoryId = target.repositoryId;
    this.ref = 'refs/heads/' + target.branch;
    this.refPath = 'heads/' + target.branch;
  }

  private async checkRepository() {
    if (await readPrivateRepositoryId(this.name, this.request) !== this.repositoryId) {
      throw new SyncIssue('repository', 'GitHub data repository must be private and match the configured identity.');
    }
  }

  private parseRef(value: unknown) {
    const parsed = reference.safeParse(value);
    if (!parsed.success || parsed.data.ref !== this.ref) throw new SyncIssue('repository', 'GitHub returned an unexpected branch.');
    return parsed.data.object.sha;
  }

  private async head() {
    return this.parseRef(await (await this.request('GET', '/git/ref/' + this.refPath)).json());
  }

  private async read(revision: string) {
    if (this.cached?.revision === revision) return this.cached;
    const response = await this.request('GET', '/contents/' + file + '?ref=' + revision, undefined, true);
    const content = await boundedText(response, maxBytes, 'snapshot');
    try {
      const data = envelope.parse(JSON.parse(content));
      this.cached = { revision, state: validateState(data.state), receipts: data.receipts };
      return this.cached;
    } catch {
      throw new SyncIssue('snapshot', 'GitHub snapshot is invalid or needs a compatible Tasktria build.');
    }
  }

  private async checkHistory(previous: string, revision: string) {
    const unsafe = () => new SyncIssue('history', 'GitHub branch history changed. Local work and pending edits are kept.');
    let response: Response;
    try {
      response = await this.request('GET', `/compare/${previous}...${revision}?per_page=1&page=2`);
    } catch (error) {
      if (error instanceof SyncIssue && error.reason === 'repository') throw unsafe();
      throw error;
    }
    const content = await boundedText(response, maxBytes, 'history');
    const relation = ancestry.safeParse(JSON.parse(content));
    if (!relation.success || relation.data.merge_base_commit.sha !== previous) throw unsafe();
  }

  async pull(previousRevision?: string) {
    await this.checkRepository();
    const revision = await this.head();
    let previous: Awaited<ReturnType<GitHubTransport['read']>> | undefined;
    if (previousRevision && previousRevision !== revision) {
      const checkpoint = sha.parse(previousRevision);
      await this.checkHistory(checkpoint, revision);
      previous = await this.read(checkpoint);
    }
    const received = await this.read(revision);
    if (previous) {
      const receipts = new Set(received.receipts);
      if (previous.receipts.some(id => !receipts.has(id))) {
        throw new SyncIssue('history', 'GitHub snapshot lost operation receipts. Local work and pending edits are kept.');
      }
    }
    return structuredClone(received);
  }

  async push(expectedRevision: string, state: State, operationIds: readonly string[]) {
    const parent = sha.parse(expectedRevision);
    await this.checkRepository();
    if (await this.head() !== parent) return 'retry';
    const current = await this.read(parent);
    const receipts = receiptIds.parse([...current.receipts, ...operationIds]);
    const verified = validateState(state);
    const content = JSON.stringify({ format: 'tasktria-sync-v1', state: verified, receipts });
    if (new TextEncoder().encode(content).byteLength > maxBytes) {
      throw new SyncIssue('snapshot', 'The GitHub snapshot exceeds the 1 MiB limit. Pending edits remain on this device.');
    }

    const base = gitCommit.parse(await (await this.request('GET', '/git/commits/' + parent)).json());
    if (base.sha !== parent) throw new Error('GitHub returned an unexpected parent commit');
    const tree = objectId.parse(await (await this.request('POST', '/git/trees', {
      base_tree: base.tree.sha,
      tree: [{ path: file, mode: '100644', type: 'blob', content }],
    })).json());
    const commit = objectId.parse(await (await this.request('POST', '/git/commits', {
      message: 'Tasktria synchronization', tree: tree.sha, parents: [parent],
    })).json());
    if (await this.head() !== parent) return 'retry';
    try {
      const updated = await this.request('PATCH', '/git/refs/' + this.refPath, { sha: commit.sha, force: false });
      if (this.parseRef(await updated.json()) !== commit.sha) throw new Error('GitHub did not acknowledge the expected commit');
    } catch (error) {
      if (error instanceof GitHubStatusError && [409, 422].includes(error.status)) {
        if (await this.head() !== parent) return 'retry';
        throw new SyncIssue('repository', `${error.message}. Check the branch protection and token write permissions.`);
      }
      throw error;
    }
    this.cached = { revision: commit.sha, state: verified, receipts };
    return { revision: commit.sha };
  }

  stop() {
    this.aborter.abort();
  }
}
