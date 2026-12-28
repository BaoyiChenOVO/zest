import { BUILTIN_TOOL_SERVER_ID } from '../services/builtinTools';
import type { ChatMessage, McpToolDefinition } from '../types/cca';

export type AgentMode = 'chat' | 'plugin_builder' | 'data_ops';

const PLUGIN_INTENT_RE =
  /插件|微插件|小程序|微应用|小工具|做一个.{0,14}(?:应用|工具|页面|面板|卡片|计算器|打卡|番茄钟|倒数日|备忘录|清单|抽签|转盘|记分|仪表盘|看板|计时器|日历|习惯)|(?:改一下|修改|更新|修复|重做|调整|优化).{0,10}(?:插件|小程序|工具)|plugin/i;

const PLUGIN_FOLLOWUP_RE =
  /打不开|白屏|报错|点不动|没反应|没保存|还是不行|改一下颜色|换个配色|加个按钮|重做|修一下|再改/;

const DATA_OPS_RE =
  /提醒|惦记|计划|快递|取件|取餐|日历|日程|日常|闹钟|倒计时|记账|账本|花了多少|消费|早睡|早安|简报|记忆|忘掉|记住|安排|编排|时间轴|日程表|习惯|静音|别提醒|不要提醒|少提醒|重排|自动提醒|顺延|推迟|周报|降频|打车|叫车|滴滴|网约车|点单|外卖|奶茶|咖啡|瑞幸|美团|饿了么|导航|路线|高德|去哪|怎么去|代操作|买药|购票|订酒店|拉起|网易云|放歌|听歌|音乐|下一首|暂停播放/;

const PLUGIN_MODE_TOOLS = new Set([
  'zest_plugin_plan',
  'zest_plugin_list',
  'zest_plugin_get',
  'zest_plugin_save',
  'zest_plugin_patch',
  'zest_plugin_rollback',
  'zest_plugin_delete',
  'zest_plugin_data_get',
  'zest_plugin_data_set',
  'zest_plugin_inspect',
  'zest_reminder_list',
  'zest_agenda_today',
  'zest_plan_list',
  'zest_pickup_list',
  'zest_ledger_query',
  'zest_web_search',
]);

const CHAT_CORE_TOOLS = new Set([
  'zest_web_search',
  'zest_read_webpage',
  'zest_reminder_list',
  'zest_reminder_upsert',
  'zest_plan_upsert',
  'zest_pickup_list',
  'zest_ledger_query',
  'zest_ledger_add',
  'zest_alarm_set',
  'zest_calendar_create',
  'zest_agenda_publish',
  'zest_memory_save',
  'zest_agenda_today',
  'zest_proactive_tune',
  'zest_habit_list',
  'zest_plugin_list',
]);

export function classifyAgentMode(userText: string, recentMessages: ChatMessage[] = []): AgentMode {
  const text = String(userText || '').trim();
  if (PLUGIN_INTENT_RE.test(text)) return 'plugin_builder';

  // If user follows up on a plugin right after a plugin_save card or plugin discussion
  if (PLUGIN_FOLLOWUP_RE.test(text)) {
    const lastAssistant = [...recentMessages].reverse().find((m) => m.role === 'assistant');
    if (
      lastAssistant?.actions?.some((a) => a.type === 'plugin_save') ||
      (lastAssistant?.content && /微插件|小程序|插件已保存|zest_plugin/.test(lastAssistant.content))
    ) {
      return 'plugin_builder';
    }
  }

  if (DATA_OPS_RE.test(text)) return 'data_ops';
  return 'chat';
}

