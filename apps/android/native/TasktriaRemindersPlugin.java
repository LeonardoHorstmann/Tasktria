// SPDX-License-Identifier: GPL-3.0-only
package org.tasktria.preview;

import android.Manifest;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONException;

@CapacitorPlugin(name = "TasktriaReminders", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public final class TasktriaRemindersPlugin extends Plugin {
    @PluginMethod
    public void enable(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationPermission");
        } else {
            notificationPermission(call);
        }
    }

    @PermissionCallback
    private void notificationPermission(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", ReminderAlarmReceiver.canNotify(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void replace(PluginCall call) {
        JSArray alerts = call.getArray("alerts");
        if (alerts == null) {
            call.reject("Invalid reminder schedule");
            return;
        }
        try {
            ReminderAlarmReceiver.replace(getContext(), alerts);
            call.resolve();
        } catch (JSONException | IllegalStateException error) {
            call.reject("Could not update device reminders");
        }
    }
}
