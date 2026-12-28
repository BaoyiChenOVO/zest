package app.zest.assistant;

import android.Manifest;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.AlarmClock;
import android.provider.CalendarContract;
import android.provider.MediaStore;
import android.provider.Settings;
import android.provider.Telephony;
import android.text.TextUtils;
import android.view.HapticFeedbackConstants;
import android.view.View;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(
    name = "CcaBridge",
    permissions = {
        @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS}),
        @Permission(alias = "sms", strings = {Manifest.permission.READ_SMS, Manifest.permission.RECEIVE_SMS}),
        @Permission(alias = "calendar", strings = {Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR}),
        @Permission(alias = "location", strings = {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}),
        @Permission(alias = "camera", strings = {Manifest.permission.CAMERA})
    }
)
public class CcaBridgePlugin extends Plugin {
    private static WeakReference<CcaBridgePlugin> INSTANCE = new WeakReference<>(null);
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, AtomicBoolean> activeAborts = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, HttpURLConnection> activeConns = new ConcurrentHashMap<>();
    private Uri pendingCameraUri = null;

    @Override
    public void load() {
        super.load();
        INSTANCE = new WeakReference<>(this);
        CcaNotificationReceiver.ensureChannels(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        CcaBridgePlugin current = INSTANCE.get();
        if (current == this) {
            INSTANCE = new WeakReference<>(null);
        }
        executor.shutdownNow();
    }

    private static JSObject toJSObject(JSONObject json) {
        if (json == null) return new JSObject();
        try {
            return JSObject.fromJSONObject(json);
        } catch (JSONException e) {
            return new JSObject();
        }
    }

    private static JSArray toJSArray(JSONArray arr) {
        JSArray out = new JSArray();
        if (arr == null) return out;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject obj = arr.optJSONObject(i);
            if (obj != null) {
                out.put(toJSObject(obj));
            }
        }
        return out;
    }

    public static void emitCapturedEvent(JSONObject event) {
        CcaBridgePlugin plugin = INSTANCE.get();
        if (plugin != null) {
            plugin.notifyListeners("capturedEvent", toJSObject(event));
        }
    }

    public static void emitShareReceived(JSONObject share) {
        CcaBridgePlugin plugin = INSTANCE.get();
        if (plugin != null) {
            plugin.notifyListeners("shareReceived", toJSObject(share), true);
        }
    }

    public static void emitNotificationAction(JSONObject action) {
        CcaBridgePlugin plugin = INSTANCE.get();
        if (plugin != null) {
            plugin.notifyListeners("notificationAction", toJSObject(action), true);
        }
    }

    public static void emitHubInbox(JSONObject item) {
        CcaBridgePlugin plugin = INSTANCE.get();
        if (plugin != null) {
            plugin.notifyListeners("hubInbox", toJSObject(item), true);
        }
    }

    public static void emitPhoneAgentStatus(JSONObject status) {
        CcaBridgePlugin plugin = INSTANCE.get();
        if (plugin != null) {
            plugin.notifyListeners("phoneAgentStatus", toJSObject(status), true);
        }
    }

    public static void emitScreenCaptureReady(JSONObject capture) {
        CcaBridgePlugin plugin = INSTANCE.get();
        if (plugin != null) {
            plugin.notifyListeners("screenCaptureReady", toJSObject(capture), true);
        }
    }

    public static void emitLedgerChanged(String action, String entryId) {
        CcaBridgePlugin plugin = INSTANCE.get();
        if (plugin != null) {
            JSObject data = new JSObject();
            data.put("action", action);
            if (entryId != null) data.put("entryId", entryId);
            plugin.notifyListeners("ledgerChanged", data, true);
        }
    }

    public static void emitOpenTab(String tab, String reminderId) {
        CcaBridgePlugin plugin = INSTANCE.get();
        if (plugin != null) {
            JSObject data = new JSObject();
            data.put("tab", tab != null ? tab : "home");
            if (reminderId != null && !reminderId.isEmpty()) data.put("reminderId", reminderId);
            plugin.notifyListeners("openTab", data, true);
        }
    }

    // ------------------------------------------------------------------
    // OpenClaw Native HTTP & SSE Stream
    // ------------------------------------------------------------------

    @PluginMethod
    public void openclawHealth(PluginCall call) {
        String baseUrl = call.getString("baseUrl", "").replaceAll("/+$", "");
        String token = call.getString("token", "").trim();
        if (baseUrl.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("status", 0);
            ret.put("message", "未填写 Gateway 地址");
            call.resolve(ret);
            return;
        }

        executor.execute(() -> {
            final int maxAttempts = 2;
            for (int attempt = 1; attempt <= maxAttempts; attempt++) {
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(baseUrl + "/v1/chat/completions");
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(8000);
                    conn.setReadTimeout(20000);
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json");
                    if (!token.isEmpty()) {
                        conn.setRequestProperty("Authorization", "Bearer " + token);
                    }
                    byte[] body = "{\"model\":\"openclaw\",\"stream\":false,\"user\":\"cca-ping\",\"messages\":[{\"role\":\"user\",\"content\":\"回复OK\"}]}".getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(body);
                    }
                    int code = conn.getResponseCode();
                    JSObject ret = new JSObject();
                    ret.put("ok", code >= 200 && code < 300);
                    ret.put("status", code);
                    ret.put("message", (code >= 200 && code < 300) ? "OpenClaw Gateway 连接正常" : "HTTP " + code);
                    call.resolve(ret);
                    return;
                } catch (IOException e) {
                    if (attempt < maxAttempts) {
                        try { Thread.sleep(500); } catch (InterruptedException ignored) {}
                        continue;
                    }
                    JSObject ret = new JSObject();
                    ret.put("ok", false);
                    ret.put("status", 0);
                    ret.put("message", e.getMessage() != null ? e.getMessage() : "连接失败");
                    call.resolve(ret);
                    return;
                } catch (Exception e) {
                    JSObject ret = new JSObject();
                    ret.put("ok", false);
                    ret.put("status", 0);
                    ret.put("message", e.getMessage() != null ? e.getMessage() : "连接失败");
                    call.resolve(ret);
                    return;
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void openclawChatStream(PluginCall call) {
        String requestId = call.getString("requestId", "");
        String baseUrl = call.getString("baseUrl", "").replaceAll("/+$", "");
        String token = call.getString("token", "").trim();
        String bodyJson = call.getString("bodyJson", "{}");
        String modelOverride = call.getString("modelOverride", "").trim();

        if (requestId.isEmpty() || baseUrl.isEmpty()) {
            call.reject("Missing requestId or baseUrl");
            return;
        }

        AtomicBoolean aborted = new AtomicBoolean(false);
        activeAborts.put(requestId, aborted);

        JSObject started = new JSObject();
        started.put("started", true);
        call.resolve(started);

        executor.execute(() -> {
            final int maxAttempts = 2;
            boolean receivedAny = false;
            try {
                for (int attempt = 1; attempt <= maxAttempts; attempt++) {
                    HttpURLConnection conn = null;
                    try {
                        URL url = new URL(baseUrl + "/v1/chat/completions");
                        conn = (HttpURLConnection) url.openConnection();
                        activeConns.put(requestId, conn);
                        conn.setRequestMethod("POST");
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(120000);
                        conn.setDoOutput(true);
                        conn.setRequestProperty("Content-Type", "application/json");
                        conn.setRequestProperty("Accept", "text/event-stream");
                        if (!token.isEmpty()) {
                            conn.setRequestProperty("Authorization", "Bearer " + token);
                        }
                        if (!modelOverride.isEmpty()) {
                            conn.setRequestProperty("x-openclaw-model", modelOverride);
                        }
                        byte[] bytes = bodyJson.getBytes(StandardCharsets.UTF_8);
                        try (OutputStream os = conn.getOutputStream()) {
                            os.write(bytes);
                        }

                        int code = conn.getResponseCode();
                        if (code < 200 || code >= 300) {
                            String errBody = readStream(conn.getErrorStream());
                            if (!aborted.get()) {
                                JSObject err = new JSObject();
                                err.put("requestId", requestId);
                                err.put("status", code);
                                err.put("message", "HTTP " + code + (errBody.isEmpty() ? "" : " " + errBody.substring(0, Math.min(120, errBody.length()))));
                                notifyListeners("openclawError", err);
                            }
                            return;
                        }

                        try (BufferedReader reader = new BufferedReader(
                            new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
                        )) {
                            String line;
                            while (!aborted.get() && (line = reader.readLine()) != null) {
                                receivedAny = true;
                                JSObject chunk = new JSObject();
                                chunk.put("requestId", requestId);
                                chunk.put("chunk", line + "\n");
                                notifyListeners("openclawChunk", chunk);
                            }
                        }

                        if (!aborted.get()) {
                            JSObject done = new JSObject();
                            done.put("requestId", requestId);
                            notifyListeners("openclawDone", done);
                        }
                        return;
                    } catch (IOException e) {
                        if (!aborted.get() && !receivedAny && attempt < maxAttempts) {
                            try { Thread.sleep(600); } catch (InterruptedException ignored) {}
                            continue;
                        }
                        if (!aborted.get()) {
                            JSObject err = new JSObject();
                            err.put("requestId", requestId);
                            err.put("message", e.getMessage() != null ? e.getMessage() : "流式请求失败");
                            notifyListeners("openclawError", err);
                        }
                        return;
                    } catch (Exception e) {
                        if (!aborted.get()) {
                            JSObject err = new JSObject();
                            err.put("requestId", requestId);
                            err.put("message", e.getMessage() != null ? e.getMessage() : "流式请求失败");
                            notifyListeners("openclawError", err);
                        }
                        return;
                    } finally {
                        activeConns.remove(requestId);
                        if (conn != null) conn.disconnect();
                    }
                }
            } finally {
                activeAborts.remove(requestId);
                activeConns.remove(requestId);
            }
        });
    }

    @PluginMethod
    public void openclawAbortStream(PluginCall call) {
        String requestId = call.getString("requestId", "");
        AtomicBoolean flag = activeAborts.get(requestId);
        if (flag != null) flag.set(true);
        HttpURLConnection conn = activeConns.get(requestId);
        if (conn != null) {
            executor.execute(conn::disconnect);
        }
        JSObject ret = new JSObject();
        ret.put("aborted", true);
        call.resolve(ret);
    }

    private static String readStream(InputStream is) {
        if (is == null) return "";
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line).append('\n');
            }
            return sb.toString().trim();
        } catch (Exception e) {
            return "";
        }
    }

