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
    click('#create-category');
    value('#category-form [name="name"]', '   ');
    submit('#category-form');
    check(find('#category-error').textContent.includes('Enter a category name'), 'Whitespace-only category accepted');
    value('#category-form [name="name"]', '  Local category  ');
    submit('#category-form');
    const categoryOption = () => [...find('#category').options].find(option => option.text === 'Local category');
    await waitFor(() => !find('#category-editor').open && categoryOption(), 'Local category was not stored');
    const localCategoryId = categoryOption().value;
    click('#create-category');
    value('#category-form [name="name"]', 'local CATEGORY');
    submit('#category-form');
    await waitFor(() => find('#category-error').textContent.includes('unique'), 'Case-insensitive duplicate category accepted');
    click('#category-editor [data-close]');
    click('#create');
    value('#item-form [name="title"]', 'Local sample');
    value('#item-form [name="categoryId"]', localCategoryId);
    value('#item-form [name="description"]', 'Original description');
    submit('#item-form');
    await waitFor(() => rows().includes('Local sample') && !find('#editor').open, 'Local task was not created');
    click('#items button');
    check(!find('#promote-item').hidden, 'Existing task has no promotion action');
    value('#item-form [name="execution"]', 'ongoing');
    click('#promote-item');
    await waitFor(() => !find('#editor').open && rows().includes('Project') && rows().includes('Ongoing'),
      'Promotion did not save the project and accompanying edits');
    click('#items button');
    check(find('#promote-item').hidden && find('#item-form [name="description"]').value === 'Original description',
      'Promotion replaced existing item details');
    click('#editor [data-close]');
    click('#create');
    value('#item-form [name="title"]', 'Child of promoted item');
    const parentOption = [...find('#item-form [name="parentId"]').options].find(option => option.text === 'Local sample');
    check(parentOption?.value, 'Promoted project is unavailable as a parent');
    value('#item-form [name="parentId"]', parentOption.value);
    submit('#item-form');
    await waitFor(() => !find('#editor').open && rows().includes('Child of promoted item'), 'Child creation did not finish');
    click('[data-view="ongoing"]');
    check(rows().includes('Local sample'), 'Ongoing filter omitted the project');
    value('#category', localCategoryId);
    find('#category').dispatchEvent(new iframe.contentWindow.Event('change'));
    check(rows().includes('Local sample') && rows().includes('Local category'), 'Category filter omitted the project');
    const localCheck = 'Web creates and edits local work and applies a built-in view';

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

    const beforePromotion = iframe.contentWindow.tasktriaTestProvider().state.items.find(item => item.title === 'Connected sample');
    [...iframe.contentDocument.querySelectorAll('#items button')].find(button => button.textContent.includes('Connected sample')).click();
    click('#promote-item');
    await waitFor(() => iframe.contentWindow.tasktriaTestProvider().state.items.some(item =>
      item.id === beforePromotion.id && item.kind === 'project'), 'Promotion did not sync under the existing ID');
    const promotionCheck = 'Task promotion keeps the work item and lets it become a parent locally and through sync';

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

    click('#create-category');
    value('#category-form [name="name"]', 'Connected category');
    submit('#category-form');
    await waitFor(() => iframe.contentWindow.tasktriaTestProvider().state.categories
      .some(category => category.name === 'Connected category'), 'Connected category was not published');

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

    click('#create');
    value('#item-form [name="title"]', 'Unsaved draft during upgrade');
    await browser.fetch('/web-test-upgrade', { method: 'POST' });
    const registration = await app.navigator.serviceWorker.getRegistration();
    await registration.update();
    await waitFor(() => !find('#update-app').hidden, 'Updated service worker stayed waiting behind an open tab');
    check(find('#editor').open && find('#item-form [name="title"]').value === 'Unsaved draft during upgrade',
      'A Web update interrupted an open editor');
    click('#editor [data-close]');
    const reloaded = new Promise(resolve => iframe.addEventListener('load', resolve, { once: true }));
    click('#update-app');
    await reloaded;
    await waitFor(() => rows().includes('Connected sample'), 'Refreshing to update lost the workspace');
    check(!!find('#create-category') && find('#update-app').hidden, 'Reload did not show the current build');
    const updateCheck = 'An updated Web build activates without closing open editors and offers a reload';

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
    check(categoryOption()?.value === localCategoryId, 'Local category did not survive reopen');
    const categoryCheck = 'Category creation validates names, supports assignment and filters, and queues connected changes';
    return [localCheck, categoryCheck, promotionCheck, updateCheck, 'Web pulls and publishes using a session token and preserves separate profiles after reload',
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
    find('#create-category').click();
    find('#category-form [name="name"]').value = 'Android category';
    find('#category-form').requestSubmit();
    await waitFor(() => iframe.contentWindow.tasktriaTestProvider().state.categories
      .some(category => category.name === 'Android category'), 'Android category did not synchronize');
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
