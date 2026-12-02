// SPDX-License-Identifier: GPL-3.0-only
const browser = globalThis;
async function waitFor(condition, description) {
  for (let count = 0; count < 120; count++) {
    if (condition()) return;
    await new Promise(resolve => browser.setTimeout(resolve, 50));
  }
  throw new Error(description);
}

function check(result, reason) {
  if (!result) throw new Error(reason);
}

export async function verifyWebUi() {
  const iframe = browser.document.createElement('iframe');
  iframe.title = 'Tasktria test workspace';
  browser.document.body.append(iframe);
  try {
    function load() {
      return new Promise(resolve => {
        iframe.addEventListener('load', resolve, { once: true });
        iframe.src = '/web/';
      });
    }
    await load();
    const find = selector => iframe.contentDocument.querySelector(selector);
    const click = selector => find(selector).click();
    const submit = selector => find(selector).requestSubmit();
    const value = (selector, text) => { find(selector).value = text; };
    const rows = () => find('#items').textContent;
    await waitFor(() => find('#create') && !find('#create').disabled, 'Web app did not open');
    check(find('#remember-token-label').hidden, 'Ordinary browsers must not offer native credential storage');
    click('#create');
    value('#item-form [name="title"]', 'Local sample');
    value('#item-form [name="kind"]', 'project');
    submit('#item-form');
    await waitFor(() => rows().includes('Local sample') && !find('#editor').open, 'Local project was not created');
    click('#items button');
    value('#item-form [name="execution"]', 'ongoing');
    submit('#item-form');
    await waitFor(() => !find('#editor').open && rows().includes('Ongoing'), 'Local project edit was not saved');
    click('[data-view="ongoing"]');
    check(rows().includes('Local sample'), 'Ongoing filter omitted the project');
    const localCheck = 'Web creates and edits a local project and applies a built-in view';

    click('#connection');
    value('#sync-form [name="repository"]', 'Example/tasktria-data');
    value('#sync-form [name="token"]', 'test-browser-token');
    submit('#sync-form');
    await waitFor(() => rows().includes('Remote sample'), 'Browser failed to connect and pull');
    check(!rows().includes('Local sample'), 'Local profile leaked into GitHub profile');
    check(!find('#sync-form [name="token"]').value, 'Token was left in form');
    click('#create');
    value('#item-form [name="title"]', 'Connected sample');
    value('#item-form [name="execution"]', 'ongoing');
    submit('#item-form');
    await waitFor(() => iframe.contentWindow.tasktriaTestProvider().receipts.length === 1, 'Connected edit was not published');
    check(iframe.contentWindow.tasktriaTestProvider().state.items.some(item => item.title === 'Connected sample'),
      'Published snapshot omitted the browser edit');

    await waitFor(() => find('#sync-status').textContent.includes('Synced'), 'Browser did not acknowledge publication');
    click('#connection');
    click('#disconnect');
    await waitFor(() => !find('#settings').open, 'Disconnect did not finish');
    iframe.contentWindow.tasktriaTestRemoteRename();
    [...iframe.contentDocument.querySelectorAll('#items button')].find(button => button.textContent.includes('Remote sample')).click();
    value('#item-form [name="title"]', 'Changes in browser');
    submit('#item-form');
    await waitFor(() => rows().includes('Changes in browser'), 'Offline rename was not stored');
    click('#connection');
    value('#sync-form [name="token"]', 'test-browser-token');
    submit('#sync-form');
    await waitFor(() => !find('#review-conflicts').hidden, 'Browser did not expose the conflict');
    check(rows().includes('Changes in browser'), 'Unresolved edit was lost');
    click('#review-conflicts');
    check(find('#conflict-list').textContent.includes('Changes in browser') &&
      find('#conflict-list').textContent.includes('Changes from GitHub'), 'Conflict values were not shown');
    click('#conflicts [data-side="remote"]');
    await waitFor(() => rows().includes('Changes from GitHub') && find('#review-conflicts').hidden,
      'Selected GitHub outcome did not reconcile');
    click('#conflicts [data-close]');
    const conflictCheck = 'Web exposes competing values and publishes the reviewed conflict choice';

    const app = iframe.contentWindow;
    await waitFor(() => app.navigator.serviceWorker.controller, 'Service worker did not take control');
    const manifest = await (await browser.fetch('/web/manifest.webmanifest')).json();
    check(manifest.display === 'standalone' && manifest.start_url === './' && manifest.icons.some(icon => icon.src.endsWith('.svg')),
      'Invalid app manifest');
    const cacheName = (await browser.caches.keys()).find(name => name.startsWith('tasktria-shell:'));
    check(cacheName, 'Expected the app shell cache');
    const entries = await (await browser.caches.open(cacheName)).keys();
    check(entries.length > 0 && entries.every(entry => entry.url.startsWith(app.location.origin + '/web/') &&
      !entry.headers.has('Authorization')), 'Cache contains data outside the app shell');
    await browser.fetch('/web-test-offline', { method: 'POST' });
    check((await browser.fetch('/web/index.html')).status === 503, 'Test server still serves the app network resources');
    await load();
    await waitFor(() => rows().includes('Connected sample'), 'Bound profile did not survive an offline reload');
    check(iframe.contentWindow.tasktriaTestProvider().apiCalls === 0, 'Reload reused a token');
    check(!JSON.stringify(iframe.contentWindow.localStorage).includes('test-browser-token'), 'Token stored in localStorage');
    click('#connection');
    check(!find('#sync-form [name="token"]').value, 'Reload refilled the token');
    click('#local');
    await waitFor(() => rows().includes('Local sample'), 'Switching profile lost offline work');
    check(!rows().includes('Connected sample'), 'GitHub profile leaked into local workspace');
    return [localCheck, 'Web pulls and publishes using a session token and preserves separate profiles after reload',
      conflictCheck, 'PWA opens the cached app and data when its server is unavailable'];
  } finally {
    iframe.remove();
  }
}

