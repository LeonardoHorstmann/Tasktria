// SPDX-License-Identifier: GPL-3.0-only
// Installed before the app module in the isolated browser harness only.
const remoteItem = {
  id: 'f57ca3c8-208e-4126-b5c5-1db607c7abc3', kind: 'task', title: 'Remote sample', description: '',
  execution: 'ongoing', overall: 'open', importance: 'normal', customFields: {},
};
let revision = 'a'.repeat(40);
let state = { version: 1, items: [remoteItem], categories: [], comments: [], fields: [] };
let receipts = [];
let draft;
let apiCalls = 0;
const ref = 'refs/heads/tasktria-data';
globalThis.tasktriaTestProvider = () => ({ apiCalls, state, receipts });
globalThis.tasktriaTestRemoteRename = () => {
  state.items = state.items.map(item => item.id === remoteItem.id ? { ...item, title: 'Changes from GitHub' } : item);
  revision = 'd'.repeat(40);
};
globalThis.fetch = async (input, request) => {
  apiCalls++;
  const url = new globalThis.URL(input);
  if (url.origin !== 'https://api.github.com' || !url.pathname.startsWith('/repos/example/tasktria-data') ||
      request.headers.Authorization !== 'Bearer test-browser-token') throw new Error('Unexpected API request in browser test');
  const path = url.pathname.slice('/repos/example/tasktria-data'.length);
  if (request.method === 'GET') {
    if (!path) return globalThis.Response.json({ id: globalThis.androidBridge ? 43 : 42, full_name: 'example/tasktria-data', private: true });
    if (path === '/git/ref/heads/tasktria-data') {
      return globalThis.Response.json({ ref, object: { sha: revision, type: 'commit' } });
    }
    if (path.startsWith('/git/commits/')) return globalThis.Response.json({ sha: revision, tree: { sha: revision } });
    if (path === '/contents/tasktria-state.json' && url.searchParams.get('ref') === revision) {
      return globalThis.Response.json({ format: 'tasktria-sync-v1', state, receipts });
    }
  }
  if (request.method === 'POST' && path === '/git/trees') {
    const body = JSON.parse(request.body);
    if (body.base_tree !== revision) throw new Error('Wrong base tree');
    draft = JSON.parse(body.tree[0].content);
    return globalThis.Response.json({ sha: 'b'.repeat(40) }, { status: 201 });
  }
  if (request.method === 'POST' && path === '/git/commits') {
    return globalThis.Response.json({ sha: revision === 'd'.repeat(40) ? 'e'.repeat(40) : 'c'.repeat(40) }, { status: 201 });
  }
  if (request.method === 'PATCH' && path === '/git/refs/heads/tasktria-data') {
    const body = JSON.parse(request.body);
    if (body.force !== false || body.sha !== (revision === 'd'.repeat(40) ? 'e'.repeat(40) : 'c'.repeat(40))) throw new Error('Unexpected ref update');
    revision = body.sha;
    state = draft.state;
    receipts = draft.receipts;
    return globalThis.Response.json({ ref, object: { sha: revision, type: 'commit' } });
  }
  throw new Error('Unexpected mock request path');
};
