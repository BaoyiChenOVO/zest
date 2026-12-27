package app.xiaocuicheng.assistant;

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

    public static void addHubFeed(Context ctx, JSONObject item) {
        prepend(ctx, KEY_HUB_FEED, item);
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
}
