// SPDX-License-Identifier: GPL-3.0-only

interface InstallEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function prepareWebApp(
  { install, update, status }: { install: HTMLButtonElement; update: HTMLButtonElement; status: HTMLElement },
  onUpdate: () => boolean,
) {
  const showStatus = (label: string) => {
    if (status.textContent !== label) status.textContent = label;
    status.hidden = false;
  };
  if (!('serviceWorker' in navigator)) {
    showStatus('Offline app launch is unavailable in this browser.');
    return;
  }

  let prompt: InstallEvent | undefined;
  window.addEventListener('beforeinstallprompt', event => {
    const offer = event as InstallEvent;
    if (typeof offer.prompt !== 'function') return;
    offer.preventDefault();
    prompt = offer;
    install.hidden = false;
  });
  install.addEventListener('click', () => {
    const offer = prompt;
    prompt = undefined;
    install.hidden = true;
    void offer?.prompt().catch(() => showStatus('Use your browser menu to install Tasktria.'));
  });
  window.addEventListener('appinstalled', () => {
    prompt = undefined;
    install.hidden = true;
  });

  const worker = navigator.serviceWorker;
  let controller = worker.controller;
  const updateStatus = () => {
    if (worker.controller) showStatus(update.hidden ? 'Ready to open offline' : 'An app update is ready.');
  };
  updateStatus();
  worker.addEventListener('controllerchange', () => {
    const next = worker.controller;
    if (controller && next && next !== controller) update.hidden = false;
    controller = next;
    updateStatus();
  });
  update.addEventListener('click', () => {
    if (onUpdate()) window.location.reload();
    else showStatus('Finish the open operation before updating.');
  });

  void worker.register(new URL('../sw.js', import.meta.url), { updateViaCache: 'none' }).then(registration => {
    const installing = () => {
      const candidate = registration.installing;
      candidate?.addEventListener('statechange', () => {
        if (candidate.state === 'redundant' && !worker.controller) showStatus('Offline app download failed. Reload to retry.');
      });
      if (candidate?.state === 'redundant' && !worker.controller) showStatus('Offline app download failed. Reload to retry.');
    };
    installing();
    registration.addEventListener('updatefound', installing);
    window.addEventListener('focus', () => { void registration.update().catch(() => undefined); });
  }).catch(() => {
    if (!worker.controller) showStatus('Offline app download failed. Reload to retry.');
  });
}
