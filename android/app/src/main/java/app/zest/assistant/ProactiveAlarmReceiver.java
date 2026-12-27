package app.zest.assistant;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Calendar;
import java.util.zip.GZIPInputStream;

/**
 * Fully native on-device proactive notification scheduler for XiaoCuiCheng.
 * Works with ZERO PC / Hub / OpenClaw using AlarmManager.setExactAndAllowWhileIdle().
 * Scenes:
 * - morning_weather: QWeather (if API key configured) or free Open-Meteo (no key needed)
 * - rain_alert: Periodic daytime rain check (45 min) with 3-hour dedup
 * - bedtime: Gentle evening wind-down notice
 * - parcel_followup: Evening summary of uncollected parcels/pickups
 * - hydration: Periodic daytime drink-water & eye-rest reminder
 * - custom_reminder: One-shot or repeating user reminders synced from the app
 */
public class ProactiveAlarmReceiver extends BroadcastReceiver {
    private static final String PREFS = "xcc_proactive";
    private static final String KEY_CONFIG = "config_json";
    private static final String KEY_PARCELS = "parcels_json";
    private static final String KEY_REMINDERS = "reminders_json";
    private static final String KEY_QWEATHER_KEY = "qweather_key";
    private static final String KEY_QWEATHER_HOST = "qweather_host";
    private static final String KEY_LAST_LAT = "last_lat";
    private static final String KEY_LAST_LNG = "last_lng";
    private static final String KEY_LAST_RAIN_ALERT_AT = "last_rain_alert_at";

    public static final String ACTION_TRIGGER = "app.zest.PROACTIVE_TRIGGER";
    public static final String EXTRA_SCENE = "scene";
    public static final String EXTRA_REMINDER_ID = "reminder_id";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";
    public static final String EXTRA_URGENT = "urgent";

    private static final int REQ_MORNING = 8101;
    private static final int REQ_BEDTIME = 8102;
    private static final int REQ_PARCEL = 8103;
    private static final int REQ_RAIN = 8104;
    private static final int REQ_HYDRATION = 8105;

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static void saveConfig(Context ctx, JSONObject config, String qweatherKey, String qweatherHost, double lat, double lng) {
        SharedPreferences.Editor ed = prefs(ctx).edit();
        if (config != null) ed.putString(KEY_CONFIG, config.toString());
        if (qweatherKey != null) ed.putString(KEY_QWEATHER_KEY, qweatherKey.trim());
        if (qweatherHost != null) ed.putString(KEY_QWEATHER_HOST, qweatherHost.trim());
        if (Double.isFinite(lat) && Double.isFinite(lng) && (lat != 0.0 || lng != 0.0)) {
            ed.putString(KEY_LAST_LAT, String.valueOf(lat));
            ed.putString(KEY_LAST_LNG, String.valueOf(lng));
        }
        ed.apply();
        rescheduleAll(ctx);
    }

    public static void saveParcels(Context ctx, JSONArray parcels) {
        prefs(ctx).edit().putString(KEY_PARCELS, parcels != null ? parcels.toString() : "[]").apply();
    }

    public static void saveReminders(Context ctx, JSONArray reminders) {
        prefs(ctx).edit().putString(KEY_REMINDERS, reminders != null ? reminders.toString() : "[]").apply();
        rescheduleCustomReminders(ctx);
    }

