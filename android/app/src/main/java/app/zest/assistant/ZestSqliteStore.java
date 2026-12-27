package app.zest.assistant;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * On-device SQLite + FTS5 (with automatic FTS4/LIKE fallback for older ROMs)
 * storing Zest's long-term memory facts, conversation episodes, and local ledger entries.
 */
public class ZestSqliteStore extends SQLiteOpenHelper {
    private static final String DB_NAME = "zest_local.db";
    private static final int DB_VERSION = 1;

    private static final int MAX_FACTS_RETURN = 2000;
    private static final int MAX_EPISODES_RETURN = 500;
    private static final String FTS_MODE_KEY = "fts_mode";

    private static volatile ZestSqliteStore sInstance;
    private volatile String mFtsMode = "unknown";

    public static ZestSqliteStore getInstance(Context ctx) {
        if (sInstance == null) {
            synchronized (ZestSqliteStore.class) {
                if (sInstance == null) {
                    sInstance = new ZestSqliteStore(ctx.getApplicationContext());
                }
            }
        }
        return sInstance;
    }

    private ZestSqliteStore(Context context) {
        super(context, DB_NAME, null, DB_VERSION);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS kv_meta (" +
                "key TEXT PRIMARY KEY, " +
                "value TEXT, " +
                "updated_at INTEGER" +
            ")"
        );

        db.execSQL(
            "CREATE TABLE IF NOT EXISTS memory_facts (" +
                "id TEXT PRIMARY KEY, " +
                "category TEXT, " +
                "fact_key TEXT, " +
                "content TEXT, " +
                "tokens TEXT, " +
                "pinned INTEGER DEFAULT 0, " +
                "source TEXT, " +
                "created_at INTEGER, " +
                "updated_at INTEGER" +
            ")"
        );
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_mem_facts_updated ON memory_facts(updated_at DESC)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_mem_facts_key ON memory_facts(fact_key)");

        db.execSQL(
            "CREATE TABLE IF NOT EXISTS memory_episodes (" +
                "id TEXT PRIMARY KEY, " +
                "title TEXT, " +
                "summary TEXT, " +
                "keywords TEXT, " +
                "tokens TEXT, " +
                "message_count INTEGER DEFAULT 0, " +
                "created_at INTEGER" +
            ")"
        );
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_mem_ep_created ON memory_episodes(created_at DESC)");

        db.execSQL(
            "CREATE TABLE IF NOT EXISTS ledger_entries (" +
                "id TEXT PRIMARY KEY, " +
                "direction TEXT, " +
                "amount_cents INTEGER, " +
                "merchant TEXT, " +
                "category TEXT, " +
                "account TEXT, " +
                "note TEXT, " +
                "source TEXT, " +
                "raw_hash TEXT, " +
                "occurred_at INTEGER, " +
                "created_at INTEGER, " +
                "tokens TEXT" +
            ")"
        );
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_ledger_occurred ON ledger_entries(occurred_at DESC)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_ledger_dedup ON ledger_entries(direction, amount_cents, occurred_at)");

        String mode = probeFtsMode(db);
        mFtsMode = mode;
        createFtsTables(db, mode);
        saveMetaRaw(db, FTS_MODE_KEY, mode);
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        onCreate(db);
    }

    @Override
    public void onOpen(SQLiteDatabase db) {
        super.onOpen(db);
        if ("unknown".equals(mFtsMode)) {
            String stored = getMetaRaw(db, FTS_MODE_KEY, "");
            if (stored.isEmpty()) {
                stored = probeFtsMode(db);
                saveMetaRaw(db, FTS_MODE_KEY, stored);
            }
            mFtsMode = stored;
        }
    }

    private String probeFtsMode(SQLiteDatabase db) {
        try {
            db.execSQL("DROP TABLE IF EXISTS _fts5_probe");
            db.execSQL("CREATE VIRTUAL TABLE _fts5_probe USING fts5(x)");
            db.execSQL("DROP TABLE _fts5_probe");
            return "fts5";
        } catch (Throwable ignored) {}
        try {
            db.execSQL("DROP TABLE IF EXISTS _fts4_probe");
            db.execSQL("CREATE VIRTUAL TABLE _fts4_probe USING fts4(x)");
            db.execSQL("DROP TABLE _fts4_probe");
            return "fts4";
        } catch (Throwable ignored) {}
        return "like";
    }