export function routeToolsForMode(
  mode: AgentMode,
  allTools: McpToolDefinition[],
  _userText = ''
): McpToolDefinition[] {
  const remoteMcp = allTools.filter((t) => t.serverId !== BUILTIN_TOOL_SERVER_ID);
  const builtins = allTools.filter((t) => t.serverId === BUILTIN_TOOL_SERVER_ID);

  if (mode === 'plugin_builder') {
    const selected = builtins.filter((t) => PLUGIN_MODE_TOOLS.has(t.toolName));
    return [...selected, ...remoteMcp];
  }

  if (mode === 'data_ops') {
    // Keep all local data CRUD tools + web search, skip heavy plugin source/data tools unless asked
    const selected = builtins.filter(
      (t) =>
        t.toolName !== 'zest_plugin_plan' &&
        t.toolName !== 'zest_plugin_get' &&
        t.toolName !== 'zest_plugin_save' &&
        t.toolName !== 'zest_plugin_patch' &&
        t.toolName !== 'zest_plugin_rollback' &&
        t.toolName !== 'zest_plugin_delete' &&
        t.toolName !== 'zest_plugin_data_get' &&
        t.toolName !== 'zest_plugin_data_set'
    );
    return [...selected, ...remoteMcp];
  }

  const selected = builtins.filter((t) => CHAT_CORE_TOOLS.has(t.toolName));
  return [...selected, ...remoteMcp];
}

