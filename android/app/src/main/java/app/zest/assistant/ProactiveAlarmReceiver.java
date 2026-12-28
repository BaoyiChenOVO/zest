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
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

/**
 * Fully native on-device proactive scheduler & screen-off AI care engine for Zest.
 * Uses AlarmManager.setExactAndAllowWhileIdle() + optional direct LLM polish with Zest Voice Skill.
 */
public class ProactiveAlarmReceiver extends BroadcastReceiver {
    private static final String PREFS = "xcc_proactive";
    private static final String KEY_CONFIG = "config_json";
    private static final String KEY_PARCELS = "parcels_json";
    private static final String KEY_REMINDERS = "reminders_json";
    private static final String KEY_QWEATHER_KEY = "qweather_key";
    private static final String KEY_QWEATHER_HOST = "qweather_host";
    private static final String KEY_AMAP_KEY = "amap_key";
    private static final String KEY_LAST_LAT = "last_lat";
    private static final String KEY_LAST_LNG = "last_lng";
    private static final String KEY_LLM_URL = "llm_url";
    private static final String KEY_LLM_KEY = "llm_key";
    private static final String KEY_LLM_MODEL = "llm_model";
    private static final String KEY_VOICE_SKILL = "voice_skill";
    private static final String KEY_BRIEFING_CFG = "briefing_json";
    private static final String KEY_CALENDAR = "calendar_json";
    private static final String KEY_PLANS = "plans_json";
    private static final String KEY_ANNIVERSARIES = "anniversaries_json";
    private static final String KEY_LAST_RAIN_ALERT_AT = "last_rain_alert_at";
    private static final String KEY_LAST_COLD_ALERT_AT = "last_cold_alert_at";
    private static final String KEY_DEPARTURE_SENT = "departure_sent_json";
    private static final String KEY_ANNIV_SENT_DATE = "anniv_sent_date";

    public static final String ACTION_TRIGGER = "app.zest.PROACTIVE_TRIGGER";
    public static final String EXTRA_SCENE = "scene";
    public static final String EXTRA_REMINDER_ID = "reminder_id";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";
    public static final String EXTRA_URGENT = "urgent";
    public static final String EXTRA_IS_LEAD = "is_lead";
    public static final String EXTRA_DEEPLINK_URL = "deeplink_url";
    public static final String EXTRA_DEEPLINK_LABEL = "deeplink_label";
    public static final String EXTRA_CATEGORY = "category";

    private static final int REQ_MORNING = 8101;
    private static final int REQ_BEDTIME = 8102;
    private static final int REQ_PARCEL = 8103;
    private static final int REQ_RAIN = 8104;
    private static final int REQ_HYDRATION = 8105;
    private static final int REQ_DEPARTURE = 8106;
    private static final int REQ_LUNCH = 8107;
    private static final int REQ_BRIEF_MORNING = 8108;
    private static final int REQ_BRIEF_EVENING = 8109;

