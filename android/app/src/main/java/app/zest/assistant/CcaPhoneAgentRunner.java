package app.zest.assistant;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import javax.net.ssl.SSLException;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class CcaPhoneAgentRunner {
    private static final String WECHAT_PKG = "com.tencent.mm";
    private static final String MEITUAN_WAIMAI_PKG = "com.sankuai.meituan.takeoutnew";
    private static final String MEITUAN_PKG = "com.sankuai.meituan";
    private static final String ELEME_PKG = "me.ele";
    private static final String TAOBAO_PKG = "com.taobao.taobao";
    private static final String DIDI_PKG = "com.sdu.didi.psnger";
    private static final String AMAP_PKG = "com.autonavi.minimap";
    private static final String T3_PKG = "com.t3go.passenger";
    private static final String CAOCAO_PKG = "cn.caocaokeji.user";
    private static final String CTRIP_PKG = "ctrip.android.view";
    private static final String RAILWAY_PKG = "com.MobileTicket";
    private static final String DIANPING_PKG = "com.dianping.v1";
    private static final String FLIGGY_PKG = "com.taobao.trip";
    private static final String JD_PKG = "com.jingdong.app.mall";
    private static final Map<String, String> BRAND_PACKAGES = new HashMap<>();

    static {
        BRAND_PACKAGES.put("瑞幸", "com.lucky.luckyclient");
        BRAND_PACKAGES.put("luckin", "com.lucky.luckyclient");
        BRAND_PACKAGES.put("美团外卖", "com.sankuai.meituan.takeoutnew");
        BRAND_PACKAGES.put("美团", "com.sankuai.meituan");
        BRAND_PACKAGES.put("meituan", "com.sankuai.meituan");
        BRAND_PACKAGES.put("饿了么", "me.ele");
        BRAND_PACKAGES.put("eleme", "me.ele");
        BRAND_PACKAGES.put("星巴克", "com.starbucks.cn");
        BRAND_PACKAGES.put("starbucks", "com.starbucks.cn");
        BRAND_PACKAGES.put("喜茶", "com.heytea.app");
        BRAND_PACKAGES.put("heytea", "com.heytea.app");
        BRAND_PACKAGES.put("麦当劳", "com.mcdonalds.gma.cn");
        BRAND_PACKAGES.put("mcdonald", "com.mcdonalds.gma.cn");
        BRAND_PACKAGES.put("肯德基", "com.yek.android.kfc.activitys");
        BRAND_PACKAGES.put("kfc", "com.yek.android.kfc.activitys");
        BRAND_PACKAGES.put("蜜雪冰城", "com.mxbc.mxsa");
        BRAND_PACKAGES.put("库迪", "com.cotticoffee.app");
        BRAND_PACKAGES.put("cotti", "com.cotticoffee.app");
        BRAND_PACKAGES.put("奈雪", "com.naixue.app");
        BRAND_PACKAGES.put("茶百道", "com.chabaidao.app");
        BRAND_PACKAGES.put("古茗", "com.guming.app");
        BRAND_PACKAGES.put("霸王茶姬", "com.chagee.app");
        BRAND_PACKAGES.put("chagee", "com.chagee.app");
        BRAND_PACKAGES.put("淘宝", "com.taobao.taobao");
        BRAND_PACKAGES.put("淘宝闪购", "com.taobao.taobao");
        BRAND_PACKAGES.put("京东", "com.jingdong.app.mall");
        BRAND_PACKAGES.put("京东秒送", "com.jingdong.app.mall");
        BRAND_PACKAGES.put("拼多多", "com.xunmeng.pinduoduo");
        BRAND_PACKAGES.put("沪上阿姨", "com.hsay.app");
        BRAND_PACKAGES.put("一点点", "com.alittle.tea");
        BRAND_PACKAGES.put("必胜客", "com.yumc.pizzahut");
        BRAND_PACKAGES.put("汉堡王", "com.bk.china");
        BRAND_PACKAGES.put("塔斯汀", "com.tastien.app");
        BRAND_PACKAGES.put("滴滴", DIDI_PKG);
        BRAND_PACKAGES.put("didi", DIDI_PKG);
        BRAND_PACKAGES.put("高德", AMAP_PKG);
        BRAND_PACKAGES.put("amap", AMAP_PKG);
        BRAND_PACKAGES.put("t3", T3_PKG);
        BRAND_PACKAGES.put("曹操", CAOCAO_PKG);
        BRAND_PACKAGES.put("携程", CTRIP_PKG);
        BRAND_PACKAGES.put("12306", RAILWAY_PKG);
        BRAND_PACKAGES.put("大众点评", DIANPING_PKG);
        BRAND_PACKAGES.put("飞猪", FLIGGY_PKG);
    }

    private final CcaAccessibilityService service;
    private final CcaAgentOverlay overlay;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean active = new AtomicBoolean(false);
    private final AtomicBoolean cancelled = new AtomicBoolean(false);

    private volatile JSONObject lastState = new JSONObject();

    public CcaPhoneAgentRunner(CcaAccessibilityService service, CcaAgentOverlay overlay) {
        this.service = service;
        this.overlay = overlay;
    }

    public JSONObject getStateJson() {
        try {
            JSONObject copy = new JSONObject(lastState.toString());
            copy.put("active", active.get());
            return copy;
        } catch (Exception e) {
            JSONObject fallback = new JSONObject();
            try { fallback.put("active", active.get()); } catch (Exception ignored) {}
            return fallback;
        }
    }

    public boolean isRunning() {
        return active.get();
    }

    public synchronized JSONObject start(JSONObject params) {
        JSONObject res = new JSONObject();
        try {
            JSONObject normalModel = params.optJSONObject("normalModel");
            JSONObject advancedModel = params.optJSONObject("advancedModel");
            if (DirectPhoneAgentEngine.resolveNormalTarget(normalModel) == null
                && DirectPhoneAgentEngine.resolveAdvancedTarget(advancedModel) == null) {
                res.put("ok", false);
                res.put("message", "尚未配置视觉模型 API Key，请先在「我 → 模型与 Key」中填写");
                return res;
            }

            if (active.get()) {
                stop("开始新的代操作任务");
            }

            String sessionId = params.optString("sessionId", "").trim();
            if (sessionId.isEmpty()) sessionId = "pa-" + System.currentTimeMillis();

            cancelled.set(false);
            active.set(true);

            final String finalSessionId = sessionId;
            final JSONObject safeParams = new JSONObject(params.toString());

            executor.execute(() -> runLoop(finalSessionId, safeParams));

            res.put("ok", true);
            res.put("sessionId", sessionId);
        } catch (Exception e) {
            active.set(false);
            try {
                res.put("ok", false);
                res.put("message", e.getMessage() != null ? e.getMessage() : "启动代操作失败");
            } catch (Exception ignored) {}
        }
        return res;
    }

    public void stop(String reason) {
        cancelled.set(true);
        if (active.getAndSet(false)) {
            overlay.dismiss();
            String msg = reason != null && !reason.isEmpty() ? reason : "已停止接管";
            String sessionId = lastState.optString("sessionId", "");
            String brand = lastState.optString("brand", "");
            emitState(sessionId, "stopped", msg, msg, brand, lastState.optInt("step", 0), lastState.optInt("maxSteps", 18), false, true);
        }
    }

    private String resolveBrandPackage(String brand, String explicitPkg) {
        if (explicitPkg != null && !explicitPkg.trim().isEmpty()) {
            return explicitPkg.trim();
        }
        if (brand == null) return "";
        String lower = brand.toLowerCase();
        for (Map.Entry<String, String> entry : BRAND_PACKAGES.entrySet()) {
            if (lower.contains(entry.getKey().toLowerCase())) {
                return entry.getValue();
            }
        }
        return "";
    }

    private boolean launchPackage(String pkg) {
        if (pkg == null || pkg.isEmpty()) return false;
        try {
            PackageManager pm = service.getPackageManager();
            Intent intent = pm.getLaunchIntentForPackage(pkg);
            if (intent == null) return false;
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            service.startActivity(intent);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean launchDeepLink(String url) {
        if (url == null || url.trim().isEmpty()) return false;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            service.startActivity(intent);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean isPackageInstalled(String pkg) {
        if (pkg == null || pkg.isEmpty()) return false;
        try {
            return service.getPackageManager().getLaunchIntentForPackage(pkg) != null;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean launchDeepLinkInPackage(String url, String pkg) {
        if (url == null || url.trim().isEmpty()) return false;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (pkg != null && !pkg.isEmpty()) {
                intent.setPackage(pkg);
            }
            if (service.getPackageManager().resolveActivity(intent, 0) == null) {
                return false;
            }
            service.startActivity(intent);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private String launchDeliveryApp(String keyword) {
        String enc = keyword != null ? Uri.encode(keyword.trim()) : "";
        boolean hasKw = !enc.isEmpty();

        if (isPackageInstalled(MEITUAN_WAIMAI_PKG)) {
            if ((hasKw && launchDeepLinkInPackage("meituanwaimai://waimai.meituan.com/search?query=" + enc, MEITUAN_WAIMAI_PKG))
                || launchPackage(MEITUAN_WAIMAI_PKG)) {
                return MEITUAN_WAIMAI_PKG;
            }
        }
        if (isPackageInstalled(MEITUAN_PKG)) {
            if ((hasKw && launchDeepLinkInPackage("imeituan://www.meituan.com/search?q=" + enc, MEITUAN_PKG))
                || launchPackage(MEITUAN_PKG)) {
                return MEITUAN_PKG;
            }
        }
        if (isPackageInstalled(ELEME_PKG)) {
            if ((hasKw && launchDeepLinkInPackage("eleme://search?keyword=" + enc, ELEME_PKG))
                || launchPackage(ELEME_PKG)) {
                return ELEME_PKG;
            }
        }
        return "";
    }

    private void runLoop(String sessionId, JSONObject params) {
        String taskType = params.optString("taskType", "food_order").trim().toLowerCase();
        String brand = params.optString("brand", "").trim();
        String store = params.optString("store", "").trim();
        String item = params.optString("item", "").trim();
        String specs = params.optString("specs", "").trim();
        String goal = params.optString("goal", "").trim();
        String origin = params.optString("origin", "").trim();
        String destination = params.optString("destination", "").trim();
        String rideType = params.optString("rideType", "").trim();
        double dlat = params.optDouble("dlat", Double.NaN);
        double dlon = params.optDouble("dlon", Double.NaN);
        String channel = params.optString("channel", "auto").trim();
        String platform = params.optString("platform", "").trim().toLowerCase();
        String miniProgramName = params.optString("miniProgramName", brand).trim();
        String explicitPkg = params.optString("appPackage", "").trim();
        String deepLinkUrl = params.optString("deepLinkUrl", "").trim();
        JSONObject normalModel = params.optJSONObject("normalModel");
        JSONObject advancedModel = params.optJSONObject("advancedModel");
        boolean shouldDrawSom = DirectPhoneAgentEngine.shouldAnnotateSom(advancedModel, normalModel);
        int maxSteps = Math.max(5, Math.min(30, params.optInt("maxSteps", 24)));

        String effectiveChannel = channel;
        String targetPkg = resolveBrandPackage(brand, explicitPkg);
        String launchedPkg = "";

        String openLabel = !brand.isEmpty() ? brand : ("ride_hail".equals(taskType) ? "打车应用" : "目标应用");
        overlay.showRunning("正在打开" + openLabel + "…", () -> stop("已手动接管"), false);
        emitState(sessionId, "starting", "正在打开" + openLabel + "…", "", brand, 0, maxSteps, false, true);

        boolean launched = false;
        String searchKeyword = !brand.isEmpty() ? brand : item;
        String encKw = Uri.encode(searchKeyword.trim());
        boolean hasKw = !encKw.isEmpty();

        if ("didi".equals(platform)) {
            launched = launchPackage(DIDI_PKG) || launchDeepLinkInPackage("diditaxi://", DIDI_PKG);
            if (launched) launchedPkg = DIDI_PKG;
            effectiveChannel = "ride_hail";
        } else if ("amap_taxi".equals(platform) || "amap".equals(platform)) {
            if (!destination.isEmpty()) {
                String dname = Uri.encode(destination);
                String taxiUrl = !Double.isNaN(dlat) && !Double.isNaN(dlon)
                    ? "androidamap://openFeature?featureName=Taxi&sourceApplication=CCA&dlat=" + dlat + "&dlon=" + dlon + "&dname=" + dname + "&dev=0"
                    : "androidamap://openFeature?featureName=Taxi&sourceApplication=CCA&dname=" + dname;
                launched = launchDeepLinkInPackage(taxiUrl, AMAP_PKG);
            }
            if (!launched) launched = launchPackage(AMAP_PKG);
            if (launched) launchedPkg = AMAP_PKG;
            effectiveChannel = "ride_hail";
        } else if ("meituan_taxi".equals(platform)) {
            launched = launchPackage(MEITUAN_PKG) || launchPackage(MEITUAN_WAIMAI_PKG);
            if (launched) launchedPkg = MEITUAN_PKG;
            effectiveChannel = "ride_hail";
        } else if ("t3".equals(platform)) {
            launched = launchPackage(T3_PKG);
            if (launched) launchedPkg = T3_PKG;
            effectiveChannel = "ride_hail";
        } else if ("caocao".equals(platform)) {
            launched = launchPackage(CAOCAO_PKG);
            if (launched) launchedPkg = CAOCAO_PKG;
            effectiveChannel = "ride_hail";
        } else if ("wechat_didi".equals(platform)) {
            launched = launchPackage(WECHAT_PKG);
            if (launched) launchedPkg = WECHAT_PKG;
            effectiveChannel = "wechat_miniprogram";
            if (miniProgramName.isEmpty()) miniProgramName = "滴滴出行";
        } else if ("jd".equals(platform)) {
            launched = launchPackage(JD_PKG);
            if (launched) launchedPkg = JD_PKG;
            effectiveChannel = "general";
        } else if ("taobao".equals(platform)) {
            launched = launchPackage(TAOBAO_PKG);
            if (launched) launchedPkg = TAOBAO_PKG;
            effectiveChannel = "general";
        } else if ("ctrip".equals(platform)) {
            launched = launchPackage(CTRIP_PKG);
            if (launched) launchedPkg = CTRIP_PKG;
            effectiveChannel = "general";
        } else if ("12306".equals(platform)) {
            launched = launchPackage(RAILWAY_PKG);
            if (launched) launchedPkg = RAILWAY_PKG;
            effectiveChannel = "general";
        } else if ("dianping".equals(platform)) {
            launched = launchPackage(DIANPING_PKG);
            if (launched) launchedPkg = DIANPING_PKG;
            effectiveChannel = "general";
        } else if ("fliggy".equals(platform)) {
            launched = launchPackage(FLIGGY_PKG);
            if (launched) launchedPkg = FLIGGY_PKG;
            effectiveChannel = "general";
        } else if ("meituan".equals(platform)) {
            if (isPackageInstalled(MEITUAN_PKG)
                && ((hasKw && launchDeepLinkInPackage("imeituan://www.meituan.com/search?q=" + encKw, MEITUAN_PKG))
                    || launchPackage(MEITUAN_PKG))) {
                launched = true;
                launchedPkg = MEITUAN_PKG;
            } else if (isPackageInstalled(MEITUAN_WAIMAI_PKG)
                && ((hasKw && launchDeepLinkInPackage("meituanwaimai://waimai.meituan.com/search?query=" + encKw, MEITUAN_WAIMAI_PKG))
                    || launchPackage(MEITUAN_WAIMAI_PKG))) {
                launched = true;
                launchedPkg = MEITUAN_WAIMAI_PKG;
            }
            effectiveChannel = "delivery";
        } else if ("meituan_waimai".equals(platform)) {
            if (isPackageInstalled(MEITUAN_WAIMAI_PKG)
                && ((hasKw && launchDeepLinkInPackage("meituanwaimai://waimai.meituan.com/search?query=" + encKw, MEITUAN_WAIMAI_PKG))
                    || launchPackage(MEITUAN_WAIMAI_PKG))) {
                launched = true;
                launchedPkg = MEITUAN_WAIMAI_PKG;
            } else if (isPackageInstalled(MEITUAN_PKG)
                && ((hasKw && launchDeepLinkInPackage("imeituan://www.meituan.com/search?q=" + encKw, MEITUAN_PKG))
                    || launchPackage(MEITUAN_PKG))) {
                launched = true;
                launchedPkg = MEITUAN_PKG;
            }
            effectiveChannel = "delivery";
        } else if ("taobao_flash".equals(platform)) {
            launched = launchPackage(TAOBAO_PKG);
            if (launched) launchedPkg = TAOBAO_PKG;
            effectiveChannel = "taobao_flash";
        } else if ("eleme".equals(platform)) {
            if (isPackageInstalled(ELEME_PKG)
                && ((hasKw && launchDeepLinkInPackage("eleme://search?keyword=" + encKw, ELEME_PKG))
                    || launchPackage(ELEME_PKG))) {
                launched = true;
                launchedPkg = ELEME_PKG;
            }
            effectiveChannel = "delivery";
        } else if ("brand_app".equals(platform)) {
            if (!targetPkg.isEmpty()) {
                launched = launchPackage(targetPkg);
                if (launched) {
                    launchedPkg = targetPkg;
                    effectiveChannel = "app";
                }
            }
            if (!launched && !deepLinkUrl.isEmpty() && !deepLinkUrl.toLowerCase().startsWith("weixin://")) {
                launched = launchDeepLink(deepLinkUrl);
                if (launched && !targetPkg.isEmpty()) launchedPkg = targetPkg;
                if (launched) effectiveChannel = "app";
            }
            if (!launched) {
                active.set(false);
                String msg = "未安装该品牌 App，可在卡片切换美团/淘宝闪购/微信";
                overlay.showHandoff(msg, false);
                emitState(sessionId, "error", msg, "brand_app_not_installed", brand, 0, maxSteps, false, true);
                return;
            }
        } else if ("wechat_miniprogram".equals(platform) || "wechat_miniprogram".equalsIgnoreCase(channel)) {
            launched = launchPackage(WECHAT_PKG);
            if (launched) launchedPkg = WECHAT_PKG;
            effectiveChannel = "wechat_miniprogram";
        } else if ("delivery".equalsIgnoreCase(channel)) {
            String delPkg = launchDeliveryApp(searchKeyword);
            if (!delPkg.isEmpty()) {
                launched = true;
                launchedPkg = delPkg;
                effectiveChannel = "delivery";
            } else {
                launched = launchPackage(WECHAT_PKG);
                if (launched) launchedPkg = WECHAT_PKG;
                effectiveChannel = "wechat_miniprogram";
            }
        } else {
            if (!targetPkg.isEmpty()) {
                launched = launchPackage(targetPkg);
                if (launched) {
                    launchedPkg = targetPkg;
                    effectiveChannel = "app";
                }
            }
            if (!launched && !deepLinkUrl.isEmpty() && !deepLinkUrl.toLowerCase().startsWith("weixin://")) {
                launched = launchDeepLink(deepLinkUrl);
                if (launched && !targetPkg.isEmpty()) launchedPkg = targetPkg;
            }
            if (!launched) {
                String delPkg = launchDeliveryApp(searchKeyword);
                if (!delPkg.isEmpty()) {
                    launched = true;
                    launchedPkg = delPkg;
                    effectiveChannel = "delivery";
                }
            }
            if (!launched) {
                launched = launchPackage(WECHAT_PKG);
                if (launched) launchedPkg = WECHAT_PKG;
                effectiveChannel = "wechat_miniprogram";
            }
        }

        if (!launched) {
            active.set(false);
            String msg = "未找到对应的品牌 App 或微信，请先安装";
            overlay.showHandoff(msg, false);
            emitState(sessionId, "error", msg, msg, brand, 0, maxSteps, false, true);
            return;
        }

        Set<String> allowedPackages = new HashSet<>(Arrays.asList(
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.miui.securitycenter",
            "com.lbe.security.miui",
            "com.coloros.safecenter",
            "com.oplus.safecenter",
            "com.huawei.systemmanager",
            "com.vivo.permissionmanager",
            "android",
            service.getPackageName()
        ));
        if (!launchedPkg.isEmpty()) allowedPackages.add(launchedPkg);
        if (!targetPkg.isEmpty()) allowedPackages.add(targetPkg);
        if (MEITUAN_PKG.equals(launchedPkg) || MEITUAN_WAIMAI_PKG.equals(launchedPkg)
            || MEITUAN_PKG.equals(targetPkg) || MEITUAN_WAIMAI_PKG.equals(targetPkg)) {
            allowedPackages.add(MEITUAN_PKG);
            allowedPackages.add(MEITUAN_WAIMAI_PKG);
        }
        if (TAOBAO_PKG.equals(launchedPkg) || "taobao_flash".equals(effectiveChannel)) {
            allowedPackages.add(TAOBAO_PKG);
            allowedPackages.add(ELEME_PKG);
        }
        if ("wechat_miniprogram".equalsIgnoreCase(effectiveChannel)) {
            allowedPackages.add(WECHAT_PKG);
        }

        if (!sleepQuiet(1000)) return;
        // Once launched app has settled, remove our own package from allowedPackages so switching back to CCA yields control
        allowedPackages.remove(service.getPackageName());

        if (!waitWhileSystemDialogVisible()) return;

        JSONArray history = new JSONArray();
        int[] screenSize = service.getScreenSize();
        int screenW = screenSize[0];
        int screenH = screenSize[1];
        int lastTapNx = -1000;
        int lastTapNy = -1000;
        String prevUiFingerprint = "";
        String prevScreenshotB64 = "";
        int unchangedStreak = 0;

        for (int step = 1; step <= maxSteps; step++) {
            if (cancelled.get() || !active.get()) return;
            if (!waitWhileSystemDialogVisible()) return;

            String curPkg = service.getActiveAppPackage();
            if (step >= 2 && curPkg != null && !curPkg.isEmpty()
                && !service.isImeOrTransientPackage(curPkg)
                && !allowedPackages.contains(curPkg)) {
                if (!sleepQuiet(200)) return;
                curPkg = service.getActiveAppPackage();
                if (curPkg != null && !curPkg.isEmpty()
                    && !service.isImeOrTransientPackage(curPkg)
                    && !allowedPackages.contains(curPkg)) {
                    active.set(false);
                    String msg = "检测到你切走了页面，已交还控制权";
                    overlay.dismiss();
                    emitState(sessionId, "stopped", msg, "foreground_changed:" + curPkg, brand, step, maxSteps, false, true);
                    return;
                }
            }

            // Native Stage-1 payment guardrail
            String screenBlock = service.detectPaymentScreen(brand);
            if (screenBlock != null) {
                finishHandoff(sessionId, "handoff_payment", "已到付款页，请核对后亲自付款", screenBlock, brand, step, maxSteps, true, true);
                return;
            }

            // Observe UI change since previous step so the model can avoid dead loops
            String stepFp = service.getUiFingerprint();
            boolean lastScreenChanged = true;
            if (step > 1 && !prevUiFingerprint.isEmpty() && !stepFp.isEmpty()) {
                lastScreenChanged = !stepFp.equals(prevUiFingerprint);
                if (lastScreenChanged) {
                    unchangedStreak = 0;
                } else {
                    unchangedStreak++;
                }
                markLastHistoryChanged(history, lastScreenChanged);
            }
            prevUiFingerprint = stepFp;

            // Hide floating pill & shield cleanly so screenshots never capture our overlay
            overlay.setVisibleBlocking(false);
            if (!sleepQuiet(55)) {
                overlay.setVisibleBlocking(true);
                return;
            }
            JSONArray uiNodes = service.dumpUiNodes(screenW, screenH, 85);
            int rawNodeCount = uiNodes.length();
            // Pure pixel mode when accessibility tree is broken/sparse (WebView / Flutter / mini-programs)
            boolean pixelOnlyMode = rawNodeCount < 4;
            // Fuse on-device Chinese OCR on sparse/canvas/WeChat mini-program screens
            boolean needOcrFusion = rawNodeCount < 12 || "com.tencent.mm".equals(curPkg);
            String screenshotB64;
            boolean somAnnotated;
            if (needOcrFusion) {
                String rawB64 = service.captureScreenshotBase64(720, 80, null);
                if (rawB64 != null && !rawB64.isEmpty()) {
                    ZestOcrHelper.OcrResult ocr = ZestOcrHelper.recognizeBase64(rawB64);
                    if (ocr.ok && ocr.blocks.length() > 0) {
                        ZestOcrHelper.mergeOcrIntoUiNodes(uiNodes, ocr.blocks, 95);
                    }
                }
                // In pure pixel mode, skip noisy SoM boxes so V4.1 Flash sees clean raw pixels
                somAnnotated = !pixelOnlyMode && shouldDrawSom && uiNodes.length() > 0;
                screenshotB64 = somAnnotated ? service.captureScreenshotBase64(720, 78, uiNodes) : rawB64;
            } else {
                somAnnotated = !pixelOnlyMode && shouldDrawSom && uiNodes.length() > 0;
                screenshotB64 = service.captureScreenshotBase64(720, 78, somAnnotated ? uiNodes : null);
            }
            overlay.setVisibleBlocking(true);

            if (cancelled.get() || !active.get()) return;

            JSONObject reqBody = new JSONObject();
            try {
                reqBody.put("sessionId", sessionId);
                reqBody.put("taskType", taskType);
                reqBody.put("brand", brand);
                reqBody.put("store", store);
                reqBody.put("item", item);
                reqBody.put("specs", specs);
                reqBody.put("goal", goal);
                reqBody.put("origin", origin);
                reqBody.put("destination", destination);
                reqBody.put("rideType", rideType);
                reqBody.put("channel", effectiveChannel);
                reqBody.put("platform", platform);
                reqBody.put("miniProgramName", miniProgramName);
                reqBody.put("packageName", curPkg != null ? curPkg : "");
                reqBody.put("activityName", service.getCurrentClassName());
                reqBody.put("step", step);
                reqBody.put("maxSteps", maxSteps);
                reqBody.put("history", history);
                reqBody.put("uiNodes", uiNodes);
                reqBody.put("somAnnotated", somAnnotated);
                reqBody.put("pixelOnlyMode", pixelOnlyMode);
                reqBody.put("lastScreenChanged", lastScreenChanged);
                reqBody.put("unchangedStreak", unchangedStreak);
                if (advancedModel != null && advancedModel.length() > 0) {
                    reqBody.put("advancedModel", advancedModel);
                }
                if (screenshotB64 != null && !screenshotB64.isEmpty()) {
                    reqBody.put("screenshotBase64", screenshotB64);
                }
                if (!prevScreenshotB64.isEmpty() && (!lastScreenChanged || unchangedStreak > 0)) {
                    reqBody.put("prevScreenshotBase64", prevScreenshotB64);
                }
            } catch (Exception ignored) {}
            if (screenshotB64 != null && !screenshotB64.isEmpty()) {
                prevScreenshotB64 = screenshotB64;
            }

            JSONObject stepResp;
            try {
                stepResp = DirectPhoneAgentEngine.decideNextStep(reqBody, normalModel, advancedModel);
            } catch (Exception e) {
                if (cancelled.get()) return;
                active.set(false);
                String errMsg = formatStepErrorMessage(e);
                String detail = e.getMessage() != null && !e.getMessage().isEmpty()
                    ? e.getClass().getSimpleName() + ": " + e.getMessage()
                    : e.getClass().getSimpleName();
                overlay.showHandoff(errMsg, false);
                emitState(sessionId, "error", errMsg, detail, brand, step, maxSteps, false, false);
                return;
            }

            if (cancelled.get() || !active.get()) return;

            JSONObject decision = stepResp.optJSONObject("decision");
            if (decision == null) {
                if (!sleepQuiet(1200)) return;
                continue;
            }

            boolean guardrail = stepResp.optBoolean("guardrailTriggered", false);
            String action = decision.optString("action", "wait");
            String statusText = decision.optString("statusText", "正在操作…");
            String reason = decision.optString("reason", "");

            overlay.updateStatus(statusText);
            emitState(sessionId, "running", statusText, reason, brand, step, maxSteps, guardrail, false);

            if ("handoff_payment".equals(action)) {
                finishHandoff(sessionId, "handoff_payment", statusText.isEmpty() ? "已到结算页，请亲自付款" : statusText, reason, brand, step, maxSteps, guardrail, true);
                return;
            }
            if ("handoff_confirm".equals(action)) {
                String fallbackMsg = "ride_hail".equals(taskType)
                    ? "已到叫车页，请亲自确认呼叫"
                    : "已到关键确认页，请核对后亲自操作";
                finishHandoff(sessionId, "handoff_confirm", statusText.isEmpty() ? fallbackMsg : statusText, reason, brand, step, maxSteps, guardrail, true);
                return;
            }
            if ("done".equals(action)) {
                finishHandoff(sessionId, "done", statusText.isEmpty() ? "已完成操作" : statusText, reason, brand, step, maxSteps, false, true);
                return;
            }
            if ("need_user".equals(action)) {
                finishHandoff(sessionId, "need_user", statusText.isEmpty() ? "需要你协助确认" : statusText, reason, brand, step, maxSteps, false, false);
                return;
            }

            if ("batch".equals(action)) {
                JSONArray batchActions = decision.optJSONArray("actions");
                if (batchActions != null && batchActions.length() > 0) {
                    boolean anyNearTop = false;
                    for (int i = 0; i < batchActions.length(); i++) {
                        JSONObject sub = batchActions.optJSONObject(i);
                        if (sub == null) continue;
                        String sa = sub.optString("action", "");
                        if ("input".equals(sa) || sub.optInt("y", 500) < 280) {
                            anyNearTop = true;
                            break;
                        }
                    }
                    String beforeFp = service.getUiFingerprint();
                    overlay.setPassthroughBlocking(true, anyNearTop);
                    try {
                        int count = Math.min(3, batchActions.length());
                        for (int i = 0; i < count; i++) {
                            if (cancelled.get() || !active.get()) return;
                            JSONObject sub = batchActions.optJSONObject(i);
                            if (sub == null) continue;
                            String sa = sub.optString("action", "");
                            if ("tap".equals(sa)) {
                                int nx = sub.optInt("x", 500);
                                int ny = sub.optInt("y", 500);
                                int px = Math.round((nx / 1000f) * screenW);
                                int py = Math.round((ny / 1000f) * screenH);
                                String conflict = service.findSensitiveConflictAtPoint(px, py, taskType);
                                if (conflict != null) {
                                    String hState = "ride_hail".equals(taskType) || "general".equals(taskType)
                                        ? "handoff_confirm" : "handoff_payment";
                                    String hMsg = "ride_hail".equals(taskType)
                                        ? "已拦截呼叫按钮，请核对后亲自叫车"
                                        : "已拦截敏感点击，请核对后亲自确认";
                                    finishHandoff(sessionId, hState, hMsg, "native_batch_guardrail:" + conflict, brand, step, maxSteps, true, true);
                                    return;
                                }
                                boolean preferNode = sub.optBoolean("preferNodeClick", false);
                                boolean ok = preferNode
                                    ? service.performAccessibilityClickAt(px, py)
                                    : service.performTapPx(px, py);
                                if (!ok) {
                                    if (preferNode) service.performTapPx(px, py);
                                    else service.performAccessibilityClickAt(px, py);
                                }
                                appendHistory(history, "tap", nx, ny, sub.optInt("nodeId", -1), sub.optString("targetText", ""), statusText);
                            } else if ("long_press".equals(sa)) {
                                int nx = sub.optInt("x", 500);
                                int ny = sub.optInt("y", 500);
                                int px = Math.round((nx / 1000f) * screenW);
                                int py = Math.round((ny / 1000f) * screenH);
                                String conflict = service.findSensitiveConflictAtPoint(px, py, taskType);
                                if (conflict != null) {
                                    finishHandoff(sessionId, "handoff_confirm", "已拦截敏感长按，请亲自确认", "native_batch_guardrail:" + conflict, brand, step, maxSteps, true, true);
                                    return;
                                }
                                service.performLongPressPx(px, py, sub.optLong("durationMs", 750));
                                appendHistory(history, "long_press", nx, ny, -1, sub.optString("targetText", ""), statusText);
                            } else if ("clipboard_paste".equals(sa)) {
                                float px = sub.has("x") ? (sub.optInt("x", 500) / 1000f) * screenW : -1f;
                                float py = sub.has("y") ? (sub.optInt("y", 120) / 1000f) * screenH : -1f;
                                service.performClipboardPaste(px, py, sub.optString("text", ""));
                                appendHistory(history, "clipboard_paste", sub.optInt("x", -1), sub.optInt("y", -1), -1, sub.optString("text", ""), statusText);
                            } else if ("press_enter".equals(sa)) {
                                service.performPressEnter();
                                appendHistory(history, "press_enter", -1, -1, -1, "", statusText);
                            } else if ("input".equals(sa)) {
                                String text = sub.optString("text", "");
                                boolean submit = sub.optBoolean("submit", false);
                                float px = sub.has("x") ? (sub.optInt("x", 500) / 1000f) * screenW : -1f;
                                float py = sub.has("y") ? (sub.optInt("y", 120) / 1000f) * screenH : -1f;
                                service.performInputText(px, py, text, submit);
                                appendHistory(history, "input", sub.optInt("x", -1), sub.optInt("y", -1), sub.optInt("nodeId", -1), text, statusText);
                            } else if ("swipe".equals(sa)) {
                                int nx1 = sub.optInt("x", 500);
                                int ny1 = sub.optInt("y", 720);
                                int nx2 = sub.optInt("x2", 500);
                                int ny2 = sub.optInt("y2", 260);
                                service.performSwipePx((nx1 / 1000f) * screenW, (ny1 / 1000f) * screenH, (nx2 / 1000f) * screenW, (ny2 / 1000f) * screenH, sub.optLong("durationMs", 320));
                                appendHistory(history, "swipe", nx1, ny1, -1, "", statusText);
                            } else if ("back".equals(sa)) {
                                service.performBackAction();
                                appendHistory(history, "back", -1, -1, -1, "", statusText);
                            } else if ("wait".equals(sa)) {
                                if (!sleepQuiet(Math.max(120L, Math.min(800L, sub.optLong("waitMs", 250L))))) return;
                            }
                            if (i < count - 1 && !sleepQuiet(180)) return;
                        }
                    } finally {
                        overlay.setPassthroughBlocking(false, anyNearTop);
                    }
                    lastTapNx = -1000;
                    lastTapNy = -1000;
                    if (!waitForUiSettle(beforeFp, 320, 1100)) return;
                    continue;
                }
            }

            if ("tap".equals(action)) {
                int nx = decision.optInt("x", 500);
                int ny = decision.optInt("y", 500);
                int nodeId = decision.optInt("nodeId", -1);
                boolean preferNode = decision.optBoolean("preferNodeClick", false);
                int px = Math.round((nx / 1000f) * screenW);
                int py = Math.round((ny / 1000f) * screenH);

                // Native Stage-2 task-aware guardrail right before gesture injection
                String conflict = service.findSensitiveConflictAtPoint(px, py, taskType);
                if (conflict != null) {
                    String hState = "ride_hail".equals(taskType) ? "handoff_confirm" : "handoff_payment";
                    String hMsg = "ride_hail".equals(taskType)
                        ? "已拦截叫车确认，请核对后亲自呼叫"
                        : "已拦截支付/确认点击，请核对后亲自操作";
                    finishHandoff(
                        sessionId,
                        hState,
                        hMsg,
                        "native_tap_guardrail:" + conflict,
                        brand,
                        step,
                        maxSteps,
                        true,
                        true
                    );
                    return;
                }

                String beforeFp = service.getUiFingerprint();
                boolean nearTop = py < screenH * 0.28f;
                boolean sameSpotRetry = Math.abs(nx - lastTapNx) <= 65 && Math.abs(ny - lastTapNy) <= 65;
                overlay.setPassthroughBlocking(true, nearTop);
                try {
                    if (sameSpotRetry || preferNode) {
                        boolean ok = service.performAccessibilityClickAt(px, py);
                        if (!ok) service.performTapPx(px, py);
                    } else {
                        boolean ok = service.performTapPx(px, py);
                        if (!ok) service.performAccessibilityClickAt(px, py);
                    }
                } finally {
                    overlay.setPassthroughBlocking(false, nearTop);
                }
                lastTapNx = nx;
                lastTapNy = ny;
                appendHistory(history, action, nx, ny, nodeId, decision.optString("targetText", ""), statusText);
                if (!waitForUiSettle(beforeFp, 320, 1100)) return;
            } else if ("long_press".equals(action)) {
                int nx = decision.optInt("x", 500);
                int ny = decision.optInt("y", 500);
                int px = Math.round((nx / 1000f) * screenW);
                int py = Math.round((ny / 1000f) * screenH);
                String conflict = service.findSensitiveConflictAtPoint(px, py, taskType);
                if (conflict != null) {
                    finishHandoff(sessionId, "handoff_confirm", "已拦截敏感长按，请亲自确认", "native_longpress_guardrail:" + conflict, brand, step, maxSteps, true, true);
                    return;
                }
                String beforeFp = service.getUiFingerprint();
                boolean nearTop = py < screenH * 0.28f;
                overlay.setPassthroughBlocking(true, nearTop);
                try {
                    service.performLongPressPx(px, py, decision.optLong("durationMs", 750));
                } finally {
                    overlay.setPassthroughBlocking(false, nearTop);
                }
                lastTapNx = -1000;
                lastTapNy = -1000;
                appendHistory(history, action, nx, ny, -1, decision.optString("targetText", ""), statusText);
                if (!waitForUiSettle(beforeFp, 340, 1000)) return;
            } else if ("scroll_until_text".equals(action)) {
                String targetText = decision.optString("text", "");
                String dir = decision.optString("direction", "down");
                int maxSwipes = decision.optInt("maxSwipes", 4);
                String beforeFp = service.getUiFingerprint();
                overlay.setPassthroughBlocking(true, false);
                JSONObject sr;
                try {
                    sr = service.performScrollUntilText(targetText, dir, maxSwipes, screenW, screenH);
                } finally {
                    overlay.setPassthroughBlocking(false, false);
                }
                lastTapNx = -1000;
                lastTapNy = -1000;
                boolean found = sr != null && sr.optBoolean("found", false);
                appendHistory(history, action, found ? sr.optInt("x", -1) : -1, found ? sr.optInt("y", -1) : -1, -1,
                    targetText + (found ? " [已找到]" : " [未找到]"), statusText);
                if (!waitForUiSettle(beforeFp, 260, 800)) return;
            } else if ("clipboard_paste".equals(action)) {
                String text = decision.optString("text", "");
                float px = decision.has("x") ? (decision.optInt("x", 500) / 1000f) * screenW : -1f;
                float py = decision.has("y") ? (decision.optInt("y", 120) / 1000f) * screenH : -1f;
                String beforeFp = service.getUiFingerprint();
                overlay.setPassthroughBlocking(true, true);
                try {
                    service.performClipboardPaste(px, py, text);
                } finally {
                    overlay.setPassthroughBlocking(false, true);
                }
                lastTapNx = -1000;
                lastTapNy = -1000;
                appendHistory(history, action, decision.optInt("x", -1), decision.optInt("y", -1), -1, text, statusText);
                if (!waitForUiSettle(beforeFp, 280, 900)) return;
            } else if ("press_enter".equals(action)) {
                String beforeFp = service.getUiFingerprint();
                service.performPressEnter();
                appendHistory(history, action, -1, -1, -1, "", statusText);
                if (!waitForUiSettle(beforeFp, 420, 1300)) return;
            } else if ("open_app".equals(action)) {
                String app = decision.optString("app", "");
                String openedPkg = service.performOpenApp(app);
                if (openedPkg != null && !openedPkg.isEmpty()) {
                    allowedPackages.add(openedPkg);
                }
                lastTapNx = -1000;
                lastTapNy = -1000;
                appendHistory(history, action, -1, -1, -1, app + (openedPkg != null && !openedPkg.isEmpty() ? " -> " + openedPkg : " [未找到]"), statusText);
                if (!sleepQuiet(1200)) return;
            } else if ("swipe".equals(action)) {
                int nx1 = decision.optInt("x", 500);
                int ny1 = decision.optInt("y", 720);
                int nx2 = decision.optInt("x2", 500);
                int ny2 = decision.optInt("y2", 260);
                long dur = decision.optLong("durationMs", 340);
                String beforeFp = service.getUiFingerprint();
                boolean nearTop = ny1 < 280 || ny2 < 280;
                overlay.setPassthroughBlocking(true, nearTop);
                try {
                    service.performSwipePx(
                        (nx1 / 1000f) * screenW,
                        (ny1 / 1000f) * screenH,
                        (nx2 / 1000f) * screenW,
                        (ny2 / 1000f) * screenH,
                        dur
                    );
                } finally {
                    overlay.setPassthroughBlocking(false, nearTop);
                }
                lastTapNx = -1000;
                lastTapNy = -1000;
                appendHistory(history, action, nx1, ny1, -1, "", statusText);
                if (!waitForUiSettle(beforeFp, 300, 850)) return;
            } else if ("input".equals(action)) {
                String text = decision.optString("text", "");
                boolean submit = decision.optBoolean("submit", false);
                float px = decision.has("x") ? (decision.optInt("x", 500) / 1000f) * screenW : -1f;
                float py = decision.has("y") ? (decision.optInt("y", 120) / 1000f) * screenH : -1f;
                String beforeFp = service.getUiFingerprint();
                overlay.setPassthroughBlocking(true, true);
                try {
                    service.performInputText(px, py, text, submit);
                } finally {
                    overlay.setPassthroughBlocking(false, true);
                }
                lastTapNx = -1000;
                lastTapNy = -1000;
                appendHistory(history, action, decision.optInt("x", -1), decision.optInt("y", -1), decision.optInt("nodeId", -1), text, statusText);
                if (!waitForUiSettle(beforeFp, submit ? 450 : 280, submit ? 1400 : 800)) return;
            } else if ("back".equals(action)) {
                String beforeFp = service.getUiFingerprint();
                service.performBackAction();
                appendHistory(history, action, -1, -1, -1, "", statusText);
                if (!waitForUiSettle(beforeFp, 300, 900)) return;
            } else {
                long waitMs = Math.max(300L, Math.min(1200L, decision.optLong("waitMs", 600L)));
                appendHistory(history, "wait", -1, -1, -1, "", statusText);
                if (!sleepQuiet(waitMs)) return;
            }
        }

        if (!cancelled.get() && active.get()) {
            finishHandoff(
                sessionId,
                "need_user",
                "步数已达上限，请继续确认并付款",
                "max_steps_reached",
                brand,
                maxSteps,
                maxSteps,
                false,
                false
            );
        }
    }

    private boolean waitForUiSettle(String beforeFp, long minWaitMs, long maxWaitMs) {
        if (!sleepQuiet(minWaitMs)) return false;
        long deadline = System.currentTimeMillis() + Math.max(0L, maxWaitMs - minWaitMs);
        String lastSeenFp = "";
        int stableCount = 0;
        while (System.currentTimeMillis() < deadline) {
            if (cancelled.get() || !active.get()) return false;
            String curFp = service.getUiFingerprint();
            if (!curFp.isEmpty() && !curFp.equals(beforeFp) && !service.isScreenLoading()) {
                if (curFp.equals(lastSeenFp)) {
                    stableCount++;
                    if (stableCount >= 1) {
                        return sleepQuiet(60);
                    }
                } else {
                    lastSeenFp = curFp;
                    stableCount = 0;
                }
            }
            if (!sleepQuiet(110)) return false;
        }
        return !cancelled.get() && active.get();
    }

    private boolean waitWhileSystemDialogVisible() {
        for (int i = 0; i < 60; i++) {
            if (cancelled.get() || !active.get()) return false;
            String activePkg = service.getActiveAppPackage();
            if (!service.isSystemJumpOrPermissionDialog(activePkg)) {
                overlay.setShieldEnabled(true);
                return true;
            }
            overlay.setShieldEnabled(false);
            overlay.updateStatus("请点弹窗「始终允许」打开应用");
            if (!sleepQuiet(400)) return false;
        }
        return !cancelled.get() && active.get();
    }

    private void finishHandoff(
        String sessionId,
        String state,
        String statusText,
        String reason,
        String brand,
        int step,
        int maxSteps,
        boolean guardrail,
        boolean isSuccess
    ) {
        active.set(false);
        service.vibrateNotice();
        overlay.showHandoff(statusText, isSuccess);
        emitState(sessionId, state, statusText, reason, brand, step, maxSteps, guardrail, true);
    }

    private void emitState(
        String sessionId,
        String state,
        String statusText,
        String reason,
        String brand,
        int step,
        int maxSteps,
        boolean guardrail,
        boolean reportHub
    ) {
        JSONObject ev = new JSONObject();
        try {
            ev.put("sessionId", sessionId);
            ev.put("state", state);
            ev.put("statusText", statusText);
            ev.put("reason", reason);
            ev.put("brand", brand);
            ev.put("step", step);
            ev.put("maxSteps", maxSteps);
            ev.put("guardrailTriggered", guardrail);
            ev.put("timestamp", System.currentTimeMillis());
        } catch (Exception ignored) {}

        lastState = ev;
        CcaBridgePlugin.emitPhoneAgentStatus(ev);
    }

    private void appendHistory(JSONArray history, String action, int x, int y, int nodeId, String targetText, String statusText) {
        try {
            JSONObject h = new JSONObject();
            h.put("action", action);
            if (x >= 0 && y >= 0) {
                h.put("x", x);
                h.put("y", y);
            }
            if (nodeId >= 1) {
                h.put("nodeId", nodeId);
            }
            if (targetText != null && !targetText.isEmpty()) h.put("targetText", targetText);
            if (statusText != null && !statusText.isEmpty()) h.put("statusText", statusText);
            history.put(h);
        } catch (Exception ignored) {}
    }

    private void markLastHistoryChanged(JSONArray history, boolean changed) {
        if (history == null || history.length() == 0) return;
        try {
            JSONObject last = history.optJSONObject(history.length() - 1);
            if (last != null) {
                last.put("changed", changed);
            }
        } catch (Exception ignored) {}
    }

    private boolean sleepQuiet(long ms) {
        try {
            Thread.sleep(ms);
            return !cancelled.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private static String formatStepErrorMessage(Exception e) {
        if (e instanceof SocketTimeoutException) {
            return "视觉模型响应超时，已交还控制权";
        }
        if (e instanceof UnknownHostException || e instanceof ConnectException || e instanceof SSLException) {
            return "无法连接模型 API，请检查网络或 Base URL";
        }
        String msg = e.getMessage() != null ? e.getMessage() : "";
        if (msg.contains("401") || msg.contains("403")) {
            return "视觉模型鉴权失败，请检查 API Key";
        }
        if (msg.contains("404")) {
            return "视觉模型接口不存在(404)，请检查模型名或地址";
        }
        if (!msg.isEmpty() && msg.length() <= 40) {
            return msg;
        }
        return "视觉模型调用失败，已交还控制权";
    }
}