    public static void rescheduleAll(Context ctx) {
        SharedPreferences sp = prefs(ctx);
        JSONObject cfg = loadJsonObj(sp.getString(KEY_CONFIG, "{}"));
        boolean enabled = cfg.optBoolean("enabled", true);

        cancelAlarm(ctx, REQ_MORNING, "morning_weather");
        cancelAlarm(ctx, REQ_BEDTIME, "bedtime");
        cancelAlarm(ctx, REQ_PARCEL, "parcel_followup");
        cancelAlarm(ctx, REQ_RAIN, "rain_alert");
        cancelAlarm(ctx, REQ_HYDRATION, "hydration");

        if (enabled) {
            if (cfg.optBoolean("morningWeatherEnabled", true)) {
                scheduleDaily(ctx, REQ_MORNING, "morning_weather", cfg.optString("morningWeatherTime", "07:50"));
            }
            if (cfg.optBoolean("bedtimeEnabled", true)) {
                scheduleDaily(ctx, REQ_BEDTIME, "bedtime", cfg.optString("bedtimeTime", "22:45"));
            }
            if (cfg.optBoolean("parcelFollowupEnabled", true)) {
                scheduleDaily(ctx, REQ_PARCEL, "parcel_followup", cfg.optString("parcelFollowupTime", "18:15"));
            }
            if (cfg.optBoolean("rainAlertEnabled", true)) {
                scheduleAfterMs(ctx, REQ_RAIN, "rain_alert", 45L * 60_000L);
            }
            if (cfg.optBoolean("hydrationEnabled", false)) {
                int mins = Math.max(30, Math.min(240, cfg.optInt("hydrationIntervalMinutes", 120)));
                scheduleAfterMs(ctx, REQ_HYDRATION, "hydration", mins * 60_000L);
            }
        }
        rescheduleCustomReminders(ctx);
    }

    private static void rescheduleCustomReminders(Context ctx) {
        SharedPreferences sp = prefs(ctx);
        JSONArray arr = loadJsonArr(sp.getString(KEY_REMINDERS, "[]"));
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        long now = System.currentTimeMillis();
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

        for (int i = 0; i < arr.length(); i++) {
            JSONObject r = arr.optJSONObject(i);
            if (r == null) continue;
            String id = r.optString("id", "");
            if (id.isEmpty()) continue;
            int reqCode = 9000 + (Math.abs(id.hashCode()) % 50_000);
            Intent intent = new Intent(ctx, ProactiveAlarmReceiver.class);
            intent.setAction(ACTION_TRIGGER);
            intent.putExtra(EXTRA_SCENE, "custom_reminder");
            intent.putExtra(EXTRA_REMINDER_ID, id);
            intent.putExtra(EXTRA_TITLE, r.optString("title", "Zest 提醒"));
            intent.putExtra(EXTRA_BODY, r.optString("note", ""));
            intent.putExtra(EXTRA_URGENT, r.optBoolean("urgent", false));
            PendingIntent pi = PendingIntent.getBroadcast(ctx, reqCode, intent, flags);

            String status = r.optString("status", "active");
            long dueAt = r.optLong("dueAt", 0L);
            if (!"active".equals(status) || dueAt <= now + 1000L) {
                am.cancel(pi);
                continue;
            }
            setExactSafe(am, dueAt, pi);
        }
    }