export const PLUGIN_BUILDER_SKILL_PROMPT = [
  '【Zest 微插件工程 Harness（完整版闭环 · 先规划再写）】',
  '1. 开发新插件工作流（必须严格按顺序执行）：',
  '   - 第一步（先规划）：调用 **`zest_plugin_plan`**，明确数据结构（`storageKeys`）、最小权限（`permissions`）、页面分区（`uiSections`）和交互检查清单（`checks`）。',
  '   - 第二步（写完整代码）：调用 **`zest_plugin_save`** 保存单文件 HTML（含 `<style>`、语义化 DOM 与 `<script>`）。',
  '   - 第三步（自动验证与自修）：`zest_plugin_save` / `zest_plugin_patch` 会自动执行 **静态规则检查 + JS 语法校验 + 无头沙箱加载 & DOM 非空 & 按钮交互冒烟测试**。若返回 `PLUGIN_VERIFY_FAILED`，说明代码已被拦截未保存——**必须立即逐条修复并优先用 `zest_plugin_patch` 局部修改重验，直到自检通过！**',
  '2. 修改/修复已有插件工作流（增量优先，不要整篇重写）：',
  '   - 第一步：先调用 **`zest_plugin_get(id)`** 读取真实源码与存储结构。',
  '   - 第二步：小改动/修 Bug **优先调用 `zest_plugin_patch(id, edits)`** 做精确 Search & Replace 局部替换（更快、不会写丢原有功能）；只有彻底重构才用 `zest_plugin_save`。',
  '   - 如用户想恢复上一个版本，可直接调用 **`zest_plugin_rollback(id)`**。',
  '3. 沙箱红线（踩任何一条都会直接报错拦截）：',
  '   - 严禁使用 `localStorage` / `sessionStorage`（srcDoc 沙箱抛 SecurityError），必须用异步 `await window.cca.storage.get(key)` / `await window.cca.storage.set(key, value)` / `await window.cca.storage.getAll()`。',
  '   - 严禁使用 `window.cca.ui.toast`（正确 API 是 **`window.cca.toast("文案")`**）。',
  '   - 严禁调用浏览器原生 `alert()` / `confirm()` / `prompt()`（沙箱无弹窗权限），请用 `window.cca.toast(...)` 或页面内自绘确认条。',
  '   - 严禁任何外网 `<script src="http...">` / `<link href="http...">` / `fetch("http...")` / `XMLHttpRequest`（严格 CSP 拦截）。所有图标用 inline SVG 或 emoji，所有样式与逻辑内联。',
  '   - 所有 `window.cca.*` API 都返回 Promise，读写数据时务必写在 `async` 函数内并 `await`；不要使用顶层 `await`。',
  '4. 准确 `window.cca` SDK 速查：',
  '   - 免权限：`window.cca.toast(text)`、`window.cca.storage.get/set/remove/getAll`、`window.cca.clipboard.write/read`、`window.cca.ledger.query/add`、`window.cca.capabilities.list()`',
  '   - 存储规范：`window.cca.storage.set(key, val)` 支持直接存原生数组/对象（无需手动 `JSON.stringify`）；读取时建议兼容 `typeof raw === "string" ? JSON.parse(raw) : raw`。',
  '   - 需 `permissions:["reminders"]`：`window.cca.reminders.list/add/update/complete/delete`、`window.cca.plans.list/add/update/complete/delete`',
  '   - 需 `permissions:["agenda"]`（低风险，自动批准）：`window.cca.agenda.publish(items)` / `window.cca.agenda.clear()` / `window.cca.agenda.list()`；凡是「一日编排 / 课表 / 日程 / 时间轴」类插件，每次增删改时间项后必须调用 `window.cca.agenda.publish(items)` 同步到今日安排总表，每项含 `{ title, startTime("HH:MM"或ISO), endTime?, location?, bring?:string[], note?, priority? }`，这样 Zest 才能自动提前提醒用户。',
  '   - 需 `permissions:["inbox.read"]`：`window.cca.pickups.list/add/collect`、`window.cca.sms.list()`',
  '   - 需 `permissions:["plugins.bridge"]`：`window.cca.bus.emit(topic, payload)`、`window.cca.bus.on(topic, fn)`',
  '   - 默认 `permissions` 传 `["notify"]`（只有确实用到提醒/短信等能力才声明对应权限）。',
  '5. 内置 Zest UI Kit 颜值设计系统（优先使用，省 token 且深浅色自动完美适配）：',
  '   - 布局容器：`.z-page`（自动居中+底部安全区）、`.z-stack`、`.z-row`、`.z-between`、`.z-grid-2`、`.z-header`、`.z-title`、`.z-sub`、`.z-section-title`、`.z-divider`、`.z-empty`、`.z-bar`、`.z-fab`',
  '   - 卡片与数字：`.z-card`（圆角卡片+轻阴影）、`.z-card-muted`、`.z-hero`（主摘要柔和底色卡）、`.z-num`（等宽数字对齐）',
  '   - 交互控件：`.z-btn`、`.z-btn-primary`、`.z-btn-soft`、`.z-btn-ghost`、`.z-btn-danger`、`.z-btn-sm`、`.z-btn-icon`、`.z-chip`（配 `-accent/-ok/-amber/-danger`）、`.z-tabs` / `.z-tab.active`、`.z-input` / `.z-textarea` / `.z-select`、`.z-check` / `.z-check.done`、`.z-dot-live`',
  '   - 审美护栏：推荐骨架「顶部 Hero 摘要卡 → 分段筛选/日期条 → 圆角卡片列表 → 底部轻量输入栏」；严禁硬编码 `#000` / `#fff` 背景或文字色、严禁粗框老式表格和刺眼彩虹渐变。',
  '6. 真数据渲染自检与排障（打破黑箱）：',
  '   - `zest_plugin_save` / `zest_plugin_patch` / `zest_plugin_data_set` 都会自动在只读 Dry-Run 沙箱中加载真实 `storage` 并返回【真数据沙箱预览】（实际读取的 key + 真实可见文本 + 390px 布局/热区/对比度警告）。',
  '   - 若写入数据后预览文本未出现刚写的内容、或提示 `未命中` / 报错 / 横向溢出，**必须立即排查修复**（也可随时调用 `zest_plugin_inspect(id, theme?)` 主动复查浅色/深色效果），不要盲目向用户宣称“已存好”。',
  '   - `zest_plugin_get` 会携带 `runtimeTelemetry`（用户上次真实打开插件时读取过的 `storageReads` 与 `recentErrors`），排查问题时先看它。',
  '7. 健壮性收尾：',
  '   - 直接继承宿主主题变量：`--bg`、`--surface`、`--surface-elevated`、`--border`、`--text`、`--text-muted`、`--accent`、`--ok`、`--danger`。',
  '   - 大点击热区（按钮 >= 34px，推荐 42px）、留白舒适、适配深浅色模式。',
  '   - 用 `try { ... } catch (err) { window.cca.toast("出错：" + err.message); }` 包裹异步初始化函数 `init()`。',
].join('\n');
