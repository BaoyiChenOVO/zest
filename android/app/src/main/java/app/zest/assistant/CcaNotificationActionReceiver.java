package app.zest.assistant;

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
    public static final String ACTION_DONE = "app.zest.assistant.ACTION_NOTIFY_DONE";
    public static final String ACTION_SNOOZE = "app.zest.assistant.ACTION_NOTIFY_SNOOZE";
    public static final String ACTION_MUTE = "app.zest.assistant.ACTION_NOTIFY_MUTE";
    public static final String ACTION_DISMISS = "app.zest.assistant.ACTION_NOTIFY_DISMISS";
    public static final String ACTION_HABIT_ACCEPT = "app.zest.assistant.ACTION_HABIT_ACCEPT";
    public static final String ACTION_HABIT_REJECT = "app.zest.assistant.ACTION_HABIT_REJECT";
    public static final String ACTION_PHASE_DONE = "app.zest.assistant.ACTION_PHASE_DONE";
    public static final String ACTION_PHASE_DELAY = "app.zest.assistant.ACTION_PHASE_DELAY";
    public static final String ACTION_LEDGER_UNDO = "app.zest.assistant.ACTION_LEDGER_UNDO";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        int id = intent.getIntExtra(CcaNotificationReceiver.EXTRA_ID, 0);

        if (ACTION_LEDGER_UNDO.equals(action)) {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && id != 0) nm.cancel(id);
            String entryId = intent.getStringExtra(CcaNotificationReceiver.EXTRA_LEDGER_ENTRY_ID);
            if (entryId != null && !entryId.trim().isEmpty()) {
                ZestSqliteStore.getInstance(context).deleteLedgerEntry(entryId.trim());
                CcaEventStore.addLedgerUndoId(context, entryId.trim());
                CcaBridgePlugin.emitLedgerChanged("undo", entryId.trim());
            }
            return;
        }

        String title = intent.getStringExtra(CcaNotificationReceiver.EXTRA_TITLE);
        if (title == null) title = "Zest 提醒";
        String reminderId = intent.getStringExtra(CcaNotificationReceiver.EXTRA_REMINDER_ID);
        String actionMode = intent.getStringExtra(CcaNotificationReceiver.EXTRA_ACTION_MODE);

        if (!ACTION_DISMISS.equals(action)) {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && id != 0) {
                nm.cancel(id);
            }
        }

        String normalized;
        if (ACTION_SNOOZE.equals(action)) {
            normalized = "snooze";
            scheduleSnooze(context, intent, id, title);
        } else if (ACTION_MUTE.equals(action)) {
            normalized = "mute";
        } else if (ACTION_DISMISS.equals(action)) {
            normalized = "dismiss";
        } else if (ACTION_HABIT_ACCEPT.equals(action)) {
            normalized = "habit_accept";
        } else if (ACTION_HABIT_REJECT.equals(action)) {
            normalized = "habit_reject";
        } else if (ACTION_PHASE_DONE.equals(action)) {
            normalized = "phase_done";
        } else if (ACTION_PHASE_DELAY.equals(action)) {
            normalized = "phase_delay";
        } else {
            normalized = "done";
        }

        JSONObject log = new JSONObject();
        try {
            log.put("id", "act-" + System.currentTimeMillis());
            log.put("notificationId", id);
            log.put("action", normalized);
            log.put("title", title);
            log.put("reminderId", reminderId != null ? reminderId : "");
            log.put("actionMode", actionMode != null && !actionMode.isEmpty() ? actionMode : "reminder");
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
        fire.putExtra(CcaNotificationReceiver.EXTRA_REMINDER_ID, src.getStringExtra(CcaNotificationReceiver.EXTRA_REMINDER_ID));
        fire.putExtra(CcaNotificationReceiver.EXTRA_ACTION_MODE, src.getStringExtra(CcaNotificationReceiver.EXTRA_ACTION_MODE));
        fire.putExtra(CcaNotificationReceiver.EXTRA_CATEGORY, src.getStringExtra(CcaNotificationReceiver.EXTRA_CATEGORY));
        fire.putExtra(CcaNotificationReceiver.EXTRA_DELIVER_TO_CHAT, true);
        long triggerAt = System.currentTimeMillis() + 10 * 60_000L;
        fire.putExtra(CcaNotificationReceiver.EXTRA_FEED_ID, "snooze-" + id + "-" + (triggerAt / 60_000L));

        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getBroadcast(context, id * 10 + 9, fire, flags);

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
