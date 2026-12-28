package app.zest.assistant;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class CcaEventStore {
    private static final String PREFS = "cca_event_store";
    private static final String KEY_CAPTURED = "captured_events";
    private static final String KEY_SHARES = "pending_shares";
    private static final String KEY_ACTIONS = "notification_actions";
    private static final String KEY_HUB_FEED = "hub_feed";
    private static final String KEY_PENDING_CAPTURE = "pending_screen_capture";
    private static final String KEY_LEDGER_UNDOS = "pending_ledger_undos";
    private static final String KEY_PENDING_OPEN_TAB = "pending_open_tab";
    private static final int MAX_ITEMS = 50;

    private static final Object LOCK = new Object();

    private CcaEventStore() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static void prepend(Context ctx, String key, JSONObject item) {
        synchronized (LOCK) {
            SharedPreferences sp = prefs(ctx);
            JSONArray current = readArrayLocked(sp, key);
            JSONArray next = new JSONArray();
            next.put(item);
            for (int i = 0; i < current.length() && next.length() < MAX_ITEMS; i++) {
                JSONObject existing = current.optJSONObject(i);
                if (existing != null) {
                    next.put(existing);
                }
            }
            sp.edit().putString(key, next.toString()).apply();
        }
    }

    private static JSONArray readArrayLocked(SharedPreferences sp, String key) {
        String raw = sp.getString(key, "[]");
        try {
            return new JSONArray(raw);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    public static void addCapturedEvent(Context ctx, JSONObject event) {
        addCapturedEventDedup(ctx, event);
    }

    public static boolean addCapturedEventDedup(Context ctx, JSONObject event) {
        if (event == null) return false;
        synchronized (LOCK) {
            SharedPreferences sp = prefs(ctx);
            JSONArray current = readArrayLocked(sp, KEY_CAPTURED);
            String newBody = event.optString("body", "").trim();
            int matchIdx = -1;
            for (int i = 0; i < current.length(); i++) {
                JSONObject existing = current.optJSONObject(i);
                if (existing != null && CcaMessageReader.isSameMessage(existing, event)) {
                    matchIdx = i;
                    break;
                }
            }
            if (matchIdx >= 0) {
                JSONObject existing = current.optJSONObject(matchIdx);
                String oldBody = existing != null ? existing.optString("body", "").trim() : "";
                if (newBody.length() <= oldBody.length() + 4) {
                    return false;
                }
                JSONArray next = new JSONArray();
                next.put(event);
                for (int i = 0; i < current.length() && next.length() < MAX_ITEMS; i++) {
                    if (i == matchIdx) continue;
                    JSONObject item = current.optJSONObject(i);
                    if (item != null) next.put(item);
                }
                sp.edit().putString(KEY_CAPTURED, next.toString()).apply();
                return true;
            }
            JSONArray next = new JSONArray();
            next.put(event);
            for (int i = 0; i < current.length() && next.length() < MAX_ITEMS; i++) {
                JSONObject item = current.optJSONObject(i);
                if (item != null) next.put(item);
            }
            sp.edit().putString(KEY_CAPTURED, next.toString()).apply();
            return true;
        }
    }

    public static JSONArray getCapturedEvents(Context ctx) {
        synchronized (LOCK) {
            return readArrayLocked(prefs(ctx), KEY_CAPTURED);
        }
    }

    public static void clearCapturedEvents(Context ctx) {
        synchronized (LOCK) {
            prefs(ctx).edit().putString(KEY_CAPTURED, "[]").apply();
        }
    }

    public static void addPendingShare(Context ctx, JSONObject share) {
        prepend(ctx, KEY_SHARES, share);
    }

    public static JSONArray consumePendingShares(Context ctx) {
        synchronized (LOCK) {
            SharedPreferences sp = prefs(ctx);
            JSONArray items = readArrayLocked(sp, KEY_SHARES);
            sp.edit().putString(KEY_SHARES, "[]").apply();
            return items;
        }
    }

    public static void addNotificationAction(Context ctx, JSONObject action) {
        prepend(ctx, KEY_ACTIONS, action);
    }

    public static JSONArray consumeNotificationActions(Context ctx) {
        synchronized (LOCK) {
            SharedPreferences sp = prefs(ctx);
            JSONArray items = readArrayLocked(sp, KEY_ACTIONS);
            sp.edit().putString(KEY_ACTIONS, "[]").apply();
            return items;
        }
    }

    public static boolean addHubFeed(Context ctx, JSONObject item) {
        if (item == null) return false;
        String newId = item.optString("id", "").trim();
        synchronized (LOCK) {
            SharedPreferences sp = prefs(ctx);
            JSONArray current = readArrayLocked(sp, KEY_HUB_FEED);
            if (!newId.isEmpty()) {
                for (int i = 0; i < current.length(); i++) {
                    JSONObject existing = current.optJSONObject(i);
                    if (existing != null && newId.equals(existing.optString("id", "").trim())) {
                        return false;
                    }
                }
            }
            JSONArray next = new JSONArray();
            next.put(item);
            for (int i = 0; i < current.length() && next.length() < MAX_ITEMS; i++) {
                JSONObject existing = current.optJSONObject(i);
                if (existing != null) {
                    next.put(existing);
                }
            }
            sp.edit().putString(KEY_HUB_FEED, next.toString()).apply();
            return true;
        }
    }

    public static JSONArray getHubFeed(Context ctx) {
        synchronized (LOCK) {
            return readArrayLocked(prefs(ctx), KEY_HUB_FEED);
        }
    }

    public static void clearHubFeed(Context ctx) {
        synchronized (LOCK) {
            prefs(ctx).edit().putString(KEY_HUB_FEED, "[]").apply();
        }
    }

    public static void setPendingScreenCapture(Context ctx, JSONObject item) {
        synchronized (LOCK) {
            prefs(ctx).edit().putString(KEY_PENDING_CAPTURE, item != null ? item.toString() : "").apply();
        }
    }

    public static JSONObject consumePendingScreenCapture(Context ctx) {
        synchronized (LOCK) {
            SharedPreferences sp = prefs(ctx);
            String raw = sp.getString(KEY_PENDING_CAPTURE, "");
            if (raw == null || raw.isEmpty()) return null;
            sp.edit().remove(KEY_PENDING_CAPTURE).apply();
            try {
                return new JSONObject(raw);
            } catch (JSONException e) {
                return null;
            }
        }
    }

    public static void addLedgerUndoId(Context ctx, String entryId) {
        if (entryId == null || entryId.trim().isEmpty()) return;
        synchronized (LOCK) {
            SharedPreferences sp = prefs(ctx);
            JSONArray cur = readArrayLocked(sp, KEY_LEDGER_UNDOS);
            cur.put(entryId.trim());
            sp.edit().putString(KEY_LEDGER_UNDOS, cur.toString()).apply();
        }
    }

    public static JSONArray consumeLedgerUndoIds(Context ctx) {
        synchronized (LOCK) {
            SharedPreferences sp = prefs(ctx);
            JSONArray items = readArrayLocked(sp, KEY_LEDGER_UNDOS);
            sp.edit().putString(KEY_LEDGER_UNDOS, "[]").apply();
            return items;
        }
    }

    public static void setPendingOpenTab(Context ctx, String tab, String reminderId) {
        if (tab == null || tab.trim().isEmpty()) return;
        JSONObject obj = new JSONObject();
        try {
            obj.put("tab", tab.trim());
            if (reminderId != null && !reminderId.trim().isEmpty()) {
                obj.put("reminderId", reminderId.trim());
            }
        } catch (JSONException ignored) {}
        synchronized (LOCK) {
            prefs(ctx).edit().putString(KEY_PENDING_OPEN_TAB, obj.toString()).apply();
        }
    }

    public static JSONObject consumePendingOpenTab(Context ctx) {
        synchronized (LOCK) {
            SharedPreferences sp = prefs(ctx);
            String raw = sp.getString(KEY_PENDING_OPEN_TAB, "");
            if (raw == null || raw.isEmpty()) return null;
            sp.edit().remove(KEY_PENDING_OPEN_TAB).apply();
            try {
                return new JSONObject(raw);
            } catch (JSONException e) {
                return null;
            }
        }
    }
}
