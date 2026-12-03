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

export async function verifyWebUi(mark) {
  await mark('opening the Web app');
  const iframe = browser.document.createElement('iframe');
  iframe.title = 'Tasktria test workspace';
  browser.document.body.append(iframe);
  try {
    function load(path = '/web/') {
      return new Promise(resolve => {
        iframe.addEventListener('load', resolve, { once: true });
        iframe.src = path;
      });
    }
    browser.localStorage.setItem('tasktria.web.target.v1', '{invalid');
    await load();
    const find = selector => iframe.contentDocument.querySelector(selector);
    const click = selector => find(selector).click();
    const submit = selector => find(selector).requestSubmit();
    const value = (selector, text) => { find(selector).value = text; };
    const change = selector => find(selector).dispatchEvent(new iframe.contentWindow.Event('change', { bubbles: true }));
    const rows = () => find('#items').textContent;
    await waitFor(() => find('#create') && !find('#create').disabled, 'Web app did not open');
    check(find('#workspace-error').textContent.includes('workspace selection could not be read'), 'Malformed preference was not reported');
    click('#connection');
    check(find('#settings').open, 'Workspace recovery settings did not open');
    click('#settings [data-close]');
    click('.skip-link');
    check(iframe.contentDocument.activeElement === find('#workspace'), 'Skip link did not focus the workspace');
    check(find('#remember-token-label').hidden, 'Ordinary browsers must not offer native credential storage');
    click('#create-category');
    value('#category-form [name="name"]', '   ');
    submit('#category-form');
    await waitFor(() => find('#category-error').textContent.includes('Enter a category name'), 'Whitespace-only category accepted');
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
    value('#item-form [name="startDate"]', '2028-02-29');
    value('#item-form [name="deadline"]', '2028-03-04');
    find('#dependency-list input[value="' + parentOption.value + '"]').checked = true;
    submit('#item-form');
    await waitFor(() => !find('#editor').open && rows().includes('Child of promoted item'), 'Child creation did not finish');
    check(rows().includes('Waiting for dependencies'), 'Dependency did not appear in work list');
    click('[data-view="ongoing"]');
    check(rows().includes('Local sample'), 'Ongoing filter omitted the project');
    value('#category', localCategoryId);
    find('#category').dispatchEvent(new iframe.contentWindow.Event('change'));
    check(rows().includes('Local sample') && rows().includes('Local category'), 'Category filter omitted the project');
    const localCheck = 'Web creates and edits local work and applies a built-in view';
    const focusedRow = find('#items button');
    focusedRow.focus();
    iframe.contentWindow.dispatchEvent(new iframe.contentWindow.Event('focus'));
    await waitFor(() => !focusedRow.isConnected && iframe.contentDocument.activeElement?.dataset.itemId === focusedRow.dataset.itemId,
      'A background refresh lost keyboard focus on a work item');
    click('#items button');
    const opener = find('#items button');
    iframe.contentWindow.dispatchEvent(new iframe.contentWindow.Event('focus'));
    await waitFor(() => !opener.isConnected, 'The item list was not refreshed with its editor open');
    click('#editor [data-close]');
    await waitFor(() => iframe.contentDocument.activeElement === find('#items button'), 'Closing the editor did not return to the work item');
    const navigationCheck = 'Workspace skip link and recovery work, and item focus survives a refresh and editor closure';
    await mark('checking the filtered Gantt and saved view');
    click('#toggle-gantt');
    check(find('#toggle-gantt').getAttribute('aria-pressed') === 'true' && find('.gantt-bar[data-kind="project"]') &&
      rows().includes('2028-02-29 → 2028-03-04') && !rows().includes('Child of promoted item'),
    'Gantt did not roll up filtered-out descendants or preserve the built-in and category filters');
    find('.view-controls').open = true;
    value('#filter-field', 'startDate');
    value('#filter-operator', '>=');
    value('#filter-value', '2028-02-29');
    click('#filter-add');
    value('#sort-field', 'deadline');
    value('#group-field', 'categoryId');
    submit('#view-filters');
    check(find('#items h2').textContent === 'Local category', 'Gantt grouping was not applied');
    value('#filter-expression', 'invalid = true');
    submit('#view-filters');
    check(find('#view-error').textContent.includes('Unknown query field') && rows().includes('Local sample'),
      'Invalid filter replaced the active view');
    value('#filter-expression', 'startDate >= 2028-02-29');
    value('#view-name', 'Local schedule');
    submit('#save-view');
    await waitFor(() => find('#saved-view').value, 'Gantt recipe was not saved');
    const localScheduleId = find('#saved-view').value;
    const ganttCheck = 'Gantt preserves filters and groups, derives project dates and marks unfinished dependencies';

    await mark('checking calendar periods and navigation');
    iframe.style.width = '960px';
    click('#toggle-calendar');
    value('#calendar-date', '2028-02-29');
    submit('#calendar-controls');
    const dateCells = () => [...iframe.contentDocument.querySelectorAll('#items .calendar-day')];
    check(find('#toggle-gantt').getAttribute('aria-pressed') === 'false' && dateCells().length === 29 &&
      !find('#calendar-weekdays').hidden && rows().includes('Local sample') && !rows().includes('Child of promoted item'),
    'Calendar February grid incompatible with leap days or active filters');
    value('#calendar-period', 'week');
    change('#calendar-period');
    check(dateCells().length === 7 && find('#calendar-range').textContent === '2028-02-28 to 2028-03-05',
      'Calendar week has the wrong bounds');
    value('#calendar-period', 'day');
    change('#calendar-period');
    check(dateCells().length === 1 && dateCells()[0].querySelector('time').dateTime === '2028-02-29' && rows().includes('Starts'),
      'Day did not show the date and project start');
    click('#calendar-next');
    check(dateCells()[0].querySelector('time').dateTime === '2028-03-01', 'Next did not advance one day');
    click('#items .calendar-entry');
    check(find('#editor').open && find('#item-form [name="title"]').value === 'Local sample', 'Calendar item did not open its editor');
    click('#editor [data-close]');
    value('#calendar-period', 'custom');
    change('#calendar-period');
    value('#calendar-from', '2028-02-29');
    value('#calendar-to', '2028-04-01');
    submit('#calendar-controls');
    check(find('#calendar-range').textContent.includes('Page 1 of 2') && rows().includes('Local sample'), 'Custom range did not show page one');
    click('#calendar-next');
    check(find('#calendar-range').textContent.includes('Page 2 of 2') && !find('#empty').hidden, 'Custom range did not show an empty page two');
    click('#calendar-prev');
    value('#calendar-to', '2028-02-28');
    submit('#calendar-controls');
    check(find('#view-error').textContent.includes('on or after') && rows().includes('Local sample'), 'Reverse dates replaced the active range');
    value('#calendar-to', '2028-03-03');
    submit('#calendar-controls');
    value('#view-name', 'Calendar review');
    submit('#save-view');
    await waitFor(() => find('#saved-view').value, 'Calendar recipe was not saved');
    const localCalendarId = find('#saved-view').value;
    iframe.style.width = '320px';
    click('#show-list');
    check(find('#show-list').getAttribute('aria-pressed') === 'true' && !find('#calendar-controls').matches(':not([hidden])') &&
      iframe.contentDocument.documentElement.scrollWidth <= iframe.contentDocument.documentElement.clientWidth + 1,
    'The layout picker or list overflowed on a narrow screen');
    iframe.style.width = '';
    const calendarCheck = 'Calendar displays filtered work across day, week, month and custom periods and reopens its recipe offline';

    click('#connection');
    value('#sync-form [name="repository"]', 'Example/tasktria-data');
    value('#sync-form [name="token"]', 'test-browser-token');
    submit('#sync-form');
    await waitFor(() => rows().includes('Remote sample'), 'Browser failed to connect and pull');
    check(!rows().includes('Local sample'), 'Local profile leaked into GitHub profile');
    check(![...find('#saved-view').options].some(option => option.value === localScheduleId), 'Saved views leaked across profiles');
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

    await mark('checking GitHub pacing and queued edits');
    iframe.contentWindow.tasktriaTestRateLimit();
    click('#sync-now');
    await waitFor(() => find('#sync-details').textContent.includes('Retry after'), 'Rate limit did not surface its retry time');
    const calls = iframe.contentWindow.tasktriaTestProvider().apiCalls;
    click('#create');
    value('#item-form [name="title"]', 'Queued while GitHub waits');
    submit('#item-form');
    await waitFor(() => rows().includes('Queued while GitHub waits') && find('#sync-details').textContent.includes('1 pending edit'),
      'A rate-limited edit did not remain available and queued');
    click('#sync-now');
    check(iframe.contentWindow.tasktriaTestProvider().apiCalls === calls, 'Manual sync skipped the active rate-limit window');

    await mark('checking the PWA upgrade');
    const app = iframe.contentWindow;
    await waitFor(() => app.navigator.serviceWorker.controller && find('#app-status').textContent.includes('Ready to open offline'),
      'Service worker did not report offline readiness');
    const manifest = await (await browser.fetch('/web/manifest.webmanifest')).json();
    check(manifest.display === 'standalone' && manifest.start_url === './' && manifest.icons.some(icon => icon.src.endsWith('.svg')),
      'Invalid app manifest');
    const cacheName = (await browser.caches.keys()).find(name => name.startsWith('tasktria-shell:'));
    check(cacheName, 'Expected the app shell cache');
    const entries = await (await browser.caches.open(cacheName)).keys();
    check(entries.length > 0 && entries.every(entry => entry.url.startsWith(app.location.origin + '/web/') &&
      !entry.headers.has('Authorization')), 'Cache contains data outside the app shell');

    let prompted = false;
    const offer = new app.Event('beforeinstallprompt', { cancelable: true });
    offer.prompt = async () => { prompted = true; return { outcome: 'accepted' }; };
    app.dispatchEvent(offer);
    check(!find('#install-app').hidden && offer.defaultPrevented, 'Browser install offer is not exposed in the app');
    click('#install-app');
    check(prompted && find('#install-app').hidden, 'Install action did not use the browser prompt');
    const installCheck = 'The app reports offline readiness and exposes the browser installation prompt when offered';

    const registration = await app.navigator.serviceWorker.getRegistration();
    const stableWorker = app.navigator.serviceWorker.controller;
    await browser.fetch('/web-test-incomplete-upgrade', { method: 'POST' });
    const failedInstall = new Promise(resolve => {
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        installing.addEventListener('statechange', () => { if (installing.state === 'redundant') resolve(); });
        if (installing.state === 'redundant') resolve();
      }, { once: true });
    });
    await registration.update();
    await failedInstall;
    check(app.navigator.serviceWorker.controller === stableWorker && find('#update-app').hidden &&
      !(await browser.caches.keys()).some(name => name.includes('upgrade-incomplete-')),
    'An incomplete update displaced the offline app or left a partial cache');

    click('#toggle-gantt');
    check(find('#toggle-gantt').getAttribute('aria-pressed') === 'true', 'Gantt was unavailable before update');
    click('#create');
    value('#item-form [name="title"]', 'Unsaved draft during upgrade');
    await browser.fetch('/web-test-upgrade', { method: 'POST' });
    await registration.update();
    await waitFor(() => !find('#update-app').hidden, 'Updated service worker stayed waiting behind an open tab');
    check(find('#editor').open && find('#item-form [name="title"]').value === 'Unsaved draft during upgrade',
      'A Web update interrupted an open editor');
    click('#editor [data-close]');
    const reloaded = new Promise(resolve => iframe.addEventListener('load', resolve, { once: true }));
    click('#update-app');
    await mark('waiting for the updated page to reload');
    await reloaded;
    await waitFor(() => rows().includes('Connected sample'), 'Refreshing to update lost the workspace');
    check(!!find('#create-category') && find('#update-app').hidden && find('#toggle-gantt').getAttribute('aria-pressed') === 'true',
      'Reload did not show the current build and restore the selected view');
    const updateCheck = 'An updated Web build activates without closing open editors and offers a reload';

    await mark('reopening the app without its server');
    await browser.fetch('/web-test-offline', { method: 'POST' });
    check((await browser.fetch('/web/index.html')).status === 503, 'Test server still serves the app network resources');
    await load('/web/?resume=1');
    await waitFor(() => rows().includes('Connected sample'), 'Bound profile did not survive an offline reload');
    check(iframe.contentWindow.tasktriaTestProvider().apiCalls === 0, 'Reload reused a token');
    check(!JSON.stringify(iframe.contentWindow.localStorage).includes('test-browser-token'), 'Token stored in localStorage');
    click('#connection');
    check(!find('#sync-form [name="token"]').value, 'Reload refilled the token');
    value('#sync-form [name="token"]', 'test-browser-token');
    submit('#sync-form');
    await waitFor(() => find('#settings-error').textContent.includes('asked Tasktria to wait'), 'Offline reload lost the saved retry window');
    check(iframe.contentWindow.tasktriaTestProvider().apiCalls === 0, 'Reconnect ignored the saved retry window');
    click('#local');
    await waitFor(() => rows().includes('Local sample'), 'Switching profile lost offline work');
    check(!rows().includes('Connected sample'), 'GitHub profile leaked into local workspace');
    check(categoryOption()?.value === localCategoryId, 'Local category did not survive reopen');
    value('#saved-view', localCalendarId);
    change('#saved-view');
    check(find('#calendar-period').value === 'custom' && find('#calendar-range').textContent === '2028-02-29 to 2028-03-03' &&
      rows().includes('Local sample') && !rows().includes('Child of promoted item'), 'Saved calendar lost layout, dates or filters offline');
    value('#saved-view', localScheduleId);
    change('#saved-view');
    check(find('.gantt-bar[data-kind="project"]') && rows().includes('Local sample') && !rows().includes('Child of promoted item'),
      'Saved Gantt did not retain its layout and filters offline after reopening');
    click('#remove-view');
    await waitFor(() => ![...find('#saved-view').options].some(option => option.value === localScheduleId),
      'Saved view was not removed');
    click('#clear-view');
    click('#toggle-gantt');
    click('[data-view="all"]');
    value('#category', '');
    change('#category');
    const savedCheck = 'Saved views persist offline per workspace and can be removed';
    const categoryCheck = 'Category creation validates names, supports assignment and filters, and queues connected changes';
    await mark('checking recurring work and reminders offline');
    click('#create');
    value('#item-form [name="title"]', 'Recurring inventory');
    value('#item-form [name="deadline"]', '2096-01-31');
    find('#item-reminders').open = true;
    value('#repeat-frequency', 'monthly');
    change('#repeat-frequency');
    value('#reminder-days', '1');
    value('#reminder-time', '09:00');
    value('#reminder-zone', 'UTC');
    value('#one-time-alert', '2000-01-02T12:00');
    submit('#item-form');
    await waitFor(() => !find('#editor').open && find('#open-notifications').textContent.includes('(1)'), 'Due alert did not appear offline');
    click('#open-notifications');
    await waitFor(() => find('#notification-list').textContent.includes('Due · Scheduled alert') &&
      find('#notification-list').textContent.includes('Upcoming · Deadline reminder'), 'Notification center omitted due or upcoming work');
    const browserPops = [];
    const notificationWindow = iframe.contentWindow;
    notificationWindow.Notification = class {
      static permission = 'default';
      static async requestPermission() { this.permission = 'granted'; return 'granted'; }
    };
    const registrationPrototype = Object.getPrototypeOf(await notificationWindow.navigator.serviceWorker.getRegistration());
    registrationPrototype.showNotification = async (title, options) => { browserPops.push({ title, options }); };
    click('#notification-popups');
    await waitFor(() => browserPops.length === 1, 'Enabled Web popups did not deliver the due alert');
    iframe.contentWindow.dispatchEvent(new iframe.contentWindow.Event('focus'));
    click('#notifications [data-close]');
    click('#open-notifications');
    find('#notification-list button[aria-label="Dismiss reminder for Recurring inventory"]').click();
    await waitFor(() => !find('#notification-list').textContent.includes('Scheduled alert'), 'Due alert was not dismissed');
    check(browserPops.length === 1, 'A refresh showed a duplicate browser popup');
    await load('/web/?reminders=1');
    await waitFor(() => !find('#open-notifications').disabled && rows().includes('Recurring inventory'), 'Reminder workspace was not reopened offline');
    click('#open-notifications');
    await waitFor(() => find('#notification-list').textContent.includes('Deadline reminder'), 'Deadline reminder did not survive offline reload');
    check(!find('#notification-list').textContent.includes('Scheduled alert'), 'Dismissed reminder came back after reload');
    click('#notification-list .notification-item');
    check(find('#editor').open && find('#repeat-frequency').value === 'monthly', 'Notification did not reopen its recurring work item');
    click('#complete-occurrence');
    await waitFor(() => !find('#editor').open && rows().includes('2096-02-29'), 'Completing a recurring item did not advance its deadline');
    const remindersCheck = 'Web repeats work on completion and handles due, scheduled, dismissed and popup alerts offline';
    await mark('checking offline everyday editing');
    click('#manage-fields');
    for (const [name, type] of [['Cost', 'number'], ['Reviewed', 'boolean'], ['Review date', 'date'], ['Reference', 'text']]) {
      value('#field-form [name="name"]', name);
      value('#field-form [name="type"]', type);
      submit('#field-form');
      await waitFor(() => find('#field-definitions').textContent.includes(name), 'Custom field definition was not stored');
    }
    click('#field-editor [data-close]');
    const openItem = title => [...iframe.contentDocument.querySelectorAll('#items button')]
      .find(button => button.querySelector('strong').textContent === title).click();
    const fieldRow = name => [...iframe.contentDocument.querySelectorAll('.custom-field-row')]
      .find(row => row.querySelector('label').firstChild.textContent === name);
    function setField(name, mode, text) {
      const row = fieldRow(name);
      row.querySelector('[data-mode]').value = mode;
      row.querySelector('[data-mode]').dispatchEvent(new iframe.contentWindow.Event('change'));
      if (text !== undefined) row.querySelector('[data-value]').value = text;
    }

    openItem('Local sample');
    find('#item-fields').open = true;
    setField('Cost', 'value', '0');
    setField('Reviewed', 'value', 'false');
    setField('Review date', 'value', '2028-02-29');
    setField('Reference', 'empty');
    submit('#item-form');
    await waitFor(() => !find('#editor').open, 'Attached field values were not saved');
    openItem('Local sample');
    check(fieldRow('Cost').querySelector('[data-value]').value === '0' &&
      fieldRow('Reviewed').querySelector('[data-value]').value === 'false' &&
      fieldRow('Review date').querySelector('[data-value]').value === '2028-02-29' &&
      fieldRow('Reference').querySelector('[data-mode]').value === 'empty', 'Typed fields changed on reopen');
    setField('Cost', 'detached');
    value('#item-form [name="title"]', 'Unsaved item title');
    click('#open-comments');
    value('#comment-form [name="body"]', '  A <literal> note  ');
    submit('#comment-form');
    await waitFor(() => find('#comment-list').textContent.includes('A <literal> note'), 'Comment was not saved as text');
    click('#comment-editor [data-close]');
    check(find('#item-form [name="title"]').value === 'Unsaved item title', 'Posting a comment discarded the item draft');
    value('#item-form [name="title"]', 'Local sample');
    submit('#item-form');
    await waitFor(() => !find('#editor').open, 'Detachment was not saved');
    openItem('Local sample');
    check(fieldRow('Cost').querySelector('[data-mode]').value === 'detached', 'Field remained attached');
    click('#open-comments');
    check(find('#comment-list').textContent.includes('A <literal> note'), 'Comment was lost after closing');
    click('#comment-editor [data-close]');
    click('#remove-item');
    check(find('#removal-description').textContent.includes('1 comment'), 'Removal preview omitted the comment count');
    submit('#removal-form');
    await waitFor(() => find('#removal-error').textContent.includes('children'), 'Project with children could be removed');
    click('#removal-editor [data-close]');
    click('#editor [data-close]');

    value('#category', localCategoryId);
    find('#category').dispatchEvent(new iframe.contentWindow.Event('change'));
    click('#rename-category');
    value('#category-form [name="name"]', 'Renamed local category');
    submit('#category-form');
    await waitFor(() => !find('#category-editor').open && rows().includes('Renamed local category'), 'Rename broke item association');
    check(find('#category').value === localCategoryId, 'Rename changed the category ID');
    click('#remove-category');
    submit('#removal-form');
    await waitFor(() => find('#removal-error').textContent.includes('uncategorize'), 'Used category could be removed');
    click('#removal-editor [data-close]');
    value('#category', '');
    find('#category').dispatchEvent(new iframe.contentWindow.Event('change'));
    openItem('Child of promoted item');
    click('#remove-item');
    submit('#removal-form');
    await waitFor(() => !rows().includes('Child of promoted item'), 'Child removal was not saved');
    openItem('Local sample');
    click('#remove-item');
    submit('#removal-form');
    await waitFor(() => !rows().includes('Local sample'), 'Leaf project removal was not saved');
    value('#category', localCategoryId);
    find('#category').dispatchEvent(new iframe.contentWindow.Event('change'));
    click('#remove-category');
    submit('#removal-form');
    await waitFor(() => ![...find('#category').options].some(option => option.value === localCategoryId), 'Unused category removal was not saved');

    const editingCheck = 'Everyday editing stores typed fields, comments, stable category names and confirmed removals while offline';
    return [localCheck, categoryCheck, promotionCheck, updateCheck, editingCheck, ganttCheck, calendarCheck, savedCheck, navigationCheck, installCheck,
      'Web pulls and publishes using a session token and preserves separate profiles after reload',
      conflictCheck, remindersCheck, 'Rate limits preserve queued edits across Web reload and prevent premature retries',
      'PWA opens the cached app and data when its server is unavailable'];
  } finally {
    iframe.remove();
  }
}