    // ------------------------------------------------------------------
    // Permissions & System Settings
    // ------------------------------------------------------------------

    @PluginMethod
    public void getPermissionsStatus(PluginCall call) {
        Context ctx = getContext();
        boolean notif = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            notif = ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        }
        boolean smsRead = ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED;
        boolean smsRecv = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED;
        boolean calRead = ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED;
        boolean calWrite = ContextCompat.checkSelfPermission(ctx, Manifest.permission.WRITE_CALENDAR) == PackageManager.PERMISSION_GRANTED;
        boolean exact = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            exact = am != null && am.canScheduleExactAlarms();
        }
        boolean location = hasLocationPermission(ctx);
        boolean accessibility = CcaAccessibilityService.isRunning()
            || CcaAccessibilityService.isEnabledInSettings(ctx);

        JSObject ret = new JSObject();
        ret.put("native", true);
        ret.put("notifications", notif);
        ret.put("smsRead", smsRead);
        ret.put("smsReceive", smsRecv);
        ret.put("notificationListener", isNotifListenerEnabled(ctx));
        ret.put("calendarRead", calRead);
        ret.put("calendarWrite", calWrite);
        ret.put("exactAlarm", exact);
        ret.put("location", location);
        ret.put("accessibility", accessibility);
        call.resolve(ret);
    }

    private boolean hasLocationPermission(Context ctx) {
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void requestLocationPermission(PluginCall call) {
        if (hasLocationPermission(getContext())) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("location", call, "locationPermCallback");
    }

    @PermissionCallback
    private void locationPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", hasLocationPermission(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void getCurrentLocation(PluginCall call) {
        Context ctx = getContext();
        if (!hasLocationPermission(ctx)) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", "未授予定位权限");
            call.resolve(ret);
            return;
        }

        int timeoutMs = Math.max(1500, Math.min(12000, call.getInt("timeoutMs", 5000)));
        long maxAgeMs = Math.max(0L, call.getInt("maxAgeMs", 180000));
        LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", "系统定位服务不可用");
            call.resolve(ret);
            return;
        }

        Location lastBest = pickBestLastKnown(lm);
        long now = System.currentTimeMillis();
        if (lastBest != null && lastBest.getTime() > 0 && (now - lastBest.getTime()) <= maxAgeMs) {
            call.resolve(buildLocationResult(lastBest));
            return;
        }

        String provider = pickBestActiveProvider(lm);
        if (provider == null) {
            if (lastBest != null) {
                call.resolve(buildLocationResult(lastBest));
            } else {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("error", "暂时无法获取定位，请确认手机已开启定位服务");
                call.resolve(ret);
            }
            return;
        }

        AtomicBoolean resolved = new AtomicBoolean(false);
        Handler mainHandler = new Handler(Looper.getMainLooper());
        CancellationSignal cancelSignal = new CancellationSignal();
        final LocationListener[] listenerHolder = new LocationListener[1];

        Runnable timeoutRunnable = () -> {
            if (resolved.compareAndSet(false, true)) {
                try { cancelSignal.cancel(); } catch (Exception ignored) {}
                if (listenerHolder[0] != null) {
                    try { lm.removeUpdates(listenerHolder[0]); } catch (Exception ignored) {}
                }
                Location fallback = pickBestLastKnown(lm);
                if (fallback != null) {
                    call.resolve(buildLocationResult(fallback));
                } else {
                    JSObject ret = new JSObject();
                    ret.put("ok", false);
                    ret.put("error", "定位超时，请确认手机已开启定位服务");
                    call.resolve(ret);
                }
            }
        };
        mainHandler.postDelayed(timeoutRunnable, timeoutMs);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                lm.getCurrentLocation(provider, cancelSignal, executor, loc -> {
                    mainHandler.removeCallbacks(timeoutRunnable);
                    if (resolved.compareAndSet(false, true)) {
                        if (loc != null) {
                            call.resolve(buildLocationResult(loc));
                        } else {
                            Location fallback = pickBestLastKnown(lm);
                            if (fallback != null) {
                                call.resolve(buildLocationResult(fallback));
                            } else {
                                JSObject ret = new JSObject();
                                ret.put("ok", false);
                                ret.put("error", "暂时无法获取定位，请确认手机已开启定位服务");
                                call.resolve(ret);
                            }
                        }
                    }
                });
            } catch (SecurityException se) {
                mainHandler.removeCallbacks(timeoutRunnable);
                if (resolved.compareAndSet(false, true)) {
                    JSObject ret = new JSObject();
                    ret.put("ok", false);
                    ret.put("error", "未授予定位权限");
                    call.resolve(ret);
                }
            } catch (Exception e) {
                mainHandler.removeCallbacks(timeoutRunnable);
                if (resolved.compareAndSet(false, true)) {
                    if (lastBest != null) {
                        call.resolve(buildLocationResult(lastBest));
                    } else {
                        JSObject ret = new JSObject();
                        ret.put("ok", false);
                        ret.put("error", "暂时无法获取定位，请确认手机已开启定位服务");
                        call.resolve(ret);
                    }
                }
            }
        } else {
            LocationListener listener = new LocationListener() {
                @Override
                public void onLocationChanged(Location loc) {
                    mainHandler.removeCallbacks(timeoutRunnable);
                    try { lm.removeUpdates(this); } catch (Exception ignored) {}
                    if (resolved.compareAndSet(false, true)) {
                        if (loc != null) {
                            call.resolve(buildLocationResult(loc));
                        } else if (lastBest != null) {
                            call.resolve(buildLocationResult(lastBest));
                        } else {
                            JSObject ret = new JSObject();
                            ret.put("ok", false);
                            ret.put("error", "暂时无法获取定位，请确认手机已开启定位服务");
                            call.resolve(ret);
                        }
                    }
                }

                @Override
                public void onStatusChanged(String p, int status, Bundle extras) {}

                @Override
                public void onProviderEnabled(String p) {}

                @Override
                public void onProviderDisabled(String p) {}
            };
            listenerHolder[0] = listener;
            mainHandler.post(() -> {
                try {
                    lm.requestSingleUpdate(provider, listener, Looper.getMainLooper());
                } catch (SecurityException se) {
                    mainHandler.removeCallbacks(timeoutRunnable);
                    if (resolved.compareAndSet(false, true)) {
                        JSObject ret = new JSObject();
                        ret.put("ok", false);
                        ret.put("error", "未授予定位权限");
                        call.resolve(ret);
                    }
                } catch (Exception e) {
                    mainHandler.removeCallbacks(timeoutRunnable);
                    if (resolved.compareAndSet(false, true)) {
                        if (lastBest != null) {
                            call.resolve(buildLocationResult(lastBest));
                        } else {
                            JSObject ret = new JSObject();
                            ret.put("ok", false);
                            ret.put("error", "暂时无法获取定位，请确认手机已开启定位服务");
                            call.resolve(ret);
                        }
                    }
                }
            });
        }
    }

    private String pickBestActiveProvider(LocationManager lm) {
        ArrayList<String> candidates = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            candidates.add(LocationManager.FUSED_PROVIDER);
        }
        candidates.add(LocationManager.NETWORK_PROVIDER);
        candidates.add(LocationManager.GPS_PROVIDER);
        for (String p : candidates) {
            try {
                if (lm.isProviderEnabled(p)) {
                    return p;
                }
            } catch (Exception ignored) {}
        }
        return null;
    }

    private Location pickBestLastKnown(LocationManager lm) {
        ArrayList<String> candidates = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            candidates.add(LocationManager.FUSED_PROVIDER);
        }
        candidates.add(LocationManager.GPS_PROVIDER);
        candidates.add(LocationManager.NETWORK_PROVIDER);
        candidates.add(LocationManager.PASSIVE_PROVIDER);

        Location best = null;
        for (String p : candidates) {
            try {
                Location loc = lm.getLastKnownLocation(p);
                if (loc == null) continue;
                if (best == null) {
                    best = loc;
                    continue;
                }
                long timeDelta = loc.getTime() - best.getTime();
                boolean isSignificantlyNewer = timeDelta > 120_000L;
                boolean isSignificantlyOlder = timeDelta < -120_000L;
                boolean isNewer = timeDelta > 0;
                boolean isMoreAccurate = loc.hasAccuracy() && best.hasAccuracy()
                    && loc.getAccuracy() < best.getAccuracy();
                if (isSignificantlyNewer || (!isSignificantlyOlder && (isMoreAccurate || isNewer))) {
                    best = loc;
                }
            } catch (SecurityException | IllegalArgumentException ignored) {}
        }
        return best;
    }

    private JSObject buildLocationResult(Location loc) {
        double wgsLat = loc.getLatitude();
        double wgsLng = loc.getLongitude();
        double[] gcj = wgs84ToGcj02(wgsLng, wgsLat);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("lat", gcj[1]);
        ret.put("lng", gcj[0]);
        ret.put("wgsLat", wgsLat);
        ret.put("wgsLng", wgsLng);
        ret.put("accuracy", loc.hasAccuracy() ? loc.getAccuracy() : 0);
        ret.put("timestamp", loc.getTime() > 0 ? loc.getTime() : System.currentTimeMillis());
        ret.put("provider", loc.getProvider() != null ? loc.getProvider() : "unknown");
        ret.put("coordSystem", "gcj02");
        return ret;
    }

    private static boolean outOfChina(double lng, double lat) {
        return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
    }

    private static double transformLat(double lng, double lat) {
        double ret = -100.0 + 2.0 * lng + 3.0 * lat + 0.2 * lat * lat + 0.1 * lng * lat + 0.2 * Math.sqrt(Math.abs(lng));
        ret += (20.0 * Math.sin(6.0 * lng * Math.PI) + 20.0 * Math.sin(2.0 * lng * Math.PI)) * 2.0 / 3.0;
        ret += (20.0 * Math.sin(lat * Math.PI) + 40.0 * Math.sin(lat / 3.0 * Math.PI)) * 2.0 / 3.0;
        ret += (160.0 * Math.sin(lat / 12.0 * Math.PI) + 320.0 * Math.sin(lat * Math.PI / 30.0)) * 2.0 / 3.0;
        return ret;
    }

    private static double transformLng(double lng, double lat) {
        double ret = 300.0 + lng + 2.0 * lat + 0.1 * lng * lng + 0.1 * lng * lat + 0.1 * Math.sqrt(Math.abs(lng));
        ret += (20.0 * Math.sin(6.0 * lng * Math.PI) + 20.0 * Math.sin(2.0 * lng * Math.PI)) * 2.0 / 3.0;
        ret += (20.0 * Math.sin(lng * Math.PI) + 40.0 * Math.sin(lng / 3.0 * Math.PI)) * 2.0 / 3.0;
        ret += (150.0 * Math.sin(lng / 12.0 * Math.PI) + 300.0 * Math.sin(lng / 30.0 * Math.PI)) * 2.0 / 3.0;
        return ret;
    }

    private static double[] wgs84ToGcj02(double lng, double lat) {
        if (outOfChina(lng, lat)) {
            return new double[]{lng, lat};
        }
        double a = 6378245.0;
        double ee = 0.00669342162296594323;
        double dlat = transformLat(lng - 105.0, lat - 35.0);
        double dlng = transformLng(lng - 105.0, lat - 35.0);
        double radlat = lat / 180.0 * Math.PI;
        double magic = Math.sin(radlat);
        magic = 1.0 - ee * magic * magic;
        double sqrtmagic = Math.sqrt(magic);
        dlat = (dlat * 180.0) / ((a * (1.0 - ee)) / (magic * sqrtmagic) * Math.PI);
        dlng = (dlng * 180.0) / (a / sqrtmagic * Math.cos(radlat) * Math.PI);
        return new double[]{lng + dlng, lat + dlat};
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsPermCallback");
    }

    @PermissionCallback
    private void notificationsPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestSmsPermissions(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("sms", call, "smsPermCallback");
    }

    @PermissionCallback
    private void smsPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("sms") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestCalendarPermissions(PluginCall call) {
        if (getPermissionState("calendar") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("calendar", call, "calendarPermCallback");
    }

    @PermissionCallback
    private void calendarPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("calendar") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void isNotificationListenerEnabled(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("enabled", isNotifListenerEnabled(getContext()));
        call.resolve(ret);
    }

    private boolean isNotifListenerEnabled(Context ctx) {
        String flat = Settings.Secure.getString(ctx.getContentResolver(), "enabled_notification_listeners");
        if (TextUtils.isEmpty(flat)) return false;
        String pkg = ctx.getPackageName();
        for (String name : flat.split(":")) {
            ComponentName cn = ComponentName.unflattenFromString(name);
            if (cn != null && pkg.equals(cn.getPackageName())) {
                return true;
            }
        }
        return false;
    }

    @PluginMethod
    public void openNotificationListenerSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void isAccessibilityEnabled(PluginCall call) {
        Context ctx = getContext();
        boolean running = CcaAccessibilityService.isRunning();
        boolean enabled = running || CcaAccessibilityService.isEnabledInSettings(ctx);
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        ret.put("running", running);
        ret.put("androidVersion", Build.VERSION.SDK_INT);
        ret.put("supportsScreenshot", Build.VERSION.SDK_INT >= Build.VERSION_CODES.R);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void startPhoneAgent(PluginCall call) {
        CcaAccessibilityService svc = CcaAccessibilityService.getInstance();
        if (svc == null || svc.getRunner() == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("needsAccessibility", true);
            ret.put("message", "请先在系统无障碍中开启「Zest 代操作助手」");
            call.resolve(ret);
            return;
        }
        JSObject data = call.getData();
        JSONObject params = data != null ? data : new JSONObject();
        JSONObject result = svc.getRunner().start(params);
        call.resolve(toJSObject(result));
    }

    @PluginMethod
    public void stopPhoneAgent(PluginCall call) {
        CcaAccessibilityService svc = CcaAccessibilityService.getInstance();
        if (svc != null && svc.getRunner() != null) {
            svc.getRunner().stop(call.getString("reason", "已手动停止接管"));
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getPhoneAgentState(PluginCall call) {
        CcaAccessibilityService svc = CcaAccessibilityService.getInstance();
        if (svc == null || svc.getRunner() == null) {
            JSObject ret = new JSObject();
            ret.put("active", false);
            call.resolve(ret);
            return;
        }
        call.resolve(toJSObject(svc.getRunner().getStateJson()));
    }

    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void getNowPlaying(PluginCall call) {
        Context ctx = getContext();
        if (!isNotifListenerEnabled(ctx)) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("needsNotificationListener", true);
            ret.put("error", "请先开启「通知访问」权限");
            call.resolve(ret);
            return;
        }
        try {
            MediaController ctrl = pickActiveMediaController(ctx);
            if (ctrl == null) {
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("playing", false);
                ret.put("hasSession", false);
                call.resolve(ret);
                return;
            }
            call.resolve(buildNowPlayingResult(ctx, ctrl));
        } catch (SecurityException se) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("needsNotificationListener", true);
            ret.put("error", "请先开启「通知访问」权限");
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "读取播放状态失败");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void controlMedia(PluginCall call) {
        String action = call.getString("action", "toggle").toLowerCase();
        Context ctx = getContext();
        if (!isNotifListenerEnabled(ctx)) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("needsNotificationListener", true);
            ret.put("error", "请先开启「通知访问」权限");
            call.resolve(ret);
            return;
        }
        try {
            MediaController ctrl = pickActiveMediaController(ctx);
            if (ctrl == null) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("error", "当前没有活跃的音乐播放器");
                call.resolve(ret);
                return;
            }
            MediaController.TransportControls tc = ctrl.getTransportControls();
            PlaybackState ps = ctrl.getPlaybackState();
            boolean isPlaying = ps != null && ps.getState() == PlaybackState.STATE_PLAYING;
            switch (action) {
                case "play":
                    tc.play();
                    break;
                case "pause":
                    tc.pause();
                    break;
                case "next":
                    tc.skipToNext();
                    break;
                case "previous":
                    tc.skipToPrevious();
                    break;
                case "toggle":
                default:
                    if (isPlaying) tc.pause();
                    else tc.play();
                    break;
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("action", action);
            ret.put("packageName", ctrl.getPackageName());
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "控制播放失败");
            call.resolve(ret);
        }
    }

    private MediaController pickActiveMediaController(Context ctx) {
        MediaSessionManager msm = (MediaSessionManager) ctx.getSystemService(Context.MEDIA_SESSION_SERVICE);
        if (msm == null) return null;
        ComponentName cn = new ComponentName(ctx, CcaNotificationListenerService.class);
        java.util.List<MediaController> list = msm.getActiveSessions(cn);
        if (list == null || list.isEmpty()) return null;

        MediaController neteasePlaying = null;
        MediaController anyPlaying = null;
        MediaController neteaseAny = null;
        for (MediaController mc : list) {
            if (mc == null) continue;
            String pkg = mc.getPackageName() != null ? mc.getPackageName() : "";
            boolean isNetease = pkg.contains("netease.cloudmusic");
            PlaybackState ps = mc.getPlaybackState();
            boolean playing = ps != null && ps.getState() == PlaybackState.STATE_PLAYING;
            if (isNetease && playing) {
                neteasePlaying = mc;
                break;
            }
            if (playing && anyPlaying == null) anyPlaying = mc;
            if (isNetease && neteaseAny == null) neteaseAny = mc;
        }
        if (neteasePlaying != null) return neteasePlaying;
        if (anyPlaying != null) return anyPlaying;
        if (neteaseAny != null) return neteaseAny;
        return list.get(0);
    }

    private JSObject buildNowPlayingResult(Context ctx, MediaController ctrl) {
        String pkg = ctrl.getPackageName() != null ? ctrl.getPackageName() : "";
        boolean isNetease = pkg.contains("netease.cloudmusic");
        String appName = isNetease ? "网易云音乐" : pkg;
        if (!isNetease && !pkg.isEmpty()) {
            try {
                PackageManager pm = ctx.getPackageManager();
                CharSequence lbl = pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0));
                if (lbl != null) appName = lbl.toString();
            } catch (Exception ignored) {}
        }
        PlaybackState ps = ctrl.getPlaybackState();
        boolean playing = ps != null && ps.getState() == PlaybackState.STATE_PLAYING;
        MediaMetadata meta = ctrl.getMetadata();
        String title = "";
        String artist = "";
        String album = "";
        long durationMs = 0L;
        if (meta != null) {
            CharSequence t = meta.getText(MediaMetadata.METADATA_KEY_TITLE);
            CharSequence ar = meta.getText(MediaMetadata.METADATA_KEY_ARTIST);
            CharSequence al = meta.getText(MediaMetadata.METADATA_KEY_ALBUM);
            title = t != null ? t.toString().trim() : "";
            artist = ar != null ? ar.toString().trim() : "";
            album = al != null ? al.toString().trim() : "";
            durationMs = Math.max(0L, meta.getLong(MediaMetadata.METADATA_KEY_DURATION));
        }
        long posMs = ps != null ? Math.max(0L, ps.getPosition()) : 0L;

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("hasSession", true);
        ret.put("playing", playing);
        ret.put("title", title);
        ret.put("artist", artist);
        ret.put("album", album);
        ret.put("packageName", pkg);
        ret.put("appName", appName);
        ret.put("isNetease", isNetease);
        ret.put("durationMs", durationMs);
        ret.put("positionMs", posMs);
        return ret;
    }

    @PluginMethod
    public void showBigCodeNotification(PluginCall call) {
        int id = call.getInt("id", (int) (3_100_000 + (System.currentTimeMillis() % 400_000)));
        String brand = call.getString("brand", "餐饮取餐");
        String code = call.getString("code", "");
        String detail = call.getString("detail", "");
        String deepLinkUrl = call.getString("deepLinkUrl", "");
        String deepLinkLabel = call.getString("deepLinkLabel", "");
        String label = call.getString("label", "取餐码");
        if (code.trim().isEmpty()) {
            call.reject("Missing code");
            return;
        }
        CcaNotificationReceiver.showBigCodeNotification(
            getContext(), id, brand, code, detail, deepLinkUrl, deepLinkLabel, label
        );
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("id", id);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(Uri.parse("package:" + getContext().getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    // ------------------------------------------------------------------
    // Module 1: Lock-screen Interactive Notification & Deep Link
    // ------------------------------------------------------------------

    @PluginMethod
    public void scheduleNotification(PluginCall call) {
        int id = call.getInt("id", (int) (System.currentTimeMillis() % 1000000));
        String title = call.getString("title", "Zest 提醒");
        String body = call.getString("body", "");
        int delaySeconds = Math.max(0, call.getInt("delaySeconds", 0));
        boolean urgent = Boolean.TRUE.equals(call.getBoolean("urgent", false));
        String deepLinkUrl = call.getString("deepLinkUrl", "");
        String deepLinkLabel = call.getString("deepLinkLabel", "");
        String reminderId = call.getString("reminderId", "");
        String actionMode = call.getString("actionMode", "reminder");
        String category = call.getString("category", "");
        boolean deliverToChat = !Boolean.FALSE.equals(call.getBoolean("deliverToChat", true));
        String feedId = call.getString("feedId", "");

        Context ctx = getContext();
        long fireAt = CcaNotificationReceiver.schedule(
            ctx, id, title, body, delaySeconds, urgent, deepLinkUrl, deepLinkLabel,
            reminderId, actionMode, category, deliverToChat, feedId
        );

        JSObject ret = new JSObject();
        ret.put("scheduled", true);
        ret.put("id", id);
        ret.put("fireAt", fireAt);
        call.resolve(ret);
    }

    @PluginMethod
    public void openDeepLink(PluginCall call) {
        String url = call.getString("url", "").trim();
        String fallbackUrl = call.getString("fallbackUrl", "").trim();
        boolean opened = false;
        boolean usedFallback = false;

        if (!url.isEmpty()) {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                opened = true;
            } catch (Exception ignored) {
                opened = false;
            }
        }

        if (!opened && !fallbackUrl.isEmpty()) {
            try {
                Intent fallback = new Intent(Intent.ACTION_VIEW, Uri.parse(fallbackUrl));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                opened = true;
                usedFallback = true;
            } catch (Exception ignored) {
                opened = false;
            }
        }

        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("usedFallback", usedFallback);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumeNotificationActions(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("items", toJSArray(CcaEventStore.consumeNotificationActions(getContext())));
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingOpenTab(PluginCall call) {
        JSONObject item = CcaEventStore.consumePendingOpenTab(getContext());
        JSObject ret = new JSObject();
        if (item != null) {
            ret.put("tab", item.optString("tab", ""));
            String remId = item.optString("reminderId", "");
            if (!remId.isEmpty()) ret.put("reminderId", remId);
        }
        call.resolve(ret);
    }

    // ------------------------------------------------------------------
    // Module 2: SMS & Notification Inbox
    // ------------------------------------------------------------------

    @PluginMethod
    public void getRecentSms(PluginCall call) {
        int limit = Math.max(1, Math.min(200, call.getInt("limit", 60)));
        boolean filterOtp = CcaHubPoller.isFilterOtpEnabled(getContext());
        java.util.List<JSONObject> messages = CcaMessageReader.readRecentMessages(getContext(), 0L, limit, filterOtp);
        JSArray out = new JSArray();
        for (JSONObject msg : messages) {
            if (msg != null) out.put(toJSObject(msg));
        }

        JSObject ret = new JSObject();
        ret.put("items", out);
        call.resolve(ret);
    }

    @PluginMethod
    public void getCapturedEvents(PluginCall call) {
        boolean filterOtp = CcaHubPoller.isFilterOtpEnabled(getContext());
        org.json.JSONArray raw = CcaEventStore.getCapturedEvents(getContext());
        org.json.JSONArray filtered = new org.json.JSONArray();
        for (int i = 0; i < raw.length(); i++) {
            org.json.JSONObject ev = raw.optJSONObject(i);
            if (ev == null) continue;
            String src = ev.optString("source", "");
            if (!"sms".equals(src) && !"notification".equals(src)) continue;
            if (filterOtp && CcaHubPoller.isOtpMessage(ev.optString("title", "") + " " + ev.optString("body", ""))) {
                continue;
            }
            filtered.put(ev);
        }
        JSObject ret = new JSObject();
        ret.put("items", toJSArray(filtered));
        call.resolve(ret);
    }

    @PluginMethod
    public void clearCapturedEvents(PluginCall call) {
        CcaEventStore.clearCapturedEvents(getContext());
        call.resolve();
    }

    // ------------------------------------------------------------------
    // Module 3: Share Sheet Intent
    // ------------------------------------------------------------------

    @PluginMethod
    public void consumePendingShare(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("items", toJSArray(CcaEventStore.consumePendingShares(getContext())));
        call.resolve(ret);
    }

    // ------------------------------------------------------------------
    // CCA Hub Background Poller & Inbox Feed
    // ------------------------------------------------------------------

    @PluginMethod
    public void configureHub(PluginCall call) {
        String baseUrl = call.getString("baseUrl", "");
        String token = call.getString("token", "");
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        boolean proactiveSms = !Boolean.FALSE.equals(call.getBoolean("proactiveSms", true));
        boolean proactiveCalendar = !Boolean.FALSE.equals(call.getBoolean("proactiveCalendar", true));
        boolean filterOtp = !Boolean.FALSE.equals(call.getBoolean("filterOtp", true));
        JSArray keywords = call.getArray("keywords", null);
        CcaHubPoller.saveConfig(
            getContext(),
            baseUrl,
            token,
            enabled,
            proactiveSms,
            proactiveCalendar,
            filterOtp,
            keywords
        );
        call.resolve();
    }

    @PluginMethod
    public void syncContextNow(PluginCall call) {
        Context ctx = getContext().getApplicationContext();
        executor.execute(() -> {
            int delivered = CcaHubPoller.pollBlocking(ctx);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("delivered", delivered);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void pollHubNow(PluginCall call) {
        Context ctx = getContext().getApplicationContext();
        executor.execute(() -> {
            int delivered = CcaHubPoller.pollBlocking(ctx);
            JSObject ret = new JSObject();
            ret.put("delivered", delivered);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void getHubFeed(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("items", toJSArray(CcaEventStore.getHubFeed(getContext())));
        call.resolve(ret);
    }

    @PluginMethod
    public void clearHubFeed(PluginCall call) {
        CcaEventStore.clearHubFeed(getContext());
        call.resolve();
    }

    // ------------------------------------------------------------------
    // System Bars Theme & Self-Update from CCA Hub
    // ------------------------------------------------------------------

    @PluginMethod
    public void setSystemBarsTheme(PluginCall call) {
        String theme = call.getString("theme", "light");
        boolean isLight = !"dark".equals(theme);
        if (getActivity() instanceof MainActivity) {
            final MainActivity act = (MainActivity) getActivity();
            act.runOnUiThread(() -> act.applySystemBarsTheme(isLight));
        }
        call.resolve();
    }

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pi.getLongVersionCode()
                : pi.versionCode;
            ret.put("packageName", pi.packageName);
            ret.put("versionName", pi.versionName != null ? pi.versionName : "1.0");
            ret.put("versionCode", code);
            ret.put("lastUpdateTime", pi.lastUpdateTime);
        } catch (Exception e) {
            ret.put("packageName", ctx.getPackageName());
            ret.put("versionName", "1.0");
            ret.put("versionCode", 1);
            ret.put("lastUpdateTime", 0);
        }
        boolean canInstall = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            canInstall = ctx.getPackageManager().canRequestPackageInstalls();
        }
        ret.put("canInstallPackages", canInstall);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String downloadUrl = call.getString("url", "").trim();
        String token = call.getString("token", "").trim();
        String expectedSha = call.getString("expectedSha256", "").trim().toLowerCase();
        if (downloadUrl.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("message", "缺少下载地址");
            call.resolve(ret);
            return;
        }

        Context ctx = getContext().getApplicationContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
            intent.setData(Uri.parse("package:" + ctx.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("needsPermission", true);
            ret.put("message", "请先允许「安装未知应用」，返回后重试");
            call.resolve(ret);
            return;
        }

        executor.execute(() -> {
            try {
                File dir = new File(ctx.getCacheDir(), "updates");
                if (!dir.exists()) dir.mkdirs();
                File[] existingFiles = dir.listFiles();
                if (existingFiles != null) {
                    for (File f : existingFiles) {
                        if (f.isFile() && f.getName().endsWith(".apk")) {
                            f.delete();
                        }
                    }
                }
                String tag = expectedSha.length() >= 8
                    ? expectedSha.substring(0, 8)
                    : String.valueOf(System.currentTimeMillis());
                File apkFile = new File(dir, "CCA-update-" + tag + "-" + System.currentTimeMillis() + ".apk");

                emitUpdateProgress("downloading", 0, 0, 0);

                final int maxAttempts = 8;
                long expectedTotal = -1L;
                long received = 0L;
                int lastPercent = -1;
                String lastErr = "下载失败";
                boolean downloaded = false;

                for (int attempt = 1; attempt <= maxAttempts; attempt++) {
                    HttpURLConnection conn = null;
                    try {
                        long existing = apkFile.exists() ? apkFile.length() : 0L;
                        URL url = new URL(downloadUrl);
                        conn = (HttpURLConnection) url.openConnection();
                        conn.setRequestMethod("GET");
                        conn.setConnectTimeout(15_000);
                        conn.setReadTimeout(45_000);
                        conn.setUseCaches(false);
                        conn.setRequestProperty("Cache-Control", "no-cache");
                        conn.setRequestProperty("Accept-Encoding", "identity");
                        if (!token.isEmpty()) {
                            conn.setRequestProperty("Authorization", "Bearer " + token);
                        }
                        if (existing > 0) {
                            conn.setRequestProperty("Range", "bytes=" + existing + "-");
                        }

                        int code = conn.getResponseCode();
                        if (code == 416) {
                            if (expectedTotal > 0 && existing >= expectedTotal) {
                                received = existing;
                                downloaded = true;
                                break;
                            }
                            apkFile.delete();
                            expectedTotal = -1L;
                            lastPercent = -1;
                            continue;
                        }

                        boolean append;
                        if (code == HttpURLConnection.HTTP_PARTIAL) {
                            append = true;
                            received = existing;
                            String contentRange = conn.getHeaderField("Content-Range");
                            long parsedTotal = -1L;
                            if (contentRange != null) {
                                int slashIdx = contentRange.lastIndexOf('/');
                                if (slashIdx >= 0 && slashIdx + 1 < contentRange.length()) {
                                    String totalStr = contentRange.substring(slashIdx + 1).trim();
                                    if (!"*".equals(totalStr)) {
                                        try { parsedTotal = Long.parseLong(totalStr); } catch (NumberFormatException ignored) {}
                                    }
                                }
                            }
                            if (parsedTotal > 0) {
                                expectedTotal = parsedTotal;
                            } else {
                                long cl = conn.getContentLengthLong();
                                if (cl > 0) expectedTotal = existing + cl;
                            }
                        } else if (code == HttpURLConnection.HTTP_OK) {
                            append = false;
                            received = 0L;
                            lastPercent = -1;
                            expectedTotal = conn.getContentLengthLong();
                        } else if (code == 401 || code == 403 || code == 404) {
                            emitUpdateProgress("error", 0, 0, 0);
                            JSObject ret = new JSObject();
                            ret.put("ok", false);
                            ret.put("message", "下载失败：HTTP " + code);
                            call.resolve(ret);
                            return;
                        } else {
                            throw new IOException("HTTP " + code);
                        }

                        try (InputStream is = conn.getInputStream();
                             FileOutputStream fos = new FileOutputStream(apkFile, append)) {
                            byte[] buf = new byte[16 * 1024];
                            int n;
                            while ((n = is.read(buf)) != -1) {
                                fos.write(buf, 0, n);
                                received += n;
                                if (expectedTotal > 0) {
                                    int pct = (int) Math.min(100L, (received * 100L) / expectedTotal);
                                    if (pct != lastPercent && (pct - lastPercent >= 2 || pct == 100)) {
                                        lastPercent = pct;
                                        emitUpdateProgress("downloading", pct, received, expectedTotal);
                                    }
                                }
                            }
                            fos.flush();
                        }

                        if (expectedTotal > 0 && received < expectedTotal) {
                            throw new IOException("Connection closed prematurely (" + received + "/" + expectedTotal + ")");
                        }

                        downloaded = true;
                        break;
                    } catch (IOException e) {
                        lastErr = e.getMessage() != null ? e.getMessage() : "Connection closed";
                        if (attempt < maxAttempts) {
                            try { Thread.sleep(Math.min(3000L, 700L * attempt)); } catch (InterruptedException ignored) {}
                            continue;
                        }
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                }

                if (!downloaded) {
                    emitUpdateProgress("error", 0, received, Math.max(0L, expectedTotal));
                    JSObject ret = new JSObject();
                    ret.put("ok", false);
                    ret.put("message", "连接中断，请检查 Tailscale 后重试：" + lastErr);
                    call.resolve(ret);
                    return;
                }

                emitUpdateProgress("verifying", 100, received, Math.max(received, expectedTotal));
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                try (FileInputStream fis = new FileInputStream(apkFile)) {
                    byte[] buf = new byte[16 * 1024];
                    int n;
                    while ((n = fis.read(buf)) != -1) {
                        md.update(buf, 0, n);
                    }
                }
                StringBuilder hex = new StringBuilder();
                for (byte b : md.digest()) {
                    hex.append(String.format("%02x", b));
                }
                String actualSha = hex.toString();
                if (!expectedSha.isEmpty() && !expectedSha.equals(actualSha)) {
                    apkFile.delete();
                    emitUpdateProgress("error", 0, 0, 0);
                    JSObject ret = new JSObject();
                    ret.put("ok", false);
                    ret.put("message", "安装包校验失败，请重试");
                    call.resolve(ret);
                    return;
                }

                emitUpdateProgress("installing", 100, received, Math.max(received, expectedTotal));
                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK |
                    Intent.FLAG_ACTIVITY_CLEAR_TOP |
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                );
                ctx.startActivity(installIntent);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("sha256", actualSha);
                call.resolve(ret);
            } catch (Exception e) {
                emitUpdateProgress("error", 0, 0, 0);
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("message", e.getMessage() != null ? e.getMessage() : "更新失败");
                call.resolve(ret);
            }
        });
    }

    private void emitUpdateProgress(String status, int percent, long received, long total) {
        JSObject data = new JSObject();
        data.put("status", status);
        data.put("percent", percent);
        data.put("received", received);
        data.put("total", total);
        notifyListeners("updateProgress", data);
    }

    // ------------------------------------------------------------------
    // Module 4: Calendar & Alarm/Timer
    // ------------------------------------------------------------------

    @PluginMethod
    public void listCalendarEvents(PluginCall call) {
        int daysAhead = Math.max(1, Math.min(30, call.getInt("daysAhead", 7)));
        JSArray out = new JSArray();
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_CALENDAR) != PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("items", out);
            call.resolve(ret);
            return;
        }

        long now = System.currentTimeMillis();
        long end = now + daysAhead * 24L * 3600_000L;
        Cursor cursor = null;
        try {
            Uri.Builder builder = CalendarContract.Instances.CONTENT_URI.buildUpon();
            builder.appendPath(String.valueOf(now));
            builder.appendPath(String.valueOf(end));
            cursor = getContext().getContentResolver().query(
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
                    JSObject item = new JSObject();
                    item.put("id", "cal-" + cursor.getLong(0) + "-" + cursor.getLong(4));
                    item.put("title", cursor.getString(1) != null ? cursor.getString(1) : "(无标题)");
                    item.put("location", cursor.getString(2) != null ? cursor.getString(2) : "");
                    item.put("description", cursor.getString(3) != null ? cursor.getString(3) : "");
                    item.put("startMs", cursor.getLong(4));
                    item.put("endMs", cursor.getLong(5));
                    item.put("allDay", cursor.getInt(6) == 1);
                    out.put(item);
                    count++;
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) cursor.close();
        }

        JSObject ret = new JSObject();
        ret.put("items", out);
        call.resolve(ret);
    }

    @PluginMethod
    public void createCalendarEvent(PluginCall call) {
        JSObject ret = new JSObject();
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.WRITE_CALENDAR) != PackageManager.PERMISSION_GRANTED) {
            ret.put("created", false);
            call.resolve(ret);
            return;
        }

        String title = call.getString("title", "").trim();
        String description = call.getString("description", "");
        String location = call.getString("location", "");
        Long startMs = call.getLong("startMs", System.currentTimeMillis() + 3600_000L);
        Long endMs = call.getLong("endMs", startMs + 3600_000L);

        long calendarId = findPrimaryCalendarId();
        if (calendarId <= 0) {
            ret.put("created", false);
            call.resolve(ret);
            return;
        }

        try {
            ContentValues values = new ContentValues();
            values.put(CalendarContract.Events.CALENDAR_ID, calendarId);
            values.put(CalendarContract.Events.TITLE, title);
            values.put(CalendarContract.Events.DESCRIPTION, description);
            values.put(CalendarContract.Events.EVENT_LOCATION, location);
            values.put(CalendarContract.Events.DTSTART, startMs);
            values.put(CalendarContract.Events.DTEND, endMs);
            values.put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().getID());

            Uri uri = getContext().getContentResolver().insert(CalendarContract.Events.CONTENT_URI, values);
            if (uri != null) {
                ret.put("created", true);
                ret.put("id", uri.getLastPathSegment());
            } else {
                ret.put("created", false);
            }
        } catch (Exception e) {
            ret.put("created", false);
        }
        call.resolve(ret);
    }

    private long findPrimaryCalendarId() {
        Cursor cursor = null;
        try {
            cursor = getContext().getContentResolver().query(
                CalendarContract.Calendars.CONTENT_URI,
                new String[]{CalendarContract.Calendars._ID, CalendarContract.Calendars.IS_PRIMARY},
                CalendarContract.Calendars.VISIBLE + " = 1",
                null,
                CalendarContract.Calendars.IS_PRIMARY + " DESC"
            );
            if (cursor != null && cursor.moveToFirst()) {
                return cursor.getLong(0);
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) cursor.close();
        }
        return -1;
    }

    @PluginMethod
    public void setAlarm(PluginCall call) {
        int rawHour = call.getInt("hour", 8);
        int rawMinute = call.getInt("minute", 0);
        int hour = Math.max(0, Math.min(23, rawHour));
        int minute = Math.max(0, Math.min(59, rawMinute));
        String message = call.getString("message", "Zest 闹钟");
        boolean skipUi = Boolean.TRUE.equals(call.getBoolean("skipUi", false));
        JSArray daysArr = call.getArray("days");
        ArrayList<Integer> daysList = null;
        if (daysArr != null && daysArr.length() > 0) {
            daysList = new ArrayList<>();
            for (int i = 0; i < daysArr.length(); i++) {
                try {
                    int d = daysArr.getInt(i);
                    if (d >= 1 && d <= 7 && !daysList.contains(d)) {
                        daysList.add(d);
                    }
                } catch (JSONException ignored) {}
            }
            if (daysList.isEmpty()) daysList = null;
        }

        boolean ok = false;
        boolean skippedUi = false;
        try {
            Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM)
                .putExtra(AlarmClock.EXTRA_HOUR, hour)
                .putExtra(AlarmClock.EXTRA_MINUTES, minute)
                .putExtra(AlarmClock.EXTRA_MESSAGE, message)
                .putExtra(AlarmClock.EXTRA_SKIP_UI, skipUi)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (daysList != null) {
                intent.putIntegerArrayListExtra(AlarmClock.EXTRA_DAYS, daysList);
            }
            getContext().startActivity(intent);
            ok = true;
            skippedUi = skipUi;
        } catch (Exception firstErr) {
            if (skipUi) {
                try {
                    Intent fallback = new Intent(AlarmClock.ACTION_SET_ALARM)
                        .putExtra(AlarmClock.EXTRA_HOUR, hour)
                        .putExtra(AlarmClock.EXTRA_MINUTES, minute)
                        .putExtra(AlarmClock.EXTRA_MESSAGE, message)
                        .putExtra(AlarmClock.EXTRA_SKIP_UI, false)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (daysList != null) {
                        fallback.putIntegerArrayListExtra(AlarmClock.EXTRA_DAYS, daysList);
                    }
                    getContext().startActivity(fallback);
                    ok = true;
                    skippedUi = false;
                } catch (Exception ignored) {}
            }
        }

        JSObject ret = new JSObject();
        ret.put("ok", ok);
        ret.put("skippedUi", skippedUi);
        call.resolve(ret);
    }

    public static boolean emitBackPressed() {
        CcaBridgePlugin plugin = INSTANCE.get();
        if (plugin == null) return false;
        JSObject data = new JSObject();
        data.put("at", System.currentTimeMillis());
        plugin.notifyListeners("backPressed", data);
        return true;
    }

    @PluginMethod
    public void minimizeApp(PluginCall call) {
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> getActivity().moveTaskToBack(true));
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void setTimer(PluginCall call) {
        int seconds = Math.max(1, call.getInt("seconds", 60));
        String message = call.getString("message", "Zest 倒计时");
        boolean skipUi = Boolean.TRUE.equals(call.getBoolean("skipUi", false));

        boolean ok = false;
        try {
            Intent intent = new Intent(AlarmClock.ACTION_SET_TIMER)
                .putExtra(AlarmClock.EXTRA_LENGTH, seconds)
                .putExtra(AlarmClock.EXTRA_MESSAGE, message)
                .putExtra(AlarmClock.EXTRA_SKIP_UI, skipUi)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            ok = true;
        } catch (Exception firstErr) {
            if (skipUi) {
                try {
                    Intent fallback = new Intent(AlarmClock.ACTION_SET_TIMER)
                        .putExtra(AlarmClock.EXTRA_LENGTH, seconds)
                        .putExtra(AlarmClock.EXTRA_MESSAGE, message)
                        .putExtra(AlarmClock.EXTRA_SKIP_UI, false)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(fallback);
                    ok = true;
                } catch (Exception ignored) {}
            }
        }

        JSObject ret = new JSObject();
        ret.put("ok", ok);
        call.resolve(ret);
    }

    // ------------------------------------------------------------------
    // Generic Native HTTP (CORS-free for 7 Remote MCPs, Amap, QWeather, Links)
    // ------------------------------------------------------------------

    @PluginMethod
    public void nativeHttpRequest(PluginCall call) {
        String urlStr = call.getString("url", "").trim();
        String method = call.getString("method", "GET").trim().toUpperCase();
        String bodyStr = call.getString("body", null);
        JSObject headersObj = call.getObject("headers", new JSObject());
        int timeoutMs = Math.max(2000, Math.min(60000, call.getInt("timeoutMs", 15000)));

        if (urlStr.isEmpty() || !(urlStr.startsWith("http://") || urlStr.startsWith("https://"))) {
            JSObject err = new JSObject();
            err.put("ok", false);
            err.put("status", 0);
            err.put("error", "Invalid URL");
            call.resolve(err);
            return;
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod(method);
                conn.setConnectTimeout(Math.min(12000, timeoutMs));
                conn.setReadTimeout(timeoutMs);
                conn.setInstanceFollowRedirects(true);
                if (headersObj != null) {
                    Iterator<String> keys = headersObj.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        if (k == null || k.trim().isEmpty()) continue;
                        String v = headersObj.optString(k, "");
                        if (v != null && !v.isEmpty()) {
                            conn.setRequestProperty(k, v);
                        }
                    }
                }
                if (bodyStr != null && ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method))) {
                    conn.setDoOutput(true);
                    byte[] bytes = bodyStr.getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(bytes);
                    }
                }

                int code = conn.getResponseCode();
                InputStream is = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
                String contentType = conn.getContentType();
                String text = readStreamLimited(is, 512 * 1024, contentType);

                JSObject respHeaders = new JSObject();
                Map<String, List<String>> hdrs = conn.getHeaderFields();
                if (hdrs != null) {
                    for (Map.Entry<String, List<String>> e : hdrs.entrySet()) {
                        if (e.getKey() == null || e.getValue() == null || e.getValue().isEmpty()) continue;
                        respHeaders.put(e.getKey().toLowerCase(), e.getValue().get(0));
                    }
                }

                JSObject ret = new JSObject();
                ret.put("ok", code >= 200 && code < 300);
                ret.put("status", code);
                ret.put("headers", respHeaders);
                ret.put("text", text);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("status", 0);
                ret.put("text", "");
                ret.put("error", e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
                call.resolve(ret);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private static String readStreamLimited(InputStream is, int maxBytes, String contentType) {
        if (is == null) return "";
        try {
            byte[] buf = new byte[8192];
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            int total = 0;
            int n;
            while ((n = is.read(buf)) != -1) {
                int remain = maxBytes - total;
                if (remain <= 0) break;
                int take = Math.min(n, remain);
                out.write(buf, 0, take);
                total += take;
            }
            byte[] raw = out.toByteArray();
            String charset = detectCharset(contentType, raw);
            try {
                return new String(raw, charset);
            } catch (Exception ignored) {
                return new String(raw, StandardCharsets.UTF_8);
            }
        } catch (Exception e) {
            return "";
        }
    }

    private static String detectCharset(String contentType, byte[] raw) {
        if (contentType != null) {
            java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("charset=[\"']?([a-zA-Z0-9._-]+)", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(contentType);
            if (m.find()) {
                return normalizeCharset(m.group(1));
            }
        }
        int headLen = Math.min(raw.length, 4096);
        if (headLen > 0) {
            String head = new String(raw, 0, headLen, StandardCharsets.ISO_8859_1);
            java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("<meta[^>]+charset=[\"']?([a-zA-Z0-9._-]+)", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(head);
            if (m.find()) {
                return normalizeCharset(m.group(1));
            }
        }
        return "UTF-8";
    }

    private static String normalizeCharset(String name) {
        if (name == null) return "UTF-8";
        String n = name.trim().toUpperCase(java.util.Locale.ROOT);
        if (n.equals("GB2312") || n.equals("GBK") || n.equals("GB18030")) return "GB18030";
        if (n.equals("UTF8") || n.equals("UTF-8")) return "UTF-8";
        return name.trim();
    }

    // ------------------------------------------------------------------
    // Generic OpenAI-compatible SSE Streaming (Direct API, Zero OpenClaw)
    // ------------------------------------------------------------------

    @PluginMethod
    public void llmChatStream(PluginCall call) {
        String requestId = call.getString("requestId", "");
        String urlStr = call.getString("url", "").trim();
        String apiKey = call.getString("apiKey", "").trim();
        String bodyJson = call.getString("bodyJson", "{}");
        JSObject extraHeaders = call.getObject("headers", null);

        if (requestId.isEmpty() || urlStr.isEmpty()) {
            call.reject("Missing requestId or url");
            return;
        }

        AtomicBoolean aborted = new AtomicBoolean(false);
        activeAborts.put(requestId, aborted);

        JSObject started = new JSObject();
        started.put("started", true);
        call.resolve(started);

        executor.execute(() -> {
            final int maxAttempts = 2;
            boolean receivedAny = false;
            try {
                for (int attempt = 1; attempt <= maxAttempts; attempt++) {
                    HttpURLConnection conn = null;
                    try {
                        URL url = new URL(urlStr);
                        conn = (HttpURLConnection) url.openConnection();
                        activeConns.put(requestId, conn);
                        conn.setRequestMethod("POST");
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(120000);
                        conn.setDoOutput(true);
                        conn.setRequestProperty("Content-Type", "application/json");
                        conn.setRequestProperty("Accept", "text/event-stream");
                        if (!apiKey.isEmpty()) {
                            conn.setRequestProperty("Authorization", "Bearer " + apiKey);
                        }
                        if (extraHeaders != null) {
                            Iterator<String> keys = extraHeaders.keys();
                            while (keys.hasNext()) {
                                String k = keys.next();
                                String v = extraHeaders.optString(k, "");
                                if (k != null && !v.isEmpty()) conn.setRequestProperty(k, v);
                            }
                        }
                        byte[] bytes = bodyJson.getBytes(StandardCharsets.UTF_8);
                        try (OutputStream os = conn.getOutputStream()) {
                            os.write(bytes);
                        }

                        int code = conn.getResponseCode();
                        if (code < 200 || code >= 300) {
                            String errBody = readStream(conn.getErrorStream());
                            if (!aborted.get()) {
                                JSObject err = new JSObject();
                                err.put("requestId", requestId);
                                err.put("status", code);
                                err.put("message", "HTTP " + code + (errBody.isEmpty() ? "" : " " + errBody.substring(0, Math.min(180, errBody.length()))));
                                notifyListeners("llmError", err);
                            }
                            return;
                        }

                        try (BufferedReader reader = new BufferedReader(
                            new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
                        )) {
                            String line;
                            while (!aborted.get() && (line = reader.readLine()) != null) {
                                receivedAny = true;
                                JSObject chunk = new JSObject();
                                chunk.put("requestId", requestId);
                                chunk.put("chunk", line + "\n");
                                notifyListeners("llmChunk", chunk);
                            }
                        }

                        if (!aborted.get()) {
                            JSObject done = new JSObject();
                            done.put("requestId", requestId);
                            notifyListeners("llmDone", done);
                        }
                        return;
                    } catch (IOException e) {
                        if (!aborted.get() && !receivedAny && attempt < maxAttempts) {
                            try { Thread.sleep(600); } catch (InterruptedException ignored) {}
                            continue;
                        }
                        if (!aborted.get()) {
                            JSObject err = new JSObject();
                            err.put("requestId", requestId);
                            err.put("message", e.getMessage() != null ? e.getMessage() : "流式请求失败");
                            notifyListeners("llmError", err);
                        }
                        return;
                    } catch (Exception e) {
                        if (!aborted.get()) {
                            JSObject err = new JSObject();
                            err.put("requestId", requestId);
                            err.put("message", e.getMessage() != null ? e.getMessage() : "流式请求失败");
                            notifyListeners("llmError", err);
                        }
                        return;
                    } finally {
                        activeConns.remove(requestId);
                        if (conn != null) conn.disconnect();
                    }
                }
            } finally {
                activeAborts.remove(requestId);
                activeConns.remove(requestId);
            }
        });
    }

    @PluginMethod
    public void llmAbortStream(PluginCall call) {
        String requestId = call.getString("requestId", "");
        AtomicBoolean flag = activeAborts.get(requestId);
        if (flag != null) flag.set(true);
        HttpURLConnection conn = activeConns.get(requestId);
        if (conn != null) {
            executor.execute(conn::disconnect);
        }
        JSObject ret = new JSObject();
        ret.put("aborted", true);
        call.resolve(ret);
    }

    // ------------------------------------------------------------------
    // Native Standalone Proactive Notifications & Battery Whitelist
    // ------------------------------------------------------------------

    @PluginMethod
    public void syncProactiveConfig(PluginCall call) {
        JSObject config = call.getObject("config", new JSObject());
        String qweatherKey = call.getString("qweatherKey", null);
        String qweatherHost = call.getString("qweatherHost", null);
        String amapKey = call.getString("amapKey", null);
        double lat = call.getDouble("lat", 0.0);
        double lng = call.getDouble("lng", 0.0);
        String llmUrl = call.getString("llmUrl", null);
        String llmApiKey = call.getString("llmApiKey", null);
        String llmModel = call.getString("llmModel", null);
        String voiceSkill = call.getString("voiceSkill", null);
        JSObject briefingConfig = call.getObject("briefingConfig", null);
        JSArray calendarEvents = call.getArray("calendarEvents", null);
        JSArray plans = call.getArray("plans", null);
        JSArray anniversaries = call.getArray("anniversaries", null);
        ProactiveAlarmReceiver.saveConfig(
            getContext(), config, qweatherKey, qweatherHost, amapKey, lat, lng,
            llmUrl, llmApiKey, llmModel, voiceSkill, briefingConfig, calendarEvents, plans, anniversaries
        );
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncLocalParcels(PluginCall call) {
        JSArray items = call.getArray("items", new JSArray());
        ProactiveAlarmReceiver.saveParcels(getContext(), items);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncLocalReminders(PluginCall call) {
        JSArray items = call.getArray("items", new JSArray());
        ProactiveAlarmReceiver.saveReminders(getContext(), items);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void triggerProactiveScene(PluginCall call) {
        String scene = call.getString("scene", "morning_weather");
        executor.execute(() -> {
            JSONObject res = ProactiveAlarmReceiver.triggerSceneNowBlocking(getContext(), scene);
            call.resolve(toJSObject(res));
        });
    }

    @PluginMethod
    public void isIgnoringBatteryOptimizations(PluginCall call) {
        boolean ignoring = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    ignoring = pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
                }
            } catch (Exception ignored) {}
        }
        JSObject ret = new JSObject();
        ret.put("ignoring", ignoring);
        call.resolve(ret);
    }

    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
            } catch (Exception ignored) {}
        }
        call.resolve();
    }

    // ------------------------------------------------------------------
    // Native SQLite + FTS5 Store (Memory + Ledger)
    // ------------------------------------------------------------------

    @PluginMethod
    public void dbGetMemoryStore(PluginCall call) {
        executor.execute(() -> {
            JSONObject store = ZestSqliteStore.getInstance(getContext()).getMemoryStore();
            call.resolve(toJSObject(store));
        });
    }

    @PluginMethod
    public void dbUpsertMemoryFact(PluginCall call) {
        JSObject fact = call.getObject("fact", null);
        executor.execute(() -> {
            if (fact != null) {
                ZestSqliteStore.getInstance(getContext()).upsertMemoryFact(fact);
            }
            JSObject ret = new JSObject();
            ret.put("ok", fact != null);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void dbDeleteMemoryFact(PluginCall call) {
        String id = call.getString("id", "");
        String query = call.getString("query", "");
        executor.execute(() -> {
            int removed = ZestSqliteStore.getInstance(getContext()).deleteMemoryFact(id, query);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("removedCount", removed);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void dbAppendEpisode(PluginCall call) {
        JSObject ep = call.getObject("episode", null);
        executor.execute(() -> {
            if (ep != null) {
                ZestSqliteStore.getInstance(getContext()).appendEpisode(ep);
            }
            JSObject ret = new JSObject();
            ret.put("ok", ep != null);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void dbSaveMemoryMeta(PluginCall call) {
        String userProfile = call.hasOption("userProfile") ? call.getString("userProfile", "") : null;
        String soulPersona = call.hasOption("soulPersona") ? call.getString("soulPersona", "") : null;
        boolean markMigrated = call.getBoolean("markMigrated", false);
        executor.execute(() -> {
            ZestSqliteStore.getInstance(getContext()).saveMemoryMeta(userProfile, soulPersona, markMigrated);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void dbImportMemoryStore(PluginCall call) {
        JSObject store = call.getObject("store", null);
        boolean replaceAll = call.getBoolean("replaceAll", false);
        executor.execute(() -> {
            if (store != null) {
                ZestSqliteStore.getInstance(getContext()).importMemoryStore(store, replaceAll);
            }
            JSObject ret = new JSObject();
            ret.put("ok", store != null);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void dbSearchMemory(PluginCall call) {
        String query = call.getString("query", "");
        int limit = call.getInt("limit", 8);
        executor.execute(() -> {
            JSONObject res = ZestSqliteStore.getInstance(getContext()).searchMemory(query, limit);
            call.resolve(toJSObject(res));
        });
    }

    @PluginMethod
    public void dbGetStats(PluginCall call) {
        executor.execute(() -> {
            JSONObject stats = ZestSqliteStore.getInstance(getContext()).getStats();
            call.resolve(toJSObject(stats));
        });
    }

    @PluginMethod
    public void dbAddLedgerEntry(PluginCall call) {
        JSObject entry = call.getObject("entry", null);
        boolean dedup = call.getBoolean("dedup", true);
        executor.execute(() -> {
            if (entry == null) {
                JSObject err = new JSObject();
                err.put("ok", false);
                call.resolve(err);
                return;
            }
            JSONObject res = ZestSqliteStore.getInstance(getContext()).addLedgerEntry(entry, dedup);
            call.resolve(toJSObject(res));
        });
    }

    @PluginMethod
    public void dbUpdateLedgerEntry(PluginCall call) {
        String id = call.getString("id", "");
        JSObject patch = call.getObject("patch", new JSObject());
        executor.execute(() -> {
            boolean ok = ZestSqliteStore.getInstance(getContext()).updateLedgerEntry(id, patch);
            JSObject ret = new JSObject();
            ret.put("ok", ok);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void dbDeleteLedgerEntry(PluginCall call) {
        String id = call.getString("id", "");
        executor.execute(() -> {
            boolean ok = ZestSqliteStore.getInstance(getContext()).deleteLedgerEntry(id);
            JSObject ret = new JSObject();
            ret.put("ok", ok);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void dbQueryLedger(PluginCall call) {
        long startMs = call.getLong("startMs", 0L);
        long endMs = call.getLong("endMs", 0L);
        String category = call.getString("category", "");
        String direction = call.getString("direction", "");
        String keyword = call.getString("keyword", "");
        int limit = call.getInt("limit", 200);
        executor.execute(() -> {
            JSONArray items = ZestSqliteStore.getInstance(getContext())
                .queryLedger(startMs, endMs, category, direction, keyword, limit);
            JSObject ret = new JSObject();
            ret.put("items", toJSArray(items));
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void dbGetLedgerSummary(PluginCall call) {
        long startMs = call.getLong("startMs", 0L);
        long endMs = call.getLong("endMs", 0L);
        executor.execute(() -> {
            JSONObject summary = ZestSqliteStore.getInstance(getContext()).getLedgerSummary(startMs, endMs);
            call.resolve(toJSObject(summary));
        });
    }

    // ------------------------------------------------------------------
    // Phase 2: Offline Chinese OCR, PDF Extractor, Camera/Gallery Picker & Quick Tile
    // ------------------------------------------------------------------

    @PluginMethod
    public void recognizeText(PluginCall call) {
        String dataUrl = call.getString("dataUrl", "");
        executor.execute(() -> {
            ZestOcrHelper.OcrResult res = ZestOcrHelper.recognizeBase64(dataUrl);
            call.resolve(toJSObject(res.toJson()));
        });
    }

    @PluginMethod
    public void extractPdfText(PluginCall call) {
        String dataUrl = call.getString("dataUrl", "");
        String uriStr = call.getString("uri", "");
        int maxPages = call.getInt("maxPages", 25);
        executor.execute(() -> {
            JSONObject res;
            if (uriStr != null && !uriStr.trim().isEmpty()) {
                res = ZestPdfExtractor.extractFromUri(getContext(), Uri.parse(uriStr.trim()), maxPages, 18000);
            } else {
                res = ZestPdfExtractor.extractFromBase64(getContext(), dataUrl, maxPages, 18000);
            }
            call.resolve(toJSObject(res));
        });
    }

    @PluginMethod
    public void pickMedia(PluginCall call) {
        String source = call.getString("source", "gallery");
        boolean multiple = call.getBoolean("multiple", false);
        if ("camera".equals(source)) {
            if (getPermissionState("camera") != PermissionState.GRANTED) {
                requestPermissionForAlias("camera", call, "cameraPermForPickCallback");
                return;
            }
            launchCameraIntent(call);
            return;
        }
        if ("file".equals(source)) {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/pdf", "text/plain", "text/markdown", "application/json"});
            startActivityForResult(call, intent, "filePickedCallback");
            return;
        }
        // gallery: Android 13+ Photo Picker (zero storage permission needed)
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent = new Intent(MediaStore.ACTION_PICK_IMAGES);
            intent.setType("image/*");
            if (multiple) {
                intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 4);
            }
        } else {
            intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("image/*");
            if (multiple) {
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
        }
        startActivityForResult(call, intent, "galleryPickedCallback");
    }

    @PermissionCallback
    private void cameraPermForPickCallback(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            launchCameraIntent(call);
        } else {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("cancelled", true);
            ret.put("attachments", new JSArray());
            ret.put("error", "未授予相机权限");
            call.resolve(ret);
        }
    }

    private void launchCameraIntent(PluginCall call) {
        try {
            File camDir = new File(getContext().getCacheDir(), "camera");
            if (!camDir.exists()) camDir.mkdirs();
            File photoFile = new File(camDir, "zest_" + System.currentTimeMillis() + ".jpg");
            Uri photoUri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                photoFile
            );
            pendingCameraUri = photoUri;
            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, photoUri);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            startActivityForResult(call, intent, "cameraCapturedCallback");
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("attachments", new JSArray());
            ret.put("error", e.getMessage() != null ? e.getMessage() : "无法启动相机");
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void cameraCapturedCallback(PluginCall call, ActivityResult result) {
        final Uri uri = pendingCameraUri;
        pendingCameraUri = null;
        if (result == null || result.getResultCode() != android.app.Activity.RESULT_OK || uri == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("cancelled", true);
            ret.put("attachments", new JSArray());
            call.resolve(ret);
            return;
        }
        executor.execute(() -> {
            JSONObject att = ZestImageHelper.buildImageAttachment(getContext(), uri, "photo.jpg", true);
            JSArray arr = new JSArray();
            if (att != null) arr.put(toJSObject(att));
            JSObject ret = new JSObject();
            ret.put("ok", arr.length() > 0);
            ret.put("attachments", arr);
            call.resolve(ret);
        });
    }

    @ActivityCallback
    private void galleryPickedCallback(PluginCall call, ActivityResult result) {
        if (result == null || result.getResultCode() != android.app.Activity.RESULT_OK || result.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("cancelled", true);
            ret.put("attachments", new JSArray());
            call.resolve(ret);
            return;
        }
        final Intent data = result.getData();
        final ArrayList<Uri> uris = new ArrayList<>();
        if (data.getClipData() != null) {
            int n = Math.min(4, data.getClipData().getItemCount());
            for (int i = 0; i < n; i++) {
                Uri u = data.getClipData().getItemAt(i).getUri();
                if (u != null) uris.add(u);
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }
        executor.execute(() -> {
            JSArray arr = new JSArray();
            for (int i = 0; i < uris.size(); i++) {
                JSONObject att = ZestImageHelper.buildImageAttachment(getContext(), uris.get(i), "image-" + (i + 1) + ".jpg", true);
                if (att != null) arr.put(toJSObject(att));
            }
            JSObject ret = new JSObject();
            ret.put("ok", arr.length() > 0);
            ret.put("attachments", arr);
            call.resolve(ret);
        });
    }

    @ActivityCallback
    private void filePickedCallback(PluginCall call, ActivityResult result) {
        if (result == null || result.getResultCode() != android.app.Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("cancelled", true);
            ret.put("attachments", new JSArray());
            call.resolve(ret);
            return;
        }
        final Uri uri = result.getData().getData();
        executor.execute(() -> {
            Context ctx = getContext();
            String mime = ctx.getContentResolver().getType(uri);
            if (mime == null) mime = "application/octet-stream";
            String name = ZestImageHelper.queryDisplayName(ctx, uri, "file");
            JSONObject att = new JSONObject();
            try {
                att.put("id", "att-file-" + System.currentTimeMillis());
                att.put("name", name);
                att.put("mimeType", mime);
                att.put("kind", "file");
                att.put("size", 0);
                if ("application/pdf".equalsIgnoreCase(mime) || name.toLowerCase().endsWith(".pdf")) {
                    JSONObject pdfRes = ZestPdfExtractor.extractFromUri(ctx, uri, 25, 18000);
                    att.put("extractedText", pdfRes.optString("text", ""));
                    att.put("pageCount", pdfRes.optInt("pageCount", 0));
                    att.put("ocrUsed", pdfRes.optInt("ocrPages", 0) > 0);
                    if (!pdfRes.optBoolean("ok", false)) {
                        JSObject err = new JSObject();
                        err.put("ok", false);
                        err.put("attachments", new JSArray());
                        err.put("error", pdfRes.optString("error", "PDF 解析失败"));
                        call.resolve(err);
                        return;
                    }
                } else {
                    try (InputStream is = ctx.getContentResolver().openInputStream(uri)) {
                        String text = readStreamLimited(is, 256 * 1024, mime);
                        att.put("extractedText", text.length() > 16000 ? text.substring(0, 16000) : text);
                    }
                }
            } catch (Exception e) {
                JSObject err = new JSObject();
                err.put("ok", false);
                err.put("attachments", new JSArray());
                err.put("error", e.getMessage() != null ? e.getMessage() : "读取文件失败");
                call.resolve(err);
                return;
            }
            JSArray arr = new JSArray();
            arr.put(toJSObject(att));
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("attachments", arr);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void requestAddQuickTile(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                android.app.StatusBarManager sbm = (android.app.StatusBarManager)
                    getContext().getSystemService(Context.STATUS_BAR_SERVICE);
                ComponentName cn = new ComponentName(getContext(), ZestQuickTileService.class);
                android.graphics.drawable.Icon icon = android.graphics.drawable.Icon.createWithResource(
                    getContext(), R.drawable.ic_tile_screen
                );
                sbm.requestAddTileService(cn, "星柚看屏幕", icon, getContext().getMainExecutor(), resultCode -> {
                    JSObject ret = new JSObject();
                    ret.put("ok", resultCode == android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED
                        || resultCode == android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED);
                    ret.put("message", resultCode == android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED
                        ? "已添加到下拉控制中心"
                        : resultCode == android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED
                            ? "控制中心里已经有「星柚看屏幕」了"
                            : "可在系统下拉控制中心 → 编辑里手动拖入「星柚看屏幕」");
                    call.resolve(ret);
                });
                return;
            } catch (Exception ignored) {}
        }
        JSObject ret = new JSObject();
        ret.put("ok", false);
        ret.put("message", "请从屏幕顶部下拉控制中心，点「编辑」把「星柚看屏幕」拖进去");
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingScreenCapture(PluginCall call) {
        JSONObject item = CcaEventStore.consumePendingScreenCapture(getContext());
        JSObject ret = new JSObject();
        if (item != null) ret.put("item", toJSObject(item));
        call.resolve(ret);
    }

    @PluginMethod
    public void showLedgerNotification(PluginCall call) {
        String entryId = call.getString("entryId", "");
        String title = call.getString("title", "已自动记一笔");
        String body = call.getString("body", "");
        CcaNotificationReceiver.showLedgerToastNotification(getContext(), entryId, title, body);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumeLedgerUndoEvents(PluginCall call) {
        JSONArray ids = CcaEventStore.consumeLedgerUndoIds(getContext());
        JSArray out = new JSArray();
        for (int i = 0; i < ids.length(); i++) {
            out.put(ids.optString(i, ""));
        }
        JSObject ret = new JSObject();
        ret.put("ids", out);
        call.resolve(ret);
    }

    @PluginMethod
    public void hapticFeedback(PluginCall call) {
        String style = call.getString("style", "light");
        final int feedbackCode;
        if ("heavy".equals(style)) {
            feedbackCode = HapticFeedbackConstants.LONG_PRESS;
        } else if ("medium".equals(style)) {
            feedbackCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? HapticFeedbackConstants.CONTEXT_CLICK
                : HapticFeedbackConstants.VIRTUAL_KEY;
        } else {
            feedbackCode = HapticFeedbackConstants.CLOCK_TICK;
        }
        android.app.Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                View v = getBridge() != null ? getBridge().getWebView() : null;
                if (v != null) {
                    v.performHapticFeedback(feedbackCode);
                }
            });
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void copyToClipboard(PluginCall call) {
        final String text = call.getString("text", "");
        new Handler(Looper.getMainLooper()).post(() -> {
            JSObject ret = new JSObject();
            try {
                ClipboardManager cm = (ClipboardManager)
                    getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("Zest", text));
                    ret.put("ok", true);
                } else {
                    ret.put("ok", false);
                }
            } catch (Exception e) {
                ret.put("ok", false);
            }
            call.resolve(ret);
        });
    }
}
