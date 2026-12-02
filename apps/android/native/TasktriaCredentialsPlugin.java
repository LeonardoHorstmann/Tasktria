// SPDX-License-Identifier: GPL-3.0-only
package org.tasktria.preview;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.security.GeneralSecurityException;

@CapacitorPlugin(name = "TasktriaCredentials")
public final class TasktriaCredentialsPlugin extends Plugin {
    private TokenVault vault;

    @Override
    public void load() {
        vault = new TokenVault(getContext());
    }

    private String profile(PluginCall call) {
        String profile = call.getString("profile");
        if (profile == null || !profile.matches("[1-9][0-9]{0,15}:[A-Za-z0-9_./-]{1,240}")) {
            throw new IllegalArgumentException("Invalid repository profile");
        }
        return profile;
    }

    @PluginMethod
    public void saveToken(PluginCall call) {
        try {
            String token = call.getString("token");
            if (token == null || token.isEmpty() || token.length() > 1024 || token.chars().anyMatch(Character::isWhitespace)) {
                call.reject("Invalid GitHub token");
                return;
            }
            vault.save(profile(call), token);
            call.resolve();
        } catch (IllegalArgumentException | GeneralSecurityException | IOException error) {
            call.reject("Could not save the device token");
        }
    }

    @PluginMethod
    public void getToken(PluginCall call) {
        try {
            String token = vault.read(profile(call));
            JSObject result = new JSObject();
            if (token != null) result.put("token", token);
            call.resolve(result);
        } catch (IllegalArgumentException | GeneralSecurityException | IOException error) {
            call.reject("The saved device token could not be opened");
        }
    }

    @PluginMethod
    public void forgetToken(PluginCall call) {
        try {
            vault.forget(profile(call));
            call.resolve();
        } catch (IllegalArgumentException | GeneralSecurityException | IOException error) {
            call.reject("Could not remove the device token");
        }
    }
}
