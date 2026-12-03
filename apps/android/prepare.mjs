// SPDX-License-Identifier: GPL-3.0-only
import { spawnSync } from 'node:child_process';
import { access, copyFile, cp, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const home = import.meta.dirname;
const android = join(home, 'android');
const native = join(home, 'native');
const command = (...args) => {
  const result = spawnSync(globalThis.process.execPath, [join(home, 'node_modules/@capacitor/cli/bin/capacitor'), ...args], {
    cwd: home, stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Capacitor failed to ' + args.join(' '));
};

await access(join(home, '../web/dist/index.html'));
if (!await access(join(android, 'gradlew')).then(() => true, () => false)) command('add', 'android');
const main = join(android, 'app/src/main');
const sourcePackage = join(main, 'java/org/tasktria/preview');
await mkdir(sourcePackage, { recursive: true });
for (const filename of [
  'MainActivity.java', 'TokenVault.java', 'TasktriaCredentialsPlugin.java', 'TasktriaRemindersPlugin.java', 'ReminderAlarmReceiver.java',
]) {
  await copyFile(join(native, filename), join(sourcePackage, filename));
}
await copyFile(join(native, 'AndroidManifest.xml'), join(main, 'AndroidManifest.xml'));
await cp(join(native, 'res'), join(main, 'res'), { recursive: true });
const testPackage = join(android, 'app/src/androidTest/java/org/tasktria/preview');
await mkdir(testPackage, { recursive: true });
await copyFile(join(native, 'test/TokenVaultTest.java'), join(testPackage, 'TokenVaultTest.java'));
command('sync', 'android');
