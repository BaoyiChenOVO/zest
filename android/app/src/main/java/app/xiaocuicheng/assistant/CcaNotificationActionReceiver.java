package app.xiaocuicheng.assistant;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONException;
import org.json.JSONObject;

public class CcaNotificationActionReceiver extends BroadcastReceiver {
    public static final String ACTION_DONE = "app.xiaocuicheng.assistant.ACTION_NOTIFY_DONE";
    public static final String ACTION_SNOOZE = "app.xiaocuicheng.assistant.ACTION_NOTIFY_SNOOZE";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        int id = intent.getIntExtra(CcaNotificationReceiver.EXTRA_ID, 0);
        String title = intent.getStringExtra(CcaNotificationReceiver.EXTRA_TITLE);
        if (title == null) title = "小脆橙提醒";

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null && id != 0) {
            nm.cancel(id);
        }

        String normalized = ACTION_SNOOZE.equals(action) ? "snooze" : "done";
        if (ACTION_SNOOZE.equals(action)) {
            scheduleSnooze(context, intent, id, title);
        }

        JSONObject log = new JSONObject();
        try {
            log.put("id", "act-" + System.currentTimeMillis());
            log.put("notificationId", id);
            log.put("action", normalized);
            log.put("title", title);
            log.put("timestamp", System.currentTimeMillis());
        } catch (JSONException ignored) {}

        CcaEventStore.addNotificationAction(context, log);
        CcaBridgePlugin.emitNotificationAction(log);
    }

    private void scheduleSnooze(Context context, Intent src, int id, String title) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        Intent fire = new Intent(context, CcaNotificationReceiver.class);
        fire.putExtra(CcaNotificationReceiver.EXTRA_ID, id);
        fire.putExtra(CcaNotificationReceiver.EXTRA_TITLE, title);
        fire.putExtra(CcaNotificationReceiver.EXTRA_BODY, src.getStringExtra(CcaNotificationReceiver.EXTRA_BODY));
        fire.putExtra(CcaNotificationReceiver.EXTRA_URGENT, src.getBooleanExtra(CcaNotificationReceiver.EXTRA_URGENT, false));
        fire.putExtra(CcaNotificationReceiver.EXTRA_DEEPLINK_URL, src.getStringExtra(CcaNotificationReceiver.EXTRA_DEEPLINK_URL));
        fire.putExtra(CcaNotificationReceiver.EXTRA_DEEPLINK_LABEL, src.getStringExtra(CcaNotificationReceiver.EXTRA_DEEPLINK_LABEL));

        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getBroadcast(context, id * 10 + 9, fire, flags);
        long triggerAt = System.currentTimeMillis() + 10 * 60_000L;

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
            }
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
        }
    }
}
