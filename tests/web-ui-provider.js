// SPDX-License-Identifier: GPL-3.0-only
// Installed before the app module in the isolated browser harness only.
const remoteItem = {
  id: 'f57ca3c8-208e-4126-b5c5-1db607c7abc3', kind: 'task', title: 'Remote sample', description: '',
  execution: 'ongoing', overall: 'open', importance: 'normal', customFields: {},
};
const repositoryId = globalThis.androidBridge ? 43 : 42;
const remotes = (globalThis.parent.tasktriaTestRemotes ??= new Map());
if (!remotes.has(repositoryId)) remotes.set(repositoryId, {
  revision: 'a'.repeat(40), state: { version: 1, items: [remoteItem], categories: [], comments: [], fields: [] },
  receipts: [], commitCount: 0, history: new Map(),
});
const remote = remotes.get(repositoryId);
let draft;
let newRevision;
let apiCalls = 0;
const ref = 'refs/heads/tasktria-data';
globalThis.tasktriaTestProvider = () => ({ apiCalls, state: remote.state, receipts: remote.receipts });
globalThis.tasktriaTestRateLimit = () => { remote.rateLimit = true; };
globalThis.tasktriaTestRemoteRename = () => {
  remote.history.set(remote.revision, { state: remote.state, receipts: remote.receipts });
  remote.state = { ...remote.state, items: remote.state.items.map(item =>
    item.id === remoteItem.id ? { ...item, title: 'Changes from GitHub' } : item) };
  remote.revision = 'd'.repeat(40);
};
globalThis.fetch = async (input, request) => {
  apiCalls++;
  const url = new globalThis.URL(input);
  if (url.origin !== 'https://api.github.com' || !url.pathname.startsWith('/repos/example/tasktria-data') ||
      request.headers.Authorization !== 'Bearer test-browser-token') throw new Error('Unexpected API request in browser test');
  const path = url.pathname.slice('/repos/example/tasktria-data'.length);
  if (remote.rateLimit) return globalThis.Response.json({ message: 'Secondary rate limit' }, { status: 429, headers: { 'Retry-After': '60' } });
  if (request.method === 'GET') {
    if (!path) return globalThis.Response.json({ id: repositoryId, full_name: 'example/tasktria-data', private: true });
    if (path === '/git/ref/heads/tasktria-data') {
      return globalThis.Response.json({ ref, object: { sha: remote.revision, type: 'commit' } });
    }
    if (path.startsWith('/git/commits/')) return globalThis.Response.json({ sha: remote.revision, tree: { sha: remote.revision } });
    if (path.startsWith('/compare/')) {
      const [before, after] = path.slice('/compare/'.length).split('...');
      if (after !== remote.revision || !remote.history.has(before)) return new globalThis.Response(null, { status: 404 });
      return globalThis.Response.json({ status: 'ahead', behind_by: 0, merge_base_commit: { sha: before } });
    }
    if (path === '/contents/tasktria-state.json') {
      const revision = url.searchParams.get('ref');
      const snapshot = revision === remote.revision ? remote : remote.history.get(revision);
      if (snapshot) return globalThis.Response.json({ format: 'tasktria-sync-v1', state: snapshot.state, receipts: snapshot.receipts });
    }
  }
  if (request.method === 'POST' && path === '/git/trees') {
    const body = JSON.parse(request.body);
    if (body.base_tree !== remote.revision) throw new Error('Wrong base tree');
    draft = JSON.parse(body.tree[0].content);
    return globalThis.Response.json({ sha: 'b'.repeat(40) }, { status: 201 });
  }
  if (request.method === 'POST' && path === '/git/commits') {
    newRevision = String(++remote.commitCount).padStart(40, '0');
    return globalThis.Response.json({ sha: newRevision }, { status: 201 });
  }
  if (request.method === 'PATCH' && path === '/git/refs/heads/tasktria-data') {
    const body = JSON.parse(request.body);
    if (body.force !== false || body.sha !== newRevision) throw new Error('Unexpected ref update');
    remote.history.set(remote.revision, { state: remote.state, receipts: remote.receipts });
    remote.revision = newRevision;
    remote.state = draft.state;
    remote.receipts = draft.receipts;
    return globalThis.Response.json({ ref, object: { type: 'commit', sha: remote.revision } });
  }
  throw new Error('Unexpected mock request path');
};
