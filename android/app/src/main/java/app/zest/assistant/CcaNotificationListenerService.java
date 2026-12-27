package app.zest.assistant;

import android.app.Notification;
import android.app.Person;
import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import android.os.Parcelable;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.text.TextUtils;

import org.json.JSONException;
import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.regex.Pattern;

public class CcaNotificationListenerService extends NotificationListenerService {
    private static volatile WeakReference<CcaNotificationListenerService> INSTANCE = new WeakReference<>(null);

    private static final Pattern SUMMARY_NOISE_RE = Pattern.compile(
        "^(?:\\d+\\s*条.*(?:未读|新)(?:短信|信息|消息)|新信息|新短信|收到新消息|正在发送.*|发送中.*)$"
    );
    private static final Pattern LEADING_COUNT_PREFIX_RE = Pattern.compile("^\\[\\d+条\\]\\s*");

    @Override
    public void onCreate() {
        super.onCreate();
        INSTANCE = new WeakReference<>(this);
    }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        INSTANCE = new WeakReference<>(this);
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active == null) return;
            for (StatusBarNotification sbn : active) {
                ingestCapturedNotification(this, sbn);
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        CcaNotificationListenerService cur = INSTANCE.get();
        if (cur == this) {
            INSTANCE = new WeakReference<>(null);
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        ingestCapturedNotification(this, sbn);
    }

    private static void ingestCapturedNotification(Context ctx, StatusBarNotification sbn) {
        JSONObject event = extractCapturedEvent(ctx, sbn);
        if (event == null) return;
        if (CcaEventStore.addCapturedEventDedup(ctx, event)) {
            CcaBridgePlugin.emitCapturedEvent(event);
            CcaHubPoller.maybeForwardCapturedEvent(ctx, event);
        }
    }

    public static List<JSONObject> snapshotActiveMessagingNotifications(Context ctx) {
        List<JSONObject> out = new ArrayList<>();
        try {
            CcaNotificationListenerService svc = INSTANCE.get();
            if (svc == null) return out;
            StatusBarNotification[] active = svc.getActiveNotifications();
            if (active == null) return out;
            for (StatusBarNotification sbn : active) {
                JSONObject event = extractMessagingEvent(ctx, sbn);
                if (event != null) {
                    out.add(event);
                }
            }
        } catch (Exception ignored) {}
        return out;
    }

    public static JSONObject extractMessagingEvent(Context ctx, StatusBarNotification sbn) {
        JSONObject event = extractCapturedEvent(ctx, sbn);
        if (event == null) return null;
        return "sms".equals(event.optString("source", "")) ? event : null;
    }

    public static JSONObject extractCapturedEvent(Context ctx, StatusBarNotification sbn) {
        if (ctx == null || sbn == null) return null;
        String pkg = sbn.getPackageName();
        if (TextUtils.isEmpty(pkg)) return null;
        // Prevent self-capture loops and ignore system chrome notifications.
        if (pkg.equals(ctx.getPackageName()) || "android".equals(pkg) || "com.android.systemui".equals(pkg)) {
            return null;
        }
        Notification notif = sbn.getNotification();
        if (notif == null) return null;

        int flags = notif.flags;
        if ((flags & Notification.FLAG_ONGOING_EVENT) != 0
            || (flags & Notification.FLAG_FOREGROUND_SERVICE) != 0) {
            return null;
        }

        String[] extracted = extractNotificationTitleAndBody(notif);
        String title = extracted[0];
        String body = extracted[1];

        boolean isGroupSummary = (flags & Notification.FLAG_GROUP_SUMMARY) != 0;
        if (isGroupSummary && (body.isEmpty() || SUMMARY_NOISE_RE.matcher(body).matches())) {
            return null;
        }
        if (body.isEmpty() || SUMMARY_NOISE_RE.matcher(body).matches()) {
            return null;
        }

        boolean isSystemMsg = CcaMessageReader.isSystemMessagingPackage(ctx, pkg);
        long postTime = sbn.getPostTime() > 0 ? sbn.getPostTime() : System.currentTimeMillis();

        if (isSystemMsg) {
            String senderLabel = title.isEmpty() ? "5G信息" : title;
            if (CcaHubPoller.isFilterOtpEnabled(ctx) && CcaHubPoller.isOtpMessage(senderLabel + " " + body)) {
                return null;
            }
            String id = "sms-notif-" + postTime + "-" + Math.abs((senderLabel + "|" + body).hashCode() % 100000);
            JSONObject event = new JSONObject();
            try {
                event.put("id", id);
                event.put("source", "sms");
                event.put("app", "5G信息");
                event.put("packageName", pkg);
                event.put("title", senderLabel);
                event.put("body", body);
                event.put("timestamp", postTime);
            } catch (JSONException ignored) {
                return null;
            }
            return event;
        }

        // Third-party apps (including WeChat mini-program service notifications):
        // strictly filter OTP and only keep pickup/food codes OR whitelisted payment notifications (always local-only).
        if (CcaHubPoller.isFilterOtpEnabled(ctx) && CcaHubPoller.isOtpMessage(title + " " + body)) {
            return null;
        }
        boolean isPickupOrFood = CcaHubPoller.matchesPickupOrFoodCode(title, body);
        boolean isPayment = CcaHubPoller.matchesPaymentNotification(pkg, title, body);
        if (!isPickupOrFood && !isPayment) {
            return null;
        }

        String appName = CcaMessageReader.resolveAppDisplayName(ctx, pkg);
        String senderLabel = title.isEmpty() ? appName : title;
        String id = "notif-" + postTime + "-" + Math.abs((pkg + "|" + senderLabel + "|" + body).hashCode() % 100000);
        JSONObject event = new JSONObject();
        try {
            event.put("id", id);
            event.put("source", "notification");
            event.put("app", appName);
            event.put("packageName", pkg);
            event.put("title", senderLabel);
            event.put("body", body);
            event.put("timestamp", postTime);
            if (isPayment) {
                event.put("isPayment", true);
                event.put("noLlm", true);
            }
            if (CcaMessageReader.isWeChatPackage(pkg)) {
                event.put("noLlm", true);
            }
        } catch (JSONException ignored) {
            return null;
        }
        return event;
    }

    private static String[] extractNotificationTitleAndBody(Notification notif) {
        Bundle extras = notif.extras;
        String title = "";
        String body = "";
        LinkedHashSet<String> extraLines = new LinkedHashSet<>();

        if (extras != null) {
            CharSequence convTitle = extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE);
            CharSequence extraTitle = extras.getCharSequence(Notification.EXTRA_TITLE);
            if (!TextUtils.isEmpty(convTitle)) title = convTitle.toString().trim();
            else if (!TextUtils.isEmpty(extraTitle)) title = extraTitle.toString().trim();

            // 1. MessagingStyle EXTRA_MESSAGES (richest on Android 9+)
            try {
                Parcelable[] messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES);
                if (messages != null && messages.length > 0) {
                    for (int i = messages.length - 1; i >= 0; i--) {
                        if (!(messages[i] instanceof Bundle)) continue;
                        Bundle mb = (Bundle) messages[i];
                        CharSequence mt = mb.getCharSequence("text");
                        String msgText = mt != null ? mt.toString().trim() : "";
                        if (msgText.isEmpty()) continue;

                        if (body.isEmpty()) {
                            body = msgText;
                        }
                        if (title.isEmpty()) {
                            String sender = extractSenderFromMessageBundle(mb);
                            if (!sender.isEmpty()) title = sender;
                        }
                        break;
                    }
                }
            } catch (Exception ignored) {}

            // 2. BigText / Text / SubText
            CharSequence bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
            CharSequence text = extras.getCharSequence(Notification.EXTRA_TEXT);
            CharSequence subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT);

            String bigStr = bigText != null ? bigText.toString().trim() : "";
            String textStr = text != null ? text.toString().trim() : "";
            String subStr = subText != null ? subText.toString().trim() : "";

            if (bigStr.length() > body.length()) body = bigStr;
            if (textStr.length() > body.length()) body = textStr;

            // 3. InboxStyle EXTRA_TEXT_LINES
            CharSequence[] textLines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            if (textLines != null && textLines.length > 0) {
                for (CharSequence line : textLines) {
                    if (line == null) continue;
                    String ls = line.toString().trim();
                    if (!ls.isEmpty()) extraLines.add(ls);
                }
                if (!extraLines.isEmpty()) {
                    String joined = TextUtils.join("\n", extraLines);
                    if (joined.length() > body.length()) body = joined;
                }
            }

            if (!subStr.isEmpty() && !SUMMARY_NOISE_RE.matcher(subStr).matches()
                && !body.contains(subStr) && !subStr.equals(title)) {
                if (body.isEmpty()) body = subStr;
            }
        }

        if (body.isEmpty() && notif.tickerText != null) {
            body = notif.tickerText.toString().trim();
        }

        body = LEADING_COUNT_PREFIX_RE.matcher(body.trim()).replaceFirst("").trim();
        title = title.trim();
        return new String[]{title, body};
    }

    private static String extractSenderFromMessageBundle(Bundle mb) {
        if (mb == null) return "";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                Object personObj = mb.getParcelable("sender_person");
                if (personObj instanceof Person) {
                    CharSequence name = ((Person) personObj).getName();
                    if (!TextUtils.isEmpty(name)) return name.toString().trim();
                }
            } catch (Exception ignored) {}
        }
        try {
            CharSequence sender = mb.getCharSequence("sender");
            if (!TextUtils.isEmpty(sender)) return sender.toString().trim();
        } catch (Exception ignored) {}
        return "";
    }
}
