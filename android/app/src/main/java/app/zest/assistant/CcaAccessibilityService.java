package app.zest.assistant;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.hardware.HardwareBuffer;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import android.view.inputmethod.InputMethodInfo;
import android.view.inputmethod.InputMethodManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;

public class CcaAccessibilityService extends AccessibilityService {
    private static WeakReference<CcaAccessibilityService> INSTANCE = new WeakReference<>(null);

    private static final Pattern PAYMENT_PACKAGE_PATTERN = Pattern.compile(
        "com\\.eg\\.android\\.AlipayGphone|com\\.unionpay|com\\.mipay\\.wallet|com\\.huawei\\.wallet|com\\.nearme\\.wallet|com\\.vivo\\.wallet",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern PAYMENT_ACTIVITY_PATTERN = Pattern.compile(
        "WalletPay|PayUI|PayPwd|Remittance|LuckMoney|WalletOfflineCoinPurse|MspWebActivity|FlyBird|Cashier|PaymentActivity|BiometricPrompt",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern PAYMENT_ACTION_PATTERN = Pattern.compile(
        "确认支付|立即支付|去支付|去付款|立即付款|确认付款|免密支付|极速支付|指纹支付|刷脸支付|面容支付|微信支付|支付宝支付|确认并支付|提交订单|支付\\s*[¥￥]\\s*\\d|付款\\s*[¥￥]\\s*\\d|立即买单",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern RIDE_CONFIRM_PATTERN = Pattern.compile(
        "立即呼叫|确认呼叫|呼叫快车|呼叫特惠|呼叫专车|呼叫出租车|立即打车|确认打车|一键叫车|马上用车|确认叫车|呼叫网约车",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern GENERAL_SENSITIVE_PATTERN = Pattern.compile(
        "立即购买|确认预订|立即预订|确认下单|确认发送|确认删除|注销账号",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern CHECKOUT_CONTEXT_PATTERN = Pattern.compile(
        "请输入支付密码|验证指纹支付|面容支付|确认付款金额|支付密码",
        Pattern.CASE_INSENSITIVE
    );

    private static final Set<String> SYSTEM_JUMP_DIALOG_PACKAGES = new HashSet<>(Arrays.asList(
        "com.android.permissioncontroller",
        "com.google.android.permissioncontroller",
        "com.miui.securitycenter",
        "com.lbe.security.miui",
        "com.coloros.safecenter",
        "com.oplus.safecenter",
        "com.huawei.systemmanager",
        "com.vivo.permissionmanager",
        "android"
    ));

    private static final Pattern JUMP_DIALOG_TEXT_PATTERN = Pattern.compile(
        "仅本次允许|始终允许|允许打开|想要打开|是否允许.*打开"
    );

    private final ExecutorService screenshotExecutor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private CcaAgentOverlay overlay;
    private CcaPhoneAgentRunner runner;

    private volatile String currentPackage = "";
    private volatile String currentClassName = "";
    private volatile Set<String> imePackages = Collections.emptySet();
    private volatile long imePackagesRefreshedAt = 0L;

    public static CcaAccessibilityService getInstance() {
        return INSTANCE.get();
    }

    public static boolean isRunning() {
        return INSTANCE.get() != null;
    }

    public static boolean isEnabledInSettings(Context ctx) {
        if (ctx == null) return false;
        try {
            String enabled = Settings.Secure.getString(
                ctx.getContentResolver(),
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            );
            if (TextUtils.isEmpty(enabled)) return false;
            String pkg = ctx.getPackageName();
            String cls = CcaAccessibilityService.class.getName();
            String shortCls = "." + CcaAccessibilityService.class.getSimpleName();
            for (String entry : enabled.split(":")) {
                if (entry == null) continue;
                String trimmed = entry.trim();
                if (trimmed.equalsIgnoreCase(pkg + "/" + cls)
                    || trimmed.equalsIgnoreCase(pkg + "/" + shortCls)) {
                    return true;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        INSTANCE = new WeakReference<>(this);
        overlay = new CcaAgentOverlay(this);
        runner = new CcaPhoneAgentRunner(this, overlay);
        refreshImePackages(true);
    }

    private void refreshImePackages(boolean force) {
        long now = System.currentTimeMillis();
        if (!force && !imePackages.isEmpty() && now - imePackagesRefreshedAt < 60_000L) {
            return;
        }
        Set<String> next = new HashSet<>();
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                List<InputMethodInfo> list = imm.getEnabledInputMethodList();
                if (list != null) {
                    for (InputMethodInfo info : list) {
                        if (info != null && info.getPackageName() != null) {
                            next.add(info.getPackageName());
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        try {
            String defIme = Settings.Secure.getString(getContentResolver(), Settings.Secure.DEFAULT_INPUT_METHOD);
            if (!TextUtils.isEmpty(defIme)) {
                int slash = defIme.indexOf('/');
                String defPkg = slash > 0 ? defIme.substring(0, slash) : defIme;
                if (!defPkg.isEmpty()) next.add(defPkg);
            }
        } catch (Exception ignored) {}
        imePackages = next;
        imePackagesRefreshedAt = now;
    }

    private boolean isImePackage(String pkg) {
        if (pkg == null || pkg.isEmpty()) return false;
        refreshImePackages(false);
        if (imePackages.contains(pkg)) return true;
        String lower = pkg.toLowerCase();
        return lower.contains("inputmethod")
            || lower.contains(".ime")
            || lower.contains("wetype")
            || lower.contains("keyboard")
            || lower.contains("gboard")
            || lower.contains("baidu.input")
            || lower.contains("sogou")
            || lower.contains("iflytek");
    }

    public boolean isImeOrTransientPackage(String pkg) {
        if (pkg == null || pkg.isEmpty()) return true;
        return "com.android.systemui".equals(pkg) || isImePackage(pkg);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null) return;
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;

        CharSequence pkgCs = event.getPackageName();
        CharSequence clsCs = event.getClassName();
        if (pkgCs == null) return;
        String pkg = pkgCs.toString();
        // Ignore system UI transient overlays (status bar shade / input method) and our own overlay pill
        if (pkg.isEmpty() || "com.android.systemui".equals(pkg) || isImePackage(pkg)) return;

        if (clsCs != null) {
            String cls = clsCs.toString();
            if (cls.contains("Toast")
                || cls.contains("PopupWindow")
                || cls.contains("SoftInputWindow")
                || cls.contains("InputMethod")
                || cls.contains("Autofill")) {
                return;
            }
            if (getPackageName().equals(pkg)
                && (cls.contains("LinearLayout") || cls.contains("TextView") || cls.contains("FrameLayout"))) {
                return;
            }
        }

        AccessibilityNodeInfo src = null;
        try {
            src = event.getSource();
            if (src != null) {
                AccessibilityWindowInfo win = src.getWindow();
                if (win != null && win.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) {
                    return;
                }
            }
        } catch (Exception ignored) {
        } finally {
            recycleNodeCompat(src);
        }

        currentPackage = pkg;
        currentClassName = clsCs != null ? clsCs.toString() : "";
    }

    @Override
    public void onInterrupt() {
        if (runner != null) {
            runner.stop("无障碍服务被系统中断");
        }
    }

    @Override
    public boolean onUnbind(android.content.Intent intent) {
        cleanup();
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        cleanup();
        screenshotExecutor.shutdownNow();
        super.onDestroy();
    }

    private void cleanup() {
        if (runner != null) {
            runner.stop("无障碍服务已关闭");
        }
        if (overlay != null) {
            overlay.dismiss();
        }
        CcaAccessibilityService cur = INSTANCE.get();
        if (cur == this) {
            INSTANCE = new WeakReference<>(null);
        }
    }

    public CcaPhoneAgentRunner getRunner() {
        return runner;
    }

    public String getCurrentPackage() {
        return currentPackage;
    }

    public String getActiveAppPackage() {
        refreshImePackages(false);
        String ownPkg = getPackageName();
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root != null) {
            try {
                CharSequence pkgCs = root.getPackageName();
                if (pkgCs != null) {
                    String p = pkgCs.toString();
                    if (!p.isEmpty() && !"com.android.systemui".equals(p) && !isImePackage(p) && !ownPkg.equals(p)) {
                        return p;
                    }
                }
            } catch (Exception ignored) {
            } finally {
                recycleNodeCompat(root);
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            try {
                List<AccessibilityWindowInfo> windows = getWindows();
                if (windows != null) {
                    String candidate = "";
                    for (AccessibilityWindowInfo win : windows) {
                        if (win == null || win.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) continue;
                        AccessibilityNodeInfo wRoot = win.getRoot();
                        if (wRoot == null) continue;
                        try {
                            CharSequence pkgCs = wRoot.getPackageName();
                            if (pkgCs == null) continue;
                            String p = pkgCs.toString();
                            if (p.isEmpty() || "com.android.systemui".equals(p) || isImePackage(p) || ownPkg.equals(p)) {
                                continue;
                            }
                            if (win.isFocused() || win.isActive()) {
                                return p;
                            }
                            if (candidate.isEmpty()) candidate = p;
                        } finally {
                            recycleNodeCompat(wRoot);
                        }
                    }
                    if (!candidate.isEmpty()) return candidate;
                }
            } catch (Exception ignored) {}
        }

        return currentPackage;
    }

    public String getCurrentClassName() {
        return currentClassName;
    }

    public int[] getScreenSize() {
        WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        if (wm != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Rect bounds = wm.getCurrentWindowMetrics().getBounds();
                return new int[]{Math.max(1, bounds.width()), Math.max(1, bounds.height())};
            }
            DisplayMetrics dm = new DisplayMetrics();
            @SuppressWarnings("deprecation")
            Display display = wm.getDefaultDisplay();
            if (display != null) {
                display.getRealMetrics(dm);
                return new int[]{Math.max(1, dm.widthPixels), Math.max(1, dm.heightPixels)};
            }
        }
        DisplayMetrics fallback = getResources().getDisplayMetrics();
        return new int[]{Math.max(1, fallback.widthPixels), Math.max(1, fallback.heightPixels)};
    }

    public void vibrateNotice() {
        try {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createWaveform(new long[]{0, 120, 80, 160}, -1));
            } else {
                @SuppressWarnings("deprecation")
                long[] pattern = new long[]{0, 120, 80, 160};
                v.vibrate(pattern, -1);
            }
        } catch (Exception ignored) {}
    }

    @SuppressWarnings("deprecation")
    private static void recycleNodeCompat(AccessibilityNodeInfo node) {
        if (node == null) return;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            try {
                node.recycle();
            } catch (Exception ignored) {}
        }
    }

    private static boolean isTargetAlipay(String brand) {
        return brand != null && Pattern.compile("支付宝|alipay", Pattern.CASE_INSENSITIVE).matcher(brand).find();
    }

    /**
     * Collect visible application/dialog window roots ordered from active/focused window first.
     * Caller MUST recycle every returned node via recycleNodeCompat.
     */
    private List<AccessibilityNodeInfo> collectAppWindowRoots() {
        refreshImePackages(false);
        String ownPkg = getPackageName();
        List<AccessibilityNodeInfo> roots = new ArrayList<>();
        Set<Integer> seenWindowIds = new HashSet<>();

        AccessibilityNodeInfo activeRoot = getRootInActiveWindow();
        if (activeRoot != null) {
            CharSequence pCs = activeRoot.getPackageName();
            String p = pCs != null ? pCs.toString() : "";
            if (!p.isEmpty() && !"com.android.systemui".equals(p) && !isImePackage(p) && !ownPkg.equals(p)) {
                roots.add(activeRoot);
                seenWindowIds.add(activeRoot.getWindowId());
            } else {
                recycleNodeCompat(activeRoot);
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            try {
                List<AccessibilityWindowInfo> windows = getWindows();
                if (windows != null) {
                    // Traverse from top layer down so popups/bottom sheets appear before background windows
                    for (int i = windows.size() - 1; i >= 0; i--) {
                        AccessibilityWindowInfo win = windows.get(i);
                        if (win == null || win.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) continue;
                        if (seenWindowIds.contains(win.getId())) continue;
                        AccessibilityNodeInfo wRoot = win.getRoot();
                        if (wRoot == null) continue;
                        CharSequence pCs = wRoot.getPackageName();
                        String p = pCs != null ? pCs.toString() : "";
                        if (p.isEmpty() || "com.android.systemui".equals(p) || isImePackage(p) || ownPkg.equals(p)) {
                            recycleNodeCompat(wRoot);
                            continue;
                        }
                        seenWindowIds.add(win.getId());
                        roots.add(wRoot);
                    }
                }
            } catch (Exception ignored) {}
        }

        return roots;
    }

    private void recycleRoots(List<AccessibilityNodeInfo> roots) {
        if (roots == null) return;
        for (AccessibilityNodeInfo r : roots) {
            recycleNodeCompat(r);
        }
    }

    /**
     * Native Stage-1 payment guardrail: blocks cashier/password/payment activities and screens.
     */
    public String detectPaymentScreen(String targetBrand) {
        String pkg = currentPackage != null ? currentPackage : "";
        String act = currentClassName != null ? currentClassName : "";

        if (!act.isEmpty() && PAYMENT_ACTIVITY_PATTERN.matcher(act).find()) {
            return "检测到支付收银台界面";
        }

        if (!pkg.isEmpty() && PAYMENT_PACKAGE_PATTERN.matcher(pkg).find() && !isTargetAlipay(targetBrand)) {
            return "检测到已进入支付应用";
        }

        List<AccessibilityNodeInfo> roots = collectAppWindowRoots();
        if (roots.isEmpty()) return null;
        try {
            for (AccessibilityNodeInfo root : roots) {
                String hit = findCheckoutContextText(root, 0);
                if (hit != null) return hit;
            }
            return null;
        } finally {
            recycleRoots(roots);
        }
    }

    private String findCheckoutContextText(AccessibilityNodeInfo node, int depth) {
        if (node == null || depth > 14) return null;
        if (node.isVisibleToUser()) {
            String combined = nodeLabel(node);
            if (!combined.isEmpty() && CHECKOUT_CONTEXT_PATTERN.matcher(combined).find()) {
                return "检测到支付验证提示";
            }
        }
        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            try {
                String hit = findCheckoutContextText(child, depth + 1);
                if (hit != null) return hit;
            } finally {
                recycleNodeCompat(child);
            }
        }
        return null;
    }

    /**
     * Native Stage-2 payment guardrail: before dispatching a tap gesture at (px, py),
     * inspect all visible UI nodes at that point and their clickable ancestor containers.
     */
    public String findPaymentConflictAtPoint(int px, int py) {
        return findSensitiveConflictAtPoint(px, py, "food_order");
    }

    public String findSensitiveConflictAtPoint(int px, int py, String taskType) {
        List<AccessibilityNodeInfo> roots = collectAppWindowRoots();
        if (roots.isEmpty()) return null;
        try {
            Pattern extra = "ride_hail".equals(taskType)
                ? RIDE_CONFIRM_PATTERN
                : ("general".equals(taskType) ? GENERAL_SENSITIVE_PATTERN : null);
            for (AccessibilityNodeInfo root : roots) {
                String hit = scanSensitiveConflict(root, px, py, 12, 0, extra);
                if (hit != null) return hit;
            }
            return null;
        } finally {
            recycleRoots(roots);
        }
    }

    private String scanSensitiveConflict(AccessibilityNodeInfo node, int px, int py, int tol, int depth, Pattern extra) {
        if (node == null || depth > 18) return null;
        Rect rect = new Rect();
        node.getBoundsInScreen(rect);

        if (node.isVisibleToUser()
            && px >= rect.left - tol && px <= rect.right + tol
            && py >= rect.top - tol && py <= rect.bottom + tol) {
            String label = nodeLabel(node);
            if (!label.isEmpty() && (PAYMENT_ACTION_PATTERN.matcher(label).find()
                || (extra != null && extra.matcher(label).find()))) {
                return label.length() > 24 ? label.substring(0, 24) : label;
            }
            if (node.isClickable()) {
                String childHit = collectMatchingSensitiveLabel(node, 0, extra);
                if (childHit != null) return childHit;
            }
        }

        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            try {
                String hit = scanSensitiveConflict(child, px, py, tol, depth + 1, extra);
                if (hit != null) return hit;
            } finally {
                recycleNodeCompat(child);
            }
        }
        return null;
    }

    private String collectMatchingSensitiveLabel(AccessibilityNodeInfo node, int depth, Pattern extra) {
        if (node == null || depth > 4) return null;
        String label = nodeLabel(node);
        if (!label.isEmpty() && (PAYMENT_ACTION_PATTERN.matcher(label).find()
            || (extra != null && extra.matcher(label).find()))) {
            return label.length() > 24 ? label.substring(0, 24) : label;
        }
        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            try {
                String hit = collectMatchingSensitiveLabel(child, depth + 1, extra);
                if (hit != null) return hit;
            } finally {
                recycleNodeCompat(child);
            }
        }
        return null;
    }

    private static final Pattern LOADING_TEXT_PATTERN = Pattern.compile("加载中|正在加载|Loading", Pattern.CASE_INSENSITIVE);

    public String getUiFingerprint() {
        List<AccessibilityNodeInfo> roots = collectAppWindowRoots();
        if (roots.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        try {
            sb.append(currentPackage != null ? currentPackage : "");
            sb.append('|').append(currentClassName != null ? currentClassName : "");
            sb.append("|w=").append(roots.size());
            int[] count = new int[]{0};
            int[] texts = new int[]{0};
            int[] selected = new int[]{0};
            for (AccessibilityNodeInfo root : roots) {
                appendFingerprint(root, 0, count, texts, selected, sb);
            }
            sb.append("|n=").append(count[0]).append("|s=").append(selected[0]);
            return sb.toString();
        } finally {
            recycleRoots(roots);
        }
    }

    private void appendFingerprint(
        AccessibilityNodeInfo node,
        int depth,
        int[] count,
        int[] texts,
        int[] selected,
        StringBuilder sb
    ) {
        if (node == null || depth > 10 || count[0] > 140) return;
        count[0]++;
        if (node.isVisibleToUser()) {
            if (node.isSelected() || node.isChecked()) {
                selected[0]++;
            }
            if (texts[0] < 18) {
                String lbl = nodeLabel(node);
                if (!lbl.isEmpty()) {
                    sb.append('|').append(lbl.length() > 16 ? lbl.substring(0, 16) : lbl);
                    if (node.isSelected() || node.isChecked()) sb.append('*');
                    texts[0]++;
                }
            }
        }
        int n = node.getChildCount();
        for (int i = 0; i < n; i++) {
            AccessibilityNodeInfo c = node.getChild(i);
            if (c == null) continue;
            try {
                appendFingerprint(c, depth + 1, count, texts, selected, sb);
            } finally {
                recycleNodeCompat(c);
            }
        }
    }

    public boolean isScreenLoading() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return true;
        int[] contentNodes = new int[]{0};
        boolean[] hasLoadingText = new boolean[]{false};
        try {
            scanLoadingState(root, 0, contentNodes, hasLoadingText);
            return hasLoadingText[0] && contentNodes[0] < 5;
        } finally {
            recycleNodeCompat(root);
        }
    }

    private void scanLoadingState(AccessibilityNodeInfo node, int depth, int[] contentNodes, boolean[] hasLoadingText) {
        if (node == null || depth > 10 || contentNodes[0] >= 5) return;
        if (node.isVisibleToUser()) {
            String lbl = nodeLabel(node);
            if (!lbl.isEmpty()) {
                if (LOADING_TEXT_PATTERN.matcher(lbl).find()) {
                    hasLoadingText[0] = true;
                } else {
                    contentNodes[0]++;
                }
            }
        }
        int n = node.getChildCount();
        for (int i = 0; i < n; i++) {
            AccessibilityNodeInfo c = node.getChild(i);
            if (c == null) continue;
            try {
                scanLoadingState(c, depth + 1, contentNodes, hasLoadingText);
            } finally {
                recycleNodeCompat(c);
            }
        }
    }

    private static String nodeLabel(AccessibilityNodeInfo node) {
        CharSequence t = node.getText();
        CharSequence d = node.getContentDescription();
        String ts = t != null ? t.toString().trim() : "";
        String ds = d != null ? d.toString().trim() : "";
        if (!ts.isEmpty() && !ds.isEmpty() && !ts.equals(ds)) {
            return ts + " " + ds;
        }
        return !ts.isEmpty() ? ts : ds;
    }

    private static final Pattern SEARCH_ID_PATTERN = Pattern.compile(
        "search|query|edit|input|find",
        Pattern.CASE_INSENSITIVE
    );

    public JSONArray dumpUiNodes(int screenW, int screenH, int maxNodes) {
        JSONArray out = new JSONArray();
        List<AccessibilityNodeInfo> roots = collectAppWindowRoots();
        if (roots.isEmpty()) return out;

        List<JSONObject> priorityNodes = new ArrayList<>();
        List<JSONObject> normalNodes = new ArrayList<>();
        List<JSONObject> iconNodes = new ArrayList<>();
        Set<String> seenKeys = new HashSet<>();
        try {
            for (AccessibilityNodeInfo root : roots) {
                collectUiNodes(root, screenW, screenH, maxNodes, priorityNodes, normalNodes, iconNodes, seenKeys, 0);
            }
        } finally {
            recycleRoots(roots);
        }

        List<JSONObject> merged = new ArrayList<>(maxNodes);
        appendUniqueBounded(merged, priorityNodes, maxNodes);
        appendUniqueBounded(merged, normalNodes, maxNodes);
        appendUniqueBounded(merged, iconNodes, maxNodes);

        int idx = 1;
        for (JSONObject obj : merged) {
            try {
                obj.put("index", idx++);
            } catch (Exception ignored) {}
            out.put(obj);
        }
        return out;
    }

    private static void appendUniqueBounded(List<JSONObject> dest, List<JSONObject> src, int maxNodes) {
        for (JSONObject obj : src) {
            if (dest.size() >= maxNodes) break;
            dest.add(obj);
        }
    }

    private static String shortResourceId(AccessibilityNodeInfo node) {
        try {
            String raw = node.getViewIdResourceName();
            if (raw == null || raw.isEmpty()) return "";
            int slash = raw.lastIndexOf('/');
            String tail = slash >= 0 ? raw.substring(slash + 1) : raw;
            return tail.length() > 28 ? tail.substring(0, 28) : tail;
        } catch (Exception ignored) {
            return "";
        }
    }

    private String collectFirstChildLabel(AccessibilityNodeInfo node, int depth) {
        if (node == null || depth > 4) return "";
        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            try {
                if (child.isVisibleToUser()) {
                    String lbl = nodeLabel(child);
                    if (!lbl.isEmpty()) {
                        return lbl.length() > 40 ? lbl.substring(0, 40) : lbl;
                    }
                    String nested = collectFirstChildLabel(child, depth + 1);
                    if (!nested.isEmpty()) return nested;
                }
            } finally {
                recycleNodeCompat(child);
            }
        }
        return "";
    }

    private void collectUiNodes(
        AccessibilityNodeInfo node,
        int screenW,
        int screenH,
        int maxNodes,
        List<JSONObject> priorityNodes,
        List<JSONObject> normalNodes,
        List<JSONObject> iconNodes,
        Set<String> seenKeys,
        int depth
    ) {
        if (node == null || depth > 18) return;
        if (priorityNodes.size() >= maxNodes && normalNodes.size() >= maxNodes && iconNodes.size() >= maxNodes) return;

        if (node.isVisibleToUser()) {
            String text = node.getText() != null ? node.getText().toString().trim() : "";
            String desc = node.getContentDescription() != null ? node.getContentDescription().toString().trim() : "";
            boolean clickable = node.isClickable();
            boolean editable = node.isEditable();
            String resId = shortResourceId(node);

            Rect r = new Rect();
            node.getBoundsInScreen(r);
            boolean validBounds = r.width() > 6 && r.height() > 6
                && r.right > 0 && r.bottom > 0
                && r.left < screenW && r.top < screenH;

            if (validBounds) {
                int x1 = clampNorm(r.left, screenW);
                int y1 = clampNorm(r.top, screenH);
                int x2 = clampNorm(r.right, screenW);
                int y2 = clampNorm(r.bottom, screenH);
                int normW = Math.max(0, x2 - x1);
                int normH = Math.max(0, y2 - y1);
                int normArea = normW * normH;

                if (text.isEmpty() && desc.isEmpty() && clickable && y1 < 220 && normW >= 280) {
                    String childHint = collectFirstChildLabel(node, 0);
                    if (!childHint.isEmpty()) text = childHint;
                }

                boolean isSearchId = !resId.isEmpty() && SEARCH_ID_PATTERN.matcher(resId).find();
                boolean hasLabel = !text.isEmpty() || !desc.isEmpty();
                boolean isIconOnly = !hasLabel && !editable && !isSearchId && clickable
                    && r.width() >= 18 && r.height() >= 18
                    && normW >= 18 && normH >= 14
                    && normArea <= 220_000
                    && node.getChildCount() <= 3;

                boolean isTopBar = y1 < 220 && (clickable || hasLabel);
                boolean isPriority = editable || isSearchId || (isTopBar && (hasLabel || isIconOnly));

                if (hasLabel || editable || isSearchId || isIconOnly) {
                    // Deduplicate tightly overlapping boxes with same coarse bucket
                    String dedupKey = (x1 / 12) + "," + (y1 / 12) + "," + (x2 / 12) + "," + (y2 / 12) + ":" + (hasLabel ? text : (isIconOnly ? "icon" : resId));
                    if (seenKeys.add(dedupKey)) {
                        try {
                            JSONObject obj = new JSONObject();
                            if (!text.isEmpty()) obj.put("text", text.length() > 40 ? text.substring(0, 40) : text);
                            if (!desc.isEmpty() && !desc.equals(text)) {
                                obj.put("desc", desc.length() > 40 ? desc.substring(0, 40) : desc);
                            }
                            if (!resId.isEmpty()) obj.put("id", resId);
                            JSONArray bounds = new JSONArray();
                            bounds.put(x1).put(y1).put(x2).put(y2);
                            obj.put("bounds", bounds);
                            if (clickable) obj.put("clickable", true);
                            if (editable) obj.put("editable", true);
                            if (isIconOnly) obj.put("iconOnly", true);

                            if (isPriority) {
                                if (priorityNodes.size() < maxNodes) priorityNodes.add(obj);
                            } else if (isIconOnly) {
                                if (iconNodes.size() < Math.min(24, maxNodes)) iconNodes.add(obj);
                            } else if (normalNodes.size() < maxNodes) {
                                normalNodes.add(obj);
                            }
                        } catch (Exception ignored) {}
                    }
                }
            }
        }

        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            try {
                collectUiNodes(child, screenW, screenH, maxNodes, priorityNodes, normalNodes, iconNodes, seenKeys, depth + 1);
            } finally {
                recycleNodeCompat(child);
            }
        }
    }

    private static int clampNorm(int px, int dim) {
        if (dim <= 0) return 0;
        return Math.max(0, Math.min(1000, Math.round((px * 1000f) / dim)));
    }

    private static final int[] SOM_COLORS = new int[]{
        Color.rgb(229, 57, 53),   // Red
        Color.rgb(30, 136, 229),  // Blue
        Color.rgb(0, 137, 123),   // Teal
        Color.rgb(245, 124, 0),   // Orange
        Color.rgb(142, 36, 170),  // Purple
    };

    private static void drawSomOverlay(Bitmap target, JSONArray somNodes) {
        if (target == null || !target.isMutable() || somNodes == null || somNodes.length() == 0) return;
        int w = target.getWidth();
        int h = target.getHeight();
        if (w <= 0 || h <= 0) return;

        Canvas canvas = new Canvas(target);
        Paint boxPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        boxPaint.setStyle(Paint.Style.STROKE);
        boxPaint.setStrokeWidth(Math.max(1.8f, w / 340f));

        Paint badgeBgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        badgeBgPaint.setStyle(Paint.Style.FILL);

        Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        textPaint.setColor(Color.WHITE);
        textPaint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        float textSize = Math.max(13f, w / 44f);
        textPaint.setTextSize(textSize);
        Paint.FontMetrics fm = textPaint.getFontMetrics();
        float textHeight = fm.descent - fm.ascent;
        float padH = Math.max(4f, textSize * 0.28f);
        float padV = Math.max(2f, textSize * 0.14f);

        int n = somNodes.length();
        for (int i = 0; i < n; i++) {
            JSONObject node = somNodes.optJSONObject(i);
            if (node == null) continue;
            boolean interactive = node.optBoolean("clickable", false)
                || node.optBoolean("editable", false)
                || node.optBoolean("iconOnly", false);
            if (!interactive) continue;

            int idx = node.optInt("index", i + 1);
            JSONArray b = node.optJSONArray("bounds");
            if (b == null || b.length() != 4) continue;

            float x1 = (b.optInt(0, 0) / 1000f) * w;
            float y1 = (b.optInt(1, 0) / 1000f) * h;
            float x2 = (b.optInt(2, 0) / 1000f) * w;
            float y2 = (b.optInt(3, 0) / 1000f) * h;
            if (x2 - x1 < 4f || y2 - y1 < 4f) continue;

            int color = SOM_COLORS[(idx - 1) % SOM_COLORS.length];
            boxPaint.setColor(color);
            badgeBgPaint.setColor(color);

            canvas.drawRect(x1, y1, x2, y2, boxPaint);

            String label = String.valueOf(idx);
            float tw = textPaint.measureText(label);
            float bw = tw + padH * 2f;
            float bh = textHeight + padV * 2f;
            float bx = Math.max(1f, Math.min(w - bw - 1f, x1));
            float by = Math.max(1f, Math.min(h - bh - 1f, y1));

            RectF pill = new RectF(bx, by, bx + bw, by + bh);
            canvas.drawRoundRect(pill, 4f, 4f, badgeBgPaint);
            canvas.drawText(label, bx + padH, by + padV - fm.ascent, textPaint);
        }
    }

    public String captureScreenshotBase64(int maxWidth, int jpegQuality) {
        return captureScreenshotBase64(maxWidth, jpegQuality, null);
    }

    public String captureScreenshotBase64(int maxWidth, int jpegQuality, JSONArray somNodes) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            return "";
        }
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<String> resultRef = new AtomicReference<>("");
        final boolean needSom = somNodes != null && somNodes.length() > 0;

        try {
            takeScreenshot(Display.DEFAULT_DISPLAY, screenshotExecutor, new TakeScreenshotCallback() {
                @Override
                public void onSuccess(ScreenshotResult screenshot) {
                    HardwareBuffer buffer = null;
                    Bitmap hwBitmap = null;
                    Bitmap softBitmap = null;
                    Bitmap scaledBitmap = null;
                    Bitmap mutableTarget = null;
                    try {
                        buffer = screenshot.getHardwareBuffer();
                        hwBitmap = Bitmap.wrapHardwareBuffer(buffer, screenshot.getColorSpace());
                        if (hwBitmap != null) {
                            softBitmap = hwBitmap.copy(Bitmap.Config.ARGB_8888, needSom);
                        }
                        if (softBitmap != null) {
                            int srcW = softBitmap.getWidth();
                            int srcH = softBitmap.getHeight();
                            Bitmap target = softBitmap;
                            if (maxWidth > 0 && srcW > maxWidth) {
                                int dstH = Math.max(1, Math.round((srcH * (float) maxWidth) / srcW));
                                scaledBitmap = Bitmap.createScaledBitmap(softBitmap, maxWidth, dstH, true);
                                target = scaledBitmap;
                            }
                            if (needSom) {
                                if (!target.isMutable()) {
                                    mutableTarget = target.copy(Bitmap.Config.ARGB_8888, true);
                                    target = mutableTarget;
                                }
                                drawSomOverlay(target, somNodes);
                            }
                            ByteArrayOutputStream baos = new ByteArrayOutputStream();
                            int q = Math.max(30, Math.min(92, jpegQuality));
                            target.compress(Bitmap.CompressFormat.JPEG, q, baos);
                            resultRef.set(Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP));
                        }
                    } catch (Throwable ignored) {
                        resultRef.set("");
                    } finally {
                        if (mutableTarget != null && mutableTarget != scaledBitmap && mutableTarget != softBitmap) {
                            mutableTarget.recycle();
                        }
                        if (scaledBitmap != null && scaledBitmap != softBitmap) scaledBitmap.recycle();
                        if (softBitmap != null) softBitmap.recycle();
                        if (hwBitmap != null) hwBitmap.recycle();
                        if (buffer != null) {
                            try { buffer.close(); } catch (Exception ignored) {}
                        }
                        latch.countDown();
                    }
                }

                @Override
                public void onFailure(int errorCode) {
                    latch.countDown();
                }
            });
            latch.await(4500, TimeUnit.MILLISECONDS);
        } catch (Throwable ignored) {
            return "";
        }
        return resultRef.get();
    }

    public boolean isSystemJumpOrPermissionDialog(String activePkg) {
        if (activePkg != null && SYSTEM_JUMP_DIALOG_PACKAGES.contains(activePkg)) {
            return true;
        }
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        try {
            return hasJumpDialogText(root, 0);
        } finally {
            recycleNodeCompat(root);
        }
    }

    private boolean hasJumpDialogText(AccessibilityNodeInfo node, int depth) {
        if (node == null || depth > 10) return false;
        if (node.isVisibleToUser()) {
            String lbl = nodeLabel(node);
            if (!lbl.isEmpty() && JUMP_DIALOG_TEXT_PATTERN.matcher(lbl).find()) {
                return true;
            }
        }
        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            try {
                if (hasJumpDialogText(child, depth + 1)) return true;
            } finally {
                recycleNodeCompat(child);
            }
        }
        return false;
    }

    public boolean performAccessibilityClickAt(int px, int py) {
        List<AccessibilityNodeInfo> roots = collectAppWindowRoots();
        if (roots.isEmpty()) return false;
        AccessibilityNodeInfo[] bestRef = new AccessibilityNodeInfo[1];
        long[] bestArea = new long[]{Long.MAX_VALUE};
        try {
            for (AccessibilityNodeInfo root : roots) {
                findSmallestNodeAtPoint(root, px, py, 16, 0, bestRef, bestArea);
            }
            AccessibilityNodeInfo target = bestRef[0];
            if (target == null) return false;

            AccessibilityNodeInfo cur = target;
            boolean ownsCur = false;
            try {
                for (int up = 0; up < 6 && cur != null; up++) {
                    if (cur.isClickable()) {
                        if (cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                            return true;
                        }
                    }
                    AccessibilityNodeInfo parent = cur.getParent();
                    if (ownsCur) recycleNodeCompat(cur);
                    cur = parent;
                    ownsCur = true;
                }
            } finally {
                if (ownsCur && cur != null) recycleNodeCompat(cur);
                recycleNodeCompat(target);
            }
            return false;
        } finally {
            recycleRoots(roots);
        }
    }

    private void findSmallestNodeAtPoint(
        AccessibilityNodeInfo node,
        int px,
        int py,
        int tol,
        int depth,
        AccessibilityNodeInfo[] bestRef,
        long[] bestArea
    ) {
        if (node == null || depth > 18) return;
        if (node.isVisibleToUser()) {
            Rect r = new Rect();
            node.getBoundsInScreen(r);
            if (r.width() > 4 && r.height() > 4
                && px >= r.left - tol && px <= r.right + tol
                && py >= r.top - tol && py <= r.bottom + tol) {
                long area = (long) r.width() * (long) r.height();
                if (area < bestArea[0]) {
                    AccessibilityNodeInfo copy = AccessibilityNodeInfo.obtain(node);
                    if (bestRef[0] != null) recycleNodeCompat(bestRef[0]);
                    bestRef[0] = copy;
                    bestArea[0] = area;
                }
            }
        }
        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            try {
                findSmallestNodeAtPoint(child, px, py, tol, depth + 1, bestRef, bestArea);
            } finally {
                recycleNodeCompat(child);
            }
        }
    }

    public boolean performTapPx(float px, float py) {
        Path path = new Path();
        path.moveTo(Math.max(1f, px), Math.max(1f, py));
        GestureDescription.StrokeDescription stroke =
            new GestureDescription.StrokeDescription(path, 0, 50);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(stroke)
            .build();
        return dispatchGestureBlocking(gesture, 1500);
    }

    public boolean performLongPressPx(float px, float py, long durationMs) {
        Path path = new Path();
        path.moveTo(Math.max(1f, px), Math.max(1f, py));
        long dur = Math.max(550L, Math.min(2000L, durationMs));
        GestureDescription.StrokeDescription stroke =
            new GestureDescription.StrokeDescription(path, 0, dur);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(stroke)
            .build();
        return dispatchGestureBlocking(gesture, dur + 1500);
    }

    public boolean performPressEnter() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        AccessibilityNodeInfo target = null;
        try {
            target = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
            if (target == null) target = findFirstVisibleEditable(root, 0);
            if (target == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                return target.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId());
            }
            return false;
        } catch (Exception e) {
            return false;
        } finally {
            if (target != null && target != root) recycleNodeCompat(target);
            recycleNodeCompat(root);
        }
    }

    public boolean performClipboardPaste(float px, float py, String text) {
        if (text != null && !text.isEmpty()) {
            setClipboardTextBlocking(text);
        }
        if (px >= 0f && py >= 0f) {
            performTapPx(px, py);
            try { Thread.sleep(160); } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        AccessibilityNodeInfo target = null;
        try {
            target = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
            if (target == null && px >= 0f && py >= 0f) {
                target = findEditableAtPoint(root, Math.round(px), Math.round(py), 0);
            }
            if (target == null) target = findFirstVisibleEditable(root, 0);
            if (target == null) return false;
            try { target.performAction(AccessibilityNodeInfo.ACTION_FOCUS); } catch (Exception ignored) {}
            return target.performAction(AccessibilityNodeInfo.ACTION_PASTE);
        } catch (Exception e) {
            return false;
        } finally {
            if (target != null && target != root) recycleNodeCompat(target);
            recycleNodeCompat(root);
        }
    }

    /**
     * Launch an app by package name or visible launcher label substring.
     * Returns the launched package name, or empty string if not found.
     */
    public String performOpenApp(String pkgOrName) {
        String q = pkgOrName != null ? pkgOrName.trim() : "";
        if (q.isEmpty()) return "";
        try {
            PackageManager pm = getPackageManager();
            Intent direct = pm.getLaunchIntentForPackage(q);
            if (direct != null) {
                direct.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(direct);
                return q;
            }
            String qLower = q.toLowerCase();
            Intent query = new Intent(Intent.ACTION_MAIN);
            query.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> apps = pm.queryIntentActivities(query, 0);
            String bestPkg = "";
            for (ResolveInfo ri : apps) {
                if (ri.activityInfo == null) continue;
                String pkg = ri.activityInfo.packageName;
                CharSequence lblCs = ri.loadLabel(pm);
                String lbl = lblCs != null ? lblCs.toString().trim().toLowerCase() : "";
                if (lbl.equals(qLower)) {
                    bestPkg = pkg;
                    break;
                }
                if (bestPkg.isEmpty() && (lbl.contains(qLower) || qLower.contains(lbl) && lbl.length() >= 2)) {
                    bestPkg = pkg;
                }
            }
            if (!bestPkg.isEmpty()) {
                Intent launch = pm.getLaunchIntentForPackage(bestPkg);
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(launch);
                    return bestPkg;
                }
            }
        } catch (Exception ignored) {}
        return "";
    }

    /**
     * Scroll up/down until targetText appears in the accessibility tree (or maxSwipes reached).
     * Returns JSON { found, x, y, matchedText, swipes }.
     */
    public JSONObject performScrollUntilText(String targetText, String direction, int maxSwipes, int screenW, int screenH) {
        JSONObject out = new JSONObject();
        String q = targetText != null ? targetText.trim().toLowerCase() : "";
        boolean scrollDown = !"up".equalsIgnoreCase(direction);
        int limit = Math.max(1, Math.min(8, maxSwipes));
        try {
            if (q.isEmpty()) {
                out.put("found", false);
                out.put("swipes", 0);
                return out;
            }
            for (int i = 0; i <= limit; i++) {
                JSONObject hit = findVisibleNodeByText(q, screenW, screenH);
                if (hit != null) {
                    hit.put("found", true);
                    hit.put("swipes", i);
                    return hit;
                }
                if (i == limit) break;
                float y1 = scrollDown ? screenH * 0.76f : screenH * 0.28f;
                float y2 = scrollDown ? screenH * 0.28f : screenH * 0.76f;
                performSwipePx(screenW * 0.5f, y1, screenW * 0.5f, y2, 340);
                try { Thread.sleep(420); } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
            out.put("found", false);
            out.put("swipes", limit);
        } catch (Exception ignored) {}
        return out;
    }

    private JSONObject findVisibleNodeByText(String qLower, int screenW, int screenH) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return null;
        try {
            return findNodeByTextRec(root, qLower, Math.max(1, screenW), Math.max(1, screenH), 0);
        } finally {
            recycleNodeCompat(root);
        }
    }

    private JSONObject findNodeByTextRec(AccessibilityNodeInfo node, String qLower, int screenW, int screenH, int depth) {
        if (node == null || depth > 22) return null;
        if (node.isVisibleToUser()) {
            CharSequence t = node.getText();
            CharSequence d = node.getContentDescription();
            String combined = ((t != null ? t.toString() : "") + " " + (d != null ? d.toString() : "")).trim();
            if (!combined.isEmpty() && combined.toLowerCase().contains(qLower)) {
                Rect r = new Rect();
                node.getBoundsInScreen(r);
                if (r.width() > 4 && r.height() > 4) {
                    JSONObject hit = new JSONObject();
                    try {
                        int nx = Math.max(0, Math.min(1000, Math.round((r.centerX() / (float) screenW) * 1000f)));
                        int ny = Math.max(0, Math.min(1000, Math.round((r.centerY() / (float) screenH) * 1000f)));
                        hit.put("x", nx);
                        hit.put("y", ny);
                        hit.put("matchedText", combined.length() > 48 ? combined.substring(0, 48) : combined);
                    } catch (Exception ignored) {}
                    return hit;
                }
            }
        }
        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            try {
                JSONObject hit = findNodeByTextRec(child, qLower, screenW, screenH, depth + 1);
                if (hit != null) return hit;
            } finally {
                recycleNodeCompat(child);
            }
        }
        return null;
    }

    public boolean performSwipePx(float x1, float y1, float x2, float y2, long durationMs) {
        Path path = new Path();
        path.moveTo(Math.max(1f, x1), Math.max(1f, y1));
        path.lineTo(Math.max(1f, x2), Math.max(1f, y2));
        long dur = Math.max(180L, Math.min(1200L, durationMs));
        GestureDescription.StrokeDescription stroke =
            new GestureDescription.StrokeDescription(path, 0, dur);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(stroke)
            .build();
        return dispatchGestureBlocking(gesture, dur + 1500);
    }

    private boolean dispatchGestureBlocking(GestureDescription gesture, long timeoutMs) {
        CountDownLatch latch = new CountDownLatch(1);
        AtomicBoolean ok = new AtomicBoolean(false);
        boolean dispatched = dispatchGesture(gesture, new GestureResultCallback() {
            @Override
            public void onCompleted(GestureDescription gestureDescription) {
                ok.set(true);
                latch.countDown();
            }

            @Override
            public void onCancelled(GestureDescription gestureDescription) {
                ok.set(false);
                latch.countDown();
            }
        }, mainHandler);

        if (!dispatched) return false;
        try {
            latch.await(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
        return ok.get();
    }

    public boolean performInputText(float px, float py, String text, boolean submit) {
        if (text == null || text.isEmpty()) return false;
        if (px >= 0f && py >= 0f) {
            performTapPx(px, py);
        }

        int[] size = getScreenSize();
        int screenH = Math.max(1, size[1]);
        boolean setOk = false;

        for (int attempt = 0; attempt < 6; attempt++) {
            if (attempt > 0 || (px >= 0f && py >= 0f)) {
                try { Thread.sleep(140); } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    return false;
                }
            }

            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root == null) continue;
            AccessibilityNodeInfo target = null;
            try {
                target = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
                if (target == null && px >= 0f && py >= 0f) {
                    target = findEditableAtPoint(root, Math.round(px), Math.round(py), 0);
                }
                if (target == null) {
                    target = findFirstVisibleEditable(root, 0);
                }
                if (target == null) continue;

                try {
                    target.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
                } catch (Exception ignored) {}

                try {
                    CharSequence existing = target.getText();
                    if (existing != null && existing.length() > 0 && !text.equals(existing.toString())) {
                        Bundle clearArgs = new Bundle();
                        clearArgs.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "");
                        target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, clearArgs);
                    }
                } catch (Exception ignored) {}

                try {
                    Bundle args = new Bundle();
                    args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
                    setOk = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
                } catch (Exception ignored) {
                    setOk = false;
                }

                if (!setOk) {
                    if (setClipboardTextBlocking(text)) {
                        setOk = target.performAction(AccessibilityNodeInfo.ACTION_PASTE);
                    }
                }

                if (submit && setOk) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        try {
                            List<AccessibilityNodeInfo.AccessibilityAction> actions = target.getActionList();
                            if (actions != null && actions.contains(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER)) {
                                target.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId());
                            }
                        } catch (Exception ignored) {}
                    }
                }
                break;
            } finally {
                if (target != null && target != root) recycleNodeCompat(target);
                recycleNodeCompat(root);
            }
        }

        if (submit && setOk) {
            try { Thread.sleep(140); } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return setOk;
            }
            AccessibilityNodeInfo rootAfter = getRootInActiveWindow();
            if (rootAfter != null) {
                AccessibilityNodeInfo searchBtn = null;
                try {
                    searchBtn = findTopSearchButton(rootAfter, screenH, 0);
                    if (searchBtn != null) {
                        boolean clicked = false;
                        try {
                            clicked = searchBtn.performAction(AccessibilityNodeInfo.ACTION_CLICK);
                        } catch (Exception ignored) {}
                        if (!clicked) {
                            Rect r = new Rect();
                            searchBtn.getBoundsInScreen(r);
                            if (r.width() > 0 && r.height() > 0) {
                                performTapPx(r.exactCenterX(), r.exactCenterY());
                            }
                        }
                    }
                } finally {
                    if (searchBtn != null && searchBtn != rootAfter) recycleNodeCompat(searchBtn);
                    recycleNodeCompat(rootAfter);
                }
            }
        }

        return setOk;
    }

    private AccessibilityNodeInfo findFirstVisibleEditable(AccessibilityNodeInfo node, int depth) {
        if (node == null || depth > 16) return null;
        if (node.isVisibleToUser() && node.isEditable()) {
            return node;
        }
        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            AccessibilityNodeInfo hit = findFirstVisibleEditable(child, depth + 1);
            if (hit != null) {
                if (hit != child) recycleNodeCompat(child);
                return hit;
            }
            recycleNodeCompat(child);
        }
        return null;
    }

    private static final Pattern SEARCH_BTN_ID_PATTERN = Pattern.compile(
        "search_btn|btn_search|search_action|tv_search",
        Pattern.CASE_INSENSITIVE
    );

    private AccessibilityNodeInfo findTopSearchButton(AccessibilityNodeInfo node, int screenH, int depth) {
        if (node == null || depth > 16) return null;
        if (node.isVisibleToUser() && !node.isEditable()) {
            String lbl = nodeLabel(node).trim();
            String resId = shortResourceId(node);
            boolean labelMatch = "搜索".equals(lbl) || "搜".equals(lbl) || "查找".equals(lbl);
            boolean idMatch = !resId.isEmpty() && SEARCH_BTN_ID_PATTERN.matcher(resId).find();
            if (labelMatch || idMatch) {
                Rect r = new Rect();
                node.getBoundsInScreen(r);
                int yNorm = clampNorm(r.top, screenH);
                if (r.width() > 6 && r.height() > 6 && yNorm < 260) {
                    return node;
                }
            }
        }
        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            AccessibilityNodeInfo hit = findTopSearchButton(child, screenH, depth + 1);
            if (hit != null) {
                if (hit != child) recycleNodeCompat(child);
                return hit;
            }
            recycleNodeCompat(child);
        }
        return null;
    }

    private boolean setClipboardTextBlocking(String text) {
        CountDownLatch latch = new CountDownLatch(1);
        AtomicBoolean ok = new AtomicBoolean(false);
        mainHandler.post(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("cca-input", text));
                    ok.set(true);
                }
            } catch (Exception ignored) {
                ok.set(false);
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(1000, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
        return ok.get();
    }

    private AccessibilityNodeInfo findEditableAtPoint(AccessibilityNodeInfo node, int px, int py, int depth) {
        if (node == null || depth > 16) return null;
        if (node.isVisibleToUser() && node.isEditable()) {
            Rect r = new Rect();
            node.getBoundsInScreen(r);
            if (px >= r.left - 24 && px <= r.right + 24 && py >= r.top - 24 && py <= r.bottom + 24) {
                return node;
            }
        }
        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            AccessibilityNodeInfo hit = findEditableAtPoint(child, px, py, depth + 1);
            if (hit != null) {
                if (hit != child) recycleNodeCompat(child);
                return hit;
            }
            recycleNodeCompat(child);
        }
        return null;
    }

    public boolean performBackAction() {
        return performGlobalAction(GLOBAL_ACTION_BACK);
    }
}