export async function verifyAndroidCredentialUi() {
  const iframe = browser.document.createElement('iframe');
  iframe.title = 'Simulated Android workspace';
  browser.tasktriaTestNativeVault = new Map();
  browser.document.body.append(iframe);
  try {
    function load() {
      return new Promise(resolve => {
        iframe.addEventListener('load', resolve, { once: true });
        iframe.src = '/android-preview/';
      });
    }
    const find = selector => iframe.contentDocument.querySelector(selector);
    await load();
    await waitFor(() => find('#create') && !find('#create').disabled, 'Simulated Android app did not start');
    find('#connection').click();
    check(!find('#remember-token-label').hidden && !find('#remember-token').checked, 'Remember token must be opt-in');
    find('[name="repository"]').value = 'example/tasktria-data';
    find('[name="token"]').value = 'test-browser-token';
    find('#remember-token').checked = true;
    find('#sync-form').requestSubmit();
    await waitFor(() => find('#sync-status').textContent.includes('Synced'), 'Android simulation did not connect');
    check(browser.tasktriaTestNativeVault.has('43:tasktria-data'), 'Remember omitted the native credential call');
    check(!JSON.stringify(iframe.contentWindow.localStorage).includes('test-browser-token'), 'Android UI stored token on Web');
    await load();
    await waitFor(() => find('#sync-status').textContent.includes('Synced'), 'Android UI did not resume with the saved token');
    find('#connection').click();
    find('#disconnect').click();
    await waitFor(() => !find('#settings').open && !browser.tasktriaTestNativeVault.size, 'Disconnect did not forget the token');
    await load();
    await waitFor(() => find('#sync-status').textContent.includes('Offline'), 'Android UI did not reopen offline');
    check(iframe.contentWindow.tasktriaTestProvider().apiCalls === 0, 'Android UI reused a deleted token');
    find('#connection').click();
    find('#local').click();
    await waitFor(() => find('#profile').textContent === 'Local workspace', 'Fallback to local workspace failed');
    return 'Android bridge simulation saves, restores and forgets an opt-in token';
  } finally {
    iframe.remove();
    delete browser.tasktriaTestNativeVault;
  }
}
