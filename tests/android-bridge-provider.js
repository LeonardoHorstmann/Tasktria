// SPDX-License-Identifier: GPL-3.0-only
// Mimics only the Capacitor call boundary. Android Keystore is exercised by instrumentation.
globalThis.androidBridge = {};
globalThis.Capacitor = {
  PluginHeaders: [{
    name: 'TasktriaCredentials',
    methods: ['saveToken', 'getToken', 'forgetToken'].map(name => ({ name, rtype: 'promise' })),
  }],
  async nativePromise(name, method, options) {
    if (name !== 'TasktriaCredentials' || options.profile !== '43:tasktria-data') {
      throw new Error('Unexpected native call');
    }
    const vault = globalThis.parent.tasktriaTestNativeVault;
    if (method === 'saveToken') {
      vault.set(options.profile, options.token);
    } else if (method === 'getToken') {
      return { token: vault.get(options.profile) };
    } else if (method === 'forgetToken') {
      vault.delete(options.profile);
    } else {
      throw new Error('Unexpected native method');
    }
  },
};