    private static final String DEFAULT_VOICE =
        "你是用户的随身朋友Zest。只输出直接发给用户的1到2句自然口语化简体中文提醒（65字以内），不要标题、不要引号、不要emoji、不要解释。禁用“您好/温馨提示/请注意/根据日历/系统”等机器腔。";

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static void saveConfig(
        Context ctx,
        JSONObject config,
        String qweatherKey,
        String qweatherHost,
        String amapKey,
        double lat,
        double lng,
        String llmUrl,
        String llmApiKey,
        String llmModel,
        String voiceSkill,
        JSONObject briefingConfig,
        JSONArray calendarEvents,
        JSONArray plans,
        JSONArray anniversaries
    ) {
        SharedPreferences.Editor ed = prefs(ctx).edit();
        if (config != null) ed.putString(KEY_CONFIG, config.toString());
        if (qweatherKey != null) ed.putString(KEY_QWEATHER_KEY, qweatherKey.trim());
        if (qweatherHost != null) ed.putString(KEY_QWEATHER_HOST, qweatherHost.trim());
        if (amapKey != null) ed.putString(KEY_AMAP_KEY, amapKey.trim());
        if (Double.isFinite(lat) && Double.isFinite(lng) && (lat != 0.0 || lng != 0.0)) {
            ed.putString(KEY_LAST_LAT, String.valueOf(lat));
            ed.putString(KEY_LAST_LNG, String.valueOf(lng));
        }
        if (llmUrl != null) ed.putString(KEY_LLM_URL, llmUrl.trim());
        if (llmApiKey != null) ed.putString(KEY_LLM_KEY, llmApiKey.trim());
        if (llmModel != null) ed.putString(KEY_LLM_MODEL, llmModel.trim());
        if (voiceSkill != null && !voiceSkill.trim().isEmpty()) ed.putString(KEY_VOICE_SKILL, voiceSkill.trim());
        if (briefingConfig != null) ed.putString(KEY_BRIEFING_CFG, briefingConfig.toString());
        if (calendarEvents != null) ed.putString(KEY_CALENDAR, calendarEvents.toString());
        if (plans != null) ed.putString(KEY_PLANS, plans.toString());
        if (anniversaries != null) ed.putString(KEY_ANNIVERSARIES, anniversaries.toString());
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
        JSONObject bCfg = loadJsonObj(sp.getString(KEY_BRIEFING_CFG, "{}"));
        boolean enabled = cfg.optBoolean("enabled", true);

        cancelAlarm(ctx, REQ_MORNING, "morning_weather");
        cancelAlarm(ctx, REQ_BEDTIME, "bedtime");
        cancelAlarm(ctx, REQ_PARCEL, "parcel_followup");
        cancelAlarm(ctx, REQ_RAIN, "rain_alert");
        cancelAlarm(ctx, REQ_HYDRATION, "hydration");
        cancelAlarm(ctx, REQ_DEPARTURE, "departure_check");
        cancelAlarm(ctx, REQ_LUNCH, "lunch");
        cancelAlarm(ctx, REQ_BRIEF_MORNING, "briefing_morning");
        cancelAlarm(ctx, REQ_BRIEF_EVENING, "briefing_evening");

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
            if (cfg.optBoolean("rainAlertEnabled", true) || cfg.optBoolean("coldFrontEnabled", true)) {
                scheduleAfterMs(ctx, REQ_RAIN, "rain_alert", 45L * 60_000L);
            }
            if (cfg.optBoolean("departureAlertEnabled", true)) {
                scheduleAfterMs(ctx, REQ_DEPARTURE, "departure_check", 30L * 60_000L);
            }
            if (cfg.optBoolean("lunchEnabled", false)) {
                scheduleDaily(ctx, REQ_LUNCH, "lunch", cfg.optString("lunchTime", "12:05"));
            }
            if (cfg.optBoolean("hydrationEnabled", false)) {
                int mins = Math.max(30, Math.min(240, cfg.optInt("hydrationIntervalMinutes", 120)));
                scheduleAfterMs(ctx, REQ_HYDRATION, "hydration", mins * 60_000L);
            }
        }
        if (bCfg.optBoolean("enabled", true)) {
            String bm = bCfg.optString("morningTime", "08:00");
            String be = bCfg.optString("eveningTime", "21:00");
            if (!bm.isEmpty()) scheduleDaily(ctx, REQ_BRIEF_MORNING, "briefing_morning", bm);
            if (!be.isEmpty()) scheduleDaily(ctx, REQ_BRIEF_EVENING, "briefing_evening", be);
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
            int baseReq = 9000 + (Math.abs(id.hashCode()) % 40_000);
            String title = r.optString("title", "Zest 提醒");
            String note = r.optString("note", "");
            String dlUrl = r.optString("deepLinkUrl", "");
            String dlLabel = r.optString("deepLinkLabel", "");
            String category = r.optString("category", "schedule");
            boolean urgent = r.optBoolean("urgent", false);
            String status = r.optString("status", "active");
            long dueAt = r.optLong("dueAt", 0L);

            // Final due alarm
            Intent mainIntent = buildReminderIntent(ctx, id, title, note, urgent, false, dlUrl, dlLabel, category);
            PendingIntent mainPi = PendingIntent.getBroadcast(ctx, baseReq, mainIntent, flags);
            if (!"active".equals(status) || dueAt <= now + 1000L) {
                am.cancel(mainPi);
            } else {
                setExactSafe(am, dueAt, mainPi);
            }

            // Multi-stage leadMinutes alarms (up to 4)
            JSONArray leads = r.optJSONArray("leadMinutes");
            for (int k = 0; k < 4; k++) {
                int leadReq = 50_000 + (Math.abs((id + "#L" + k).hashCode()) % 40_000);
                int leadMin = (leads != null && k < leads.length()) ? leads.optInt(k, 0) : 0;
                long fireAt = dueAt - leadMin * 60_000L;
                String leadTitle = formatLeadPrefix(leadMin) + title;
                Intent li = buildReminderIntent(ctx, id, leadTitle, note, urgent, true, dlUrl, dlLabel, category);
                PendingIntent lpi = PendingIntent.getBroadcast(ctx, leadReq, li, flags);
                if (!"active".equals(status) || leadMin <= 0 || fireAt <= now + 1000L) {
                    am.cancel(lpi);
                } else {
                    setExactSafe(am, fireAt, lpi);
                }
            }
        }
    }

    private static Intent buildReminderIntent(
        Context ctx, String id, String title, String body, boolean urgent, boolean isLead, String dlUrl, String dlLabel, String category
    ) {
        Intent intent = new Intent(ctx, ProactiveAlarmReceiver.class);
        intent.setAction(ACTION_TRIGGER);
        intent.putExtra(EXTRA_SCENE, "custom_reminder");
        intent.putExtra(EXTRA_REMINDER_ID, id);
        intent.putExtra(EXTRA_TITLE, title);
        intent.putExtra(EXTRA_BODY, body);
        intent.putExtra(EXTRA_URGENT, urgent);
        intent.putExtra(EXTRA_IS_LEAD, isLead);
        intent.putExtra(EXTRA_DEEPLINK_URL, dlUrl);
        intent.putExtra(EXTRA_DEEPLINK_LABEL, dlLabel);
        intent.putExtra(EXTRA_CATEGORY, category != null && !category.isEmpty() ? category : "schedule");
        return intent;
    }

    private static String formatLeadPrefix(int mins) {
        if (mins >= 1440 && mins % 1440 == 0) return (mins / 1440) + " 天后：";
        if (mins >= 60 && mins % 60 == 0) return (mins / 60) + " 小时后：";
        return mins + " 分钟后：";
    }

    private static long advanceRepeat(long dueMs, String repeat) {
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(dueMs);
        long now = System.currentTimeMillis();
        for (int i = 0; i < 400 && cal.getTimeInMillis() <= now + 5000L; i++) {
            switch (repeat) {
                case "daily": cal.add(Calendar.DAY_OF_MONTH, 1); break;
                case "weekly": cal.add(Calendar.DAY_OF_MONTH, 7); break;
                case "monthly": cal.add(Calendar.MONTH, 1); break;
                case "weekdays":
                    do { cal.add(Calendar.DAY_OF_MONTH, 1); }
                    while (cal.get(Calendar.DAY_OF_WEEK) == Calendar.SATURDAY || cal.get(Calendar.DAY_OF_WEEK) == Calendar.SUNDAY);
                    break;
                case "weekends":
                    do { cal.add(Calendar.DAY_OF_MONTH, 1); }
                    while (cal.get(Calendar.DAY_OF_WEEK) != Calendar.SATURDAY && cal.get(Calendar.DAY_OF_WEEK) != Calendar.SUNDAY);
                    break;
                default: return 0L;
            }
        }
        return cal.getTimeInMillis();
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
        setExactSafe(am, cal.getTimeInMillis(), buildSceneIntent(ctx, reqCode, scene));
    }

    private static void scheduleAfterMs(Context ctx, int reqCode, String scene, long delayMs) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        setExactSafe(am, System.currentTimeMillis() + Math.max(60_000L, delayMs), buildSceneIntent(ctx, reqCode, scene));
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
        return PendingIntent.getBroadcast(ctx, reqCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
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
            boolean isLead = intent.getBooleanExtra(EXTRA_IS_LEAD, false);
            String dlUrl = intent.getStringExtra(EXTRA_DEEPLINK_URL);
            String dlLabel = intent.getStringExtra(EXTRA_DEEPLINK_LABEL);
            String category = intent.getStringExtra(EXTRA_CATEGORY);
            String safeId = id != null ? id : "";
            String safeTitle = title != null && !title.isEmpty() ? title : "Zest 提醒";
            String safeBody = body != null && !body.isEmpty() ? body : "到了你记下的时间啦～";
            int notifId = 5_000_000 + (Math.abs((!safeId.isEmpty() ? safeId + (isLead ? "L" : "M") : String.valueOf(System.currentTimeMillis())).hashCode()) % 500_000);
            String actionMode = safeId.startsWith("phase-") ? "phase_check" : "reminder";
            String feedId = "rem-" + (!safeId.isEmpty() ? safeId : String.valueOf(notifId)) + (isLead ? "-lead-" : "-due-") + (System.currentTimeMillis() / 60_000L);
            CcaNotificationReceiver.showNotification(
                appCtx, notifId,
                safeTitle,
                safeBody,
                urgent,
                dlUrl != null ? dlUrl : "",
                dlLabel != null ? dlLabel : "",
                safeId,
                actionMode,
                category != null && !category.isEmpty() ? category : "schedule",
                true,
                feedId
            );
            // Auto-advance repeating reminders when the main due time fires
            if (!isLead && id != null && !id.isEmpty()) {
                advanceRepeatingReminder(appCtx, id);
            }
            return;
        }

        final PendingResult pr = goAsync();
        new Thread(() -> {
            try {
                handleSceneBlocking(appCtx, scene, false);
            } finally {
                rescheduleAll(appCtx);
                pr.finish();
            }
        }).start();
    }

    private static void advanceRepeatingReminder(Context ctx, String targetId) {
        SharedPreferences sp = prefs(ctx);
        JSONArray arr = loadJsonArr(sp.getString(KEY_REMINDERS, "[]"));
        boolean changed = false;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject r = arr.optJSONObject(i);
            if (r == null || !targetId.equals(r.optString("id", ""))) continue;
            String repeat = r.optString("repeat", "none");
            if (!"none".equals(repeat) && !repeat.isEmpty()) {
                long nextDue = advanceRepeat(r.optLong("dueAt", System.currentTimeMillis()), repeat);
                if (nextDue > System.currentTimeMillis()) {
                    try { r.put("dueAt", nextDue); changed = true; } catch (Exception ignored) {}
                }
            }
        }
        if (changed) {
            sp.edit().putString(KEY_REMINDERS, arr.toString()).apply();
            rescheduleCustomReminders(ctx);
        }
    }

    public static JSONObject triggerSceneNowBlocking(Context ctx, String scene) {
        return handleSceneBlocking(ctx.getApplicationContext(), scene, true);
    }

    private static JSONObject handleSceneBlocking(Context ctx, String scene, boolean manual) {
        JSONObject out = new JSONObject();
        try {
            SharedPreferences sp = prefs(ctx);
            JSONObject cfg = loadJsonObj(sp.getString(KEY_CONFIG, "{}"));
            if (!manual && !"briefing_morning".equals(scene) && !"briefing_evening".equals(scene) && !cfg.optBoolean("enabled", true)) {
                out.put("ok", true); out.put("triggered", false); out.put("message", "主动关怀已关闭");
                return out;
            }
            if (!manual && isQuietHours(cfg)) {
                out.put("ok", true); out.put("triggered", false); out.put("message", "静音时段内跳过");
                return out;
            }

            if ("morning_weather".equals(scene)) {
                String city = cfg.optString("weatherCity", "").trim();
                WeatherSummary w = fetchWeather(sp, city);
                String todayCal = summarizeCalendarForDay(sp, 0);
                String parcels = summarizeParcels(sp);
                String fallback = (w != null ? w.summary : "早安，新的一天顺顺利利。")
                    + (!todayCal.isEmpty() ? " 今天有：" + todayCal : "")
                    + (!parcels.isEmpty() ? " 还有：" + parcels : "");
                String prompt = "场景：早安出门顾问。\n"
                    + (w != null ? "天气：" + w.summary + "，温差" + w.swing + "°C。\n" : "")
                    + (!todayCal.isEmpty() ? "今日日程：" + todayCal + "\n" : "今日无特别日程。\n")
                    + (!parcels.isEmpty() ? "待取快递：" + parcels + "\n" : "")
                    + "请写1~2句自然早安出门建议（穿衣/带伞/日程重点）。";
                String body = callLlmConcise(sp, prompt, fallback);
                String title = (w != null && w.willRain)
                    ? "出门带伞 · " + w.cityLabel
                    : (w != null ? "早安 · " + w.cityLabel + " " + w.tempRange : "早安呀");
                CcaNotificationReceiver.showNotification(
                    ctx, 4_100_001, title, body, false, "", "", "", "scene", "weather", true,
                    "proactive-weather-" + System.currentTimeMillis()
                );
                // Piggyback daily anniversary scan
                if (cfg.optBoolean("anniversaryEnabled", true)) checkAnniversaries(ctx, sp, false);
                out.put("ok", true); out.put("triggered", true); out.put("message", body);
                return out;
            }

            if ("departure_check".equals(scene)) {
                return handleDepartureCheck(ctx, sp, cfg);
            }

            if ("rain_alert".equals(scene)) {
                String city = cfg.optString("weatherCity", "").trim();
                WeatherSummary w = fetchWeather(sp, city);
                if (w == null) {
                    out.put("ok", false); out.put("triggered", false); out.put("message", "暂无法获取天气");
                    return out;
                }
                long now = System.currentTimeMillis();
                long lastRain = sp.getLong(KEY_LAST_RAIN_ALERT_AT, 0L);
                long lastCold = sp.getLong(KEY_LAST_COLD_ALERT_AT, 0L);
                if (w.rainSoon && (manual || now - lastRain >= 3L * 3600_000L) && cfg.optBoolean("rainAlertEnabled", true)) {
                    String title = "快要下雨了 · " + w.cityLabel;
                    String body = callLlmConcise(sp, "场景：突发降雨提醒。\n详情：" + w.rainDetail + "。提醒带伞或收衣服。", w.rainDetail);
                    CcaNotificationReceiver.showNotification(
                        ctx, 4_100_002, title, body, true, "", "", "", "scene", "weather", true,
                        "proactive-rain-" + System.currentTimeMillis()
                    );
                    sp.edit().putLong(KEY_LAST_RAIN_ALERT_AT, now).apply();
                    out.put("ok", true); out.put("triggered", true); out.put("message", body);
                    return out;
                }
                boolean hasColdDrop = w.tempDrop >= 6 || w.swing >= 10;
                if (hasColdDrop && (manual || now - lastCold >= 12L * 3600_000L) && cfg.optBoolean("coldFrontEnabled", true)) {
                    String fact = w.tempDrop >= 6
                        ? "明天最低温预计比今天降 " + w.tempDrop + "°C"
                        : "今天昼夜温差约 " + w.swing + "°C（" + w.tempRange + "）";
                    String title = "降温温差提醒 · " + w.cityLabel;
                    String body = callLlmConcise(sp, "场景：骤降/大温差加衣提醒。\n情况：" + fact + "。", fact + "，记得多备件外套。");
                    CcaNotificationReceiver.showNotification(
                        ctx, 4_100_006, title, body, false, "", "", "", "scene", "weather", true,
                        "proactive-cold-" + System.currentTimeMillis()
                    );
                    sp.edit().putLong(KEY_LAST_COLD_ALERT_AT, now).apply();
                    out.put("ok", true); out.put("triggered", true); out.put("message", body);
                    return out;
                }
                out.put("ok", true); out.put("triggered", false); out.put("message", "暂无降雨或骤降");
                return out;
            }

            if ("bedtime".equals(scene)) {
                String tmrCal = summarizeCalendarForDay(sp, 1);
                WeatherSummary w = fetchWeather(sp, cfg.optString("weatherCity", "").trim());
                String tmrW = (w != null && !w.tmrSummary.isEmpty()) ? w.tmrSummary : "";
                String fallback = "夜深啦，早点放下手机。"
                    + (!tmrCal.isEmpty() ? "明天有" + tmrCal + "，" : "")
                    + (!tmrW.isEmpty() ? "明天" + tmrW + "，" : "")
                    + "确认好闹钟安心睡吧，晚安。";
                String prompt = "场景：晚安与明日预告。\n"
                    + (!tmrCal.isEmpty() ? "明日日程：" + tmrCal + "\n" : "明日无早间日程。\n")
                    + (!tmrW.isEmpty() ? "明日天气：" + tmrW + "\n" : "")
                    + "请轻柔提醒用户早点休息并顺口提一句明天重点（有早事提醒设好闹钟）。";
                String body = callLlmConcise(sp, prompt, fallback);
                String title = "夜深了，早点休息";
                CcaNotificationReceiver.showNotification(
                    ctx, 4_100_003, title, body, false, "", "", "", "scene", "sleep", true,
                    "proactive-sleep-" + System.currentTimeMillis()
                );
                out.put("ok", true); out.put("triggered", true); out.put("message", body);
                return out;
            }

            if ("lunch".equals(scene)) {
                int dow = Calendar.getInstance().get(Calendar.DAY_OF_WEEK);
                if (!manual && (dow == Calendar.SATURDAY || dow == Calendar.SUNDAY)) {
                    out.put("ok", true); out.put("triggered", false); out.put("message", "周末跳过午饭提醒");
                    return out;
                }
                String title = "该吃午饭啦";
                String body = callLlmConcise(sp, "场景：工作日午饭轻提醒，简短贴心提醒吃点热乎的并歇会儿眼睛。", "忙一上午了，记得去吃点热乎的，顺便离开屏幕歇歇眼睛。");
                CcaNotificationReceiver.showNotification(
                    ctx, 4_100_007, title, body, false, "", "", "", "scene", "health", true,
                    "proactive-lunch-" + System.currentTimeMillis()
                );
                out.put("ok", true); out.put("triggered", true); out.put("message", body);
                return out;
            }

            if ("anniversary".equals(scene)) {
                return checkAnniversaries(ctx, sp, manual);
            }

            if ("parcel_followup".equals(scene)) {
                String summary = summarizeParcels(sp);
                if (summary.isEmpty() && !manual) {
                    out.put("ok", true); out.put("triggered", false); out.put("message", "今天没有待取快递");
                    return out;
                }
                String title = !summary.isEmpty() ? "晚上顺路取下快递" : "今日快递已清零";
                String fallback = !summary.isEmpty() ? "还有 " + summary + " 没取，回去顺路拿一下。" : "今天没有待取包裹，轻松下班。";
                String body = !summary.isEmpty()
                    ? callLlmConcise(sp, "场景：晚间快递提醒。\n包裹：" + summary, fallback)
                    : fallback;
                CcaNotificationReceiver.showNotification(
                    ctx, 4_100_004, title, body, false, "", "", "", "scene", "parcel", true,
                    "proactive-parcel-" + System.currentTimeMillis()
                );
                out.put("ok", true); out.put("triggered", true); out.put("message", body);
                return out;
            }

            if ("hydration".equals(scene)) {
                if (!manual && !isInsideWindow(cfg.optString("hydrationStart", "09:30"), cfg.optString("hydrationEnd", "18:30"))) {
                    out.put("ok", true); out.put("triggered", false); out.put("message", "不在喝水时段");
                    return out;
                }
                String title = "喝口水歇一下";
                String body = "坐了一会儿了，喝两口温水、远眺放松一下肩颈吧。";
                CcaNotificationReceiver.showNotification(
                    ctx, 4_100_005, title, body, false, "", "", "", "scene", "health", true,
                    "proactive-hydration-" + System.currentTimeMillis()
                );
                out.put("ok", true); out.put("triggered", true); out.put("message", body);
                return out;
            }

            if ("briefing_morning".equals(scene) || "briefing_evening".equals(scene)) {
                boolean isMorning = "briefing_morning".equals(scene);
                String label = isMorning ? "早间简报" : "晚间简报";
                WeatherSummary w = fetchWeather(sp, cfg.optString("weatherCity", "").trim());
                String cal = summarizeCalendarForDay(sp, isMorning ? 0 : 1);
                String parcels = summarizeParcels(sp);
                String plans = summarizePlans(sp);
                String rawFact = (w != null ? "天气：" + w.summary + "；" : "")
                    + (!cal.isEmpty() ? (isMorning ? "今日日程：" : "明日日程：") + cal + "；" : "")
                    + (!parcels.isEmpty() ? "快递：" + parcels + "；" : "")
                    + (!plans.isEmpty() ? "近期计划：" + plans : "");
                String fallback = !rawFact.isEmpty() ? rawFact : "今天很安静，暂无特别需要操心的事。";
                String body = callLlmConcise(
                    sp,
                    "请生成一条" + label + "（2到4条极短要点，不超过120字，不要emoji）：\n" + fallback,
                    fallback
                );
                String dateStr = new SimpleDateFormat("M/d", Locale.CHINA).format(new Date());
                String title = label + " · " + dateStr;
                CcaNotificationReceiver.showNotification(
                    ctx, isMorning ? 4_100_008 : 4_100_009, title, body, false, "", "", "", "scene", "briefing", true,
                    "proactive-briefing-" + System.currentTimeMillis()
                );
                out.put("ok", true); out.put("triggered", true); out.put("message", body);
                return out;
            }

            out.put("ok", false); out.put("triggered", false); out.put("message", "未知场景：" + scene);
        } catch (Exception e) {
            try { out.put("ok", false); out.put("triggered", false); out.put("message", e.getMessage()); } catch (Exception ignored) {}
        }
        return out;
    }

    private static JSONObject handleDepartureCheck(Context ctx, SharedPreferences sp, JSONObject cfg) throws Exception {
        JSONObject out = new JSONObject();
        long now = System.currentTimeMillis();
        JSONArray cal = loadJsonArr(sp.getString(KEY_CALENDAR, "[]"));
        JSONObject sent = loadJsonObj(sp.getString(KEY_DEPARTURE_SENT, "{}"));
        String amapKey = sp.getString(KEY_AMAP_KEY, "").trim();
        double lat = parseDoubleSafe(sp.getString(KEY_LAST_LAT, ""));
        double lng = parseDoubleSafe(sp.getString(KEY_LAST_LNG, ""));
        WeatherSummary w = fetchWeather(sp, cfg.optString("weatherCity", "").trim());

        for (int i = 0; i < cal.length(); i++) {
            JSONObject ev = cal.optJSONObject(i);
            if (ev == null) continue;
            String id = ev.optString("id", "");
            String loc = ev.optString("location", "").trim();
            long startMs = ev.optLong("startMs", 0L);
            if (id.isEmpty() || loc.isEmpty()) continue;
            long diffMin = (startMs - now) / 60_000L;
            if (diffMin < 30 || diffMin > 110) continue;
            if (sent.has(id)) continue;

            String etaText = "";
            String deepLink = "";
            if (!amapKey.isEmpty() && Double.isFinite(lat) && Double.isFinite(lng) && (lat != 0.0 || lng != 0.0)) {
                double[] dest = geocodeAmap(amapKey, loc, cfg.optString("weatherCity", ""));
                if (dest != null) {
                    int mins = getAmapDrivingMinutes(amapKey, lng, lat, dest[0], dest[1]);
                    if (mins > 0) {
                        long leaveMs = startMs - (mins + 12L) * 60_000L;
                        String leaveStr = new SimpleDateFormat("HH:mm", Locale.CHINA).format(new Date(Math.max(now, leaveMs)));
                        etaText = "当前路况开车约 " + mins + " 分钟，建议 " + leaveStr + " 前出门";
                    }
                    deepLink = "amapuri://route/plan/?sourceApplication=Zest&dlat=" + dest[1] + "&dlon=" + dest[0] + "&dname=" + URLEncoder.encode(loc, "UTF-8") + "&dev=0&t=0";
                }
            }
            String evTitle = ev.optString("title", "行程");
            String startStr = new SimpleDateFormat("HH:mm", Locale.CHINA).format(new Date(startMs));
            String fallback = startStr + "「" + evTitle + "」（" + loc + "）快到了"
                + (!etaText.isEmpty() ? "，" + etaText : "")
                + (w != null && w.willRain ? "，室外有雨记得带伞" : "") + "。";
            String body = callLlmConcise(sp, "场景：出发前智能提醒。\n信息：" + fallback, fallback);
            CcaNotificationReceiver.showNotification(
                ctx, 4_120_000 + (Math.abs(id.hashCode()) % 500),
                "出发提醒 · " + evTitle, body, false, deepLink, deepLink.isEmpty() ? "" : "高德导航",
                "", "scene", "travel", true, "proactive-departure-" + System.currentTimeMillis()
            );
            sent.put(id, now);
            sp.edit().putString(KEY_DEPARTURE_SENT, sent.toString()).apply();
            out.put("ok", true); out.put("triggered", true); out.put("message", body);
            return out;
        }
        out.put("ok", true); out.put("triggered", false); out.put("message", "近期无带地点的行程");
        return out;
    }

    private static JSONObject checkAnniversaries(Context ctx, SharedPreferences sp, boolean manual) {
        JSONObject out = new JSONObject();
        try {
            String today = new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA).format(new Date());
            if (!manual && today.equals(sp.getString(KEY_ANNIV_SENT_DATE, ""))) {
                out.put("ok", true); out.put("triggered", false); out.put("message", "今日已检查");
                return out;
            }
            JSONArray arr = loadJsonArr(sp.getString(KEY_ANNIVERSARIES, "[]"));
            Pattern p = Pattern.compile("(\\d{1,2})\\s*[月/-]\\s*(\\d{1,2})\\s*[日号]?");
            Calendar now = Calendar.getInstance();
            int y = now.get(Calendar.YEAR);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject it = arr.optJSONObject(i);
                if (it == null) continue;
                String text = it.optString("content", "");
                if (!text.contains("生日") && !text.contains("纪念日") && !text.contains("周年")) continue;
                Matcher m = p.matcher(text);
                if (!m.find()) continue;
                int mo = Integer.parseInt(m.group(1));
                int da = Integer.parseInt(m.group(2));
                if (mo < 1 || mo > 12 || da < 1 || da > 31) continue;
                Calendar target = Calendar.getInstance();
                target.set(y, mo - 1, da, 9, 0, 0);
                long diffDays = Math.round((target.getTimeInMillis() - now.getTimeInMillis()) / 86_400_000.0);
                if (diffDays == 0 || diffDays == 3) {
                    String title = diffDays == 0 ? "今天是重要日子" : "还有 3 天就是重要日子";
                    String body = callLlmConcise(sp, "场景：生日/纪念日轻提醒。\n内容：" + text + "（距今" + diffDays + "天）。", text);
                    CcaNotificationReceiver.showNotification(
                        ctx, 4_130_000 + i, title, body, false, "", "", "", "scene", "habit", true,
                        "proactive-anniversary-" + System.currentTimeMillis()
                    );
                    sp.edit().putString(KEY_ANNIV_SENT_DATE, today).apply();
                    out.put("ok", true); out.put("triggered", true); out.put("message", body);
                    return out;
                }
            }
            sp.edit().putString(KEY_ANNIV_SENT_DATE, today).apply();
            out.put("ok", true); out.put("triggered", false); out.put("message", "暂无临近纪念日");
        } catch (Exception e) {
            try { out.put("ok", false); out.put("triggered", false); out.put("message", e.getMessage()); } catch (Exception ignored) {}
        }
        return out;
    }

    private static String callLlmConcise(SharedPreferences sp, String userPrompt, String fallback) {
        String url = sp.getString(KEY_LLM_URL, "").trim();
        String model = sp.getString(KEY_LLM_MODEL, "").trim();
        String key = sp.getString(KEY_LLM_KEY, "").trim();
        if (url.isEmpty() || model.isEmpty()) return fallback;
        String voice = sp.getString(KEY_VOICE_SKILL, DEFAULT_VOICE);

        HttpURLConnection conn = null;
        try {
            JSONObject body = new JSONObject();
            body.put("model", model);
            body.put("stream", false);
            body.put("max_tokens", 1024);
            body.put("temperature", 0.65);
            JSONArray msgs = new JSONArray();
            msgs.put(new JSONObject().put("role", "system").put("content", voice));
            msgs.put(new JSONObject().put("role", "user").put("content", userPrompt));
            body.put("messages", msgs);

            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(9000);
            conn.setReadTimeout(20000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            if (!key.isEmpty()) conn.setRequestProperty("Authorization", "Bearer " + key);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) return fallback;
            String raw = readStream(conn.getInputStream());
            JSONObject resp = new JSONObject(raw);
            JSONObject choice = resp.getJSONArray("choices").getJSONObject(0);
            String finishReason = choice.optString("finish_reason", "");
            String txt = choice.getJSONObject("message").optString("content", "");
            txt = txt.replaceAll("(?s)<think>.*?</think>", "")
                     .replaceAll("(?s)\\n*\\s*⚠️?\\s*This reply is incomplete because it reached the length limit.*$", "")
                     .trim();
            if ("length".equalsIgnoreCase(finishReason) && !txt.isEmpty()) {
                char last = txt.charAt(txt.length() - 1);
                if (last != '。' && last != '！' && last != '？' && last != '～' && last != '.' && last != '!' && last != '?' && last != '~') {
                    return fallback;
                }
            }
            return !txt.isEmpty() ? txt : fallback;
        } catch (Throwable ignored) {
            return fallback;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static double[] geocodeAmap(String apiKey, String address, String city) {
        try {
            String url = "https://restapi.amap.com/v3/geocode/geo?address=" + URLEncoder.encode(address, "UTF-8")
                + (!city.isEmpty() ? "&city=" + URLEncoder.encode(city, "UTF-8") : "")
                + "&key=" + URLEncoder.encode(apiKey, "UTF-8");
            JSONObject j = new JSONObject(httpGetText(url, 6000));
            if (!"1".equals(j.optString("status"))) return null;
            JSONArray geos = j.optJSONArray("geocodes");
            if (geos == null || geos.length() == 0) return null;
            String loc = geos.getJSONObject(0).optString("location", "");
            String[] p = loc.split(",");
            if (p.length != 2) return null;
            return new double[]{Double.parseDouble(p[0]), Double.parseDouble(p[1])};
        } catch (Exception ignored) {
            return null;
        }
    }

    private static int getAmapDrivingMinutes(String apiKey, double sLng, double sLat, double dLng, double dLat) {
        try {
            String url = String.format(Locale.US,
                "https://restapi.amap.com/v3/direction/driving?origin=%.6f,%.6f&destination=%.6f,%.6f&key=%s",
                sLng, sLat, dLng, dLat, URLEncoder.encode(apiKey, "UTF-8"));
            JSONObject j = new JSONObject(httpGetText(url, 6000));
            if (!"1".equals(j.optString("status"))) return 0;
            int sec = j.getJSONObject("route").getJSONArray("paths").getJSONObject(0).optInt("duration", 0);
            return sec > 0 ? Math.max(1, Math.round(sec / 60f)) : 0;
        } catch (Exception ignored) {
            return 0;
        }
    }

    private static String summarizeCalendarForDay(SharedPreferences sp, int dayOffset) {
        JSONArray cal = loadJsonArr(sp.getString(KEY_CALENDAR, "[]"));
        if (cal.length() == 0) return "";
        Calendar target = Calendar.getInstance();
        target.add(Calendar.DAY_OF_MONTH, dayOffset);
        String tDay = new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA).format(target.getTime());
        StringBuilder sb = new StringBuilder();
        int count = 0;
        for (int i = 0; i < cal.length() && count < 3; i++) {
            JSONObject e = cal.optJSONObject(i);
            if (e == null) continue;
            long sm = e.optLong("startMs", 0L);
            if (sm <= 0) continue;
            String d = new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA).format(new Date(sm));
            if (!tDay.equals(d)) continue;
            if (count > 0) sb.append("、");
            sb.append(new SimpleDateFormat("HH:mm", Locale.CHINA).format(new Date(sm))).append(" ").append(e.optString("title", "日程"));
            count++;
        }
        return sb.toString();
    }

    private static String summarizeParcels(SharedPreferences sp) {
        JSONArray parcels = loadJsonArr(sp.getString(KEY_PARCELS, "[]"));
        if (parcels.length() == 0) return "";
        StringBuilder sb = new StringBuilder();
        int lim = Math.min(4, parcels.length());
        for (int i = 0; i < lim; i++) {
            JSONObject p = parcels.optJSONObject(i);
            if (p == null) continue;
            if (i > 0) sb.append("、");
            sb.append(p.optString("label", "包裹"));
            String code = p.optString("pickupCode", "");
            if (!code.isEmpty()) sb.append("(").append(code).append(")");
        }
        return sb.toString();
    }

    private static String summarizePlans(SharedPreferences sp) {
        JSONArray plans = loadJsonArr(sp.getString(KEY_PLANS, "[]"));
        if (plans.length() == 0) return "";
        StringBuilder sb = new StringBuilder();
        int lim = Math.min(3, plans.length());
        for (int i = 0; i < lim; i++) {
            JSONObject p = plans.optJSONObject(i);
            if (p == null) continue;
            if (i > 0) sb.append("、");
            sb.append(p.optString("title", ""));
        }
        return sb.toString();
    }

    private static final class WeatherSummary {
        String cityLabel;
        String tempRange;
        String summary;
        String tmrSummary = "";
        boolean willRain;
        boolean rainSoon;
        String rainDetail = "";
        int swing = 0;
        int tempDrop = 0;
    }

    private static WeatherSummary fetchWeather(SharedPreferences sp, String city) {
        double lat = parseDoubleSafe(sp.getString(KEY_LAST_LAT, ""));
        double lng = parseDoubleSafe(sp.getString(KEY_LAST_LNG, ""));
        String cityLabel = !city.isEmpty() ? city : "当地";
        if (!city.isEmpty() && (!Double.isFinite(lat) || !Double.isFinite(lng) || (lat == 0.0 && lng == 0.0))) {
            double[] geo = geocodeOpenMeteo(city);
            if (geo != null) {
                lat = geo[0]; lng = geo[1];
                sp.edit().putString(KEY_LAST_LAT, String.valueOf(lat)).putString(KEY_LAST_LNG, String.valueOf(lng)).apply();
            }
        }
        String qwKey = sp.getString(KEY_QWEATHER_KEY, "").trim();
        String qwHost = sp.getString(KEY_QWEATHER_HOST, "").trim().replaceAll("/+$", "");
        if (!qwKey.isEmpty() && Double.isFinite(lat) && Double.isFinite(lng) && (lat != 0.0 || lng != 0.0)) {
            if (qwHost.isEmpty()) qwHost = "https://devapi.qweather.com";
            else if (!qwHost.startsWith("http://") && !qwHost.startsWith("https://")) qwHost = "https://" + qwHost;
            WeatherSummary qw = fetchQWeather(qwHost, qwKey, lat, lng, cityLabel);
            if (qw != null) return qw;
        }
        if (!Double.isFinite(lat) || !Double.isFinite(lng) || (lat == 0.0 && lng == 0.0)) return null;
        return fetchOpenMeteo(lat, lng, cityLabel);
    }

    private static double[] geocodeOpenMeteo(String city) {
        try {
            String url = "https://geocoding-api.open-meteo.com/v1/search?name="
                + URLEncoder.encode(city, "UTF-8") + "&count=1&language=zh&format=json";
            JSONArray results = new JSONObject(httpGetText(url, 8000)).optJSONArray("results");
            if (results == null || results.length() == 0) return null;
            JSONObject first = results.getJSONObject(0);
            return new double[]{first.getDouble("latitude"), first.getDouble("longitude")};
        } catch (Exception ignored) { return null; }
    }

    private static WeatherSummary fetchQWeather(String host, String apiKey, double lat, double lng, String cityLabel) {
        try {
            String loc = String.format(Locale.US, "%.4f,%.4f", lng, lat);
            JSONObject dObj = new JSONObject(httpGetText(host + "/v7/weather/3d?location=" + loc + "&key=" + URLEncoder.encode(apiKey, "UTF-8"), 8000));
            if (!"200".equals(dObj.optString("code", ""))) return null;
            JSONArray daily = dObj.optJSONArray("daily");
            if (daily == null || daily.length() == 0) return null;
            JSONObject today = daily.getJSONObject(0);
            String textDay = today.optString("textDay", "晴");
            int tMin = today.optInt("tempMin", 10);
            int tMax = today.optInt("tempMax", 20);
            double precip = parseDoubleSafe(today.optString("precip", "0"));
            boolean willRain = textDay.contains("雨") || textDay.contains("雪") || (Double.isFinite(precip) && precip >= 0.5);

            String tmrSummary = "";
            int tempDrop = 0;
            if (daily.length() >= 2) {
                JSONObject tmr = daily.getJSONObject(1);
                int tmrMin = tmr.optInt("tempMin", tMin);
                int tmrMax = tmr.optInt("tempMax", tMax);
                tempDrop = tMin - tmrMin;
                tmrSummary = tmr.optString("textDay", "") + " " + tmrMin + "~" + tmrMax + "°C";
            }

            boolean rainSoon = false;
            String rainDetail = "";
            try {
                JSONObject mObj = new JSONObject(httpGetText(host + "/v7/minutely/5m?location=" + loc + "&key=" + URLEncoder.encode(apiKey, "UTF-8"), 6000));
                if ("200".equals(mObj.optString("code", ""))) {
                    String mSum = mObj.optString("summary", "");
                    if ((mSum.contains("雨") || mSum.contains("雪")) && !mSum.contains("无降水")) {
                        rainSoon = true;
                        rainDetail = mSum + "，出门记得带伞。";
                    }
                }
            } catch (Exception ignored) {}

            WeatherSummary w = new WeatherSummary();
            w.cityLabel = cityLabel;
            w.tempRange = tMin + "~" + tMax + "°C";
            w.swing = Math.max(0, tMax - tMin);
            w.tempDrop = tempDrop;
            w.tmrSummary = tmrSummary;
            w.willRain = willRain || rainSoon;
            w.rainSoon = rainSoon;
            w.rainDetail = rainDetail;
            w.summary = "今天" + textDay + "，" + w.tempRange + (w.willRain ? "，可能会下雨，记得带伞" : "");
            return w;
        } catch (Exception ignored) { return null; }
    }

    private static WeatherSummary fetchOpenMeteo(double lat, double lng, String cityLabel) {
        try {
            String url = String.format(Locale.US,
                "https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum&hourly=precipitation_probability,precipitation&forecast_days=2&timezone=auto",
                lat, lng);
            JSONObject obj = new JSONObject(httpGetText(url, 10_000));
            JSONObject daily = obj.optJSONObject("daily");
            if (daily == null) return null;
            int tMax = (int) Math.round(daily.getJSONArray("temperature_2m_max").optDouble(0, 20));
            int tMin = (int) Math.round(daily.getJSONArray("temperature_2m_min").optDouble(0, 12));
            int pop = daily.getJSONArray("precipitation_probability_max").optInt(0, 0);
            double sum = daily.getJSONArray("precipitation_sum").optDouble(0, 0.0);

            String tmrSummary = "";
            int tempDrop = 0;
            if (daily.getJSONArray("temperature_2m_min").length() >= 2) {
                int tmrMin = (int) Math.round(daily.getJSONArray("temperature_2m_min").optDouble(1, tMin));
                int tmrMax = (int) Math.round(daily.getJSONArray("temperature_2m_max").optDouble(1, tMax));
                int tmrPop = daily.getJSONArray("precipitation_probability_max").optInt(1, 0);
                tempDrop = tMin - tmrMin;
                tmrSummary = tmrMin + "~" + tmrMax + "°C" + (tmrPop >= 45 ? "（有雨）" : "");
            }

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
                            rainDetail = "未来 2 小时降水概率约 " + hp + "%，记得带伞。";
                            break;
                        }
                    }
                }
            }

            WeatherSummary w = new WeatherSummary();
            w.cityLabel = cityLabel;
            w.tempRange = tMin + "~" + tMax + "°C";
            w.swing = Math.max(0, tMax - tMin);
            w.tempDrop = tempDrop;
            w.tmrSummary = tmrSummary;
            w.willRain = pop >= 45 || sum >= 0.5 || rainSoon;
            w.rainSoon = rainSoon;
            w.rainDetail = rainDetail;
            w.summary = "今天 " + w.tempRange + "，降水概率 " + pop + "%" + (w.willRain ? "，建议带伞" : "");
            return w;
        } catch (Exception ignored) { return null; }
    }

    private static String httpGetText(String urlStr, int timeoutMs) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestProperty("Accept-Encoding", "gzip");
            String enc = String.valueOf(conn.getContentEncoding());
            InputStream is = conn.getInputStream();
            if ("gzip".equalsIgnoreCase(enc)) is = new GZIPInputStream(is);
            return readStream(is);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String readStream(InputStream is) throws Exception {
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            return sb.toString();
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
        } catch (Exception ignored) { return new int[]{defH, defM}; }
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