    private static void scheduleDaily(Context ctx, int reqCode, String scene, String hhmm) {
        int[] hm = parseHhMm(hhmm, 8, 0);
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, hm[0]);
        cal.set(Calendar.MINUTE, hm[1]);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        if (cal.getTimeInMillis() <= System.currentTimeMillis() + 5000L) {
            cal.add(Calendar.DAY_OF_MONTH, 1);
        }
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = buildSceneIntent(ctx, reqCode, scene);
        setExactSafe(am, cal.getTimeInMillis(), pi);
    }

    private static void scheduleAfterMs(Context ctx, int reqCode, String scene, long delayMs) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = buildSceneIntent(ctx, reqCode, scene);
        setExactSafe(am, System.currentTimeMillis() + Math.max(60_000L, delayMs), pi);
    }

    private static void cancelAlarm(Context ctx, int reqCode, String scene) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        am.cancel(buildSceneIntent(ctx, reqCode, scene));
    }

    private static PendingIntent buildSceneIntent(Context ctx, int reqCode, String scene) {
        Intent intent = new Intent(ctx, ProactiveAlarmReceiver.class);
        intent.setAction(ACTION_TRIGGER);
        intent.putExtra(EXTRA_SCENE, scene);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(ctx, reqCode, intent, flags);
    }

    private static void setExactSafe(AlarmManager am, long triggerAtMs, PendingIntent pi) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            } else {
                am.setExact(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            }
        } catch (Throwable ignored) {
            try { am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi); } catch (Throwable ignored2) {}
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        final String scene = intent.getStringExtra(EXTRA_SCENE);
        if (scene == null || scene.isEmpty()) return;
        final Context appCtx = context.getApplicationContext();

        if ("custom_reminder".equals(scene)) {
            String id = intent.getStringExtra(EXTRA_REMINDER_ID);
            String title = intent.getStringExtra(EXTRA_TITLE);
            String body = intent.getStringExtra(EXTRA_BODY);
            boolean urgent = intent.getBooleanExtra(EXTRA_URGENT, false);
            int notifId = 5_000_000 + (Math.abs((id != null ? id : String.valueOf(System.currentTimeMillis())).hashCode()) % 500_000);
            CcaNotificationReceiver.showNotification(
                appCtx, notifId,
                title != null && !title.isEmpty() ? title : "Zest 提醒",
                body != null && !body.isEmpty() ? body : "到了你记下的时间啦～",
                urgent, "", ""
            );
            return;
        }

        final PendingResult pr = goAsync();
        new Thread(() -> {
            try {
                handleSceneBlocking(appCtx, scene, false);
            } finally {
                // Re-arm next scheduled alarm
                rescheduleAll(appCtx);
                pr.finish();
            }
        }).start();
    }

    public static JSONObject triggerSceneNowBlocking(Context ctx, String scene) {
        return handleSceneBlocking(ctx.getApplicationContext(), scene, true);
    }

    private static JSONObject handleSceneBlocking(Context ctx, String scene, boolean manual) {
        JSONObject out = new JSONObject();
        try {
            SharedPreferences sp = prefs(ctx);
            JSONObject cfg = loadJsonObj(sp.getString(KEY_CONFIG, "{}"));
            if (!manual && !cfg.optBoolean("enabled", true)) {
                out.put("ok", true); out.put("triggered", false); out.put("message", "主动关怀已关闭");
                return out;
            }
            if (!manual && isQuietHours(cfg)) {
                out.put("ok", true); out.put("triggered", false); out.put("message", "免打扰时段内静音");
                return out;
            }

            if ("morning_weather".equals(scene)) {
                String city = cfg.optString("weatherCity", "").trim();
                WeatherSummary w = fetchWeather(sp, city);
                if (w == null) {
                    out.put("ok", false); out.put("triggered", false); out.put("message", "暂时没查到天气，请填写城市或开启定位");
                    return out;
                }
                String title = w.willRain
                    ? "出门记得带伞 · " + w.cityLabel
                    : "早安 · " + w.cityLabel + " " + w.tempRange;
                String body = w.summary;
                CcaNotificationReceiver.showNotification(ctx, 4_100_001, title, body, false, "", "");
                emitFeed(ctx, "weather", title, body);
                out.put("ok", true); out.put("triggered", true); out.put("message", title + "：" + body);
                return out;
            }

            if ("rain_alert".equals(scene)) {
                long lastAt = sp.getLong(KEY_LAST_RAIN_ALERT_AT, 0L);
                if (!manual && System.currentTimeMillis() - lastAt < 3L * 3600_000L) {
                    out.put("ok", true); out.put("triggered", false); out.put("message", "近期已提醒过降雨");
                    return out;
                }
                String city = cfg.optString("weatherCity", "").trim();
                WeatherSummary w = fetchWeather(sp, city);
                if (w == null) {
                    out.put("ok", false); out.put("triggered", false); out.put("message", "暂无法获取天气");
                    return out;
                }
                if (!w.rainSoon && !manual) {
                    out.put("ok", true); out.put("triggered", false); out.put("message", "未来 2 小时暂无明显降雨");
                    return out;
                }
                String title = w.rainSoon ? "马上要下雨啦 · " + w.cityLabel : "降雨测试 · " + w.cityLabel;
                String body = w.rainSoon ? w.rainDetail : ("当前暂无明显降雨。" + w.summary);
                CcaNotificationReceiver.showNotification(ctx, 4_100_002, title, body, w.rainSoon, "", "");
                if (w.rainSoon) sp.edit().putLong(KEY_LAST_RAIN_ALERT_AT, System.currentTimeMillis()).apply();
                emitFeed(ctx, "weather", title, body);
                out.put("ok", true); out.put("triggered", true); out.put("message", body);
                return out;
            }

            if ("bedtime".equals(scene)) {
                String title = "夜深了，早点休息呀";
                String body = "今天辛苦啦，放下手机喝口温水，准备睡个好觉～";
                CcaNotificationReceiver.showNotification(ctx, 4_100_003, title, body, false, "", "");
                emitFeed(ctx, "sleep", title, body);
                out.put("ok", true); out.put("triggered", true); out.put("message", "已发送早睡提醒");
                return out;
            }

            if ("parcel_followup".equals(scene)) {
                JSONArray parcels = loadJsonArr(sp.getString(KEY_PARCELS, "[]"));
                if (parcels.length() == 0 && !manual) {
                    out.put("ok", true); out.put("triggered", false); out.put("message", "今天没有待取快递");
                    return out;
                }
                String title = parcels.length() > 0
                    ? "晚间提醒：还有 " + parcels.length() + " 个快递没取"
                    : "晚间快递检查：暂无待取包裹";
                StringBuilder sb = new StringBuilder();
                if (parcels.length() > 0) {
                    int lim = Math.min(4, parcels.length());
                    for (int i = 0; i < lim; i++) {
                        JSONObject p = parcels.optJSONObject(i);
                        if (p == null) continue;
                        if (i > 0) sb.append("；");
                        String code = p.optString("pickupCode", "");
                        String label = p.optString("label", p.optString("carrierName", "包裹"));
                        sb.append(label);
                        if (!code.isEmpty()) sb.append("（").append(code).append("）");
                    }
                    sb.append("，顺路记得拿呀～");
                } else {
                    sb.append("今日包裹都已清零，轻松下班～");
                }
                CcaNotificationReceiver.showNotification(ctx, 4_100_004, title, sb.toString(), false, "", "");
                emitFeed(ctx, "parcel", title, sb.toString());
                out.put("ok", true); out.put("triggered", true); out.put("message", title);
                return out;
            }

            if ("hydration".equals(scene)) {
                if (!manual && !isInsideWindow(cfg.optString("hydrationStart", "09:30"), cfg.optString("hydrationEnd", "18:30"))) {
                    out.put("ok", true); out.put("triggered", false); out.put("message", "不在喝水提醒时段内");
                    return out;
                }
                String title = "喝口水，活动一下肩颈";
                String body = "坐了一会儿啦，起身远眺 20 秒、喝两口温水，Zest 陪你继续加油～";
                CcaNotificationReceiver.showNotification(ctx, 4_100_005, title, body, false, "", "");
                emitFeed(ctx, "health", title, body);
                out.put("ok", true); out.put("triggered", true); out.put("message", "已发送喝水提醒");
                return out;
            }

            out.put("ok", false); out.put("triggered", false); out.put("message", "未知场景：" + scene);
        } catch (Exception e) {
            try {
                out.put("ok", false); out.put("triggered", false); out.put("message", e.getMessage());
            } catch (Exception ignored) {}
        }
        return out;
    }

    private static void emitFeed(Context ctx, String category, String title, String body) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("id", "proactive-" + category + "-" + System.currentTimeMillis());
            ev.put("title", title);
            ev.put("body", body);
            ev.put("category", category);
            ev.put("deliverAt", System.currentTimeMillis());
            ev.put("receivedAt", System.currentTimeMillis());
            CcaEventStore.addHubFeed(ctx, ev);
            CcaBridgePlugin.emitHubInbox(ev);
        } catch (Exception ignored) {}
    }

    private static final class WeatherSummary {
        String cityLabel;
        String tempRange;
        String summary;
        boolean willRain;
        boolean rainSoon;
        String rainDetail;
    }

    private static WeatherSummary fetchWeather(SharedPreferences sp, String city) {
        double lat = parseDoubleSafe(sp.getString(KEY_LAST_LAT, ""));
        double lng = parseDoubleSafe(sp.getString(KEY_LAST_LNG, ""));
        String cityLabel = !city.isEmpty() ? city : "当地";

        // 1. Try Open-Meteo geocoding if city given and no cached coords
        if (!city.isEmpty() && (!Double.isFinite(lat) || !Double.isFinite(lng) || (lat == 0.0 && lng == 0.0))) {
            double[] geo = geocodeOpenMeteo(city);
            if (geo != null) {
                lat = geo[0]; lng = geo[1];
                sp.edit().putString(KEY_LAST_LAT, String.valueOf(lat)).putString(KEY_LAST_LNG, String.valueOf(lng)).apply();
            }
        }

        // 2. If QWeather key configured & coords available, try QWeather first
        String qwKey = sp.getString(KEY_QWEATHER_KEY, "").trim();
        String qwHost = sp.getString(KEY_QWEATHER_HOST, "").trim().replaceAll("/+$", "");
        if (!qwKey.isEmpty() && Double.isFinite(lat) && Double.isFinite(lng) && (lat != 0.0 || lng != 0.0)) {
            if (qwHost.isEmpty()) qwHost = "https://devapi.qweather.com";
            else if (!qwHost.startsWith("http://") && !qwHost.startsWith("https://")) qwHost = "https://" + qwHost;
            WeatherSummary qw = fetchQWeather(qwHost, qwKey, lat, lng, cityLabel);
            if (qw != null) return qw;
        }

        // 3. Fallback to free no-key Open-Meteo
        if (!Double.isFinite(lat) || !Double.isFinite(lng) || (lat == 0.0 && lng == 0.0)) {
            // If user didn't configure city or location yet, default to Beijing as gentle fallback? Better return null.
            return null;
        }
        return fetchOpenMeteo(lat, lng, cityLabel);
    }

    private static double[] geocodeOpenMeteo(String city) {
        try {
            String url = "https://geocoding-api.open-meteo.com/v1/search?name="
                + URLEncoder.encode(city, "UTF-8") + "&count=1&language=zh&format=json";
            String raw = httpGetText(url, 8000);
            JSONObject obj = new JSONObject(raw);
            JSONArray results = obj.optJSONArray("results");
            if (results == null || results.length() == 0) return null;
            JSONObject first = results.getJSONObject(0);
            return new double[]{first.getDouble("latitude"), first.getDouble("longitude")};
        } catch (Exception ignored) {
            return null;
        }
    }

    private static WeatherSummary fetchQWeather(String host, String apiKey, double lat, double lng, String cityLabel) {
        try {
            String loc = String.format(java.util.Locale.US, "%.4f,%.4f", lng, lat);
            String rawDaily = httpGetText(host + "/v7/weather/3d?location=" + loc + "&key=" + URLEncoder.encode(apiKey, "UTF-8"), 8000);
            JSONObject dObj = new JSONObject(rawDaily);
            if (!"200".equals(dObj.optString("code", ""))) return null;
            JSONArray daily = dObj.optJSONArray("daily");
            if (daily == null || daily.length() == 0) return null;
            JSONObject today = daily.getJSONObject(0);
            String textDay = today.optString("textDay", "晴");
            String tMin = today.optString("tempMin", "");
            String tMax = today.optString("tempMax", "");
            double precip = parseDoubleSafe(today.optString("precip", "0"));
            boolean willRain = textDay.contains("雨") || textDay.contains("雪") || (Double.isFinite(precip) && precip >= 0.5);

            boolean rainSoon = false;
            String rainDetail = "";
            try {
                String rawMin = httpGetText(host + "/v7/minutely/5m?location=" + loc + "&key=" + URLEncoder.encode(apiKey, "UTF-8"), 6000);
                JSONObject mObj = new JSONObject(rawMin);
                if ("200".equals(mObj.optString("code", ""))) {
                    String mSum = mObj.optString("summary", "");
                    if (mSum.contains("雨") || mSum.contains("雪")) {
                        rainSoon = true;
                        rainDetail = mSum + "，出门记得带伞～";
                    }
                }
            } catch (Exception ignored) {}

            WeatherSummary w = new WeatherSummary();
            w.cityLabel = cityLabel;
            w.tempRange = tMin + "~" + tMax + "°C";
            w.willRain = willRain || rainSoon;
            w.rainSoon = rainSoon;
            w.rainDetail = rainDetail;
            w.summary = "今天" + textDay + "，" + w.tempRange + (w.willRain ? "，有降水可能，包里备把伞更安心～" : "，天气不错，祝你一天顺心！");
            return w;
        } catch (Exception ignored) {
            return null;
        }
    }

    private static WeatherSummary fetchOpenMeteo(double lat, double lng, String cityLabel) {
        try {
            String url = String.format(
                java.util.Locale.US,
                "https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum&hourly=precipitation_probability,precipitation&forecast_days=1&timezone=auto",
                lat, lng
            );
            String raw = httpGetText(url, 10_000);
            JSONObject obj = new JSONObject(raw);
            JSONObject daily = obj.optJSONObject("daily");
            if (daily == null) return null;
            int tMax = (int) Math.round(daily.getJSONArray("temperature_2m_max").optDouble(0, 20));
            int tMin = (int) Math.round(daily.getJSONArray("temperature_2m_min").optDouble(0, 12));
            int pop = daily.getJSONArray("precipitation_probability_max").optInt(0, 0);
            double sum = daily.getJSONArray("precipitation_sum").optDouble(0, 0.0);

            boolean rainSoon = false;
            String rainDetail = "";
            JSONObject hourly = obj.optJSONObject("hourly");
            if (hourly != null) {
                int curHour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
                JSONArray hPop = hourly.optJSONArray("precipitation_probability");
                JSONArray hPre = hourly.optJSONArray("precipitation");
                if (hPop != null && hPre != null) {
                    int end = Math.min(hPop.length(), curHour + 3);
                    for (int h = curHour; h < end; h++) {
                        int hp = hPop.optInt(h, 0);
                        double hr = hPre.optDouble(h, 0.0);
                        if (hp >= 55 || hr >= 0.3) {
                            rainSoon = true;
                            rainDetail = "未来 2 小时降水概率约 " + hp + "%，记得带伞或避开户外～";
                            break;
                        }
                    }
                }
            }

            WeatherSummary w = new WeatherSummary();
            w.cityLabel = cityLabel;
            w.tempRange = tMin + "~" + tMax + "°C";
            w.willRain = pop >= 45 || sum >= 0.5 || rainSoon;
            w.rainSoon = rainSoon;
            w.rainDetail = rainDetail;
            w.summary = "今日气温 " + w.tempRange + "，降水概率 " + pop + "%"
                + (w.willRain ? "，建议出门带把伞～" : "，总体清爽适合出行！");
            return w;
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String httpGetText(String urlStr, int timeoutMs) throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestProperty("Accept-Encoding", "gzip");
            String enc = String.valueOf(conn.getContentEncoding());
            java.io.InputStream is = conn.getInputStream();
            if ("gzip".equalsIgnoreCase(enc)) is = new GZIPInputStream(is);
            try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
                return sb.toString();
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static boolean isQuietHours(JSONObject cfg) {
        if (!cfg.optBoolean("quietHoursEnabled", true)) return false;
        return isInsideWindow(cfg.optString("quietStart", "23:00"), cfg.optString("quietEnd", "07:30"));
    }

    private static boolean isInsideWindow(String startStr, String endStr) {
        int[] s = parseHhMm(startStr, 23, 0);
        int[] e = parseHhMm(endStr, 7, 30);
        Calendar cal = Calendar.getInstance();
        int cur = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);
        int sm = s[0] * 60 + s[1];
        int em = e[0] * 60 + e[1];
        if (sm <= em) return cur >= sm && cur <= em;
        return cur >= sm || cur <= em;
    }

    private static int[] parseHhMm(String raw, int defH, int defM) {
        if (raw == null || !raw.contains(":")) return new int[]{defH, defM};
        try {
            String[] p = raw.trim().split(":");
            return new int[]{
                Math.max(0, Math.min(23, Integer.parseInt(p[0]))),
                Math.max(0, Math.min(59, Integer.parseInt(p[1]))),
            };
        } catch (Exception ignored) {
            return new int[]{defH, defM};
        }
    }

    private static double parseDoubleSafe(String raw) {
        if (raw == null || raw.trim().isEmpty()) return Double.NaN;
        try { return Double.parseDouble(raw.trim()); } catch (Exception e) { return Double.NaN; }
    }

    private static JSONObject loadJsonObj(String raw) {
        try { return new JSONObject(raw != null && !raw.isEmpty() ? raw : "{}"); } catch (Exception e) { return new JSONObject(); }
    }

    private static JSONArray loadJsonArr(String raw) {
        try { return new JSONArray(raw != null && !raw.isEmpty() ? raw : "[]"); } catch (Exception e) { return new JSONArray(); }
    }
}
