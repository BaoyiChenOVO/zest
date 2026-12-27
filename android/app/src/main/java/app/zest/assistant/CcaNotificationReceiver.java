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

    public static void showNotification(
        Context ctx,
        int id,
        String title,
        String body,
        boolean urgent,
        String deepLinkUrl,
        String deepLinkLabel
    ) {
        ensureChannels(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String channelId = urgent ? CHANNEL_URGENT : CHANNEL_DEFAULT;
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

        Intent openAppIntent = new Intent(ctx, MainActivity.class);
        openAppIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(ctx, id * 10 + 1, openAppIntent, flags);

        Intent doneIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
        doneIntent.setAction(CcaNotificationActionReceiver.ACTION_DONE);
        doneIntent.putExtra(EXTRA_ID, id);
        doneIntent.putExtra(EXTRA_TITLE, title);
        PendingIntent donePi = PendingIntent.getBroadcast(ctx, id * 10 + 2, doneIntent, flags);

        Intent snoozeIntent = new Intent(ctx, CcaNotificationActionReceiver.class);
        snoozeIntent.setAction(CcaNotificationActionReceiver.ACTION_SNOOZE);
        snoozeIntent.putExtra(EXTRA_ID, id);
        snoozeIntent.putExtra(EXTRA_TITLE, title);
        snoozeIntent.putExtra(EXTRA_BODY, body);
        snoozeIntent.putExtra(EXTRA_URGENT, urgent);
        snoozeIntent.putExtra(EXTRA_DEEPLINK_URL, deepLinkUrl);
        snoozeIntent.putExtra(EXTRA_DEEPLINK_LABEL, deepLinkLabel);
        PendingIntent snoozePi = PendingIntent.getBroadcast(ctx, id * 10 + 3, snoozeIntent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, channelId)
            .setSmallIcon(R.drawable.ic_cca_notify)
            .setContentTitle(title != null && !title.isEmpty() ? title : "Zest 提醒")
            .setContentText(body != null ? body : "")
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body != null ? body : ""))
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(urgent ? NotificationCompat.PRIORITY_MAX : NotificationCompat.PRIORITY_HIGH)
            .setCategory(urgent ? NotificationCompat.CATEGORY_ALARM : NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(contentPi)
            .addAction(0, "完成", donePi)
            .addAction(0, "推迟10分钟", snoozePi);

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
        }

        nm.notify(id, builder.build());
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
        long fireAt = System.currentTimeMillis() + Math.max(0, delaySeconds) * 1000L;
        if (delaySeconds <= 0) {
            showNotification(ctx, id, title, body, urgent, deepLinkUrl, deepLinkLabel);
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
        showNotification(context, id, title, body, urgent, deepLinkUrl, deepLinkLabel);
    }
}
