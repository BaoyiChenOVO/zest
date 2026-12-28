package app.zest.assistant;

import android.Manifest;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.CalendarContract;
import android.provider.Telephony;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class CcaHubPoller extends BroadcastReceiver {
    private static final String PREFS = "cca_hub";
    private static final String KEY_BASE_URL = "base_url";
    private static final String KEY_TOKEN = "token";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_PROACTIVE_SMS = "proactive_sms";
    private static final String KEY_PROACTIVE_CAL = "proactive_cal";
    private static final String KEY_FILTER_OTP = "filter_otp";
    private static final String KEY_KEYWORDS = "keywords";
    private static final String KEY_SEEN = "seen_ids";
    private static final String KEY_SENT_EVENTS = "sent_event_ids";
    private static final String KEY_LOCAL_PICKUP = "local_pickup_ids";
    private static final String KEY_LOCAL_CAL = "local_cal_reminded";
    private static final int MAX_SEEN = 200;
    private static final int REQ_CODE = 7701;

    private static final Pattern OTP_PATTERN = Pattern.compile(
        "验证码|动态密码|动态码|校验码|verification code|OTP",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern PICKUP_NOISE_PATTERN = Pattern.compile(
        "验证码|动态密码|动态码|校验码|verification code|OTP|未支付运费|已完成上门取件|先用后付|取消.*号源|预约.*号源|已取件|已签收|已取出|已领取|取件成功|签收成功",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern PICKUP_CODE_PATTERN = Pattern.compile(
        "(?:取件码|取件凭证|提货码|取货码|取件号|取餐码|开箱码|开柜码|凭码|取件密码|取货密码|包裹码|快递码)[:：\\s为是「【]*([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+|[A-Za-z]?[0-9]{4,8})"
    );
    private static final Pattern PICKUP_PING_PATTERN = Pattern.compile(
        "凭[:：\\s]*([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+|[A-Za-z]?[0-9]{4,8})(?:来取|取件|取货|领取|开柜|开箱)"
    );
    private static final Pattern PICKUP_HINT_PATTERN = Pattern.compile(
        "包裹|快递|驿站|快递柜|外卖柜|货架|菜鸟|丰巢|兔喜|顺丰|中通|圆通|申通|韵达|极兔|驿小哥|快递超市"
    );
    private static final Pattern PICKUP_HYPHEN_PATTERN = Pattern.compile(
        "(?<![0-9-])(\\d{1,4}-\\d{1,4}(?:-\\d{2,5})?)(?![0-9-])"
    );
    private static final Pattern PICKUP_STATION_PATTERN = Pattern.compile(
        "(?:已到达|到达|已到|已暂存|暂存|存放在|已存|送达|放至|至|到)([^，。,.\\s\\n]{2,26}(?:驿站|快递柜|外卖柜|丰巢|菜鸟|兔喜|快递超市|超市|货架|门店|代收点|快递|南门|东门|西门|北门|楼下|便利店|店))"
    );
    private static final Pattern FOOD_BRAND_PATTERN = Pattern.compile(
        "(瑞幸|霸王茶姬|星巴克|肯德基|KFC|麦当劳|喜茶|奈雪|茶百道|古茗|沪上阿姨|库迪|蜜雪冰城|汉堡王|必胜客|塔斯汀|一点点|书亦烧仙草|CoCo|茶颜悦色|Manner|M Stand|皮爷|挪瓦|华莱士|德克士|饿了么|美团外卖|外卖柜)",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern FOOD_CODE_PATTERN = Pattern.compile(
        "(?:取餐码|取茶码|取茶号|取杯码|取杯号|出品号|排号|取单号|取餐号|取饮码|凭码取餐|餐号)[:：\\s为是「【“”\"『#]*([A-Za-z]{1,2}-?\\d{1,6}|\\d{2,6})"
    );
    private static final Pattern FOOD_EXPLICIT_HINT_PATTERN = Pattern.compile(
        "取餐码|取茶码|取茶号|取杯码|取杯号|出品号|取单号|取餐号|取饮码|凭码取餐"
    );
    private static final Pattern FOOD_DONE_NOISE_PATTERN = Pattern.compile(
        "已取餐|已取茶|已核销|订单已完成|已送达评价"
    );

    private static final String[] DEFAULT_KEYWORDS = new String[]{
        "取件码", "快递", "驿站", "丰巢", "菜鸟", "消费", "支出", "扣款",
        "账单", "还款", "外卖", "航班", "列车", "高铁", "预约", "到期", "缴费",
        "取餐码", "取茶码", "取单号", "瑞幸", "霸王茶姬", "星巴克", "肯德基", "饿了么",
        "滴滴", "12306", "航旅", "登机口", "检票口", "运单号", "派送中", "顺丰"
    };

    private static final ExecutorService FORWARD_EXEC = Executors.newSingleThreadExecutor();

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static void saveConfig(Context ctx, String baseUrl, String token, boolean enabled) {
        SharedPreferences sp = prefs(ctx);
        saveConfig(
            ctx,
            baseUrl,
            token,
            enabled,
            sp.getBoolean(KEY_PROACTIVE_SMS, true),
            sp.getBoolean(KEY_PROACTIVE_CAL, true),
            sp.getBoolean(KEY_FILTER_OTP, true),
            null
        );
    }

    public static void saveConfig(
        Context ctx,
        String baseUrl,
        String token,
        boolean enabled,
        boolean proactiveSms,
        boolean proactiveCalendar,
        boolean filterOtp,
        JSONArray keywords
    ) {
        SharedPreferences.Editor ed = prefs(ctx).edit()
            .putString(KEY_BASE_URL, baseUrl != null ? baseUrl.trim().replaceAll("/+$", "") : "")
            .putString(KEY_TOKEN, token != null ? token.trim() : "")
            .putBoolean(KEY_ENABLED, enabled)
            .putBoolean(KEY_PROACTIVE_SMS, proactiveSms)
            .putBoolean(KEY_PROACTIVE_CAL, proactiveCalendar)
            .putBoolean(KEY_FILTER_OTP, filterOtp);
        if (keywords != null) {
            ed.putString(KEY_KEYWORDS, keywords.toString());
        }
        ed.apply();
        if (enabled && baseUrl != null && !baseUrl.trim().isEmpty()) {
            scheduleRepeating(ctx);
        } else {
            cancelRepeating(ctx);
        }
    }

    public static boolean isOtpMessage(String text) {
        return text != null && OTP_PATTERN.matcher(text).find();
    }

    public static boolean isFilterOtpEnabled(Context ctx) {
        return prefs(ctx).getBoolean(KEY_FILTER_OTP, true);
    }

    public static boolean isEnabled(Context ctx) {
        return prefs(ctx).getBoolean(KEY_ENABLED, false);
    }

    public static String getHubBaseUrl(Context ctx) {
        return prefs(ctx).getString(KEY_BASE_URL, "");
    }

    public static String getHubToken(Context ctx) {
        return prefs(ctx).getString(KEY_TOKEN, "");
    }

    public static void scheduleRepeating(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent intent = new Intent(ctx, CcaHubPoller.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getBroadcast(ctx, REQ_CODE, intent, flags);
        long firstTrigger = SystemClock.elapsedRealtime() + 60_000L;
        am.setInexactRepeating(
            AlarmManager.ELAPSED_REALTIME_WAKEUP,
            firstTrigger,
            AlarmManager.INTERVAL_FIFTEEN_MINUTES,
            pi
        );
    }

    public static void cancelRepeating(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent intent = new Intent(ctx, CcaHubPoller.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getBroadcast(ctx, REQ_CODE, intent, flags);
        am.cancel(pi);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try {
                pollBlocking(context.getApplicationContext());
            } finally {
                pr.finish();
            }
        }).start();
    }

    public static void maybeForwardCapturedEvent(Context ctx, JSONObject event) {
        maybeForwardCapturedEvent(ctx, event, null);
    }

    public static void maybeForwardCapturedEvent(Context ctx, JSONObject event, Runnable onDone) {
        if (event == null) {
            if (onDone != null) onDone.run();
            return;
        }
        final Context appCtx = ctx.getApplicationContext();
        FORWARD_EXEC.execute(() -> {
            try {
                forwardCapturedEventBlocking(appCtx, event);
            } finally {
                if (onDone != null) onDone.run();
            }
        });
    }

    public static boolean matchesPickupOrFoodCode(String title, String body) {
        String combined = ((title != null ? title : "") + " " + (body != null ? body : "")).trim();
        if (combined.isEmpty()) return false;
        if (OTP_PATTERN.matcher(combined).find()) return false;
        if (!FOOD_DONE_NOISE_PATTERN.matcher(combined).find()) {
            Matcher fBrandM = FOOD_BRAND_PATTERN.matcher(combined);
            Matcher fCodeM = FOOD_CODE_PATTERN.matcher(combined);
            if (fCodeM.find() && (fBrandM.find() || FOOD_EXPLICIT_HINT_PATTERN.matcher(combined).find())) {
                return true;
            }
        }
        if (!PICKUP_NOISE_PATTERN.matcher(combined).find()) {
            return !extractPickupCode(combined).isEmpty();
        }
        return false;
    }

    private static final Pattern PAYMENT_NOISE_PATTERN = Pattern.compile(
        "立减金|满减券|领红包|领取红包|优惠券|体验金|额度提升|最高可借|借款|贷款|分期优惠|邀请好友|退订|广告|中奖|最后还款日|到期还款日|账单已出"
    );
    private static final Pattern PAYMENT_TX_PATTERN = Pattern.compile(
        "付款金额|支付金额|消费金额|交易金额|收款金额|支付成功|已付款|消费支出|支出|扣款|入账|到账|收款|转入|退款"
    );
    private static final Pattern PAYMENT_AMOUNT_PATTERN = Pattern.compile(
        "(?:[¥￥]|人民币|RMB|CNY|\\d+\\.\\d{2})\\s*\\d*|\\d+(?:\\.\\d{1,2})?\\s*元"
    );

    /**
     * Strict whitelist for local-only payment notification capture (never sent to any LLM).
     * For WeChat (com.tencent.mm), only system pay/receipt notifications pass — NEVER chat messages.
     */
    public static boolean matchesPaymentNotification(String pkg, String title, String body) {
        if (body == null || body.trim().isEmpty()) return false;
        String safeTitle = title != null ? title.trim() : "";
        String safeBody = body.trim();
        String combined = (safeTitle + " " + safeBody).trim();
        if (OTP_PATTERN.matcher(combined).find()) return false;
        if (PAYMENT_NOISE_PATTERN.matcher(combined).find()) return false;
        if (!PAYMENT_AMOUNT_PATTERN.matcher(combined).find()) return false;
        if (!PAYMENT_TX_PATTERN.matcher(combined).find()) return false;

        if (pkg == null) pkg = "";
        if ("com.tencent.mm".equals(pkg)) {
            return safeTitle.contains("微信支付")
                || safeTitle.contains("微信收款")
                || safeTitle.contains("服务通知")
                || safeBody.contains("微信支付")
                || safeBody.contains("收款到账")
                || safeBody.contains("付款金额");
        }
        if ("com.eg.android.AlipayGphone".equals(pkg) || "com.unionpay".equals(pkg)) {
            return true;
        }
        String lowerPkg = pkg.toLowerCase();
        boolean isBankPkg = lowerPkg.contains("bank") || lowerPkg.contains("cmb") || lowerPkg.contains("icbc")
            || lowerPkg.contains("ccb") || lowerPkg.contains("abchina") || lowerPkg.contains("chinamworld")
            || lowerPkg.contains("spdb") || lowerPkg.contains("cib") || lowerPkg.contains("cebbank")
            || lowerPkg.contains("cmbc") || lowerPkg.contains("pingan") || lowerPkg.contains("psbc")
            || lowerPkg.contains("unionpay") || lowerPkg.contains("ecitic");
        if (isBankPkg) return true;

        return combined.contains("尾号") && (combined.contains("银行") || combined.contains("信用卡") || combined.contains("储蓄卡"));
    }

    private static void forwardCapturedEventBlocking(Context ctx, JSONObject event) {
        SharedPreferences sp = prefs(ctx);
        String title = event.optString("title", "");
        String body = event.optString("body", "");
        String combined = (title + " " + body).trim();
        if (combined.isEmpty()) return;

        boolean filterOtp = sp.getBoolean(KEY_FILTER_OTP, true);
        if (filterOtp && OTP_PATTERN.matcher(combined).find()) return;

        String eventId = event.optString("id", "").trim();
        String source = event.optString("source", "");
        boolean isSms = "sms".equals(source);
        boolean isNotif = "notification".equals(source);
        if (!isSms && !isNotif) return;

        boolean isWeChat = CcaMessageReader.isWeChatEvent(event);
        String pkg = event.optString("packageName", "");

        // Local instant food/drink big-code lock-screen display (works offline & for WeChat)
        boolean bigCodeShown = false;
        if (!eventId.isEmpty() && !FOOD_DONE_NOISE_PATTERN.matcher(combined).find()) {
            Matcher fBrandM = FOOD_BRAND_PATTERN.matcher(combined);
            Matcher fCodeM = FOOD_CODE_PATTERN.matcher(combined);
            boolean hasExplicitFoodCode = FOOD_EXPLICIT_HINT_PATTERN.matcher(combined).find();
            if (fCodeM.find() && (fBrandM.find() || hasExplicitFoodCode)) {
                LinkedHashSet<String> localPickups = loadSet(sp, KEY_LOCAL_PICKUP);
                String code = fCodeM.group(1).toUpperCase();
                String foodKey = "food:" + code;
                if (!localPickups.contains(foodKey) && !localPickups.contains(eventId)) {
                    fBrandM.reset();
                    String brand = fBrandM.find() ? fBrandM.group(1) : event.optString("app", "餐饮取餐");
                    String[] link = resolvePickupDeepLink(combined, pkg);
                    int notifId = 3_000_000 + (Math.abs((brand + code).hashCode()) % 500_000);
                    CcaNotificationReceiver.showBigCodeNotification(
                        ctx, notifId, brand, code, body.length() > 80 ? body.substring(0, 80) : body, link[0], link[1], "取餐码"
                    );
                    localPickups.add(foodKey);
                    localPickups.add(eventId);
                    saveSet(sp, KEY_LOCAL_PICKUP, localPickups);
                    bigCodeShown = true;
                }
            }
        }

        // Local instant big-code lock-screen display for locker/parcel notifications (WeChat or 3rd-party apps)
        if (!bigCodeShown && isNotif && !eventId.isEmpty() && !PICKUP_NOISE_PATTERN.matcher(combined).find()) {
            String code = extractPickupCode(combined);
            if (!code.isEmpty()) {
                LinkedHashSet<String> localPickups = loadSet(sp, KEY_LOCAL_PICKUP);
                String codeKey = "parcel:" + code.toUpperCase();
                if (!localPickups.contains(eventId) && !localPickups.contains(codeKey)) {
                    boolean isLocker = combined.contains("外卖柜") || combined.contains("闪购");
                    String kindLabel = isLocker ? "外卖柜" : "取件码";
                    Matcher stM = PICKUP_STATION_PATTERN.matcher(combined);
                    String station = stM.find() ? stM.group(1) : (body.length() > 80 ? body.substring(0, 80) : body);
                    String brand = event.optString("app", isLocker ? "外卖柜" : "快递取件");
                    String[] link = resolvePickupDeepLink(combined, pkg);
                    int notifId = 3_000_000 + (Math.abs((kindLabel + code).hashCode()) % 500_000);
                    CcaNotificationReceiver.showBigCodeNotification(
                        ctx, notifId, brand, code, station, link[0], link[1], kindLabel
                    );
                    localPickups.add(eventId);
                    localPickups.add(codeKey);
                    saveSet(sp, KEY_LOCAL_PICKUP, localPickups);
                }
            }
        }

        // Hard privacy gate: WeChat messages are ONLY processed locally for big-code display.
        if (isWeChat) return;

        // Pure on-device instant pickup notification for SMS parcels (zero Hub / cloud dependency)
        if (isSms && !bigCodeShown && !eventId.isEmpty() && !PICKUP_NOISE_PATTERN.matcher(combined).find()) {
            String code = extractPickupCode(combined);
            if (!code.isEmpty()) {
                LinkedHashSet<String> localPickups = loadSet(sp, KEY_LOCAL_PICKUP);
                String codeKey = "parcel:" + code.toUpperCase();
                if (!localPickups.contains(eventId) && !localPickups.contains(codeKey)) {
                    Matcher stM = PICKUP_STATION_PATTERN.matcher(combined);
                    String station = stM.find() ? stM.group(1) : "";
                    String msg = (station.isEmpty() ? "" : station + "，") + "别忘了顺路去拿～";
                    int notifId = 2_000_000 + (Math.abs(codeKey.hashCode()) % 800_000);
                    CcaNotificationReceiver.showBigCodeNotification(
                        ctx, notifId, "快递取件", code, msg, "cainiao://", "打开菜鸟", "取件码"
                    );
                    localPickups.add(eventId);
                    localPickups.add(codeKey);
                    saveSet(sp, KEY_LOCAL_PICKUP, localPickups);
                }
            }
        }
    }

    private static String[] resolvePickupDeepLink(String combined, String pkg) {
        if (combined.contains("饿了么") || "me.ele".equals(pkg)) {
            return new String[]{"eleme://", "打开饿了么"};
        }
        if (combined.contains("美团") || "com.sankuai.meituan".equals(pkg) || "com.sankuai.meituan.takeoutnew".equals(pkg)) {
            return new String[]{"imeituan://www.meituan.com/home", "打开美团"};
        }
        if ("com.eg.android.AlipayGphone".equals(pkg)) {
            return new String[]{"alipays://", "打开支付宝"};
        }
        if (CcaMessageReader.isWeChatPackage(pkg)) {
            return new String[]{"weixin://", "打开微信"};
        }
        return new String[]{"", ""};
    }

    private static String extractPickupCode(String combined) {
        if (combined == null || combined.trim().isEmpty()) return "";
        Matcher explicit = PICKUP_CODE_PATTERN.matcher(combined);
        if (explicit.find()) return explicit.group(1);
        Matcher ping = PICKUP_PING_PATTERN.matcher(combined);
        if (ping.find()) return ping.group(1);
        if (PICKUP_HINT_PATTERN.matcher(combined).find()) {
            Matcher fb = PICKUP_HYPHEN_PATTERN.matcher(combined);
            if (fb.find()) {
                String candidate = fb.group(1);
                if (!candidate.startsWith("20")) return candidate;
            }
        }
        return "";
    }

    public static int pollBlocking(Context ctx) {
        SharedPreferences sp = prefs(ctx);
        boolean proactiveCal = sp.getBoolean(KEY_PROACTIVE_CAL, true);
        if (proactiveCal) {
            List<JSONObject> upcomingCal = queryCalendarEvents(ctx, 7);
            checkLocalCalendarFallback(ctx, sp, upcomingCal);
        }
        return 0;
    }

    private static int pullInboxBlocking(Context ctx, SharedPreferences sp, String baseUrl, String token) {
        HttpURLConnection conn = null;
        int delivered = 0;
        try {
            URL url = new URL(baseUrl + "/api/inbox");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10_000);
            conn.setReadTimeout(20_000);
            conn.setRequestProperty("Authorization", "Bearer " + token);

            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return 0;

            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }

            JSONObject root = new JSONObject(sb.toString());
            JSONArray items = root.optJSONArray("items");
            if (items == null || items.length() == 0) return 0;

            LinkedHashSet<String> seen = loadSet(sp, KEY_SEEN);
            long now = System.currentTimeMillis();

            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "").trim();
                if (id.isEmpty() || seen.contains(id)) continue;

                String title = item.optString("title", "Zest 提醒");
                String body = item.optString("body", "");
                boolean urgent = item.optBoolean("urgent", false);
                String category = item.optString("category", "");
                String deepLinkUrl = item.optString("deepLinkUrl", "");
                String deepLinkLabel = item.optString("deepLinkLabel", "");
                long deliverAt = parseDeliverAt(item.opt("deliverAt"), now);
                int delaySeconds = (int) Math.max(0L, (deliverAt - now) / 1000L);
                int notifId = 1_000_000 + (Math.abs(id.hashCode()) % 900_000);

                boolean handledAsBigCode = false;
                if ("food".equals(category)) {
                    String combinedItem = title + " " + body;
                    Matcher fCodeM = FOOD_CODE_PATTERN.matcher(combinedItem);
                    if (fCodeM.find()) {
                        String pickupCode = fCodeM.group(1).toUpperCase();
                        String foodKey = "food:" + pickupCode;
                        LinkedHashSet<String> localPickups = loadSet(sp, KEY_LOCAL_PICKUP);
                        if (!localPickups.contains(foodKey)) {
                            Matcher fBrandM = FOOD_BRAND_PATTERN.matcher(combinedItem);
                            String brand = fBrandM.find() ? fBrandM.group(1) : title;
                            int bigNotifId = 3_000_000 + (Math.abs((brand + pickupCode).hashCode()) % 500_000);
                            CcaNotificationReceiver.showBigCodeNotification(
                                ctx, bigNotifId, brand, pickupCode, body, deepLinkUrl, deepLinkLabel, "取餐码"
                            );
                            localPickups.add(foodKey);
                            saveSet(sp, KEY_LOCAL_PICKUP, localPickups);
                        }
                        handledAsBigCode = true;
                    }
                }
                if (!handledAsBigCode) {
                    CcaNotificationReceiver.schedule(
                        ctx, notifId, title, body, delaySeconds, urgent, deepLinkUrl, deepLinkLabel,
                        "", "reminder", category, false, id
                    );
                }

                JSONObject feedItem = new JSONObject();
                feedItem.put("id", id);
                feedItem.put("title", title);
                feedItem.put("body", body);
                feedItem.put("deliverAt", deliverAt);
                feedItem.put("receivedAt", now);
                if (!category.isEmpty()) feedItem.put("category", category);
                if (!deepLinkUrl.isEmpty()) feedItem.put("deepLinkUrl", deepLinkUrl);
                if (!deepLinkLabel.isEmpty()) feedItem.put("deepLinkLabel", deepLinkLabel);

                CcaEventStore.addHubFeed(ctx, feedItem);
                CcaBridgePlugin.emitHubInbox(feedItem);
                ackItem(baseUrl, token, id);
                seen.add(id);
                delivered++;
            }

            if (delivered > 0) {
                saveSet(sp, KEY_SEEN, seen);
            }
        } catch (Exception ignored) {
            return delivered;
        } finally {
            if (conn != null) conn.disconnect();
        }
        return delivered;
    }

    private static void syncRecentSmsBlocking(
        Context ctx,
        SharedPreferences sp,
        String baseUrl,
        String token,
        boolean filterOtp
    ) {
        LinkedHashSet<String> sent = loadSet(sp, KEY_SENT_EVENTS);
        JSONArray batch = new JSONArray();
        List<String> keysToMark = new ArrayList<>();
        long cutoff = System.currentTimeMillis() - 48L * 3600_000L;

        List<JSONObject> messages = CcaMessageReader.readRecentMessages(ctx, cutoff, 60, filterOtp);
        for (JSONObject item : messages) {
            if (item == null) continue;
            if (CcaMessageReader.isWeChatEvent(item)) continue;
            String rawId = item.optString("id", "").trim();
            String body = item.optString("body", "").trim();
            long ts = item.optLong("timestamp", System.currentTimeMillis());
            if (body.isEmpty()) continue;
            String sig = CcaMessageReader.contentSignature(body, ts);
            if ((!rawId.isEmpty() && sent.contains(rawId)) || (!sig.isEmpty() && sent.contains(sig))) {
                continue;
            }
            batch.put(item);
            if (!rawId.isEmpty()) keysToMark.add(rawId);
            if (!sig.isEmpty()) keysToMark.add(sig);
        }

        if (batch.length() == 0) return;
        try {
            JSONObject payload = new JSONObject();
            payload.put("events", batch);
            payload.put("backfill", true);
            int code = postJson(baseUrl + "/api/events/batch", token, payload.toString());
            if (code >= 200 && code < 300) {
                sent.addAll(keysToMark);
                saveSet(sp, KEY_SENT_EVENTS, sent);
            }
        } catch (Exception ignored) {}
    }

    private static List<JSONObject> queryCalendarEvents(Context ctx, int daysAhead) {
        List<JSONObject> list = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CALENDAR) != PackageManager.PERMISSION_GRANTED) {
            return list;
        }
        long now = System.currentTimeMillis();
        long end = now + daysAhead * 24L * 3600_000L;
        Cursor cursor = null;
        try {
            Uri.Builder builder = CalendarContract.Instances.CONTENT_URI.buildUpon();
            builder.appendPath(String.valueOf(now));
            builder.appendPath(String.valueOf(end));
            cursor = ctx.getContentResolver().query(
                builder.build(),
                new String[]{
                    CalendarContract.Instances.EVENT_ID,
                    CalendarContract.Instances.TITLE,
                    CalendarContract.Instances.EVENT_LOCATION,
                    CalendarContract.Instances.DESCRIPTION,
                    CalendarContract.Instances.BEGIN,
                    CalendarContract.Instances.END,
                    CalendarContract.Instances.ALL_DAY
                },
                null,
                null,
                CalendarContract.Instances.BEGIN + " ASC"
            );
            if (cursor != null) {
                int count = 0;
                while (cursor.moveToNext() && count < 40) {
                    JSONObject item = new JSONObject();
                    item.put("id", "cal-" + cursor.getLong(0) + "-" + cursor.getLong(4));
                    item.put("title", cursor.getString(1) != null ? cursor.getString(1) : "(无标题)");
                    item.put("location", cursor.getString(2) != null ? cursor.getString(2) : "");
                    item.put("description", cursor.getString(3) != null ? cursor.getString(3) : "");
                    item.put("startMs", cursor.getLong(4));
                    item.put("endMs", cursor.getLong(5));
                    item.put("allDay", cursor.getInt(6) == 1);
                    list.add(item);
                    count++;
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) cursor.close();
        }
        return list;
    }

    private static void syncCalendarBlocking(String baseUrl, String token, List<JSONObject> events) {
        try {
            JSONArray arr = new JSONArray();
            for (JSONObject ev : events) arr.put(ev);
            JSONObject payload = new JSONObject();
            payload.put("events", arr);
            postJson(baseUrl + "/api/context/calendar", token, payload.toString());
        } catch (Exception ignored) {}
    }

    private static void checkLocalCalendarFallback(Context ctx, SharedPreferences sp, List<JSONObject> events) {
        if (events.isEmpty()) return;
        LinkedHashSet<String> reminded = loadSet(sp, KEY_LOCAL_CAL);
        long now = System.currentTimeMillis();
        boolean dirty = false;
        for (JSONObject ev : events) {
            if (ev.optBoolean("allDay", false)) continue;
            String id = ev.optString("id", "");
            if (id.isEmpty() || reminded.contains(id)) continue;
            long startMs = ev.optLong("startMs", 0L);
            long diffMin = (startMs - now) / 60_000L;
            if (diffMin >= 1 && diffMin <= 40) {
                String title = ev.optString("title", "日程");
                String loc = ev.optString("location", "").trim();
                String locPart = loc.isEmpty() ? "" : "（" + loc + "）";
                String body = "还有 " + diffMin + " 分钟就要「" + title + "」啦" + locPart + "，提前准备一下～";
                int notifId = 3_000_000 + (Math.abs(id.hashCode()) % 800_000);
                CcaNotificationReceiver.showNotification(
                    ctx, notifId, "快开始了：" + title, body, diffMin <= 15, "", "",
                    id, "reminder", "schedule", true, "cal-" + id
                );
                reminded.add(id);
                dirty = true;
            }
        }
        if (dirty) {
            saveSet(sp, KEY_LOCAL_CAL, reminded);
        }
    }

    private static int postJson(String urlStr, String token, String body) throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(10_000);
            conn.setReadTimeout(20_000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("Authorization", "Bearer " + token);
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }
            return conn.getResponseCode();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void ackItem(String baseUrl, String token, String id) {
        HttpURLConnection conn = null;
        try {
            String encoded = URLEncoder.encode(id, "UTF-8");
            URL url = new URL(baseUrl + "/api/inbox/" + encoded + "/ack");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(8_000);
            conn.setReadTimeout(8_000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.getResponseCode();
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static long parseDeliverAt(Object raw, long fallback) {
        if (raw == null || raw == JSONObject.NULL) return fallback;
        if (raw instanceof Number) return ((Number) raw).longValue();
        String s = String.valueOf(raw).trim();
        if (s.isEmpty()) return fallback;
        try {
            return Long.parseLong(s);
        } catch (Exception ignored) {}
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                return OffsetDateTime.parse(s).toInstant().toEpochMilli();
            } catch (Exception ignored) {}
            try {
                return Instant.parse(s).toEpochMilli();
            } catch (Exception ignored) {}
        }
        return fallback;
    }

    private static List<String> loadKeywords(SharedPreferences sp) {
        List<String> out = new ArrayList<>();
        String raw = sp.getString(KEY_KEYWORDS, "");
        if (!raw.isEmpty()) {
            try {
                JSONArray arr = new JSONArray(raw);
                for (int i = 0; i < arr.length(); i++) {
                    String s = arr.optString(i, "").trim();
                    if (!s.isEmpty()) out.add(s);
                }
            } catch (Exception ignored) {}
        }
        if (out.isEmpty()) {
            for (String kw : DEFAULT_KEYWORDS) out.add(kw);
        }
        return out;
    }

    private static boolean matchesKeywords(String text, List<String> keywords) {
        String lower = text.toLowerCase();
        for (String kw : keywords) {
            if (lower.contains(kw.toLowerCase())) return true;
        }
        return false;
    }

    private static LinkedHashSet<String> loadSet(SharedPreferences sp, String key) {
        LinkedHashSet<String> set = new LinkedHashSet<>();
        try {
            JSONArray arr = new JSONArray(sp.getString(key, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                String v = arr.optString(i, "");
                if (!v.isEmpty()) set.add(v);
            }
        } catch (Exception ignored) {}
        return set;
    }

    private static void saveSet(SharedPreferences sp, String key, LinkedHashSet<String> set) {
        JSONArray arr = new JSONArray();
        int skip = Math.max(0, set.size() - MAX_SEEN);
        int idx = 0;
        for (String id : set) {
            if (idx++ >= skip) arr.put(id);
        }
        sp.edit().putString(key, arr.toString()).apply();
    }
}
