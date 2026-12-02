// SPDX-License-Identifier: GPL-3.0-only
import { stateSchema, validateState, type State, type SyncTransport } from '@tasktria/core';
import { z } from 'zod';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const objectId = z.object({ sha });
const reference = z.object({ ref: z.string(), object: objectId.extend({ type: z.literal('commit') }) });
const repository = z.object({ id: z.number().int().positive(), full_name: z.string(), private: z.literal(true) });
const gitCommit = objectId.extend({ tree: objectId });
const receiptIds = z.array(z.uuid()).refine(ids => new Set(ids).size === ids.length, 'Duplicate receipt IDs');
const envelope = z.strictObject({ format: z.literal('tasktria-sync-v1'), state: stateSchema, receipts: receiptIds });
const file = 'tasktria-state.json';
const maxBytes = 1024 * 1024;

export interface GitHubTarget {
  owner: string;
  repository: string;
  repositoryId: number;
  branch: string;
}

class GitHubStatusError extends Error {
  constructor(readonly status: number, method: string, path: string, readonly retryAfter: string | null) {
    super(`GitHub returned HTTP ${status} for ${method} ${path}`);
  }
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

  constructor(
    target: GitHubTarget,
    private readonly token: () => string | Promise<string>,
    private readonly fetchRequest: typeof fetch = globalThis.fetch.bind(globalThis),
  ) {
    const account = /^[a-z\d][a-z\d-]{0,38}$/i;
    const repo = /^[\w.-]{1,100}$/;
    const branch = /^[\w-]+(?:[./][\w-]+)*$/;
    if (!account.test(target.owner) || !repo.test(target.repository) || ['.', '..'].includes(target.repository) ||
        !Number.isSafeInteger(target.repositoryId) || target.repositoryId <= 0 ||
        !branch.test(target.branch) || target.branch.split('/').some(part => part.endsWith('.lock'))) {
      throw new Error('Invalid GitHub data repository or branch');
    }
    this.name = target.owner + '/' + target.repository;
    this.repositoryId = target.repositoryId;
    this.ref = 'refs/heads/' + target.branch;
    this.refPath = 'heads/' + target.branch;
  }

  private async request(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, raw = false) {
    const token = await this.token();
    if (!token || /\s/.test(token)) throw new Error('A GitHub repository token is required');
    const response = await this.fetchRequest('https://api.github.com/repos/' + this.name + path, {
      method,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new GitHubStatusError(response.status, method, path, response.headers.get('Retry-After'));
    }
    return response;
  }

  private async checkRepository() {
    const value = repository.safeParse(await (await this.request('GET', '')).json());
    if (!value.success || value.data.id !== this.repositoryId ||
        value.data.full_name.toLowerCase() !== this.name.toLowerCase()) {
      throw new Error('GitHub data repository must be private and match the configured identity');
    }
  }

  private parseRef(value: unknown) {
    const parsed = reference.parse(value);
    if (parsed.ref !== this.ref) throw new Error('GitHub returned an unexpected branch');
    return parsed.object.sha;
  }

  private async head() {
    return this.parseRef(await (await this.request('GET', '/git/ref/' + this.refPath)).json());
  }

  private async read(revision: string) {
    const response = await this.request('GET', '/contents/' + file + '?ref=' + revision, undefined, true);
    if (Number(response.headers.get('Content-Length')) > maxBytes || !response.body) {
      await response.body?.cancel();
      throw new Error('GitHub snapshot exceeds the supported size or has no body');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let content = '';
    let size = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > maxBytes) throw new Error('GitHub snapshot exceeds the supported size');
        content += decoder.decode(chunk.value, { stream: true });
      }
      content += decoder.decode();
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
    const data = envelope.parse(JSON.parse(content));
    return { state: validateState(data.state), receipts: data.receipts };
  }

  async pull() {
    await this.checkRepository();
    const revision = await this.head();
    return { revision, ...await this.read(revision) };
  }

  async push(expectedRevision: string, state: State, operationIds: readonly string[]) {
    const parent = sha.parse(expectedRevision);
    await this.checkRepository();
    if (await this.head() !== parent) return 'retry';
    const current = await this.read(parent);
    const receipts = receiptIds.parse([...current.receipts, ...operationIds]);
    const content = JSON.stringify({ format: 'tasktria-sync-v1', state: validateState(state), receipts });
    if (new TextEncoder().encode(content).byteLength > maxBytes) throw new Error('GitHub snapshot exceeds the supported size');

    const base = gitCommit.parse(await (await this.request('GET', '/git/commits/' + parent)).json());
    if (base.sha !== parent) throw new Error('GitHub returned an unexpected parent commit');
    const tree = objectId.parse(await (await this.request('POST', '/git/trees', {
      base_tree: base.tree.sha,
      tree: [{ path: file, mode: '100644', type: 'blob', content }],
    })).json());
    const commit = objectId.parse(await (await this.request('POST', '/git/commits', {
      message: 'Tasktria synchronization', tree: tree.sha, parents: [parent],
    })).json());
    try {
      const updated = await this.request('PATCH', '/git/refs/' + this.refPath, { sha: commit.sha, force: false });
      if (this.parseRef(await updated.json()) !== commit.sha) throw new Error('GitHub did not acknowledge the expected commit');
    } catch (error) {
      if (error instanceof GitHubStatusError && [409, 422].includes(error.status) &&
          error.retryAfter === null && await this.head() !== parent) return 'retry';
      throw error;
    }
    return 'accepted';
  }
}
