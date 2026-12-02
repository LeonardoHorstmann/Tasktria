// SPDX-License-Identifier: GPL-3.0-only
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { GitHubTarget } from '@tasktria/github';

interface NativeCredentials {
  saveToken(input: { profile: string; token: string }): Promise<void>;
  getToken(input: { profile: string }): Promise<{ token?: string }>;
  forgetToken(input: { profile: string }): Promise<void>;
}

const plugin = registerPlugin<NativeCredentials>('TasktriaCredentials');
export const isAndroid = Capacitor.getPlatform() === 'android';
export const canRememberToken = isAndroid && Capacitor.isPluginAvailable('TasktriaCredentials');
const profileOf = (target: GitHubTarget) => target.repositoryId + ':' + target.branch;

export async function rememberToken(target: GitHubTarget, token: string) {
  if (canRememberToken) await plugin.saveToken({ profile: profileOf(target), token });
}

export async function recoverToken(target: GitHubTarget): Promise<string | undefined> {
  if (!canRememberToken) return undefined;
  return (await plugin.getToken({ profile: profileOf(target) })).token;
}

export async function removeToken(target: GitHubTarget) {
  if (canRememberToken) await plugin.forgetToken({ profile: profileOf(target) });
}
