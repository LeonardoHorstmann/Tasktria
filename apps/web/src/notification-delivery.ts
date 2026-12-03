// SPDX-License-Identifier: GPL-3.0-only
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { Alert } from '@tasktria/core';
import { isAndroid } from './credentials.js';

interface NativeReminders {
  enable(): Promise<{ granted: boolean }>;
  replace(input: { alerts: { id: string; at: number; title: string }[] }): Promise<void>;
}

const native = registerPlugin<NativeReminders>('TasktriaReminders');
const hasNativeReminders = () => isAndroid && Capacitor.isPluginAvailable('TasktriaReminders');

export async function requestPopups() {
  if (isAndroid) return hasNativeReminders() && (await native.enable()).granted;
  return 'Notification' in window &&
    (Notification.permission === 'granted' || await Notification.requestPermission() === 'granted');
}

export function replaceDeviceAlerts(workspace: string, alerts: readonly Alert[]) {
  if (!hasNativeReminders()) return Promise.resolve();
  return native.replace({ alerts: alerts.map(alert => ({
    id: workspace + '/' + alert.id, at: Date.parse(alert.at), title: alert.title,
  })) });
}

export async function browserDelivery(workspace: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return undefined;
  const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  return async (alert: Alert) => {
    const options = { body: alert.title, tag: workspace + '/' + alert.id };
    const title = alert.kind === 'deadline' ? 'Tasktria deadline reminder' : 'Tasktria scheduled alert';
    if (registration?.active) await registration.showNotification(title, options);
    else new Notification(title, options);
  };
}