    private void createFtsTables(SQLiteDatabase db, String mode) {
        if ("fts5".equals(mode)) {
            db.execSQL("CREATE VIRTUAL TABLE IF NOT EXISTS memory_facts_fts USING fts5(id UNINDEXED, content, tokens)");
            db.execSQL("CREATE VIRTUAL TABLE IF NOT EXISTS memory_episodes_fts USING fts5(id UNINDEXED, title, summary, tokens)");
            db.execSQL("CREATE VIRTUAL TABLE IF NOT EXISTS ledger_fts USING fts5(id UNINDEXED, merchant, category, note, tokens)");
        } else if ("fts4".equals(mode)) {
            db.execSQL("CREATE VIRTUAL TABLE IF NOT EXISTS memory_facts_fts USING fts4(id, content, tokens, notindexed=id)");
            db.execSQL("CREATE VIRTUAL TABLE IF NOT EXISTS memory_episodes_fts USING fts4(id, title, summary, tokens, notindexed=id)");
            db.execSQL("CREATE VIRTUAL TABLE IF NOT EXISTS ledger_fts USING fts4(id, merchant, category, note, tokens, notindexed=id)");
        }
    }

    public String getFtsMode() {
        getReadableDatabase();
        return mFtsMode;
    }

    /**
     * Chinese 2-gram + alphanumeric tokenizer for high-recall FTS5 matching.
     */
    public static String tokenizeCjkBigrams(String text) {
        if (text == null || text.trim().isEmpty()) return "";
        String lower = text.toLowerCase(Locale.ROOT);
        StringBuilder cleaned = new StringBuilder(lower.length());
        for (int i = 0; i < lower.length(); i++) {
            char c = lower.charAt(i);
            if ((c >= '\u4e00' && c <= '\u9fa5')
                || (c >= 'a' && c <= 'z')
                || (c >= '0' && c <= '9')) {
                cleaned.append(c);
            } else {
                cleaned.append(' ');
            }
        }
        Set<String> tokens = new LinkedHashSet<>();
        String[] segs = cleaned.toString().split("\\s+");
        for (String seg : segs) {
            if (seg.isEmpty()) continue;
            boolean isAscii = true;
            for (int i = 0; i < seg.length(); i++) {
                char c = seg.charAt(i);
                if (c >= '\u4e00' && c <= '\u9fa5') {
                    isAscii = false;
                    break;
                }
            }
            if (isAscii) {
                if (seg.length() >= 2) tokens.add(seg);
            } else {
                // Handle mixed CJK+ASCII segments cleanly
                StringBuilder cjkBuf = new StringBuilder();
                StringBuilder ascBuf = new StringBuilder();
                for (int i = 0; i < seg.length(); i++) {
                    char c = seg.charAt(i);
                    if (c >= '\u4e00' && c <= '\u9fa5') {
                        if (ascBuf.length() >= 2) tokens.add(ascBuf.toString());
                        ascBuf.setLength(0);
                        cjkBuf.append(c);
                    } else {
                        flushCjk(cjkBuf, tokens);
                        ascBuf.append(c);
                    }
                }
                flushCjk(cjkBuf, tokens);
                if (ascBuf.length() >= 2) tokens.add(ascBuf.toString());
            }
            if (tokens.size() >= 180) break;
        }
        StringBuilder out = new StringBuilder();
        for (String t : tokens) {
            if (out.length() > 0) out.append(' ');
            out.append(t);
        }
        return out.toString();
    }

    private static void flushCjk(StringBuilder buf, Set<String> out) {
        int len = buf.length();
        if (len == 1) {
            out.add(buf.toString());
        } else if (len >= 2) {
            for (int i = 0; i < len - 1; i++) {
                out.add(buf.substring(i, i + 2));
                if (out.size() >= 180) break;
            }
        }
        buf.setLength(0);
    }

    private static String buildFtsQuery(String query) {
        String tokenized = tokenizeCjkBigrams(query);
        if (tokenized.isEmpty()) return "";
        String[] parts = tokenized.split("\\s+");
        StringBuilder sb = new StringBuilder();
        int added = 0;
        for (String p : parts) {
            if (p.isEmpty()) continue;
            // Strip any special FTS operator chars just in case
            String safe = p.replaceAll("[^\\u4e00-\\u9fa5a-z0-9]", "");
            if (safe.isEmpty()) continue;
            if (sb.length() > 0) sb.append(" OR ");
            sb.append('"').append(safe).append('"');
            if (++added >= 18) break;
        }
        return sb.toString();
    }

