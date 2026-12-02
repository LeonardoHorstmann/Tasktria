// SPDX-License-Identifier: GPL-3.0-only
// Preloaded only by CLI subprocess tests. Every request is intercepted.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.env.TASKTRIA_TEST_PROVIDER;
const route = '/repos/example/tasktria-data';
const ref = 'refs/heads/tasktria-data';
const sha = text => createHash('sha1').update(text).digest('hex');
const { Response, URL } = globalThis;
let draft;

globalThis.fetch = async (url, request) => {
  assert.ok(file, 'Synthetic provider file required');
  assert.equal(request.headers.Authorization, 'Bearer synthetic-token');
  assert.equal(request.redirect, 'error');
  const endpoint = new URL(url);
  assert.equal(endpoint.origin, 'https://api.github.com');
  assert.ok(endpoint.pathname.startsWith(route));
  const path = endpoint.pathname.slice(route.length);
  const db = JSON.parse(readFileSync(file, 'utf8'));
  if (db.unavailable) throw new Error('Simulated connection failure');

  if (request.method === 'GET') {
    if (!path) return Response.json({ id: 42, full_name: 'example/tasktria-data', private: true });
    if (path === '/git/ref/heads/tasktria-data') return Response.json({ ref, object: { type: 'commit', sha: db.head } });
    if (path.startsWith('/git/commits/')) return Response.json({ sha: db.head, tree: { sha: db.head } });
    if (path === '/contents/tasktria-state.json') {
      assert.equal(endpoint.searchParams.get('ref'), db.head);
      return Response.json({ format: 'tasktria-sync-v1', state: db.state, receipts: db.receipts });
    }
  }

  const payload = JSON.parse(request.body);
  if (request.method === 'POST') {
    if (path === '/git/trees') {
      assert.equal(payload.base_tree, db.head);
      assert.equal(payload.tree[0].path, 'tasktria-state.json');
      draft = JSON.parse(payload.tree[0].content);
      return Response.json({ sha: sha(JSON.stringify(draft)) });
    }
    if (path === '/git/commits') {
      assert.deepEqual(payload.parents, [db.head]);
      assert.equal(payload.tree, sha(JSON.stringify(draft)));
      draft.head = sha(db.head + payload.tree);
      return Response.json({ sha: draft.head });
    }
  }
  if (request.method === 'PATCH' && path === '/git/refs/heads/tasktria-data') {
    assert.deepEqual(payload, { force: false, sha: draft.head });
    writeFileSync(file, JSON.stringify({ head: draft.head, state: draft.state, receipts: draft.receipts }));
    return Response.json({ ref, object: { type: 'commit', sha: draft.head } });
  }
  throw new Error('Unexpected synthetic GitHub request');
};
