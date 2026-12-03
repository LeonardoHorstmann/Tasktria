// SPDX-License-Identifier: GPL-3.0-only
package org.tasktria.preview;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import java.util.Collections;
import java.util.HashSet;
import java.util.Objects;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class ReminderAlarmReceiver extends BroadcastReceiver {
    private static final String CHANNEL = "tasktria-reminders";

    static boolean canNotify(Context context) {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        return notifications != null && notifications.areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("tasktria-reminders", Context.MODE_PRIVATE);
    }

    static synchronized void replace(Context context, JSONArray alerts) throws JSONException {
        for (int index = 0; index < alerts.length(); index++) {
            JSONObject alert = alerts.getJSONObject(index);
            if (alert.getString("id").isEmpty()) throw new JSONException("Missing reminder ID");
            alert.getString("title");
            alert.getLong("at");
        }
        if (!preferences(context).edit().putString("plan", alerts.toString()).commit()) {
            throw new IllegalStateException("Could not persist reminder plan");
        }
        reconcile(context);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            reconcile(context);
        } catch (JSONException | IllegalStateException ignored) {
            // Keep the stored plan available for recovery when the app opens.
        }
    }

    private static synchronized void reconcile(Context context) throws JSONException {
        AlarmManager alarms = Objects.requireNonNull(context.getSystemService(AlarmManager.class));
        Intent alarmIntent = new Intent(context, ReminderAlarmReceiver.class);
        PendingIntent alarm = PendingIntent.getBroadcast(context, 0, alarmIntent, PendingIntent.FLAG_IMMUTABLE);
        if (!canNotify(context)) {
            alarms.cancel(alarm);
            return;
        }

        SharedPreferences preferences = preferences(context);
        JSONArray plan = new JSONArray(preferences.getString("plan", "[]"));
        Set<String> sent = new HashSet<>(preferences.getStringSet("sent", Collections.emptySet()));
        long now = System.currentTimeMillis();
        long next = Long.MAX_VALUE;
        for (int index = 0; index < plan.length(); index++) {
            JSONObject alert = plan.getJSONObject(index);
            String id = alert.getString("id");
            if (sent.contains(id)) continue;
            long at = alert.getLong("at");
            if (at > now) {
                next = Math.min(next, at);
            } else {
                show(context, id, alert.getString("title"));
                sent.add(id);
            }
        }
        if (!preferences.edit().putStringSet("sent", sent).commit()) {
            throw new IllegalStateException("Could not persist reminder deliveries");
        }
        if (next == Long.MAX_VALUE) alarms.cancel(alarm);
        else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm);
    }

    private static void show(Context context, String id, String title) {
        NotificationManager notifications = Objects.requireNonNull(context.getSystemService(NotificationManager.class));
        Intent launch = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent open = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            notifications.createNotificationChannel(new NotificationChannel(CHANNEL, "Tasktria reminders", NotificationManager.IMPORTANCE_DEFAULT));
            builder = new Notification.Builder(context, CHANNEL);
        } else {
            builder = new Notification.Builder(context);
        }
        notifications.notify(id, 1, builder.setSmallIcon(R.drawable.tasktria_icon)
            .setContentTitle("Tasktria reminder").setContentText(title).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setAutoCancel(true).setContentIntent(open).build());
    }
}