    private void saveMetaRaw(SQLiteDatabase db, String key, String value) {
        ContentValues cv = new ContentValues();
        cv.put("key", key);
        cv.put("value", value != null ? value : "");
        cv.put("updated_at", System.currentTimeMillis());
        db.insertWithOnConflict("kv_meta", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    private String getMetaRaw(SQLiteDatabase db, String key, String def) {
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT value FROM kv_meta WHERE key = ? LIMIT 1", new String[]{key});
            if (c.moveToFirst()) return c.getString(0);
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.close();
        }
        return def;
    }

    // ------------------------------------------------------------------
    // Memory Store Operations
    // ------------------------------------------------------------------

    public JSONObject getMemoryStore() {
        SQLiteDatabase db = getReadableDatabase();
        JSONObject out = new JSONObject();
        try {
            out.put("version", 1);
            out.put("userProfile", getMetaRaw(db, "user_profile", ""));
            out.put("soulPersona", getMetaRaw(db, "soul_persona", ""));
            out.put("ftsMode", mFtsMode);
            out.put("migratedV1", "1".equals(getMetaRaw(db, "migrated_v1", "0")));

            JSONArray facts = new JSONArray();
            Cursor fc = db.rawQuery(
                "SELECT id, category, fact_key, content, pinned, source, created_at, updated_at " +
                    "FROM memory_facts ORDER BY pinned DESC, updated_at DESC LIMIT ?",
                new String[]{String.valueOf(MAX_FACTS_RETURN)}
            );
            try {
                while (fc.moveToNext()) {
                    JSONObject f = new JSONObject();
                    f.put("id", fc.getString(0));
                    f.put("category", fc.getString(1));
                    String fk = fc.getString(2);
                    if (fk != null && !fk.isEmpty()) f.put("key", fk);
                    f.put("content", fc.getString(3));
                    f.put("pinned", fc.getInt(4) == 1);
                    f.put("source", fc.getString(5));
                    f.put("createdAt", fc.getLong(6));
                    f.put("updatedAt", fc.getLong(7));
                    facts.put(f);
                }
            } finally {
                fc.close();
            }
            out.put("facts", facts);

            JSONArray episodes = new JSONArray();
            Cursor ec = db.rawQuery(
                "SELECT id, title, summary, keywords, message_count, created_at " +
                    "FROM memory_episodes ORDER BY created_at DESC LIMIT ?",
                new String[]{String.valueOf(MAX_EPISODES_RETURN)}
            );
            try {
                while (ec.moveToNext()) {
                    JSONObject ep = new JSONObject();
                    ep.put("id", ec.getString(0));
                    ep.put("title", ec.getString(1));
                    ep.put("summary", ec.getString(2));
                    String kwRaw = ec.getString(3);
                    try {
                        ep.put("keywords", new JSONArray(kwRaw != null && !kwRaw.isEmpty() ? kwRaw : "[]"));
                    } catch (JSONException ignored) {
                        ep.put("keywords", new JSONArray());
                    }
                    ep.put("messageCount", ec.getInt(4));
                    ep.put("createdAt", ec.getLong(5));
                    episodes.put(ep);
                }
            } finally {
                ec.close();
            }
            out.put("episodes", episodes);
            out.put("updatedAt", System.currentTimeMillis());
        } catch (JSONException ignored) {}
        return out;
    }

    public void saveMemoryMeta(String userProfile, String soulPersona, boolean markMigrated) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            if (userProfile != null) saveMetaRaw(db, "user_profile", userProfile);
            if (soulPersona != null) saveMetaRaw(db, "soul_persona", soulPersona);
            if (markMigrated) saveMetaRaw(db, "migrated_v1", "1");
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public void upsertMemoryFact(JSONObject fact) {
        if (fact == null) return;
        String id = fact.optString("id", "").trim();
        String content = fact.optString("content", "").trim();
        if (id.isEmpty() || content.isEmpty()) return;

        String category = fact.optString("category", "other");
        String factKey = fact.optString("key", "").trim().toLowerCase(Locale.ROOT);
        boolean pinned = fact.optBoolean("pinned", false);
        String source = fact.optString("source", "chat");
        long now = System.currentTimeMillis();
        long createdAt = fact.optLong("createdAt", now);
        long updatedAt = fact.optLong("updatedAt", now);
        String tokens = tokenizeCjkBigrams(content + " " + factKey + " " + category);

        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            // If key collides with another row, delete the older row id from both tables
            if (!factKey.isEmpty()) {
                Cursor c = db.rawQuery(
                    "SELECT id FROM memory_facts WHERE fact_key = ? AND id != ?",
                    new String[]{factKey, id}
                );
                try {
                    while (c.moveToNext()) {
                        String oldId = c.getString(0);
                        db.delete("memory_facts", "id = ?", new String[]{oldId});
                        deleteFtsRow(db, "memory_facts_fts", oldId);
                    }
                } finally {
                    c.close();
                }
            }

            ContentValues cv = new ContentValues();
            cv.put("id", id);
            cv.put("category", category);
            cv.put("fact_key", factKey);
            cv.put("content", content);
            cv.put("tokens", tokens);
            cv.put("pinned", pinned ? 1 : 0);
            cv.put("source", source);
            cv.put("created_at", createdAt);
            cv.put("updated_at", updatedAt);
            db.insertWithOnConflict("memory_facts", null, cv, SQLiteDatabase.CONFLICT_REPLACE);

            deleteFtsRow(db, "memory_facts_fts", id);
            if (!"like".equals(mFtsMode)) {
                ContentValues fcv = new ContentValues();
                fcv.put("id", id);
                fcv.put("content", content);
                fcv.put("tokens", tokens);
                db.insert("memory_facts_fts", null, fcv);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public int deleteMemoryFact(String id, String query) {
        SQLiteDatabase db = getWritableDatabase();
        int removed = 0;
        db.beginTransaction();
        try {
            if (id != null && !id.trim().isEmpty()) {
                String tid = id.trim();
                removed = db.delete("memory_facts", "id = ?", new String[]{tid});
                deleteFtsRow(db, "memory_facts_fts", tid);
            } else if (query != null && !query.trim().isEmpty()) {
                String like = "%" + query.trim() + "%";
                Cursor c = db.rawQuery(
                    "SELECT id FROM memory_facts WHERE content LIKE ? OR fact_key LIKE ?",
                    new String[]{like, like}
                );
                List<String> ids = new ArrayList<>();
                try {
                    while (c.moveToNext()) ids.add(c.getString(0));
                } finally {
                    c.close();
                }
                for (String rid : ids) {
                    removed += db.delete("memory_facts", "id = ?", new String[]{rid});
                    deleteFtsRow(db, "memory_facts_fts", rid);
                }
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return removed;
    }

    public void appendEpisode(JSONObject ep) {
        if (ep == null) return;
        String id = ep.optString("id", "").trim();
        String title = ep.optString("title", "").trim();
        String summary = ep.optString("summary", "").trim();
        if (id.isEmpty() || summary.isEmpty()) return;

        JSONArray kwArr = ep.optJSONArray("keywords");
        String kwStr = kwArr != null ? kwArr.toString() : "[]";
        String kwPlain = "";
        if (kwArr != null) {
            StringBuilder kwb = new StringBuilder();
            for (int i = 0; i < kwArr.length(); i++) {
                String k = kwArr.optString(i, "").trim();
                if (!k.isEmpty()) {
                    if (kwb.length() > 0) kwb.append(' ');
                    kwb.append(k);
                }
            }
            kwPlain = kwb.toString();
        }
        int msgCount = ep.optInt("messageCount", 0);
        long createdAt = ep.optLong("createdAt", System.currentTimeMillis());
        String tokens = tokenizeCjkBigrams(title + " " + summary + " " + kwPlain);

        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues cv = new ContentValues();
            cv.put("id", id);
            cv.put("title", title);
            cv.put("summary", summary);
            cv.put("keywords", kwStr);
            cv.put("tokens", tokens);
            cv.put("message_count", msgCount);
            cv.put("created_at", createdAt);
            db.insertWithOnConflict("memory_episodes", null, cv, SQLiteDatabase.CONFLICT_REPLACE);

            deleteFtsRow(db, "memory_episodes_fts", id);
            if (!"like".equals(mFtsMode)) {
                ContentValues fcv = new ContentValues();
                fcv.put("id", id);
                fcv.put("title", title);
                fcv.put("summary", summary);
                fcv.put("tokens", tokens);
                db.insert("memory_episodes_fts", null, fcv);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public void importMemoryStore(JSONObject store, boolean replaceAll) {
        if (store == null) return;
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            if (replaceAll) {
                db.delete("memory_facts", null, null);
                db.delete("memory_episodes", null, null);
                if (!"like".equals(mFtsMode)) {
                    db.delete("memory_facts_fts", null, null);
                    db.delete("memory_episodes_fts", null, null);
                }
            }
            if (store.has("userProfile")) {
                saveMetaRaw(db, "user_profile", store.optString("userProfile", ""));
            }
            if (store.has("soulPersona")) {
                saveMetaRaw(db, "soul_persona", store.optString("soulPersona", ""));
            }
            JSONArray facts = store.optJSONArray("facts");
            if (facts != null) {
                for (int i = 0; i < facts.length(); i++) {
                    JSONObject f = facts.optJSONObject(i);
                    if (f != null) upsertMemoryFact(f);
                }
            }
            JSONArray episodes = store.optJSONArray("episodes");
            if (episodes != null) {
                for (int i = 0; i < episodes.length(); i++) {
                    JSONObject ep = episodes.optJSONObject(i);
                    if (ep != null) appendEpisode(ep);
                }
            }
            saveMetaRaw(db, "migrated_v1", "1");
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public JSONObject searchMemory(String query, int limit) {
        int lim = Math.max(1, Math.min(30, limit));
        SQLiteDatabase db = getReadableDatabase();
        JSONObject out = new JSONObject();
        JSONArray factsOut = new JSONArray();
        JSONArray episodesOut = new JSONArray();
        String trimmed = query != null ? query.trim() : "";

        try {
            out.put("ftsMode", mFtsMode);
            if (!trimmed.isEmpty()) {
                List<String> factIds = searchFtsIds(db, "memory_facts_fts", "memory_facts", "content", trimmed, lim);
                for (String id : factIds) {
                    JSONObject f = getFactById(db, id);
                    if (f != null) factsOut.put(f);
                }
                List<String> epIds = searchFtsIds(db, "memory_episodes_fts", "memory_episodes", "title || ' ' || summary", trimmed, lim);
                for (String id : epIds) {
                    JSONObject ep = getEpisodeById(db, id);
                    if (ep != null) episodesOut.put(ep);
                }
            }
            out.put("facts", factsOut);
            out.put("episodes", episodesOut);
        } catch (JSONException ignored) {}
        return out;
    }

    private List<String> searchFtsIds(SQLiteDatabase db, String ftsTable, String baseTable, String likeExpr, String query, int limit) {
        List<String> ids = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        if (!"like".equals(mFtsMode)) {
            String ftsQuery = buildFtsQuery(query);
            if (!ftsQuery.isEmpty()) {
                String sql = "fts5".equals(mFtsMode)
                    ? "SELECT id FROM " + ftsTable + " WHERE " + ftsTable + " MATCH ? ORDER BY bm25(" + ftsTable + ") LIMIT ?"
                    : "SELECT id FROM " + ftsTable + " WHERE " + ftsTable + " MATCH ? LIMIT ?";
                Cursor c = null;
                try {
                    c = db.rawQuery(sql, new String[]{ftsQuery, String.valueOf(limit)});
                    while (c.moveToNext()) {
                        String id = c.getString(0);
                        if (seen.add(id)) ids.add(id);
                    }
                } catch (Exception ignored) {
                    // Fallback to LIKE below
                } finally {
                    if (c != null) c.close();
                }
            }
        }
        if (ids.size() < limit) {
            String like = "%" + query + "%";
            Cursor c = null;
            try {
                c = db.rawQuery(
                    "SELECT id FROM " + baseTable + " WHERE " + likeExpr + " LIKE ? LIMIT ?",
                    new String[]{like, String.valueOf(limit)}
                );
                while (c.moveToNext() && ids.size() < limit) {
                    String id = c.getString(0);
                    if (seen.add(id)) ids.add(id);
                }
            } catch (Exception ignored) {
            } finally {
                if (c != null) c.close();
            }
        }
        return ids;
    }

    private JSONObject getFactById(SQLiteDatabase db, String id) {
        Cursor c = db.rawQuery(
            "SELECT id, category, fact_key, content, pinned, source, created_at, updated_at FROM memory_facts WHERE id = ? LIMIT 1",
            new String[]{id}
        );
        try {
            if (!c.moveToFirst()) return null;
            JSONObject f = new JSONObject();
            f.put("id", c.getString(0));
            f.put("category", c.getString(1));
            String fk = c.getString(2);
            if (fk != null && !fk.isEmpty()) f.put("key", fk);
            f.put("content", c.getString(3));
            f.put("pinned", c.getInt(4) == 1);
            f.put("source", c.getString(5));
            f.put("createdAt", c.getLong(6));
            f.put("updatedAt", c.getLong(7));
            return f;
        } catch (JSONException e) {
            return null;
        } finally {
            c.close();
        }
    }

    private JSONObject getEpisodeById(SQLiteDatabase db, String id) {
        Cursor c = db.rawQuery(
            "SELECT id, title, summary, keywords, message_count, created_at FROM memory_episodes WHERE id = ? LIMIT 1",
            new String[]{id}
        );
        try {
            if (!c.moveToFirst()) return null;
            JSONObject ep = new JSONObject();
            ep.put("id", c.getString(0));
            ep.put("title", c.getString(1));
            ep.put("summary", c.getString(2));
            try {
                ep.put("keywords", new JSONArray(c.getString(3) != null ? c.getString(3) : "[]"));
            } catch (JSONException ignored) {
                ep.put("keywords", new JSONArray());
            }
            ep.put("messageCount", c.getInt(4));
            ep.put("createdAt", c.getLong(5));
            return ep;
        } catch (JSONException e) {
            return null;
        } finally {
            c.close();
        }
    }

    private void deleteFtsRow(SQLiteDatabase db, String ftsTable, String id) {
        if ("like".equals(mFtsMode)) return;
        try {
            db.delete(ftsTable, "id = ?", new String[]{id});
        } catch (Exception ignored) {}
    }

    // ------------------------------------------------------------------
    // Ledger Operations (Phase 3)
    // ------------------------------------------------------------------

    public JSONObject addLedgerEntry(JSONObject entry, boolean dedupWindow3Min) {
        JSONObject out = new JSONObject();
        if (entry == null) return out;

        String direction = "income".equals(entry.optString("direction")) ? "income" : "expense";
        long amountCents = entry.optLong("amountCents", Math.round(entry.optDouble("amount", 0) * 100.0));
        if (amountCents <= 0) return out;

        String merchant = entry.optString("merchant", "未命名账单").trim();
        if (merchant.isEmpty()) merchant = "未命名账单";
        String category = entry.optString("category", "其他").trim();
        if (category.isEmpty()) category = "其他";
        String account = entry.optString("account", "").trim();
        String note = entry.optString("note", "").trim();
        String source = entry.optString("source", "manual").trim();
        String rawHash = entry.optString("rawHash", "").trim();
        long now = System.currentTimeMillis();
        long occurredAt = entry.optLong("occurredAt", now);
        long createdAt = entry.optLong("createdAt", now);
        String id = entry.optString("id", "").trim();
        if (id.isEmpty()) id = "led-" + now + "-" + Math.abs((merchant + amountCents + occurredAt).hashCode() % 10000);

        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            if (dedupWindow3Min) {
                long minT = occurredAt - 3 * 60_000L;
                long maxT = occurredAt + 3 * 60_000L;
                Cursor c = db.rawQuery(
                    "SELECT id, merchant, account, note, category, raw_hash FROM ledger_entries " +
                        "WHERE direction = ? AND amount_cents = ? AND occurred_at BETWEEN ? AND ? LIMIT 1",
                    new String[]{direction, String.valueOf(amountCents), String.valueOf(minT), String.valueOf(maxT)}
                );
                try {
                    if (c.moveToFirst()) {
                        String existingId = c.getString(0);
                        String existingMerchant = c.getString(1);
                        String existingAccount = c.getString(2);
                        String existingNote = c.getString(3);
                        String existingCategory = c.getString(4);
                        // Keep the richer merchant/category if newly arrived record is more specific
                        boolean upgradeMerchant = isGenericMerchant(existingMerchant) && !isGenericMerchant(merchant);
                        if (upgradeMerchant || (existingAccount.isEmpty() && !account.isEmpty())) {
                            ContentValues ucv = new ContentValues();
                            if (upgradeMerchant) {
                                ucv.put("merchant", merchant);
                                if ("其他".equals(existingCategory) && !"其他".equals(category)) {
                                    ucv.put("category", category);
                                }
                            }
                            if (existingAccount.isEmpty() && !account.isEmpty()) ucv.put("account", account);
                            if (existingNote.isEmpty() && !note.isEmpty()) ucv.put("note", note);
                            String mergedMerchant = upgradeMerchant ? merchant : existingMerchant;
                            String mergedCat = (upgradeMerchant && "其他".equals(existingCategory)) ? category : existingCategory;
                            String tokens = tokenizeCjkBigrams(mergedMerchant + " " + mergedCat + " " + existingNote + " " + note + " " + account);
                            ucv.put("tokens", tokens);
                            db.update("ledger_entries", ucv, "id = ?", new String[]{existingId});
                            deleteFtsRow(db, "ledger_fts", existingId);
                            if (!"like".equals(mFtsMode)) {
                                ContentValues fcv = new ContentValues();
                                fcv.put("id", existingId);
                                fcv.put("merchant", mergedMerchant);
                                fcv.put("category", mergedCat);
                                fcv.put("note", existingNote.isEmpty() ? note : existingNote);
                                fcv.put("tokens", tokens);
                                db.insert("ledger_fts", null, fcv);
                            }
                        }
                        db.setTransactionSuccessful();
                        out.put("ok", true);
                        out.put("deduplicated", true);
                        out.put("entry", getLedgerById(db, existingId));
                        return out;
                    }
                } finally {
                    c.close();
                }
            }

            String tokens = tokenizeCjkBigrams(merchant + " " + category + " " + account + " " + note);
            ContentValues cv = new ContentValues();
            cv.put("id", id);
            cv.put("direction", direction);
            cv.put("amount_cents", amountCents);
            cv.put("merchant", merchant);
            cv.put("category", category);
            cv.put("account", account);
            cv.put("note", note);
            cv.put("source", source);
            cv.put("raw_hash", rawHash);
            cv.put("occurred_at", occurredAt);
            cv.put("created_at", createdAt);
            cv.put("tokens", tokens);
            db.insertWithOnConflict("ledger_entries", null, cv, SQLiteDatabase.CONFLICT_REPLACE);

            deleteFtsRow(db, "ledger_fts", id);
            if (!"like".equals(mFtsMode)) {
                ContentValues fcv = new ContentValues();
                fcv.put("id", id);
                fcv.put("merchant", merchant);
                fcv.put("category", category);
                fcv.put("note", note);
                fcv.put("tokens", tokens);
                db.insert("ledger_fts", null, fcv);
            }
            db.setTransactionSuccessful();
            out.put("ok", true);
            out.put("deduplicated", false);
            out.put("entry", getLedgerById(db, id));
        } catch (JSONException ignored) {
        } finally {
            db.endTransaction();
        }
        return out;
    }

    private static boolean isGenericMerchant(String m) {
        if (m == null || m.trim().isEmpty()) return true;
        String s = m.trim();
        return s.equals("未命名账单") || s.equals("消费支出") || s.equals("扫码支付")
            || s.equals("微信支付") || s.equals("支付宝") || s.equals("银行卡消费") || s.equals("转账");
    }

    public boolean updateLedgerEntry(String id, JSONObject patch) {
        if (id == null || id.trim().isEmpty() || patch == null) return false;
        SQLiteDatabase db = getWritableDatabase();
        JSONObject cur = getLedgerById(db, id);
        if (cur == null) return false;

        String direction = patch.has("direction") ? patch.optString("direction", cur.optString("direction")) : cur.optString("direction");
        if (!"income".equals(direction)) direction = "expense";
        long amountCents = patch.has("amountCents")
            ? patch.optLong("amountCents")
            : (patch.has("amount") ? Math.round(patch.optDouble("amount") * 100.0) : cur.optLong("amountCents"));
        String merchant = patch.has("merchant") ? patch.optString("merchant", "").trim() : cur.optString("merchant");
        String category = patch.has("category") ? patch.optString("category", "").trim() : cur.optString("category");
        String account = patch.has("account") ? patch.optString("account", "").trim() : cur.optString("account");
        String note = patch.has("note") ? patch.optString("note", "").trim() : cur.optString("note");
        long occurredAt = patch.has("occurredAt") ? patch.optLong("occurredAt") : cur.optLong("occurredAt");
        String tokens = tokenizeCjkBigrams(merchant + " " + category + " " + account + " " + note);

        db.beginTransaction();
        try {
            ContentValues cv = new ContentValues();
            cv.put("direction", direction);
            cv.put("amount_cents", Math.max(0, amountCents));
            cv.put("merchant", merchant.isEmpty() ? "未命名账单" : merchant);
            cv.put("category", category.isEmpty() ? "其他" : category);
            cv.put("account", account);
            cv.put("note", note);
            cv.put("occurred_at", occurredAt);
            cv.put("tokens", tokens);
            db.update("ledger_entries", cv, "id = ?", new String[]{id});

            deleteFtsRow(db, "ledger_fts", id);
            if (!"like".equals(mFtsMode)) {
                ContentValues fcv = new ContentValues();
                fcv.put("id", id);
                fcv.put("merchant", merchant);
                fcv.put("category", category);
                fcv.put("note", note);
                fcv.put("tokens", tokens);
                db.insert("ledger_fts", null, fcv);
            }
            db.setTransactionSuccessful();
            return true;
        } finally {
            db.endTransaction();
        }
    }

    public boolean deleteLedgerEntry(String id) {
        if (id == null || id.trim().isEmpty()) return false;
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            int n = db.delete("ledger_entries", "id = ?", new String[]{id});
            deleteFtsRow(db, "ledger_fts", id);
            db.setTransactionSuccessful();
            return n > 0;
        } finally {
            db.endTransaction();
        }
    }

    public JSONArray queryLedger(long startMs, long endMs, String category, String direction, String keyword, int limit) {
        SQLiteDatabase db = getReadableDatabase();
        JSONArray out = new JSONArray();
        int lim = Math.max(1, Math.min(500, limit));

        List<String> where = new ArrayList<>();
        List<String> args = new ArrayList<>();
        if (startMs > 0) {
            where.add("occurred_at >= ?");
            args.add(String.valueOf(startMs));
        }
        if (endMs > 0) {
            where.add("occurred_at <= ?");
            args.add(String.valueOf(endMs));
        }
        if (category != null && !category.trim().isEmpty()) {
            where.add("category = ?");
            args.add(category.trim());
        }
        if (direction != null && ("expense".equals(direction) || "income".equals(direction))) {
            where.add("direction = ?");
            args.add(direction);
        }
        if (keyword != null && !keyword.trim().isEmpty()) {
            String kw = keyword.trim();
            List<String> kwIds = searchFtsIds(db, "ledger_fts", "ledger_entries", "merchant || ' ' || category || ' ' || note || ' ' || account", kw, 200);
            if (kwIds.isEmpty()) return out;
            StringBuilder placeholders = new StringBuilder();
            for (int i = 0; i < kwIds.size(); i++) {
                if (i > 0) placeholders.append(',');
                placeholders.append('?');
                args.add(kwIds.get(i));
            }
            where.add("id IN (" + placeholders + ")");
        }

        String sql = "SELECT id, direction, amount_cents, merchant, category, account, note, source, occurred_at, created_at " +
            "FROM ledger_entries" +
            (where.isEmpty() ? "" : " WHERE " + android.text.TextUtils.join(" AND ", where)) +
            " ORDER BY occurred_at DESC LIMIT ?";
        args.add(String.valueOf(lim));

        Cursor c = db.rawQuery(sql, args.toArray(new String[0]));
        try {
            while (c.moveToNext()) {
                out.put(rowToLedgerJson(c));
            }
        } catch (JSONException ignored) {
        } finally {
            c.close();
        }
        return out;
    }

    public JSONObject getLedgerSummary(long startMs, long endMs) {
        SQLiteDatabase db = getReadableDatabase();
        JSONObject out = new JSONObject();
        long expenseCents = 0;
        long incomeCents = 0;
        int count = 0;
        Map<String, Long> byCategory = new HashMap<>();

        List<String> where = new ArrayList<>();
        List<String> args = new ArrayList<>();
        if (startMs > 0) {
            where.add("occurred_at >= ?");
            args.add(String.valueOf(startMs));
        }
        if (endMs > 0) {
            where.add("occurred_at <= ?");
            args.add(String.valueOf(endMs));
        }
        String sql = "SELECT direction, amount_cents, category FROM ledger_entries" +
            (where.isEmpty() ? "" : " WHERE " + android.text.TextUtils.join(" AND ", where));
        Cursor c = db.rawQuery(sql, args.toArray(new String[0]));
        try {
            while (c.moveToNext()) {
                String dir = c.getString(0);
                long cents = c.getLong(1);
                String cat = c.getString(2);
                count++;
                if ("income".equals(dir)) {
                    incomeCents += cents;
                } else {
                    expenseCents += cents;
                    long prev = byCategory.containsKey(cat) ? byCategory.get(cat) : 0L;
                    byCategory.put(cat, prev + cents);
                }
            }
        } finally {
            c.close();
        }

        try {
            out.put("expenseCents", expenseCents);
            out.put("incomeCents", incomeCents);
            out.put("balanceCents", incomeCents - expenseCents);
            out.put("count", count);
            List<Map.Entry<String, Long>> list = new ArrayList<>(byCategory.entrySet());
            list.sort((a, b) -> Long.compare(b.getValue(), a.getValue()));
            JSONArray cats = new JSONArray();
            for (Map.Entry<String, Long> e : list) {
                JSONObject item = new JSONObject();
                item.put("category", e.getKey());
                item.put("amountCents", e.getValue());
                item.put("ratio", expenseCents > 0 ? (double) e.getValue() / (double) expenseCents : 0.0);
                cats.put(item);
            }
            out.put("categories", cats);
        } catch (JSONException ignored) {}
        return out;
    }

    private JSONObject getLedgerById(SQLiteDatabase db, String id) {
        Cursor c = db.rawQuery(
            "SELECT id, direction, amount_cents, merchant, category, account, note, source, occurred_at, created_at " +
                "FROM ledger_entries WHERE id = ? LIMIT 1",
            new String[]{id}
        );
        try {
            if (!c.moveToFirst()) return null;
            return rowToLedgerJson(c);
        } catch (JSONException e) {
            return null;
        } finally {
            c.close();
        }
    }

    private static JSONObject rowToLedgerJson(Cursor c) throws JSONException {
        JSONObject j = new JSONObject();
        long cents = c.getLong(2);
        j.put("id", c.getString(0));
        j.put("direction", c.getString(1));
        j.put("amountCents", cents);
        j.put("amount", Math.round(cents) / 100.0);
        j.put("merchant", c.getString(3));
        j.put("category", c.getString(4));
        j.put("account", c.getString(5));
        j.put("note", c.getString(6));
        j.put("source", c.getString(7));
        j.put("occurredAt", c.getLong(8));
        j.put("createdAt", c.getLong(9));
        return j;
    }

    public JSONObject getStats() {
        SQLiteDatabase db = getReadableDatabase();
        JSONObject out = new JSONObject();
        try {
            out.put("ftsMode", mFtsMode);
            out.put("factsCount", countTable(db, "memory_facts"));
            out.put("episodesCount", countTable(db, "memory_episodes"));
            out.put("ledgerCount", countTable(db, "ledger_entries"));
        } catch (JSONException ignored) {}
        return out;
    }

    private long countTable(SQLiteDatabase db, String table) {
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT COUNT(*) FROM " + table, null);
            if (c.moveToFirst()) return c.getLong(0);
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.close();
        }
        return 0;
    }
}
