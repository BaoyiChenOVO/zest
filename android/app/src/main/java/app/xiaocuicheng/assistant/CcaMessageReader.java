package app.xiaocuicheng.assistant;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.Telephony;
import android.text.TextUtils;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

public final class CcaMessageReader {
    private static final int MAX_PART_BYTES = 64 * 1024;
    private static final long DEDUP_WINDOW_MS = 120_000L;

    private static final Set<String> SYSTEM_MESSAGING_PACKAGES = Collections.unmodifiableSet(
        new HashSet<>(Arrays.asList(
            "com.android.mms",
            "com.coloros.mms",
            "com.oplus.mms",
            "com.oneplus.mms",
            "com.google.android.apps.messaging",
            "com.samsung.android.messaging",
            "com.miui.mms",
            "com.huawei.message",
            "com.hihonor.mms",
            "com.vivo.message",
            "com.meizu.flyme.mms",
            "com.chinamobile.rcs",
            "com.chinatelecom.rcs",
            "com.chinaunicom.rcs"
        ))
    );

    private static final Set<String> WECHAT_PACKAGES = Collections.unmodifiableSet(
        new HashSet<>(Arrays.asList(
            "com.tencent.mm",
            "com.tencent.wework"
        ))
    );

    private static final Map<String, String> KNOWN_APP_NAMES;
    static {
        Map<String, String> map = new HashMap<>();
        map.put("com.tencent.mm", "微信");
        map.put("com.tencent.wework", "企业微信");
        map.put("com.eg.android.AlipayGphone", "支付宝");
        map.put("com.sankuai.meituan", "美团");
        map.put("com.sankuai.meituan.takeoutnew", "美团外卖");
        map.put("me.ele", "饿了么");
        map.put("com.lucky.luckyclient", "瑞幸咖啡");
        map.put("com.starbucks.cn", "星巴克");
        map.put("com.mcdonalds.gma.cn", "麦当劳");
        map.put("com.yumc.kfc.superapp", "肯德基");
        map.put("com.heytea.overseas", "喜茶");
        map.put("com.heytea.app", "喜茶");
        map.put("com.naixue.app", "奈雪的茶");
        map.put("com.chagee.app", "霸王茶姬");
        map.put("com.cainiao.wireless", "菜鸟");
        map.put("com.sf.activity", "顺丰速运");
        map.put("com.fcbox.hivebox", "丰巢");
        map.put("com.jingdong.app.mall", "京东");
        map.put("com.taobao.taobao", "淘宝");
        map.put("com.xunmeng.pinduoduo", "拼多多");
        KNOWN_APP_NAMES = Collections.unmodifiableMap(map);
    }

    private static final Set<String> RICH_CARD_KEYS = Collections.unmodifiableSet(
        new HashSet<>(Arrays.asList(
            "title",
            "cardtitle",
            "description",
            "carddescription",
            "text",
            "content",
            "summary",
            "label",
            "value",
            "displaytext",
            "body",
            "message"
        ))
    );

    private static final Set<String> SKIP_JSON_KEYS = Collections.unmodifiableSet(
        new HashSet<>(Arrays.asList(
            "url",
            "uri",
            "link",
            "deeplink",
            "fallbackurl",
            "postback",
            "id",
            "msgid",
            "messageid",
            "icon",
            "media",
            "mediaurl",
            "thumbnail",
            "thumbnailurl",
            "image",
            "imageurl",
            "type",
            "mimetype"
        ))
    );

    private static final String[][] RCS_PROBE_URIS = new String[][]{
        {"rcs-msg", "content://rcs/message"},
        {"rcs-chat", "content://rcs/chat"},
        {"im-chat", "content://im/chat"},
        {"mms-sms-rcs", "content://mms-sms/rcs"},
        {"oplus-rcs", "content://com.oplus.mms/rcs"},
        {"coloros-rcs", "content://com.coloros.mms/rcs"},
        {"android-rcs", "content://com.android.mms/rcs"},
        {"android-mms-rcs", "content://com.android.mms.rcs/message"},
        {"cmcc-rcs", "content://com.cmcc.rcs/message"},
        {"ct-rcs", "content://com.chinatelecom.rcs/message"}
    };

