// SPDX-License-Identifier: GPL-3.0-only
import { planAlerts, visibleAlerts, type Alert, type NotificationState, type NotificationStore, type State } from '@tasktria/core';
import { isAndroid } from './credentials.js';
import { browserDelivery, replaceDeviceAlerts, requestPopups } from './notification-delivery.js';

interface Workspace {
  store: NotificationStore;
  name: string;
  plan: Alert[];
}

interface Elements {
  open: HTMLButtonElement;
  dialog: HTMLDialogElement;
  popups: HTMLInputElement;
  list: HTMLElement;
  help: HTMLElement;
  error: HTMLElement;
}

const clock = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export class NotificationCenter {
  private workspace?: Workspace;
  private pending = Promise.resolve();
  private timer?: number;
  private rendered = '';
  private devicePlan: string | undefined;

  constructor(private readonly ui: Elements, private readonly openItem: (id: string) => void) {
    ui.help.textContent = isAndroid ? 'Android can deliver scheduled popups after the app closes. Timing depends on device settings.'
      : 'Web popups are checked while Tasktria is open. Missed alerts appear when you reopen it.';
    ui.open.addEventListener('click', () => {
      if (!this.workspace) return;
      ui.dialog.showModal();
      this.refresh();
    });
    ui.popups.addEventListener('change', () => { void this.setPopups(); });
    if (isAndroid) {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this.devicePlan = undefined;
          this.refresh();
        }
      });
    }
  }

  use(store: NotificationStore, name: string, state: State) {
    const plan = planAlerts(state);
    if (this.workspace?.store === store) this.workspace.plan = plan;
    else {
      this.ui.error.textContent = '';
      this.ui.list.replaceChildren();
      this.rendered = '';
      this.workspace = { store, name, plan };
    }
    this.ui.open.disabled = false;
    this.refresh();
  }

  private refresh() {
    window.clearTimeout(this.timer);
    this.pending = this.pending.then(() => this.evaluate()).catch(error => this.showError(error)).finally(() => {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.refresh(), 30_000);
    });
  }

  private async evaluate() {
    const workspace = this.workspace;
    if (!workspace) return;
    const settings = await workspace.store.readNotifications();
    if (workspace !== this.workspace) return;
    const alerts = visibleAlerts(workspace.plan, settings);
    const now = new Date().toISOString();
    this.render(settings, alerts, now);
    if (isAndroid) {
      const planned = settings.popups ? alerts : [];
      const signature = JSON.stringify([workspace.name, planned]);
      if (signature !== this.devicePlan) {
        await replaceDeviceAlerts(workspace.name, planned);
        this.devicePlan = signature;
      }
    } else if (settings.popups) {
      const sent = new Set(settings.delivered);
      const due = alerts.filter(alert => alert.at <= now && !sent.has(alert.id));
      if (due.length) await this.deliver(workspace, due);
    }
  }

  private async deliver(workspace: Workspace, due: readonly Alert[]) {
    const deliver = await browserDelivery(workspace.name);
    if (!deliver || workspace !== this.workspace) return;
    let claimed: Alert[] = [];
    await workspace.store.updateNotifications(settings => {
      if (!settings.popups) return settings;
      const delivered = new Set(settings.delivered);
      const current = new Set(workspace.plan.map(alert => alert.id));
      claimed = visibleAlerts(due, settings).filter(alert => current.has(alert.id) && !delivered.has(alert.id));
      return { ...settings, delivered: [...delivered, ...claimed.map(alert => alert.id)] };
    });
    if (!claimed.length) return;
    const outcomes = await Promise.allSettled(claimed.map(alert => {
      if (workspace !== this.workspace) return Promise.reject(new Error('Workspace changed'));
      return deliver(alert);
    }));
    const retry = new Set(claimed.filter((_alert, index) => outcomes[index]?.status === 'rejected').map(alert => alert.id));
    if (retry.size && workspace === this.workspace) {
      await workspace.store.updateNotifications(state => ({ ...state, delivered: state.delivered.filter(id => !retry.has(id)) }));
      throw new Error('The browser could not display one or more notifications.');
    }
  }

  private render(settings: NotificationState, alerts: readonly Alert[], now: string) {
    const due = alerts.filter(alert => alert.at <= now);
    this.ui.open.textContent = due.length ? 'Notifications (' + due.length + ')' : 'Notifications';
    if (!this.ui.popups.disabled) this.ui.popups.checked = settings.popups;
    const signature = JSON.stringify([alerts, due.length]);
    if (signature === this.rendered) return;
    this.rendered = signature;
    if (!alerts.length) {
      const empty = document.createElement('li');
      empty.textContent = 'No reminders for open work.';
      this.ui.list.replaceChildren(empty);
      return;
    }
    const rows = alerts.map(alert => {
      const row = document.createElement('li');
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'secondary notification-item';
      const title = document.createElement('strong');
      title.textContent = alert.title;
      const details = document.createElement('span');
      details.textContent = [
        alert.at <= now ? 'Due' : 'Upcoming', alert.kind === 'deadline' ? 'Deadline reminder' : 'Scheduled alert', clock.format(new Date(alert.at)),
      ].join(' · ');
      item.append(title, details);
      item.addEventListener('click', () => {
        this.ui.dialog.close();
        this.openItem(alert.itemId);
      });
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'secondary';
      dismiss.textContent = 'Dismiss';
      dismiss.setAttribute('aria-label', 'Dismiss reminder for ' + alert.title);
      dismiss.addEventListener('click', async () => {
        const workspace = this.workspace;
        if (!workspace) return;
        try {
          await workspace.store.updateNotifications(state => ({ ...state, dismissed: [...new Set([...state.dismissed, alert.id])] }));
          this.refresh();
        } catch (error) {
          this.showError(error);
        }
      });
      row.append(item, dismiss);
      return row;
    });
    this.ui.list.replaceChildren(...rows);
  }

  private async setPopups() {
    const workspace = this.workspace;
    if (!workspace) return;
    const enabled = this.ui.popups.checked;
    this.ui.popups.disabled = true;
    this.ui.error.textContent = '';
    try {
      if (enabled && !await requestPopups()) throw new Error('Device notifications are unavailable or permission was denied.');
      if (workspace !== this.workspace) return;
      await workspace.store.updateNotifications(state => ({ ...state, popups: enabled }));
    } catch (error) {
      this.showError(error);
    } finally {
      this.ui.popups.disabled = false;
      this.refresh();
    }
  }

  private showError(error: unknown) {
    this.ui.error.textContent = error instanceof Error ? error.message : 'Could not update reminders.';
  }
}
