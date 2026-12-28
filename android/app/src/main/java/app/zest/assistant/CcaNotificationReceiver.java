package app.zest.assistant;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import androidx.core.app.NotificationCompat;

public class CcaNotificationReceiver extends BroadcastReceiver {
    public static final String CHANNEL_DEFAULT = "cca_reminders";
    public static final String CHANNEL_URGENT = "cca_reminders_urgent";
    public static final String CHANNEL_BIG_CODE = "cca_big_code";
    public static final String CHANNEL_LEDGER = "zest_ledger_silent";

    public static final String EXTRA_ID = "id";
    public static final String EXTRA_LEDGER_ENTRY_ID = "ledgerEntryId";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";
    public static final String EXTRA_URGENT = "urgent";
    public static final String EXTRA_DEEPLINK_URL = "deepLinkUrl";
    public static final String EXTRA_DEEPLINK_LABEL = "deepLinkLabel";
    public static final String EXTRA_REMINDER_ID = "reminderId";
    public static final String EXTRA_ACTION_MODE = "actionMode";
    public static final String EXTRA_CATEGORY = "category";
    public static final String EXTRA_DELIVER_TO_CHAT = "deliverToChat";
    public static final String EXTRA_FEED_ID = "feedId";

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        if (nm.getNotificationChannel(CHANNEL_DEFAULT) == null) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_DEFAULT,
                "Zest 个人提醒",
                NotificationManager.IMPORTANCE_HIGH
            );
            ch.setDescription("普通锁屏可交互提醒");
            ch.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }

        if (nm.getNotificationChannel(CHANNEL_URGENT) == null) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_URGENT,
                "Zest 紧急提醒",
                NotificationManager.IMPORTANCE_HIGH
            );
            ch.setDescription("高优先级锁屏提醒（震动与提示音）");
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[]{0, 350, 150, 350, 150, 350});
            ch.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
            Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            ch.setSound(sound, new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
            nm.createNotificationChannel(ch);
        }

        if (nm.getNotificationChannel(CHANNEL_BIG_CODE) == null) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_BIG_CODE,
                "Zest 锁屏大字取餐码",
                NotificationManager.IMPORTANCE_HIGH
            );
            ch.setDescription("餐饮/咖啡/外卖柜取餐码锁屏大字高亮展示");
            ch.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[]{0, 180, 100, 180});
            nm.createNotificationChannel(ch);
        }

        if (nm.getNotificationChannel(CHANNEL_LEDGER) == null) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_LEDGER,
                "Zest 自动记账（静默）",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("本地自动记账成功后的轻提示，支持一键撤销");
            ch.enableVibration(false);
            ch.setSound(null, null);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
    }

    public static void showLedgerToastNotification(Context ctx, String entryId, String title, String body) {
        ensureChannels(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        int id = 5_800_000 + Math.abs((entryId != null ? entryId : title).hashCode() % 9000);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra("zest_open_tab", "ledger");
        PendingIntent contentPi = PendingIntent.getActivity(ctx, id + 1, openIntent, flags);

        Intent undoIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
        undoIntent.setAction(CcaNotificationActionReceiver.ACTION_LEDGER_UNDO);
        undoIntent.putExtra(EXTRA_ID, id);
        undoIntent.putExtra(EXTRA_LEDGER_ENTRY_ID, entryId != null ? entryId : "");
        PendingIntent undoPi = PendingIntent.getBroadcast(ctx, id + 2, undoIntent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL_LEDGER)
            .setSmallIcon(R.drawable.ic_cca_notify)
            .setContentTitle(title != null && !title.isEmpty() ? title : "已自动记一笔")
            .setContentText(body != null ? body : "")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setSilent(true)
            .setAutoCancel(true)
            .setContentIntent(contentPi)
            .addAction(0, "撤销", undoPi);

        nm.notify(id, builder.build());
    }

    public static void showBigCodeNotification(
        Context ctx,
        int id,
        String brand,
        String code,
        String detail,
        String deepLinkUrl,
        String deepLinkLabel
    ) {
        showBigCodeNotification(ctx, id, brand, code, detail, deepLinkUrl, deepLinkLabel, "取餐码");
    }

    public static void showBigCodeNotification(
        Context ctx,
        int id,
        String brand,
        String code,
        String detail,
        String deepLinkUrl,
        String deepLinkLabel,
        String kindLabel
    ) {
        ensureChannels(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        String safeBrand = (brand != null && !brand.trim().isEmpty()) ? brand.trim() : "餐饮取餐";
        String safeCode = (code != null && !code.trim().isEmpty()) ? code.trim().toUpperCase() : "";
        String safeKind = (kindLabel != null && !kindLabel.trim().isEmpty()) ? kindLabel.trim() : "取餐码";
        String safeDetail = (detail != null) ? detail.trim() : "";
        String title = safeBrand + " · " + safeKind + " " + safeCode;
        String brandHeader = safeBrand + " · " + safeKind;
        String fallbackText = !safeDetail.isEmpty()
            ? safeDetail
            : ("取件码".equals(safeKind) ? "包裹已到，凭码取件" : "餐已做好，凭码取餐");

        float expandedSp = safeCode.length() <= 5 ? 42f : (safeCode.length() <= 8 ? 34f : 26f);
        float collapsedSp = safeCode.length() <= 5 ? 26f : (safeCode.length() <= 8 ? 22f : 18f);

        String pkg = ctx.getPackageName();
        RemoteViews collapsedView = new RemoteViews(pkg, R.layout.notification_big_code_collapsed);
        collapsedView.setTextViewText(R.id.tv_big_code_brand, brandHeader);
        collapsedView.setTextViewText(R.id.tv_big_code, safeCode);
        collapsedView.setTextViewTextSize(R.id.tv_big_code, TypedValue.COMPLEX_UNIT_SP, collapsedSp);
        if (!safeDetail.isEmpty()) {
            collapsedView.setTextViewText(R.id.tv_big_code_detail, safeDetail);
            collapsedView.setViewVisibility(R.id.tv_big_code_detail, View.VISIBLE);
        } else {
            collapsedView.setViewVisibility(R.id.tv_big_code_detail, View.GONE);
        }

        RemoteViews expandedView = new RemoteViews(pkg, R.layout.notification_big_code_expanded);
        expandedView.setTextViewText(R.id.tv_big_code_brand, brandHeader);
        expandedView.setTextViewText(R.id.tv_big_code, safeCode);
        expandedView.setTextViewTextSize(R.id.tv_big_code, TypedValue.COMPLEX_UNIT_SP, expandedSp);
        if (!safeDetail.isEmpty()) {
            expandedView.setTextViewText(R.id.tv_big_code_detail, safeDetail);
            expandedView.setViewVisibility(R.id.tv_big_code_detail, View.VISIBLE);
        } else {
            expandedView.setViewVisibility(R.id.tv_big_code_detail, View.GONE);
        }

        Intent openAppIntent = new Intent(ctx, MainActivity.class);
        openAppIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(ctx, id * 10 + 1, openAppIntent, flags);

        Intent doneIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
        doneIntent.setAction(CcaNotificationActionReceiver.ACTION_DONE);
        doneIntent.putExtra(EXTRA_ID, id);
        doneIntent.putExtra(EXTRA_TITLE, title);
        PendingIntent donePi = PendingIntent.getBroadcast(ctx, id * 10 + 2, doneIntent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL_BIG_CODE)
            .setSmallIcon(R.drawable.ic_cca_notify)
            .setSubText("锁屏大字" + safeKind)
            .setContentTitle(title)
            .setContentText(fallbackText)
            .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
            .setCustomContentView(collapsedView)
            .setCustomBigContentView(expandedView)
            .setCustomHeadsUpContentView(collapsedView)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(true)
            .setContentIntent(contentPi)
            .addAction(0, "已取", donePi);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder.setTimeoutAfter(90L * 60_000L);
        }

        if (deepLinkUrl != null && !deepLinkUrl.trim().isEmpty()) {
            try {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(deepLinkUrl.trim()));
                viewIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                PendingIntent linkPi = PendingIntent.getActivity(ctx, id * 10 + 4, viewIntent, flags);
                String label = (deepLinkLabel != null && !deepLinkLabel.trim().isEmpty())
                    ? deepLinkLabel.trim()
                    : "打开应用";
                builder.addAction(0, label, linkPi);
            } catch (Exception ignored) {}
        }

        nm.notify(id, builder.build());
    }

    public static void emitProactiveChatFeed(
        Context ctx,
        String feedId,
        String category,
        String title,
        String body,
        boolean urgent,
        String deepLinkUrl,
        String deepLinkLabel,
        String reminderId,
        String actionMode
    ) {
        try {
            long now = System.currentTimeMillis();
            String safeTitle = title != null && !title.isEmpty() ? title : "Zest 提醒";
            String safeBody = body != null ? body : "";
            String safeRemId = reminderId != null ? reminderId.trim() : "";
            String safeMode = (actionMode != null && !actionMode.trim().isEmpty()) ? actionMode.trim() : "reminder";
            String safeCategory = (category != null && !category.trim().isEmpty())
                ? category.trim()
                : ("habit".equals(safeMode) ? "habit" : "schedule");
            String resolvedId = (feedId != null && !feedId.trim().isEmpty())
                ? feedId.trim()
                : (!safeRemId.isEmpty()
                    ? "rem-" + safeRemId + "-" + (now / 60_000L)
                    : "notif-" + Math.abs((safeTitle + "|" + safeBody).hashCode()) + "-" + (now / 60_000L));

            org.json.JSONObject ev = new org.json.JSONObject();
            ev.put("id", resolvedId);
            ev.put("title", safeTitle);
            ev.put("body", safeBody);
            ev.put("category", safeCategory);
            ev.put("deliverAt", now);
            ev.put("receivedAt", now);
            ev.put("urgent", urgent);
            ev.put("actionMode", safeMode);
            if (!safeRemId.isEmpty()) ev.put("reminderId", safeRemId);
            if (deepLinkUrl != null && !deepLinkUrl.trim().isEmpty()) ev.put("deepLinkUrl", deepLinkUrl.trim());
            if (deepLinkLabel != null && !deepLinkLabel.trim().isEmpty()) ev.put("deepLinkLabel", deepLinkLabel.trim());

            if (CcaEventStore.addHubFeed(ctx, ev)) {
                CcaBridgePlugin.emitHubInbox(ev);
            }
        } catch (Exception ignored) {}
    }

    public static void showNotification(
        Context ctx,
        int id,
        String title,
        String body,
        boolean urgent,
        String deepLinkUrl,
        String deepLinkLabel
    ) {
        showNotification(ctx, id, title, body, urgent, deepLinkUrl, deepLinkLabel, "", "reminder", "", true, "");
    }

    public static void showNotification(
        Context ctx,
        int id,
        String title,
        String body,
        boolean urgent,
        String deepLinkUrl,
        String deepLinkLabel,
        String reminderId,
        String actionMode
    ) {
        showNotification(ctx, id, title, body, urgent, deepLinkUrl, deepLinkLabel, reminderId, actionMode, "", true, "");
    }

    public static void showNotification(
        Context ctx,
        int id,
        String title,
        String body,
        boolean urgent,
        String deepLinkUrl,
        String deepLinkLabel,
        String reminderId,
        String actionMode,
        String category,
        boolean deliverToChat,
        String feedId
    ) {
        ensureChannels(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String safeTitle = title != null && !title.isEmpty() ? title : "Zest 提醒";
        String safeBody = body != null ? body : "";
        String safeReminderId = reminderId != null ? reminderId : "";
        String safeMode = (actionMode != null && !actionMode.trim().isEmpty()) ? actionMode.trim() : "reminder";
        String safeCategory = (category != null && !category.trim().isEmpty()) ? category.trim() : "";
        String channelId = urgent ? CHANNEL_URGENT : CHANNEL_DEFAULT;
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

        Intent openAppIntent = new Intent(ctx, MainActivity.class);
        openAppIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openAppIntent.putExtra("zest_open_tab", "home");
        if (!safeReminderId.isEmpty()) {
            openAppIntent.putExtra("zest_reminder_id", safeReminderId);
        }
        PendingIntent contentPi = PendingIntent.getActivity(ctx, id * 10 + 1, openAppIntent, flags);

        Intent dismissIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
        dismissIntent.setAction(CcaNotificationActionReceiver.ACTION_DISMISS);
        dismissIntent.putExtra(EXTRA_ID, id);
        dismissIntent.putExtra(EXTRA_TITLE, safeTitle);
        dismissIntent.putExtra(EXTRA_REMINDER_ID, safeReminderId);
        dismissIntent.putExtra(EXTRA_ACTION_MODE, safeMode);
        PendingIntent dismissPi = PendingIntent.getBroadcast(ctx, id * 10 + 6, dismissIntent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, channelId)
            .setSmallIcon(R.drawable.ic_cca_notify)
            .setContentTitle(safeTitle)
            .setContentText(safeBody)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(urgent ? NotificationCompat.PRIORITY_MAX : NotificationCompat.PRIORITY_HIGH)
            .setCategory(urgent ? NotificationCompat.CATEGORY_ALARM : NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(contentPi)
            .setDeleteIntent(dismissPi);

        if ("habit".equals(safeMode)) {
            Intent acceptIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
            acceptIntent.setAction(CcaNotificationActionReceiver.ACTION_HABIT_ACCEPT);
            acceptIntent.putExtra(EXTRA_ID, id);
            acceptIntent.putExtra(EXTRA_TITLE, title);
            acceptIntent.putExtra(EXTRA_REMINDER_ID, safeReminderId);
            acceptIntent.putExtra(EXTRA_ACTION_MODE, safeMode);
            PendingIntent acceptPi = PendingIntent.getBroadcast(ctx, id * 10 + 2, acceptIntent, flags);

            Intent rejectIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
            rejectIntent.setAction(CcaNotificationActionReceiver.ACTION_HABIT_REJECT);
            rejectIntent.putExtra(EXTRA_ID, id);
            rejectIntent.putExtra(EXTRA_TITLE, title);
            rejectIntent.putExtra(EXTRA_REMINDER_ID, safeReminderId);
            rejectIntent.putExtra(EXTRA_ACTION_MODE, safeMode);
            PendingIntent rejectPi = PendingIntent.getBroadcast(ctx, id * 10 + 3, rejectIntent, flags);

            builder.addAction(0, "好，以后提醒", acceptPi)
                .addAction(0, "不用", rejectPi);
        } else if ("phase_check".equals(safeMode)) {
            Intent pDoneIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
            pDoneIntent.setAction(CcaNotificationActionReceiver.ACTION_PHASE_DONE);
            pDoneIntent.putExtra(EXTRA_ID, id);
            pDoneIntent.putExtra(EXTRA_TITLE, title);
            pDoneIntent.putExtra(EXTRA_REMINDER_ID, safeReminderId);
            pDoneIntent.putExtra(EXTRA_ACTION_MODE, safeMode);
            PendingIntent pDonePi = PendingIntent.getBroadcast(ctx, id * 10 + 2, pDoneIntent, flags);

            Intent pDelayIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
            pDelayIntent.setAction(CcaNotificationActionReceiver.ACTION_PHASE_DELAY);
            pDelayIntent.putExtra(EXTRA_ID, id);
            pDelayIntent.putExtra(EXTRA_TITLE, title);
            pDelayIntent.putExtra(EXTRA_REMINDER_ID, safeReminderId);
            pDelayIntent.putExtra(EXTRA_ACTION_MODE, safeMode);
            PendingIntent pDelayPi = PendingIntent.getBroadcast(ctx, id * 10 + 3, pDelayIntent, flags);

            builder.addAction(0, "做完了", pDonePi)
                .addAction(0, "还没，顺延15分", pDelayPi);
        } else {
            Intent doneIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
            doneIntent.setAction(CcaNotificationActionReceiver.ACTION_DONE);
            doneIntent.putExtra(EXTRA_ID, id);
            doneIntent.putExtra(EXTRA_TITLE, title);
            doneIntent.putExtra(EXTRA_REMINDER_ID, safeReminderId);
            doneIntent.putExtra(EXTRA_ACTION_MODE, safeMode);
            PendingIntent donePi = PendingIntent.getBroadcast(ctx, id * 10 + 2, doneIntent, flags);

            Intent snoozeIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
            snoozeIntent.setAction(CcaNotificationActionReceiver.ACTION_SNOOZE);
            snoozeIntent.putExtra(EXTRA_ID, id);
            snoozeIntent.putExtra(EXTRA_TITLE, title);
            snoozeIntent.putExtra(EXTRA_BODY, body);
            snoozeIntent.putExtra(EXTRA_URGENT, urgent);
            snoozeIntent.putExtra(EXTRA_DEEPLINK_URL, deepLinkUrl);
            snoozeIntent.putExtra(EXTRA_DEEPLINK_LABEL, deepLinkLabel);
            snoozeIntent.putExtra(EXTRA_REMINDER_ID, safeReminderId);
            snoozeIntent.putExtra(EXTRA_ACTION_MODE, safeMode);
            snoozeIntent.putExtra(EXTRA_CATEGORY, safeCategory);
            PendingIntent snoozePi = PendingIntent.getBroadcast(ctx, id * 10 + 3, snoozeIntent, flags);

            builder.addAction(0, "完成", donePi)
                .addAction(0, "推迟10分", snoozePi);

            if (deepLinkUrl != null && !deepLinkUrl.trim().isEmpty()) {
                try {
                    Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(deepLinkUrl.trim()));
                    viewIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    PendingIntent linkPi = PendingIntent.getActivity(ctx, id * 10 + 4, viewIntent, flags);
                    String label = (deepLinkLabel != null && !deepLinkLabel.trim().isEmpty())
                        ? deepLinkLabel.trim()
                        : "打开应用";
                    builder.addAction(0, label, linkPi);
                } catch (Exception ignored) {
                    // Invalid URL scheme
                }
            } else {
                Intent muteIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
                muteIntent.setAction(CcaNotificationActionReceiver.ACTION_MUTE);
                muteIntent.putExtra(EXTRA_ID, id);
                muteIntent.putExtra(EXTRA_TITLE, title);
                muteIntent.putExtra(EXTRA_REMINDER_ID, safeReminderId);
                muteIntent.putExtra(EXTRA_ACTION_MODE, safeMode);
                PendingIntent mutePi = PendingIntent.getBroadcast(ctx, id * 10 + 5, muteIntent, flags);
                builder.addAction(0, "不用提醒这类", mutePi);
            }
        }

        nm.notify(id, builder.build());
        if (deliverToChat) {
            emitProactiveChatFeed(
                ctx,
                feedId,
                safeCategory,
                safeTitle,
                safeBody,
                urgent,
                deepLinkUrl,
                deepLinkLabel,
                safeReminderId,
                safeMode
            );
        }
    }

    public static long schedule(
        Context ctx,
        int id,
        String title,
        String body,
        int delaySeconds,
        boolean urgent,
        String deepLinkUrl,
        String deepLinkLabel
    ) {
        return schedule(ctx, id, title, body, delaySeconds, urgent, deepLinkUrl, deepLinkLabel, "", "reminder", "", true, "");
    }

    public static long schedule(
        Context ctx,
        int id,
        String title,
        String body,
        int delaySeconds,
        boolean urgent,
        String deepLinkUrl,
        String deepLinkLabel,
        String reminderId,
        String actionMode
    ) {
        return schedule(ctx, id, title, body, delaySeconds, urgent, deepLinkUrl, deepLinkLabel, reminderId, actionMode, "", true, "");
    }

    public static long schedule(
        Context ctx,
        int id,
        String title,
        String body,
        int delaySeconds,
        boolean urgent,
        String deepLinkUrl,
        String deepLinkLabel,
        String reminderId,
        String actionMode,
        String category,
        boolean deliverToChat,
        String feedId
    ) {
        long fireAt = System.currentTimeMillis() + Math.max(0, delaySeconds) * 1000L;
        if (delaySeconds <= 0) {
            showNotification(ctx, id, title, body, urgent, deepLinkUrl, deepLinkLabel, reminderId, actionMode, category, deliverToChat, feedId);
            return fireAt;
        }
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            Intent intent = new Intent(ctx, CcaNotificationReceiver.class);
            intent.putExtra(EXTRA_ID, id);
            intent.putExtra(EXTRA_TITLE, title);
            intent.putExtra(EXTRA_BODY, body);
            intent.putExtra(EXTRA_URGENT, urgent);
            intent.putExtra(EXTRA_DEEPLINK_URL, deepLinkUrl);
            intent.putExtra(EXTRA_DEEPLINK_LABEL, deepLinkLabel);
            intent.putExtra(EXTRA_REMINDER_ID, reminderId != null ? reminderId : "");
            intent.putExtra(EXTRA_ACTION_MODE, actionMode != null && !actionMode.isEmpty() ? actionMode : "reminder");
            intent.putExtra(EXTRA_CATEGORY, category != null ? category : "");
            intent.putExtra(EXTRA_DELIVER_TO_CHAT, deliverToChat);
            intent.putExtra(EXTRA_FEED_ID, feedId != null ? feedId : "");
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getBroadcast(ctx, id, intent, flags);
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAt, pi);
                } else {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAt, pi);
                }
            } catch (SecurityException e) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAt, pi);
            }
        }
        return fireAt;
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        int id = intent.getIntExtra(EXTRA_ID, (int) (System.currentTimeMillis() % 1000000));
        String title = intent.getStringExtra(EXTRA_TITLE);
        String body = intent.getStringExtra(EXTRA_BODY);
        boolean urgent = intent.getBooleanExtra(EXTRA_URGENT, false);
        String deepLinkUrl = intent.getStringExtra(EXTRA_DEEPLINK_URL);
        String deepLinkLabel = intent.getStringExtra(EXTRA_DEEPLINK_LABEL);
        String reminderId = intent.getStringExtra(EXTRA_REMINDER_ID);
        String actionMode = intent.getStringExtra(EXTRA_ACTION_MODE);
        String category = intent.getStringExtra(EXTRA_CATEGORY);
        boolean deliverToChat = intent.getBooleanExtra(EXTRA_DELIVER_TO_CHAT, true);
        String feedId = intent.getStringExtra(EXTRA_FEED_ID);
        showNotification(context, id, title, body, urgent, deepLinkUrl, deepLinkLabel, reminderId, actionMode, category, deliverToChat, feedId);
    }
}
