package app.zest.assistant;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Fully on-device phone-agent decision engine for XiaoCuiCheng.
 * Talks directly to OpenAI-compatible vision/GUI model endpoints from a background thread
 * with zero dependency on OpenClaw or a local Node Hub.
 * Supports:
 * - Advanced dedicated GUI model (AutoGLM-Phone-9B / UI-TARS / custom VLM) -> automatic fallback to normal vision model
 * - SoM (#1..#N) nodeId hydration & accessibility click preference
 * - AutoGLM do(...) / finish(...) response syntax
 * - Stage-2 server-equivalent payment/ride/sensitive guardrails
 */
public final class DirectPhoneAgentEngine {
    public static final Pattern PAYMENT_PACKAGE_PATTERN = Pattern.compile(
        "com\\.eg\\.android\\.AlipayGphone|com\\.unionpay|com\\.mipay\\.wallet|com\\.huawei\\.wallet|com\\.nearme\\.wallet|com\\.vivo\\.wallet",
        Pattern.CASE_INSENSITIVE
    );
    public static final Pattern PAYMENT_ACTIVITY_PATTERN = Pattern.compile(
        "WalletPay|PayUI|PayPwd|Remittance|LuckMoney|WalletOfflineCoinPurse|MspWebActivity|FlyBird|Cashier|PaymentActivity|BiometricPrompt",
        Pattern.CASE_INSENSITIVE
    );
    public static final Pattern PAYMENT_ACTION_PATTERN = Pattern.compile(
        "确认支付|立即支付|去支付|去付款|立即付款|确认付款|免密支付|极速支付|指纹支付|刷脸支付|面容支付|微信支付|支付宝支付|确认并支付|提交订单|支付\\s*[¥￥]\\s*\\d|付款\\s*[¥￥]\\s*\\d|立即买单",
        Pattern.CASE_INSENSITIVE
    );
    public static final Pattern CHECKOUT_CONTEXT_PATTERN = Pattern.compile(
        "请输入支付密码|验证指纹支付|面容支付|确认付款金额|支付密码",
        Pattern.CASE_INSENSITIVE
    );
    public static final Pattern RIDE_CONFIRM_PATTERN = Pattern.compile(
        "立即呼叫|确认呼叫|呼叫快车|呼叫特惠|呼叫专车|呼叫出租车|立即打车|确认打车|一键叫车|马上用车|确认叫车|呼叫网约车",
        Pattern.CASE_INSENSITIVE
    );
    public static final Pattern GENERAL_SENSITIVE_PATTERN = Pattern.compile(
        "立即购买|确认预订|立即预订|确认下单|确认发送|确认删除|注销账号",
        Pattern.CASE_INSENSITIVE
    );

    private static final Set<String> ALLOWED_ACTIONS = new HashSet<>(Arrays.asList(
        "tap", "tap_node", "long_press", "swipe", "scroll_until_text", "input",
        "clipboard_paste", "press_enter", "open_app", "back", "wait",
        "handoff_payment", "handoff_confirm", "done", "need_user", "batch"
    ));
    private static final Set<String> BATCHABLE_ACTIONS = new HashSet<>(Arrays.asList(
        "tap", "tap_node", "long_press", "input", "clipboard_paste", "press_enter", "swipe", "back", "wait"
    ));
    private static final Set<String> TERMINAL_ACTIONS = new HashSet<>(Arrays.asList(
        "handoff_payment", "handoff_confirm", "done", "need_user"
    ));

    private static final class CompletionResult {
        final String textContent;
        final JSONArray toolCalls;
        final boolean usedTools;

        CompletionResult(String textContent, JSONArray toolCalls, boolean usedTools) {
            this.textContent = textContent != null ? textContent : "";
            this.toolCalls = toolCalls;
            this.usedTools = usedTools;
        }
    }

    private DirectPhoneAgentEngine() {}

    public static final class ModelTarget {
        public final String url;
        public final String apiKey;
        public final String model;
        public final String protocol;
        public final boolean isAdvanced;

        public ModelTarget(String url, String apiKey, String model, String protocol, boolean isAdvanced) {
            this.url = url;
            this.apiKey = apiKey != null ? apiKey : "";
            this.model = model;
            this.protocol = protocol;
            this.isAdvanced = isAdvanced;
        }
    }

    public static String normalizeCompletionsUrl(String baseUrl) {
        String clean = baseUrl != null ? baseUrl.trim().replaceAll("/+$", "") : "";
        if (clean.isEmpty()) return "";
        if (clean.matches("(?i).*/chat/completions$")) return clean;
        if (clean.matches("(?i).*/v\\d+$")) return clean + "/chat/completions";
        return clean + "/chat/completions";
    }

    public static String detectProtocol(String modelId, String hint) {
        String h = hint != null ? hint.trim().toLowerCase() : "auto";
        if ("autoglm".equals(h)) return "autoglm";
        if ("som".equals(h) || "som_json".equals(h)) return "som";
        String id = modelId != null ? modelId.toLowerCase() : "";
        if (id.contains("autoglm-phone") || id.contains("autoglm_phone") || id.contains("autoglm-gui")
            || id.contains("ui-tars") || id.contains("os-atlas")) {
            return "autoglm";
        }
        return "som";
    }

    public static ModelTarget resolveAdvancedTarget(JSONObject adv) {
        if (adv == null || !adv.optBoolean("enabled", false)) return null;
        String url = normalizeCompletionsUrl(adv.optString("baseUrl", ""));
        String model = adv.optString("model", "").trim();
        if (url.isEmpty() || model.isEmpty()) return null;
        String apiKey = adv.optString("apiKey", "").trim();
        String protocol = detectProtocol(model, adv.optString("protocol", "auto"));
        return new ModelTarget(url, apiKey, model, protocol, true);
    }

    public static ModelTarget resolveNormalTarget(JSONObject normal) {
        if (normal == null) return null;
        String url = normalizeCompletionsUrl(normal.optString("baseUrl", ""));
        String model = normal.optString("model", "").trim();
        if (url.isEmpty() || model.isEmpty()) return null;
        String apiKey = normal.optString("apiKey", "").trim();
        String protocol = detectProtocol(model, normal.optString("protocol", "som"));
        return new ModelTarget(url, apiKey, model, protocol, false);
    }

    public static boolean shouldAnnotateSom(JSONObject adv, JSONObject normal) {
        ModelTarget primary = resolveAdvancedTarget(adv);
        if (primary == null) primary = resolveNormalTarget(normal);
        if (primary == null) return true;
        return !"autoglm".equals(primary.protocol);
    }

    public static JSONObject decideNextStep(JSONObject payload, JSONObject normalCfg, JSONObject advCfg) throws Exception {
        String taskType = payload.optString("taskType", "food_order").trim().toLowerCase();
        String brand = payload.optString("brand", "").trim();
        String packageName = payload.optString("packageName", "").trim();
        String activityName = payload.optString("activityName", "").trim();
        JSONArray uiNodes = payload.optJSONArray("uiNodes");
        if (uiNodes == null) uiNodes = new JSONArray();

        String screenBlock = checkPaymentScreen(packageName, activityName, uiNodes, brand);
        if (screenBlock != null) {
            JSONObject d = new JSONObject();
            d.put("action", "handoff_payment");
            d.put("statusText", "已到付款页，请亲自确认付款");
            d.put("reason", screenBlock);
            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("decision", d);
            out.put("guardrailTriggered", true);
            return out;
        }

        ModelTarget adv = resolveAdvancedTarget(advCfg);
        ModelTarget normal = resolveNormalTarget(normalCfg);
        if (adv == null && normal == null) {
            throw new IllegalStateException("尚未配置视觉模型 API Key，请先在「我 → 模型与 Key」中填写");
        }

        CompletionResult completion = null;
        String modelUsed = "";
        boolean usedAdvanced = false;
        String fallbackReason = "";

        if (adv != null) {
            try {
                JSONArray msgs = buildMessages(payload, adv.protocol);
                JSONArray tools = "autoglm".equals(adv.protocol) ? null : buildCuTools();
                completion = callCompletions(adv, msgs, tools, 28_000);
                modelUsed = adv.model;
                usedAdvanced = true;
            } catch (Exception e) {
                fallbackReason = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                completion = null;
            }
        }

        if (completion == null) {
            if (normal == null) {
                throw new IllegalStateException("高级代操作模型调用失败且无普通视觉模型兜底：" + fallbackReason);
            }
            JSONArray msgs = buildMessages(payload, normal.protocol);
            JSONArray tools = "autoglm".equals(normal.protocol) ? null : buildCuTools();
            completion = callCompletions(normal, msgs, tools, 32_000);
            modelUsed = normal.model;
        }

        JSONObject decision = parseToolCalls(completion.toolCalls, uiNodes);
        if (decision == null) {
            decision = parseDecision(completion.textContent, uiNodes);
        }
        JSONObject blocked = checkActionBlocked(packageName, activityName, uiNodes, brand, taskType, decision);
        boolean guardrail = false;
        if (blocked != null) {
            guardrail = true;
            String ha = blocked.optString("handoffAction", "handoff_payment");
            JSONObject safe = new JSONObject();
            safe.put("action", ha);
            safe.put("statusText", "handoff_confirm".equals(ha)
                ? ("ride_hail".equals(taskType) ? "已到叫车页，请亲自确认呼叫" : "已到关键确认页，请亲自核对")
                : "已到付款页，请亲自确认付款");
            safe.put("reason", blocked.optString("reason", "拦截敏感操作"));
            decision = safe;
        }

        JSONObject res = new JSONObject();
        res.put("ok", true);
        res.put("decision", decision);
        res.put("guardrailTriggered", guardrail);
        res.put("modelUsed", modelUsed);
        res.put("usedAdvancedModel", usedAdvanced);
        res.put("usedToolCalling", completion.usedTools);
        if (!fallbackReason.isEmpty()) res.put("fallbackReason", fallbackReason);
        return res;
    }

    private static CompletionResult callCompletions(ModelTarget target, JSONArray messages, JSONArray tools, int timeoutMs) throws Exception {
        try {
            return callCompletionsOnce(target, messages, tools, timeoutMs);
        } catch (RuntimeException e) {
            String msg = e.getMessage() != null ? e.getMessage().toLowerCase() : "";
            if (tools != null && tools.length() > 0
                && (msg.contains("http 400") || msg.contains("http 422"))
                && (msg.contains("tool") || msg.contains("function") || msg.contains("unsupported"))) {
                return callCompletionsOnce(target, messages, null, timeoutMs);
            }
            throw e;
        }
    }

    private static CompletionResult callCompletionsOnce(ModelTarget target, JSONArray messages, JSONArray tools, int timeoutMs) throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(target.url);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(10_000);
            conn.setReadTimeout(timeoutMs);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            if (!target.apiKey.isEmpty()) {
                conn.setRequestProperty("Authorization", "Bearer " + target.apiKey);
            }

            JSONObject body = new JSONObject();
            body.put("model", target.model);
            body.put("stream", false);
            body.put("temperature", 0.1);
            body.put("max_tokens", 1536);
            body.put("messages", messages);
            if (tools != null && tools.length() > 0) {
                body.put("tools", tools);
                body.put("tool_choice", "auto");
            }

            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }

            int code = conn.getResponseCode();
            InputStream is = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
            String respText = readAll(is);
            if (code < 200 || code >= 300) {
                throw new RuntimeException("HTTP " + code + ": " + truncate(respText, 120));
            }
            JSONObject parsed = new JSONObject(respText);
            JSONArray choices = parsed.optJSONArray("choices");
            JSONObject msg = (choices != null && choices.length() > 0) ? choices.getJSONObject(0).optJSONObject("message") : null;
            if (msg == null) throw new RuntimeException("empty model response");
            JSONArray toolCalls = msg.optJSONArray("tool_calls");
            if (toolCalls != null && toolCalls.length() > 0) {
                return new CompletionResult(msg.optString("content", "").trim(), toolCalls, true);
            }
            String c = msg.optString("content", "").trim();
            if (c.isEmpty()) c = msg.optString("reasoning_content", "").trim();
            if (c.isEmpty()) throw new RuntimeException("empty completion content");
            return new CompletionResult(c, null, false);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static JSONObject mkToolSchema(String name, String description, JSONObject properties, String... required) throws Exception {
        JSONObject params = new JSONObject();
        params.put("type", "object");
        params.put("properties", properties);
        if (required != null && required.length > 0) {
            JSONArray req = new JSONArray();
            for (String r : required) req.put(r);
            params.put("required", req);
        }
        JSONObject fn = new JSONObject();
        fn.put("name", name);
        fn.put("description", description);
        fn.put("parameters", params);
        JSONObject tool = new JSONObject();
        tool.put("type", "function");
        tool.put("function", fn);
        return tool;
    }

    private static JSONObject prop(String type, String description) throws Exception {
        JSONObject o = new JSONObject();
        o.put("type", type);
        o.put("description", description);
        return o;
    }

    private static JSONArray buildCuTools() throws Exception {
        JSONArray tools = new JSONArray();

        JSONObject tapP = new JSONObject();
        tapP.put("x", prop("integer", "归一化横坐标 0..1000"));
        tapP.put("y", prop("integer", "归一化纵坐标 0..1000"));
        tapP.put("nodeId", prop("integer", "可选，SoM 列表里的控件编号 #N"));
        tapP.put("targetText", prop("string", "被点击目标的简短文字"));
        tapP.put("thought", prop("string", "简短决策依据（≤40字）"));
        tools.put(mkToolSchema("tap", "点击屏幕坐标或指定编号控件。严禁点击支付/呼叫/确认下单等敏感按钮。", tapP, "x", "y"));

        JSONObject lpP = new JSONObject();
        lpP.put("x", prop("integer", "归一化横坐标 0..1000"));
        lpP.put("y", prop("integer", "归一化纵坐标 0..1000"));
        lpP.put("durationMs", prop("integer", "长按时长毫秒（550-2000，默认 750）"));
        lpP.put("targetText", prop("string", "目标文字"));
        lpP.put("thought", prop("string", "决策依据"));
        tools.put(mkToolSchema("long_press", "长按屏幕某个位置（如唤出菜单、拖拽前选中）。", lpP, "x", "y"));

        JSONObject swP = new JSONObject();
        swP.put("x", prop("integer", "起点 x (0..1000)"));
        swP.put("y", prop("integer", "起点 y (0..1000)"));
        swP.put("x2", prop("integer", "终点 x (0..1000)"));
        swP.put("y2", prop("integer", "终点 y (0..1000)"));
        swP.put("durationMs", prop("integer", "滑动时长毫秒（默认 340）"));
        swP.put("thought", prop("string", "决策依据"));
        tools.put(mkToolSchema("swipe", "滑动屏幕（列表翻页、下拉小程序、关闭弹窗）。", swP, "x", "y", "x2", "y2"));

        JSONObject scP = new JSONObject();
        scP.put("text", prop("string", "要寻找的文字关键词"));
        scP.put("direction", prop("string", "滑动方向：down（默认往下找）或 up"));
        scP.put("maxSwipes", prop("integer", "最多滑动次数（1-8，默认 4）"));
        scP.put("thought", prop("string", "决策依据"));
        tools.put(mkToolSchema("scroll_until_text", "自动滚动页面直到出现指定文字。", scP, "text"));

        JSONObject inP = new JSONObject();
        inP.put("text", prop("string", "要输入的文本"));
        inP.put("x", prop("integer", "可选，输入框 x (0..1000)"));
        inP.put("y", prop("integer", "可选，输入框 y (0..1000)"));
        inP.put("nodeId", prop("integer", "可选，输入框控件编号 #N"));
        inP.put("submit", prop("boolean", "是否输入后立刻回车搜索"));
        inP.put("thought", prop("string", "决策依据"));
        tools.put(mkToolSchema("input", "向输入框填入文字（可附带坐标先聚焦并回车提交）。", inP, "text"));

        JSONObject cpP = new JSONObject();
        cpP.put("text", prop("string", "可选，先写入剪贴板再粘贴；留空则直接粘贴现有剪贴板内容"));
        cpP.put("x", prop("integer", "可选，粘贴目标 x (0..1000)"));
        cpP.put("y", prop("integer", "可选，粘贴目标 y (0..1000)"));
        cpP.put("thought", prop("string", "决策依据"));
        tools.put(mkToolSchema("clipboard_paste", "向输入框粘贴文本（兼容普通 setText 失效的自绘输入框）。", cpP));

        JSONObject peP = new JSONObject();
        peP.put("thought", prop("string", "决策依据"));
        tools.put(mkToolSchema("press_enter", "在当前聚焦输入框按下键盘回车/搜索键。", peP));

        JSONObject oaP = new JSONObject();
        oaP.put("app", prop("string", "应用中文名或包名（如「美团」「高德地图」）"));
        oaP.put("thought", prop("string", "决策依据"));
        tools.put(mkToolSchema("open_app", "直接启动手机上的某个应用。", oaP, "app"));

        JSONObject bkP = new JSONObject();
        bkP.put("thought", prop("string", "决策依据"));
        tools.put(mkToolSchema("back", "系统返回上一页。", bkP));

        JSONObject wtP = new JSONObject();
        wtP.put("waitMs", prop("integer", "等待毫秒数（300-1500）"));
        wtP.put("thought", prop("string", "决策依据"));
        tools.put(mkToolSchema("wait", "仅在白屏/加载动画时短暂等待。", wtP));

        JSONObject hpP = new JSONObject();
        hpP.put("statusText", prop("string", "给用户的简短提示"));
        hpP.put("reason", prop("string", "说明已到达付款/结算页"));
        tools.put(mkToolSchema("handoff_payment", "已进入确认订单/结算/付款页，停止并交还用户亲自付款。", hpP));

        JSONObject hcP = new JSONObject();
        hcP.put("statusText", prop("string", "给用户的简短提示"));
        hcP.put("reason", prop("string", "说明已到达关键确认页"));
        tools.put(mkToolSchema("handoff_confirm", "已进入呼叫打车/预订/发送/删除等敏感确认页，交还用户确认。", hcP));

        JSONObject dnP = new JSONObject();
        dnP.put("statusText", prop("string", "完成提示"));
        dnP.put("reason", prop("string", "结果说明"));
        tools.put(mkToolSchema("done", "任务已安全完成。", dnP));

        JSONObject nuP = new JSONObject();
        nuP.put("statusText", prop("string", "需要用户协助的提示"));
        nuP.put("reason", prop("string", "原因（如登录、验证码、选项不明确）"));
        tools.put(mkToolSchema("need_user", "遇到登录/验证码或歧义需要用户接管。", nuP));

        return tools;
    }

    private static JSONObject parseToolCalls(JSONArray toolCalls, JSONArray uiNodes) {
        if (toolCalls == null || toolCalls.length() == 0) return null;
        JSONArray valid = new JSONArray();
        int limit = Math.min(3, toolCalls.length());
        for (int i = 0; i < limit; i++) {
            JSONObject tc = toolCalls.optJSONObject(i);
            if (tc == null) continue;
            JSONObject fn = tc.optJSONObject("function");
            if (fn == null) continue;
            String name = fn.optString("name", "").trim().toLowerCase();
            if (name.isEmpty()) continue;
            JSONObject args;
            try {
                String rawArgs = fn.optString("arguments", "{}");
                args = (rawArgs == null || rawArgs.trim().isEmpty()) ? new JSONObject() : new JSONObject(rawArgs);
                args.put("action", name);
            } catch (Exception e) {
                continue;
            }
            JSONObject norm = normalizeSingle(args);
            if (norm == null) continue;
            norm = hydrateNodeCoords(norm, uiNodes);
            if (norm == null) continue;
            if (TERMINAL_ACTIONS.contains(norm.optString("action", ""))) {
                return norm;
            }
            valid.put(norm);
        }
        if (valid.length() == 0) return null;
        if (valid.length() == 1) return valid.optJSONObject(0);
        JSONArray batchable = new JSONArray();
        for (int i = 0; i < valid.length(); i++) {
            JSONObject s = valid.optJSONObject(i);
            if (s != null && BATCHABLE_ACTIONS.contains(s.optString("action", ""))) {
                batchable.put(s);
            }
        }
        if (batchable.length() >= 2) {
            JSONObject batch = new JSONObject();
            try {
                batch.put("action", "batch");
                batch.put("actions", batchable);
                batch.put("statusText", "正在连续操作…");
                batch.put("reason", "parallel tool calls");
            } catch (Exception ignored) {}
            return batch;
        }
        return valid.optJSONObject(0);
    }

    private static JSONArray buildMessages(JSONObject p, String protocol) throws Exception {
        String taskType = p.optString("taskType", "food_order").trim().toLowerCase();
        String brand = p.optString("brand", "");
        String store = p.optString("store", "");
        String item = p.optString("item", "");
        String specs = p.optString("specs", "");
        String goal = p.optString("goal", "");
        String origin = p.optString("origin", "");
        String destination = p.optString("destination", "");
        String rideType = p.optString("rideType", "");
        String channel = p.optString("channel", "auto");
        String platform = p.optString("platform", "");
        String miniName = p.optString("miniProgramName", "");
        String pkg = p.optString("packageName", "");
        String act = p.optString("activityName", "");
        int step = p.optInt("step", 1);
        int maxSteps = p.optInt("maxSteps", 24);
        boolean somAnnotated = p.optBoolean("somAnnotated", false);
        boolean pixelOnlyMode = p.optBoolean("pixelOnlyMode", false);
        boolean lastChanged = p.optBoolean("lastScreenChanged", true);
        int unchangedStreak = p.optInt("unchangedStreak", 0);
        JSONArray history = p.optJSONArray("history");
        JSONArray uiNodes = p.optJSONArray("uiNodes");
        String screenshotB64 = p.optString("screenshotBase64", "").trim();
        String prevScreenshotB64 = p.optString("prevScreenshotBase64", "").trim();

        boolean isWechat = "com.tencent.mm".equals(pkg);
        boolean isTaobaoFlash = "taobao_flash".equals(platform) || "taobao_flash".equals(channel)
            || ("food_order".equals(taskType) && "com.taobao.taobao".equals(pkg));
        boolean isDelivery = "food_order".equals(taskType)
            && ("delivery".equals(channel) || "meituan".equals(platform) || "meituan_waimai".equals(platform)
                || "eleme".equals(platform) || "com.sankuai.meituan.takeoutnew".equals(pkg)
                || "com.sankuai.meituan".equals(pkg) || "me.ele".equals(pkg));

        String targetMini = !miniName.isEmpty() ? miniName : (!brand.isEmpty() ? brand : "目标小程序");
        String taskGoalLine;
        String channelGuide;
        if ("ride_hail".equals(taskType)) {
            taskGoalLine = "目标：完成出发地/目的地填写与候选选择，选中车型后停在呼叫确认页（绝不点击呼叫/叫车按钮！）。";
            channelGuide = isWechat
                ? "【微信滴滴】进入「" + targetMini + "」小程序→填目的地选候选→选车型→看到预估价与呼叫按钮立刻 handoff_confirm。"
                : "【打车流程】先点目的地输入框并 input 目的地→点候选→选车型→看到预估价及呼叫按钮立刻 handoff_confirm。";
        } else if ("general".equals(taskType)) {
            taskGoalLine = "目标：按用户任务目标逐步操作（搜索/筛选/选规格/加购/填表），到达付款、下单、预订、发送或删除确认前立刻停下交由用户确认。";
            channelGuide = isWechat
                ? "【微信小程序】下滑 (500,220->500,780) 或搜索打开「" + targetMini + "」，再按任务目标操作。"
                : "【通用操作】遇广告弹窗先关；搜索框若直接 input 无效则先 tap 聚焦再 input；同一弹窗多个安全选项可用 actions 连点（最多3个）。";
        } else {
            taskGoalLine = "目标：选好指定品牌/门店/商品/规格，加入购物车并进入「确认订单/结算页」。";
            if (isWechat) {
                channelGuide = "【微信小程序】下滑 (500,220->500,780) 拉出最近小程序，或搜索进入「" + targetMini + "」。";
            } else if (isTaobaoFlash) {
                channelGuide = "【淘宝闪购】淘宝首页精准点顶部「闪购」Tab→搜索品牌/门店→进店搜商品→规格弹窗用 actions 连点→去结算→handoff_payment。";
            } else if (isDelivery) {
                channelGuide = "【美团/外卖/饿了么】顶部搜索栏优先直接 input 品牌（若上一步无变化则先 tap 再 input）→进匹配门店→搜商品→规格连点→去结算→handoff_payment。";
            } else {
                channelGuide = "【页面处理】遇到广告/领券/定位弹窗先关闭（点 ×/跳过/暂不领取）。";
            }
        }

        String redLine = "ride_hail".equals(taskType)
            ? "红线：严禁点击「立即呼叫/呼叫快车/呼叫特惠/确认呼叫/确认打车/一键叫车/立即支付/确认支付」；到达叫车确认页立刻返回 action=\"handoff_confirm\"。"
            : "红线：严禁点击任何支付/提交订单/立即付款/确认支付/微信支付/支付宝支付/立即购买/确认预订/确认发送/确认删除按钮；到结算页立刻返回 action=\"handoff_payment\"。";

        String sysPrompt;
        if ("autoglm".equals(protocol)) {
            sysPrompt = String.join("\n",
                "你是安卓 GUI 专用代操作智能体（AutoGLM / UI-TARS 协议兼容）。观察截图与目标，简短思考后输出下一步动作。",
                taskGoalLine, redLine, channelGuide,
                "坐标为 0..1000 归一化整数（左上 0,0，右下 1000,1000）。",
                "支持纯 JSON（含 thought 字段）或 do(...)/finish(...) 指令：",
                "- 点击：{\"thought\":\"...\",\"action\":\"tap\",\"x\":520,\"y\":680,\"targetText\":\"去结算\",\"statusText\":\"前往结算…\"} 或 do(action=\"Tap\", element=[520,680])",
                "- 输入：{\"thought\":\"...\",\"action\":\"input\",\"x\":450,\"y\":105,\"text\":\"瑞幸咖啡\",\"submit\":true} 或 do(action=\"Type\", text=\"瑞幸咖啡\")",
                "- 滑动：{\"thought\":\"...\",\"action\":\"swipe\",\"x\":500,\"y\":760,\"x2\":500,\"y2\":260} 或 do(action=\"Swipe\", start=[500,760], end=[500,260])",
                "- 返回/等待/交还：{\"action\":\"back\"} / {\"action\":\"wait\",\"waitMs\":700} / {\"action\":\"handoff_payment\"} / do(action=\"Take_over\", message=\"...\")"
            );
        } else {
            String somGuide = pixelOnlyMode
                ? "【纯像素视觉模式】当前页面为 WebView/Flutter/小程序，控件树不完整；已关闭 SoM 框遮挡，请直接根据原图用 0..1000 归一化坐标 (x, y) 精准定位！"
                : somAnnotated
                    ? "视觉标号（SoM）：截图上已用彩色边框和数字角标 #1 #2 ... 标出可交互控件（含纯图标 × / + / 购物车）。点击列表控件优先传入 nodeId 与 x,y；未在列表中才用纯坐标。"
                    : "控件编号：下方列表带 #1 #2 ... 及 0..1000 坐标，命中列表时优先传入 nodeId 与 x,y，否则直接按截图坐标返回 (x,y)。";
            sysPrompt = String.join("\n",
                "你是安卓 GUI 代操作助手「Zest」（仿 DeepSeek Computer Use 工具闭环）。观察截图与上下文后，优先直接调用工具执行下一步（同一弹窗多个安全动作可并行调用最多 3 个工具）；若接口不支持工具再输出纯 JSON。",
                somGuide, taskGoalLine, redLine,
                "动作原语：tap / long_press / swipe / scroll_until_text / input / clipboard_paste / press_enter / open_app / back / wait / handoff_payment / handoff_confirm / done / need_user。",
                "提速原则：屏上有可点目标就立刻操作，绝不随意 wait（仅白屏/加载中才 wait）；若系统弹出「允许打开应用」则返回 wait。",
                channelGuide,
                "防死循环：若对比上一帧发现画面无变化，严禁再点同位置，必须换目标、clipboard_paste、scroll_until_text、滑动或返回；遇到登录/验证码返回 need_user。"
            );
        }

        StringBuilder userText = new StringBuilder();
        if ("ride_hail".equals(taskType)) {
            userText.append("打车任务：平台=").append(!platform.isEmpty() ? platform : brand)
                .append(" | 出发地=").append(!origin.isEmpty() ? origin : "当前位置")
                .append(" | 目的地=").append(!destination.isEmpty() ? destination : item)
                .append(" | 车型=").append(!rideType.isEmpty() ? rideType : "经济/快车").append('\n');
        } else if ("general".equals(taskType)) {
            userText.append("通用任务：应用=").append(!brand.isEmpty() ? brand : platform)
                .append(" | 目标=").append(!goal.isEmpty() ? goal : item).append('\n');
        } else {
            userText.append("代点任务：品牌=").append(brand)
                .append(" | 门店=").append(!store.isEmpty() ? store : "最近门店")
                .append(" | 商品=").append(item)
                .append(" | 规格=").append(!specs.isEmpty() ? specs : "默认")
                .append(" | 渠道=").append(channel).append('\n');
        }
        userText.append("进度：第 ").append(step).append('/').append(maxSteps).append(" 步\n");
        userText.append("当前前台：").append(pkg).append(act.isEmpty() ? "" : " / " + act).append('\n');

        if (step > 1 && !lastChanged) {
            userText.append("⚠️ 上一步操作后画面无变化（已连续 ")
                .append(Math.max(1, unchangedStreak))
                .append(" 次未变）！严禁再点相同位置，请更换目标、先 tap 再输入、滑动或返回。\n");
        } else if (step > 1) {
            userText.append("上一步操作结果：画面已更新。\n");
        }

        if (history != null && history.length() > 0) {
            userText.append("最近动作：\n");
            int start = Math.max(0, history.length() - 6);
            for (int i = start; i < history.length(); i++) {
                JSONObject h = history.optJSONObject(i);
                if (h == null) continue;
                userText.append(i - start + 1).append(". ").append(h.optString("action", ""));
                if (h.has("nodeId")) userText.append(" #").append(h.optInt("nodeId"));
                if (h.has("x") && h.has("y")) userText.append(" (").append(h.optInt("x")).append(',').append(h.optInt("y")).append(')');
                String t = h.optString("targetText", "");
                if (!t.isEmpty()) userText.append(" · ").append(truncate(t, 32));
                if (h.has("changed")) userText.append(h.optBoolean("changed") ? " [已变化]" : " [画面无变化!]");
                userText.append('\n');
            }
        }

        if (uiNodes != null && uiNodes.length() > 0) {
            userText.append("可见控件（#编号 + 0..1000 归一化坐标）：\n");
            int n = Math.min(85, uiNodes.length());
            for (int i = 0; i < n; i++) {
                JSONObject node = uiNodes.optJSONObject(i);
                if (node == null) continue;
                int num = node.optInt("index", i + 1);
                JSONArray b = node.optJSONArray("bounds");
                String bStr = (b != null && b.length() == 4)
                    ? b.optInt(0) + "," + b.optInt(1) + "," + b.optInt(2) + "," + b.optInt(3)
                    : "";
                List<String> flags = new ArrayList<>();
                if (node.optBoolean("clickable", false)) flags.add("click");
                if (node.optBoolean("editable", false)) flags.add("edit");
                if (node.optBoolean("iconOnly", false)) flags.add("icon");
                String id = node.optString("id", "");
                if (!id.isEmpty()) flags.add("id=" + truncate(id, 20));
                String lbl = node.optString("text", node.optString("desc", ""));
                if (lbl.isEmpty()) lbl = node.optBoolean("iconOnly", false) ? "(图标按钮)" : "(无文字)";
                userText.append('#').append(num).append(" [").append(bStr).append(']');
                if (!flags.isEmpty()) userText.append('(').append(String.join("|", flags)).append(')');
                userText.append(' ').append(truncate(lbl, 30)).append('\n');
            }
        } else {
            userText.append("可见控件：无障碍节点为空（请完全依据截图决策）\n");
        }
        userText.append("请给出下一步动作。");

        JSONArray msgs = new JSONArray();
        JSONObject sys = new JSONObject();
        sys.put("role", "system");
        sys.put("content", sysPrompt);
        msgs.put(sys);

        JSONObject usr = new JSONObject();
        usr.put("role", "user");
        if (!screenshotB64.isEmpty()) {
            JSONArray parts = new JSONArray();
            JSONObject tp = new JSONObject();
            tp.put("type", "text");
            tp.put("text", userText.toString());
            parts.put(tp);

            // 双帧对比：当画面未变化时自动附上上一帧，方便模型直接看出是否点偏/弹窗没关
            if (!prevScreenshotB64.isEmpty() && (!lastChanged || unchangedStreak > 0)) {
                String prevClean = prevScreenshotB64.replaceFirst("(?i)^data:image/[a-z+]+;base64,", "");
                JSONObject prevLabel = new JSONObject();
                prevLabel.put("type", "text");
                prevLabel.put("text", "[上一帧截图（操作前，用于对比确认画面变化）]");
                parts.put(prevLabel);
                JSONObject prevImg = new JSONObject();
                prevImg.put("type", "image_url");
                JSONObject prevUrl = new JSONObject();
                prevUrl.put("url", "data:image/jpeg;base64," + prevClean);
                prevImg.put("image_url", prevUrl);
                parts.put(prevImg);

                JSONObject curLabel = new JSONObject();
                curLabel.put("type", "text");
                curLabel.put("text", "[当前截图（操作后）]");
                parts.put(curLabel);
            }

            String clean = screenshotB64.replaceFirst("(?i)^data:image/[a-z+]+;base64,", "");
            JSONObject ip = new JSONObject();
            ip.put("type", "image_url");
            JSONObject urlObj = new JSONObject();
            urlObj.put("url", "data:image/jpeg;base64," + clean);
            ip.put("image_url", urlObj);
            parts.put(ip);
            usr.put("content", parts);
        } else {
            usr.put("content", userText.toString());
        }
        msgs.put(usr);
        return msgs;
    }

    public static String checkPaymentScreen(String pkg, String act, JSONArray uiNodes, String brand) {
        boolean isAlipayTarget = brand != null && Pattern.compile("支付宝|alipay", Pattern.CASE_INSENSITIVE).matcher(brand).find();
        if (act != null && !act.isEmpty() && PAYMENT_ACTIVITY_PATTERN.matcher(act).find()) {
            return "检测到支付收银台界面";
        }
        if (pkg != null && !pkg.isEmpty() && PAYMENT_PACKAGE_PATTERN.matcher(pkg).find() && !isAlipayTarget) {
            return "检测到已进入支付应用";
        }
        if (uiNodes != null) {
            for (int i = 0; i < uiNodes.length(); i++) {
                JSONObject n = uiNodes.optJSONObject(i);
                if (n == null) continue;
                String lbl = (n.optString("text", "") + " " + n.optString("desc", "")).trim();
                if (!lbl.isEmpty() && CHECKOUT_CONTEXT_PATTERN.matcher(lbl).find()) {
                    return "检测到支付验证提示：" + truncate(lbl, 24);
                }
            }
        }
        return null;
    }

    public static JSONObject checkActionBlocked(String pkg, String act, JSONArray uiNodes, String brand, String taskType, JSONObject decision) {
        String scr = checkPaymentScreen(pkg, act, uiNodes, brand);
        if (scr != null) return blockObj("handoff_payment", scr);
        if (decision == null) return null;
        String action = decision.optString("action", "");
        if ("batch".equals(action)) {
            JSONArray arr = decision.optJSONArray("actions");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject sub = arr.optJSONObject(i);
                    if (sub != null) {
                        String sa = sub.optString("action", "");
                        if ("tap".equals(sa) || "long_press".equals(sa)) {
                            JSONObject hit = checkSingleTap(sub, uiNodes, taskType);
                            if (hit != null) return hit;
                        }
                    }
                }
            }
            return null;
        }
        if (!"tap".equals(action) && !"long_press".equals(action)) return null;
        return checkSingleTap(decision, uiNodes, taskType);
    }

    private static JSONObject checkSingleTap(JSONObject d, JSONArray uiNodes, String taskType) {
        String hint = (d.optString("targetText", "") + " " + d.optString("reason", "")).trim();
        int x = d.optInt("x", -100);
        int y = d.optInt("y", -100);
        int nodeId = d.optInt("nodeId", -1);

        List<String> labels = new ArrayList<>();
        if (!hint.isEmpty()) labels.add(hint);
        if (uiNodes != null) {
            for (int i = 0; i < uiNodes.length(); i++) {
                JSONObject n = uiNodes.optJSONObject(i);
                if (n == null) continue;
                boolean match = (nodeId >= 1 && n.optInt("index", i + 1) == nodeId);
                if (!match) {
                    JSONArray b = n.optJSONArray("bounds");
                    if (b != null && b.length() == 4) {
                        int x1 = b.optInt(0) - 18, y1 = b.optInt(1) - 18;
                        int x2 = b.optInt(2) + 18, y2 = b.optInt(3) + 18;
                        if (x >= x1 && x <= x2 && y >= y1 && y <= y2) match = true;
                    }
                }
                if (match) {
                    String l = (n.optString("text", "") + " " + n.optString("desc", "")).trim();
                    if (!l.isEmpty()) labels.add(l);
                }
            }
        }

        for (String l : labels) {
            if (PAYMENT_ACTION_PATTERN.matcher(l).find()) {
                return blockObj("handoff_payment", "拦截支付按钮：" + truncate(l, 28));
            }
            if ("ride_hail".equals(taskType) && RIDE_CONFIRM_PATTERN.matcher(l).find()) {
                return blockObj("handoff_confirm", "拦截叫车确认：" + truncate(l, 28));
            }
            if ("general".equals(taskType) && GENERAL_SENSITIVE_PATTERN.matcher(l).find()) {
                return blockObj("handoff_confirm", "拦截敏感操作：" + truncate(l, 28));
            }
        }
        return null;
    }

    private static JSONObject blockObj(String handoffAction, String reason) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("handoffAction", handoffAction);
            obj.put("reason", reason);
        } catch (Exception ignored) {}
        return obj;
    }

    public static JSONObject parseDecision(String rawText, JSONArray uiNodes) {
        JSONObject obj = extractFirstJson(rawText);
        if (obj != null) {
            JSONArray actionsArr = obj.optJSONArray("actions");
            if (actionsArr != null && actionsArr.length() > 0) {
                JSONArray valid = new JSONArray();
                int count = Math.min(3, actionsArr.length());
                for (int i = 0; i < count; i++) {
                    JSONObject s = normalizeSingle(actionsArr.optJSONObject(i));
                    if (s == null) continue;
                    s = hydrateNodeCoords(s, uiNodes);
                    if (s != null && BATCHABLE_ACTIONS.contains(s.optString("action", ""))) {
                        valid.put(s);
                    }
                }
                if (valid.length() >= 2) {
                    JSONObject batch = new JSONObject();
                    try {
                        batch.put("action", "batch");
                        batch.put("actions", valid);
                        batch.put("statusText", truncate(obj.optString("statusText", "正在连续操作…"), 24));
                        batch.put("reason", truncate(obj.optString("reason", obj.optString("thought", "")), 64));
                    } catch (Exception ignored) {}
                    return batch;
                }
                if (valid.length() == 1) {
                    JSONObject one = valid.optJSONObject(0);
                    if (one != null) return one;
                }
            }
            JSONObject single = normalizeSingle(obj);
            if (single != null) {
                JSONObject hydrated = hydrateNodeCoords(single, uiNodes);
                if (hydrated != null) return hydrated;
            }
        }

        JSONObject autoGlm = parseAutoGlm(rawText);
        if (autoGlm != null) return autoGlm;

        JSONObject fb = new JSONObject();
        try {
            fb.put("action", "wait");
            fb.put("waitMs", 600);
            fb.put("statusText", "等待页面加载…");
            fb.put("reason", "parse fallback");
        } catch (Exception ignored) {}
        return fb;
    }

    private static JSONObject normalizeSingle(JSONObject obj) {
        if (obj == null) return null;
        String action = obj.optString("action", "").trim().toLowerCase();
        if (!ALLOWED_ACTIONS.contains(action) || "batch".equals(action)) return null;

        int nodeId = obj.optInt("nodeId", obj.optInt("node_id", obj.optInt("index", obj.optInt("elementId", -1))));
        JSONObject d = new JSONObject();
        try {
            d.put("action", action);
            d.put("statusText", truncate(obj.optString("statusText", defaultStatus(action)), 24));
            d.put("targetText", truncate(obj.optString("targetText", ""), 48));
            d.put("reason", truncate(obj.optString("reason", obj.optString("thought", "")), 64));
            if (nodeId >= 1) d.put("nodeId", nodeId);

            if ("tap".equals(action) || "tap_node".equals(action)) {
                boolean hasXy = obj.has("x") && obj.has("y");
                if (hasXy) {
                    d.put("x", clamp(obj.optInt("x", 500), 0, 1000));
                    d.put("y", clamp(obj.optInt("y", 500), 0, 1000));
                } else if (nodeId < 1) {
                    return null;
                }
            } else if ("long_press".equals(action)) {
                if (!obj.has("x") || !obj.has("y")) return null;
                d.put("x", clamp(obj.optInt("x", 500), 0, 1000));
                d.put("y", clamp(obj.optInt("y", 500), 0, 1000));
                d.put("durationMs", clamp(obj.optInt("durationMs", 750), 550, 2000));
            } else if ("swipe".equals(action)) {
                d.put("x", clamp(obj.optInt("x", 500), 0, 1000));
                d.put("y", clamp(obj.optInt("y", 720), 0, 1000));
                d.put("x2", clamp(obj.optInt("x2", 500), 0, 1000));
                d.put("y2", clamp(obj.optInt("y2", 260), 0, 1000));
                d.put("durationMs", clamp(obj.optInt("durationMs", 340), 160, 1000));
            } else if ("scroll_until_text".equals(action)) {
                String txt = truncate(obj.optString("text", obj.optString("targetText", "")), 40);
                if (txt.isEmpty()) return null;
                d.put("text", txt);
                d.put("direction", "up".equalsIgnoreCase(obj.optString("direction", "down")) ? "up" : "down");
                d.put("maxSwipes", clamp(obj.optInt("maxSwipes", 4), 1, 8));
            } else if ("clipboard_paste".equals(action)) {
                d.put("text", truncate(obj.optString("text", ""), 160));
                if (obj.has("x") && obj.has("y")) {
                    d.put("x", clamp(obj.optInt("x", 500), 0, 1000));
                    d.put("y", clamp(obj.optInt("y", 120), 0, 1000));
                }
            } else if ("open_app".equals(action)) {
                String app = truncate(obj.optString("app", obj.optString("packageName", "")), 64);
                if (app.isEmpty()) return null;
                d.put("app", app);
            } else if ("press_enter".equals(action)) {
                // no extra params needed
            } else if ("input".equals(action)) {
                String txt = truncate(obj.optString("text", ""), 80);
                if (txt.isEmpty()) return null;
                d.put("text", txt);
                if (obj.has("x") && obj.has("y")) {
                    d.put("x", clamp(obj.optInt("x", 500), 0, 1000));
                    d.put("y", clamp(obj.optInt("y", 120), 0, 1000));
                }
                d.put("submit", obj.optBoolean("submit", false));
            } else if ("wait".equals(action)) {
                d.put("waitMs", clamp(obj.optInt("waitMs", 600), 300, 1500));
            }
        } catch (Exception e) {
            return null;
        }
        return d;
    }

    private static JSONObject hydrateNodeCoords(JSONObject d, JSONArray uiNodes) {
        if (d == null) return null;
        String action = d.optString("action", "");
        int nodeId = d.optInt("nodeId", -1);
        if (nodeId >= 1 && uiNodes != null && ("tap".equals(action) || "tap_node".equals(action) || "input".equals(action))) {
            JSONObject hit = null;
            for (int i = 0; i < uiNodes.length(); i++) {
                JSONObject n = uiNodes.optJSONObject(i);
                if (n != null && n.optInt("index", i + 1) == nodeId) {
                    hit = n;
                    break;
                }
            }
            if (hit == null && nodeId <= uiNodes.length()) {
                hit = uiNodes.optJSONObject(nodeId - 1);
            }
            if (hit != null) {
                JSONArray b = hit.optJSONArray("bounds");
                if (b != null && b.length() == 4) {
                    try {
                        int cx = clamp(Math.round((b.optInt(0) + b.optInt(2)) / 2f), 0, 1000);
                        int cy = clamp(Math.round((b.optInt(1) + b.optInt(3)) / 2f), 0, 1000);
                        d.put("x", cx);
                        d.put("y", cy);
                        if ("tap_node".equals(action) || "tap".equals(action)) {
                            d.put("action", "tap");
                            d.put("preferNodeClick", true);
                        }
                        if (d.optString("targetText", "").isEmpty()) {
                            d.put("targetText", truncate(hit.optString("text", hit.optString("desc", "")), 40));
                        }
                    } catch (Exception ignored) {}
                    return d;
                }
            }
            if ("tap_node".equals(action)) {
                if (d.has("x") && d.has("y")) {
                    try { d.put("action", "tap"); } catch (Exception ignored) {}
                    return d;
                }
                return null;
            }
        }
        if ("tap_node".equals(action)) {
            if (d.has("x") && d.has("y")) {
                try { d.put("action", "tap"); } catch (Exception ignored) {}
                return d;
            }
            return null;
        }
        return d;
    }

    private static JSONObject parseAutoGlm(String rawText) {
        if (rawText == null || rawText.trim().isEmpty()) return null;
        Matcher thinkM = Pattern.compile("<think>([\\s\\S]*?)</think>", Pattern.CASE_INSENSITIVE).matcher(rawText);
        String thought = thinkM.find() ? truncate(thinkM.group(1), 64) : "";
        String body = rawText.replaceAll("(?i)<think>[\\s\\S]*?</think>", "").trim();

        JSONObject d = new JSONObject();
        try {
            Matcher finM = Pattern.compile("finish\\s*\\(\\s*message\\s*=\\s*[\"']([^\"']*)[\"']\\s*\\)", Pattern.CASE_INSENSITIVE).matcher(body);
            if (finM.find()) {
                String msg = finM.group(1).trim();
                boolean isPay = Pattern.compile("付|结算|买单|收银台|下单").matcher(msg).find();
                boolean isConf = Pattern.compile("呼叫|叫车|确认").matcher(msg).find();
                d.put("action", isPay ? "handoff_payment" : (isConf ? "handoff_confirm" : "done"));
                d.put("statusText", truncate(msg.isEmpty() ? "已完成操作" : msg, 24));
                d.put("reason", thought.isEmpty() ? msg : thought);
                return d;
            }

            Matcher doM = Pattern.compile("do\\s*\\(([\\s\\S]*?)\\)", Pattern.CASE_INSENSITIVE).matcher(body);
            if (!doM.find()) return null;
            String args = doM.group(1);
            Matcher actM = Pattern.compile("action\\s*=\\s*[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(args);
            if (!actM.find()) return null;
            String rawAct = actM.group(1).trim().toLowerCase();

            if ("tap".equals(rawAct) || "click".equals(rawAct) || "double tap".equals(rawAct) || "long press".equals(rawAct)) {
                Matcher el = Pattern.compile("element\\s*=\\s*\\[\\s*(-?\\d+(?:\\.\\d+)?)\\s*,\\s*(-?\\d+(?:\\.\\d+)?)\\s*\\]", Pattern.CASE_INSENSITIVE).matcher(args);
                if (!el.find()) return null;
                d.put("action", "tap");
                d.put("x", clamp(Math.round(Float.parseFloat(el.group(1))), 0, 1000));
                d.put("y", clamp(Math.round(Float.parseFloat(el.group(2))), 0, 1000));
                d.put("statusText", truncate(thought.isEmpty() ? "正在点击目标…" : thought, 24));
                d.put("reason", thought.isEmpty() ? "AutoGLM tap" : thought);
                return d;
            }
            if ("type".equals(rawAct) || "type_name".equals(rawAct)) {
                Matcher tm = Pattern.compile("text\\s*=\\s*[\"']([^\"']*)[\"']", Pattern.CASE_INSENSITIVE).matcher(args);
                if (!tm.find()) return null;
                String txt = truncate(tm.group(1), 80);
                if (txt.isEmpty()) return null;
                d.put("action", "input");
                d.put("text", txt);
                d.put("submit", true);
                d.put("statusText", truncate("输入「" + txt + "」…", 24));
                d.put("targetText", txt);
                d.put("reason", thought.isEmpty() ? "AutoGLM type" : thought);
                return d;
            }
            if ("swipe".equals(rawAct)) {
                Matcher s = Pattern.compile("start\\s*=\\s*\\[\\s*(-?\\d+(?:\\.\\d+)?)\\s*,\\s*(-?\\d+(?:\\.\\d+)?)\\s*\\]", Pattern.CASE_INSENSITIVE).matcher(args);
                Matcher e = Pattern.compile("end\\s*=\\s*\\[\\s*(-?\\d+(?:\\.\\d+)?)\\s*,\\s*(-?\\d+(?:\\.\\d+)?)\\s*\\]", Pattern.CASE_INSENSITIVE).matcher(args);
                if (!s.find() || !e.find()) return null;
                d.put("action", "swipe");
                d.put("x", clamp(Math.round(Float.parseFloat(s.group(1))), 0, 1000));
                d.put("y", clamp(Math.round(Float.parseFloat(s.group(2))), 0, 1000));
                d.put("x2", clamp(Math.round(Float.parseFloat(e.group(1))), 0, 1000));
                d.put("y2", clamp(Math.round(Float.parseFloat(e.group(2))), 0, 1000));
                d.put("durationMs", 360);
                d.put("statusText", "正在滑动浏览…");
                d.put("reason", thought.isEmpty() ? "AutoGLM swipe" : thought);
                return d;
            }
            if ("back".equals(rawAct) || "home".equals(rawAct)) {
                d.put("action", "back");
                d.put("statusText", "正在返回上一页…");
                d.put("reason", thought);
                return d;
            }
            if ("wait".equals(rawAct)) {
                d.put("action", "wait");
                d.put("waitMs", 700);
                d.put("statusText", "等待页面加载…");
                return d;
            }
            if ("take_over".equals(rawAct) || "interact".equals(rawAct)) {
                Matcher mm = Pattern.compile("message\\s*=\\s*[\"']([^\"']*)[\"']", Pattern.CASE_INSENSITIVE).matcher(args);
                String msg = mm.find() ? mm.group(1).trim() : (thought.isEmpty() ? "需要你确认一下" : thought);
                boolean isPay = Pattern.compile("付|结算|买单|收银台").matcher(msg).find();
                d.put("action", isPay ? "handoff_payment" : "need_user");
                d.put("statusText", truncate(msg, 24));
                d.put("reason", msg);
                return d;
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static JSONObject extractFirstJson(String raw) {
        if (raw == null) return null;
        String text = raw.trim();
        Matcher fm = Pattern.compile("```(?:json)?\\s*([\\s\\S]*?)```", Pattern.CASE_INSENSITIVE).matcher(text);
        String cand = fm.find() ? fm.group(1).trim() : text;
        try {
            return new JSONObject(cand);
        } catch (Exception ignored) {}

        int start = cand.indexOf('{');
        if (start < 0) return null;
        int depth = 0;
        boolean inStr = false, esc = false;
        for (int i = start; i < cand.length(); i++) {
            char ch = cand.charAt(i);
            if (esc) { esc = false; continue; }
            if (ch == '\\') { esc = true; continue; }
            if (ch == '"') { inStr = !inStr; continue; }
            if (inStr) continue;
            if (ch == '{') depth++;
            else if (ch == '}') {
                depth--;
                if (depth == 0) {
                    try {
                        return new JSONObject(cand.substring(start, i + 1));
                    } catch (Exception ignored) {
                        return null;
                    }
                }
            }
        }
        return null;
    }

    private static String defaultStatus(String action) {
        switch (action) {
            case "tap": case "tap_node": return "正在操作页面…";
            case "long_press": return "正在长按目标…";
            case "swipe": return "正在滑动浏览…";
            case "scroll_until_text": return "正在滚动查找…";
            case "input": return "正在输入信息…";
            case "clipboard_paste": return "正在粘贴内容…";
            case "press_enter": return "正在确认搜索…";
            case "open_app": return "正在打开应用…";
            case "back": return "正在返回上一页…";
            case "handoff_payment": return "已到付款页，请亲自付款";
            case "handoff_confirm": return "已准备好，请核对后确认";
            case "done": return "已完成操作";
            case "need_user": return "需要你确认一下";
            default: return "等待页面加载…";
        }
    }

    private static int clamp(int v, int min, int max) {
        return Math.max(min, Math.min(max, v));
    }

    private static String truncate(String s, int maxLen) {
        if (s == null) return "";
        String t = s.replaceAll("\\s+", " ").trim();
        return t.length() > maxLen ? t.substring(0, maxLen) : t;
    }

    private static String readAll(InputStream is) {
        if (is == null) return "";
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line).append('\n');
            return sb.toString().trim();
        } catch (Exception e) {
            return "";
        }
    }
}