    private static final Pattern NORMALIZE_STRIP_RE = Pattern.compile("[\\s\\p{Punct}\\p{Z}，。！？、；：‘’“”（）【】《》·—…]+");
    private static final Pattern HTML_TAG_RE = Pattern.compile("<[^>]+>");
    private static final Pattern MULTI_WS_RE = Pattern.compile("[ \\t\\x0B\\f\\r]+");
    private static final Pattern MULTI_NL_RE = Pattern.compile("\\n{3,}");

    private CcaMessageReader() {}

    public static boolean isSystemMessagingPackage(Context ctx, String pkg) {
        if (TextUtils.isEmpty(pkg)) return false;
        String clean = pkg.trim();
        if (SYSTEM_MESSAGING_PACKAGES.contains(clean)) {
            return true;
        }
        try {
            String defaultSms = Telephony.Sms.getDefaultSmsPackage(ctx);
            if (!TextUtils.isEmpty(defaultSms) && defaultSms.equals(clean)) {
                return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    public static boolean isWeChatPackage(String pkg) {
        if (TextUtils.isEmpty(pkg)) return false;
        return WECHAT_PACKAGES.contains(pkg.trim());
    }

    public static boolean isWeChatEvent(JSONObject ev) {
        if (ev == null) return false;
        if (ev.optBoolean("noLlm", false)) return true;
        String pkg = ev.optString("packageName", "").trim();
        if (isWeChatPackage(pkg)) return true;
        String app = ev.optString("app", "").trim().toLowerCase(Locale.ROOT);
        return app.contains("微信") || app.contains("wechat");
    }

    public static String resolveAppDisplayName(Context ctx, String pkg) {
        if (TextUtils.isEmpty(pkg)) return "应用通知";
        String clean = pkg.trim();
        String known = KNOWN_APP_NAMES.get(clean);
        if (known != null) return known;
        if (ctx != null) {
            try {
                PackageManager pm = ctx.getPackageManager();
                CharSequence label = pm.getApplicationLabel(pm.getApplicationInfo(clean, 0));
                if (!TextUtils.isEmpty(label)) {
                    return label.toString().trim();
                }
            } catch (Exception ignored) {}
        }
        return clean;
    }

    public static String normalizeBodyForDedup(String body) {
        if (body == null) return "";
        String norm = NORMALIZE_STRIP_RE.matcher(body.trim().toLowerCase(Locale.ROOT)).replaceAll("");
        return norm.length() > 64 ? norm.substring(0, 64) : norm;
    }

    public static String contentSignature(String body, long tsMs) {
        String norm = normalizeBodyForDedup(body);
        if (norm.isEmpty()) return "";
        long bucket = Math.max(0L, tsMs) / DEDUP_WINDOW_MS;
        return "sig|" + bucket + "|" + norm;
    }

    public static boolean isSameMessage(JSONObject a, JSONObject b) {
        if (a == null || b == null) return false;
        String idA = a.optString("id", "").trim();
        String idB = b.optString("id", "").trim();
        if (!idA.isEmpty() && idA.equals(idB)) return true;

        String normA = normalizeBodyForDedup(a.optString("body", ""));
        String normB = normalizeBodyForDedup(b.optString("body", ""));
        if (normA.isEmpty() || normB.isEmpty()) return false;
        if (!normA.equals(normB)) return false;

        long tsA = a.optLong("timestamp", 0L);
        long tsB = b.optLong("timestamp", 0L);
        return Math.abs(tsA - tsB) <= DEDUP_WINDOW_MS;
    }

    public static String extractTextFromRichCardJson(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return "";
        if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) {
            return trimmed;
        }
        LinkedHashSet<String> lines = new LinkedHashSet<>();
        try {
            if (trimmed.startsWith("{")) {
                collectJsonText(new JSONObject(trimmed), lines, 0);
            } else {
                collectJsonArrayText(new JSONArray(trimmed), lines, 0);
            }
        } catch (Exception ignored) {
            return "";
        }
        if (lines.isEmpty()) return "";
        return TextUtils.join("\n", lines);
    }

    private static void collectJsonText(JSONObject obj, LinkedHashSet<String> out, int depth) {
        if (obj == null || depth > 8 || out.size() >= 40) return;
        JSONArray names = obj.names();
        if (names == null) return;
        for (int i = 0; i < names.length() && out.size() < 40; i++) {
            String key = names.optString(i, "");
            String lower = key.toLowerCase(Locale.ROOT);
            if (SKIP_JSON_KEYS.contains(lower)) continue;
            Object val = obj.opt(key);
            if (val == null || val == JSONObject.NULL) continue;
            if (val instanceof JSONObject) {
                collectJsonText((JSONObject) val, out, depth + 1);
            } else if (val instanceof JSONArray) {
                collectJsonArrayText((JSONArray) val, out, depth + 1);
            } else if (RICH_CARD_KEYS.contains(lower)) {
                String s = cleanExtractedLine(String.valueOf(val));
                if (!s.isEmpty()) out.add(s);
            }
        }
    }

    private static void collectJsonArrayText(JSONArray arr, LinkedHashSet<String> out, int depth) {
        if (arr == null || depth > 8 || out.size() >= 40) return;
        for (int i = 0; i < arr.length() && out.size() < 40; i++) {
            Object val = arr.opt(i);
            if (val instanceof JSONObject) {
                collectJsonText((JSONObject) val, out, depth + 1);
            } else if (val instanceof JSONArray) {
                collectJsonArrayText((JSONArray) val, out, depth + 1);
            }
        }
    }

    private static String cleanExtractedLine(String value) {
        if (value == null) return "";
        String s = value.trim();
        if (s.isEmpty()) return "";
        String lower = s.toLowerCase(Locale.ROOT);
        if (lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("mailto:") || lower.startsWith("tel:")) {
            return "";
        }
        return s.replaceAll("\\s+", " ").trim();
    }

    public static List<JSONObject> readRecentMessages(
        Context ctx,
        long minTimestampMs,
        int limit,
        boolean filterOtp
    ) {
        int safeLimit = Math.max(1, Math.min(200, limit));
        List<JSONObject> collected = new ArrayList<>();

        boolean hasReadSms = ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_SMS)
            == PackageManager.PERMISSION_GRANTED;
        if (hasReadSms) {
            ContentResolver cr = ctx.getContentResolver();
            readSmsInbox(cr, minTimestampMs, safeLimit, collected);
            readMmsInbox(cr, minTimestampMs, Math.min(safeLimit, 60), collected);
            readOemRcsProviders(cr, minTimestampMs, Math.min(safeLimit, 60), collected);
        }

        // Always merge active system messaging notifications (covers 5G消息 cards not written to sms/mms DB)
        try {
            List<JSONObject> activeNotifs = CcaNotificationListenerService.snapshotActiveMessagingNotifications(ctx);
            if (activeNotifs != null) {
                for (JSONObject ev : activeNotifs) {
                    if (ev == null) continue;
                    long ts = ev.optLong("timestamp", 0L);
                    if (minTimestampMs > 0 && ts < minTimestampMs) continue;
                    collected.add(ev);
                }
            }
        } catch (Exception ignored) {}

        // Filter OTP & empty bodies, then deduplicate by id and normalized body within ±2 min
        List<JSONObject> deduped = new ArrayList<>();
        Map<String, Integer> byId = new HashMap<>();

        // Sort richest/newest first? First sort newest first so latest timestamp wins cleanly.
        collected.sort((a, b) -> Long.compare(b.optLong("timestamp", 0L), a.optLong("timestamp", 0L)));

        for (JSONObject ev : collected) {
            if (ev == null) continue;
            String title = ev.optString("title", "未知号码").trim();
            String body = ev.optString("body", "").trim();
            if (body.isEmpty()) continue;
            if (filterOtp && CcaHubPoller.isOtpMessage(title + " " + body)) continue;

            String id = ev.optString("id", "").trim();
            if (!id.isEmpty() && byId.containsKey(id)) {
                int idx = byId.get(id);
                JSONObject existing = deduped.get(idx);
                if (body.length() > existing.optString("body", "").length()) {
                    deduped.set(idx, ev);
                }
                continue;
            }

            int dupIdx = -1;
            for (int i = 0; i < deduped.size(); i++) {
                if (isSameMessage(deduped.get(i), ev)) {
                    dupIdx = i;
                    break;
                }
            }
            if (dupIdx >= 0) {
                JSONObject existing = deduped.get(dupIdx);
                if (body.length() > existing.optString("body", "").length()) {
                    String oldId = existing.optString("id", "").trim();
                    if (!oldId.isEmpty()) byId.remove(oldId);
                    deduped.set(dupIdx, ev);
                    if (!id.isEmpty()) byId.put(id, dupIdx);
                }
                continue;
            }

            int newIdx = deduped.size();
            deduped.add(ev);
            if (!id.isEmpty()) byId.put(id, newIdx);
        }

        deduped.sort((a, b) -> Long.compare(b.optLong("timestamp", 0L), a.optLong("timestamp", 0L)));
        if (deduped.size() > safeLimit) {
            return new ArrayList<>(deduped.subList(0, safeLimit));
        }
        return deduped;
    }

    private static void readSmsInbox(
        ContentResolver cr,
        long minTimestampMs,
        int limit,
        List<JSONObject> out
    ) {
        Cursor cursor = null;
        try {
            String selection = minTimestampMs > 0 ? Telephony.Sms.DATE + " >= ?" : null;
            String[] selectionArgs = minTimestampMs > 0 ? new String[]{String.valueOf(minTimestampMs)} : null;
            cursor = cr.query(
                Telephony.Sms.Inbox.CONTENT_URI,
                new String[]{Telephony.Sms._ID, Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE},
                selection,
                selectionArgs,
                Telephony.Sms.DEFAULT_SORT_ORDER + " LIMIT " + limit
            );
            if (cursor == null) return;
            while (cursor.moveToNext()) {
                String id = cursor.getString(0);
                String addr = cursor.getString(1) != null ? cursor.getString(1) : "未知号码";
                String body = cursor.getString(2) != null ? cursor.getString(2).trim() : "";
                long ts = normalizeTimestampMs(cursor.getLong(3));
                if (body.isEmpty()) continue;
                JSONObject item = new JSONObject();
                item.put("id", "sms-db-" + id);
                item.put("source", "sms");
                item.put("app", "短信");
                item.put("title", addr);
                item.put("body", body);
                item.put("timestamp", ts);
                out.add(item);
            }
        } catch (Exception ignored) {
        } finally {
            safeClose(cursor);
        }
    }

    private static void readMmsInbox(
        ContentResolver cr,
        long minTimestampMs,
        int limit,
        List<JSONObject> out
    ) {
        Cursor cursor = null;
        try {
            long minSec = minTimestampMs > 0 ? (minTimestampMs / 1000L) : 0L;
            String selection = minSec > 0 ? Telephony.Mms.DATE + " >= ?" : null;
            String[] selectionArgs = minSec > 0 ? new String[]{String.valueOf(minSec)} : null;
            cursor = cr.query(
                Telephony.Mms.Inbox.CONTENT_URI,
                new String[]{Telephony.Mms._ID, Telephony.Mms.DATE, Telephony.Mms.SUBJECT, Telephony.Mms.SUBJECT_CHARSET},
                selection,
                selectionArgs,
                Telephony.Mms.DATE + " DESC LIMIT " + limit
            );
            if (cursor == null) return;
            int count = 0;
            while (cursor.moveToNext() && count < limit) {
                String mmsId = cursor.getString(0);
                long ts = normalizeTimestampMs(cursor.getLong(1));
                if (minTimestampMs > 0 && ts < minTimestampMs) continue;

                String subject = decodeMmsSubject(cursor.getString(2), cursor.isNull(3) ? 106 : cursor.getInt(3));
                String partsText = readMmsPartsText(cr, mmsId);
                StringBuilder bodyBuilder = new StringBuilder();
                if (!subject.isEmpty() && !partsText.contains(subject)) {
                    bodyBuilder.append(subject);
                }
                if (!partsText.isEmpty()) {
                    if (bodyBuilder.length() > 0) bodyBuilder.append('\n');
                    bodyBuilder.append(partsText);
                }
                String fullBody = bodyBuilder.toString().trim();
                if (fullBody.isEmpty()) continue;

                String sender = readMmsSender(cr, mmsId);
                JSONObject item = new JSONObject();
                item.put("id", "mms-db-" + mmsId);
                item.put("source", "sms");
                item.put("app", "5G信息");
                item.put("title", sender.isEmpty() ? "5G信息" : sender);
                item.put("body", fullBody);
                item.put("timestamp", ts);
                out.add(item);
                count++;
            }
        } catch (Exception ignored) {
        } finally {
            safeClose(cursor);
        }
    }

    private static String decodeMmsSubject(String raw, int mibCharset) {
        if (raw == null || raw.trim().isEmpty()) return "";
        try {
            // Android stores MMS subject bytes as ISO-8859-1 chars in SQLite when encoded
            if (mibCharset == 106) { // UTF-8
                byte[] bytes = raw.getBytes(StandardCharsets.ISO_8859_1);
                String decoded = new String(bytes, StandardCharsets.UTF_8).trim();
                if (!decoded.isEmpty() && decoded.indexOf('\uFFFD') < 0) return decoded;
            }
        } catch (Exception ignored) {}
        return raw.trim();
    }

    private static String readMmsSender(ContentResolver cr, String mmsId) {
        Cursor cursor = null;
        String fallback = "";
        try {
            Uri addrUri = Uri.parse("content://mms/" + mmsId + "/addr");
            cursor = cr.query(addrUri, new String[]{"address", "type"}, null, null, null);
            if (cursor == null) return "";
            while (cursor.moveToNext()) {
                String addr = cursor.getString(0);
                int type = cursor.getInt(1);
                if (addr == null) continue;
                addr = addr.trim();
                if (addr.isEmpty() || "insert-address-token".equalsIgnoreCase(addr)) continue;
                if (type == 137) { // PduHeaders.FROM
                    return addr;
                }
                if (fallback.isEmpty()) fallback = addr;
            }
        } catch (Exception ignored) {
        } finally {
            safeClose(cursor);
        }
        return fallback;
    }

    private static String readMmsPartsText(ContentResolver cr, String mmsId) {
        Cursor cursor = null;
        LinkedHashSet<String> parts = new LinkedHashSet<>();
        try {
            cursor = cr.query(
                Uri.parse("content://mms/part"),
                new String[]{"_id", "ct", "_data", "text"},
                "mid = ?",
                new String[]{mmsId},
                null
            );
            if (cursor == null) return "";
            while (cursor.moveToNext()) {
                String partId = cursor.getString(0);
                String ct = cursor.getString(1) != null ? cursor.getString(1).toLowerCase(Locale.ROOT) : "";
                String dataPath = cursor.getString(2);
                String textCol = cursor.getString(3);

                boolean isPlain = ct.startsWith("text/plain");
                boolean isHtml = ct.startsWith("text/html");
                boolean isJson = ct.contains("json") || ct.startsWith("application/vnd.gsma");
                if (!(isPlain || isHtml || isJson)) continue;

                String content = "";
                if (!TextUtils.isEmpty(dataPath)) {
                    content = readPartStream(cr, partId);
                } else if (!TextUtils.isEmpty(textCol)) {
                    content = textCol;
                } else if (!TextUtils.isEmpty(partId)) {
                    content = readPartStream(cr, partId);
                }
                if (TextUtils.isEmpty(content)) continue;

                if (isJson || content.trim().startsWith("{") || content.trim().startsWith("[")) {
                    String flattened = extractTextFromRichCardJson(content);
                    if (!flattened.isEmpty()) content = flattened;
                } else if (isHtml) {
                    content = stripHtml(content);
                }

                content = normalizeWhitespace(content);
                if (!content.isEmpty()) parts.add(content);
            }
        } catch (Exception ignored) {
        } finally {
            safeClose(cursor);
        }
        return TextUtils.join("\n", parts);
    }

    private static String readPartStream(ContentResolver cr, String partId) {
        InputStream is = null;
        try {
            is = cr.openInputStream(Uri.parse("content://mms/part/" + partId));
            if (is == null) return "";
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int total = 0;
            int n;
            while ((n = is.read(buf)) != -1 && total < MAX_PART_BYTES) {
                int toWrite = Math.min(n, MAX_PART_BYTES - total);
                baos.write(buf, 0, toWrite);
                total += toWrite;
            }
            return new String(baos.toByteArray(), Charset.forName("UTF-8"));
        } catch (Exception ignored) {
            return "";
        } finally {
            if (is != null) {
                try { is.close(); } catch (Exception ignored) {}
            }
        }
    }

    private static void readOemRcsProviders(
        ContentResolver cr,
        long minTimestampMs,
        int limit,
        List<JSONObject> out
    ) {
        for (String[] entry : RCS_PROBE_URIS) {
            String tag = entry[0];
            String uriStr = entry[1];
            Cursor cursor = null;
            try {
                cursor = cr.query(Uri.parse(uriStr), null, null, null, null);
                if (cursor == null || cursor.getCount() <= 0) continue;

                String[] cols = cursor.getColumnNames();
                if (cols == null || cols.length == 0) continue;

                int idIdx = findColumn(cols, "_id", "id", "msg_id", "message_id");
                int senderIdx = findColumn(cols, "address", "sender", "remote_uri", "from_address", "origin", "peer_number", "number");
                int bodyIdx = findColumn(cols, "card_json", "body", "content", "text", "message", "snippet", "raw_content", "payload");
                int tsIdx = findColumn(cols, "date", "timestamp", "time", "received_time", "create_time", "date_sent");
                int dirIdx = findColumn(cols, "direction", "type", "msg_box", "box", "is_incoming");

                int scanned = 0;
                int kept = 0;
                // Move from end to favor newest records if cursor is oldest-first
                boolean fromEnd = cursor.moveToLast();
                if (!fromEnd) continue;
                do {
                    scanned++;
                    if (scanned > 300 || kept >= limit) break;

                    if (dirIdx >= 0 && isOutgoingRow(cols[dirIdx], cursor, dirIdx)) {
                        continue;
                    }
                    String rawBody = bodyIdx >= 0 ? safeGetString(cursor, bodyIdx) : "";
                    if (rawBody.isEmpty()) continue;

                    String body = extractTextFromRichCardJson(rawBody);
                    body = normalizeWhitespace(body);
                    if (body.isEmpty()) continue;

                    long ts = tsIdx >= 0 ? normalizeTimestampMs(safeGetLong(cursor, tsIdx)) : System.currentTimeMillis();
                    if (minTimestampMs > 0 && ts < minTimestampMs) continue;

                    String sender = senderIdx >= 0 ? safeGetString(cursor, senderIdx) : "";
                    if (sender.isEmpty()) sender = "5G信息";
                    String rowId = idIdx >= 0 ? safeGetString(cursor, idIdx) : String.valueOf(ts);

                    JSONObject item = new JSONObject();
                    item.put("id", "rcs-db-" + tag + "-" + rowId);
                    item.put("source", "sms");
                    item.put("app", "5G信息");
                    item.put("title", sender);
                    item.put("body", body);
                    item.put("timestamp", ts);
                    out.add(item);
                    kept++;
                } while (cursor.moveToPrevious());
            } catch (Exception ignored) {
                // Provider missing, inaccessible, or OEM-restricted: skip cleanly
            } finally {
                safeClose(cursor);
            }
        }
    }

    private static boolean isOutgoingRow(String colName, Cursor cursor, int idx) {
        try {
            String lower = colName.toLowerCase(Locale.ROOT);
            int val = cursor.getInt(idx);
            if ("is_incoming".equals(lower)) {
                return val == 0;
            }
            if ("direction".equals(lower)) {
                // Common RCS convention: 0/1 = incoming vs outgoing depending on OEM; skip explicit "out"/2
                String s = safeGetString(cursor, idx).toLowerCase(Locale.ROOT);
                return s.contains("out") || s.contains("sent") || val == 2;
            }
            // Telephony box convention: 1 = inbox, 2 = sent, 3 = draft, 4 = outbox, 5 = failed, 6 = queued
            return val == 2 || val == 3 || val == 4 || val == 5 || val == 6;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static int findColumn(String[] cols, String... candidates) {
        for (String cand : candidates) {
            for (int i = 0; i < cols.length; i++) {
                if (cols[i] != null && cols[i].equalsIgnoreCase(cand)) {
                    return i;
                }
            }
        }
        return -1;
    }

    private static String safeGetString(Cursor cursor, int idx) {
        try {
            String s = cursor.getString(idx);
            return s != null ? s.trim() : "";
        } catch (Exception ignored) {
            return "";
        }
    }

    private static long safeGetLong(Cursor cursor, int idx) {
        try {
            return cursor.getLong(idx);
        } catch (Exception ignored) {
            try {
                return Long.parseLong(safeGetString(cursor, idx));
            } catch (Exception ignored2) {
                return 0L;
            }
        }
    }

    private static long normalizeTimestampMs(long raw) {
        if (raw <= 0L) return System.currentTimeMillis();
        return raw < 10_000_000_000L ? raw * 1000L : raw;
    }

    private static String stripHtml(String html) {
        return HTML_TAG_RE.matcher(html)
            .replaceAll(" ")
            .replace("&nbsp;", " ")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&");
    }

    private static String normalizeWhitespace(String s) {
        if (s == null) return "";
        String out = MULTI_WS_RE.matcher(s.replace("\r\n", "\n").replace('\r', '\n')).replaceAll(" ");
        out = MULTI_NL_RE.matcher(out).replaceAll("\n\n");
        return out.trim();
    }

    private static void safeClose(Cursor cursor) {
        if (cursor != null) {
            try { cursor.close(); } catch (Exception ignored) {}
        }
    }
}