export async function verifyAndroidCredentialUi() {
  const iframe = browser.document.createElement('iframe');
  iframe.title = 'Simulated Android workspace';
  browser.tasktriaTestNativeVault = new Map();
  browser.tasktriaTestReminderPlan = [];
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
    find('#create').click();
    find('#item-form [name="title"]').value = 'Android scheduled work';
    find('#one-time-alert').value = '2096-02-29T12:00';
    find('#item-form').requestSubmit();
    await waitFor(() => !find('#editor').open && find('#items').textContent.includes('Android scheduled work'), 'Android alert work was not saved');
    find('#open-notifications').click();
    find('#notification-popups').click();
    await waitFor(() => browser.tasktriaTestReminderPlan.some(alert =>
      alert.title === 'Android scheduled work' && alert.at > Date.now()), 'Android popup setup did not schedule the native alarm');
    find('#notification-popups').click();
    await waitFor(() => browser.tasktriaTestReminderPlan.length === 0, 'Android popup disable did not clear the native plan');
    find('#notifications [data-close]').click();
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
    return 'Android bridge simulation saves and removes credentials and replaces an opt-in reminder schedule';
  } finally {
    iframe.remove();
    delete browser.tasktriaTestNativeVault;
    delete browser.tasktriaTestReminderPlan;
  }
}
