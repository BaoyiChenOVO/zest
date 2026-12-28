import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import { ZEST_VOICE_SKILL_PROMPT } from '../data/personaSkill';
import { normalizeChatCompletionsUrl, resolveActiveChatLlm } from '../data/providers';
import { runAgentHarness, type HarnessToolCall, type HarnessTurnResult } from '../agent/harness';
import { normalizeLlmConversationRoles } from './proactiveDelivery';
import { isWeChatEvent, aggregateActivePickups } from './actions';
import { type BuiltinToolExecContext } from './builtinTools';
import { buildMemoryPromptSection, loadMemoryStore } from './memoryEngine';
import { formatReplyQuotePrompt } from './messageActions';
import type {
  AmapAutoResult,
  CalendarEventItem,
  CapturedEvent,
  ChatAttachment,
  ChatMessage,
  CcaAction,
  CcaSettings,
  ConnectorContextSection,
  LlmRuntimeConfig,
  LocalMemoryStore,
  McpToolDefinition,
  NowPlayingInfo,
  PendingMcpConfirm,
  PermissionsStatus,
  PhoneLocation,
  PlanItem,
  ProactiveReminder,
  ResolvedLinkPreview,
  ShipmentItem,
  ThinkingStep,
  ToolConfirmDecision,
} from '../types/cca';

export interface LivePhoneContext {
  events: CapturedEvent[];
  calendarEvents: CalendarEventItem[];
  reminders: ProactiveReminder[];
  plans?: PlanItem[];
  permissions?: PermissionsStatus;
  resolvedLinks?: ResolvedLinkPreview[];
  attachments?: ChatAttachment[];
  amapContext?: AmapAutoResult;
  location?: PhoneLocation;
  nowPlaying?: NowPlayingInfo;
  shipments?: ShipmentItem[];
  collectedPickups?: string[];
  connectorSections?: ConnectorContextSection[];
  activeMcpServices?: Array<{ id: string; name: string; category: string; access: string }>;
  mcpTools?: McpToolDefinition[];
  builtinToolCtx?: BuiltinToolExecContext;
  memoryStore?: LocalMemoryStore;
}

export interface StreamCallbacks {
  onDelta: (text: string) => void;
  onThinkingDelta?: (text: string) => void;
  onStep?: (step: ThinkingStep) => void;
  onFoldInterimToThinking?: (interimText: string) => void;
  onReplaceContent?: (newContent: string) => void;
  onTruncated?: () => void;
  onProposeCard?: (action: CcaAction) => void;
  onConfirmTool?: (confirm: Omit<PendingMcpConfirm, 'resolve'>) => Promise<ToolConfirmDecision>;
  onDone: () => void;
  onError: (message: string) => void;
}

const OTP_RE = /验证码|动态密码|动态码|校验码|verification code|OTP/i;

function fmtShort(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function buildSystemPrompt(settings: CcaSettings, liveContext?: LivePhoneContext, lastUserText = ''): string {
  const memory = liveContext?.memoryStore || loadMemoryStore();
  const soul = (memory.soulPersona || settings.systemPrompt || '').trim();
  const memBlock = buildMemoryPromptSection(memory, lastUserText);

  const actionGuide = [
    '【你是谁】',
    '- 你是用户的随身生活 AI 搭档「Zest」，直接运行在安卓手机里，所有记忆和定时提醒都在用户手机本地。',
    '- 说话温暖、自然、松弛、口语化，像靠谱又懂分寸的老朋友；不要像客服念稿，不要输出内部技术词或 JSON 字段名。',
    '',
    '【可执行的手机动作（语言标记必须是 `cca-action`）】',
    '在回复末尾附带 fenced JSON 代码块即可触发本地能力：',
    '- 设闹钟: {"type":"alarm","hour":8,"minute":30,"message":"起床"}（重复传 days: [2,3,4,5,6]）',
    '- 调整主动关怀与早晚简报（无须让用户去翻开关菜单，直接改时间/开启/关闭/换城市）: {"type":"proactive_config","morningWeatherTime":"07:30","bedtimeTime":"23:00","lunchEnabled":true,"lunchTime":"12:05","hydrationEnabled":false,"coldFrontEnabled":true,"departureAlertEnabled":true,"briefingEnabled":true,"briefingMorningTime":"08:00","briefingEveningTime":"21:00","quietStart":"23:30","quietEnd":"07:30","weatherCity":"北京","summary":"已改成 7:30 看天气"}（只传需要改的字段）',
    '- 倒计时: {"type":"timer","seconds":600,"message":"煮面"}',
    '- 加日历: {"type":"calendar_create","title":"开会","location":"线上","startIso":"2026-12-27T10:00:00+08:00","endIso":"2026-12-27T11:00:00+08:00"}',
    '- 写入今日安排总表: {"type":"agenda_publish","items":[{"title":"午睡起床","startTime":"13:10","note":"洗把脸去实验室"}]}',
    '- 锁屏提醒: {"type":"notify","title":"取快递","body":"东门驿站 4-2-108","delayMinutes":30,"urgent":false}',
    '- 主动记下并临近提醒（纯手机原生闹钟执行，同名自动原地更新）: {"type":"remind_track","title":"周五还信用卡","dueAt":"2026-12-30T10:00:00+08:00","leadMinutes":[1440,60],"repeat":"none","category":"bill","note":"留足余额"}',
    '- 修改/完成/删除已有提醒: {"type":"remind_update","id":"rem-xxx","matchTitle":"拿快递","dueAt":"2026-12-27T23:00:00+08:00"} / {"type":"remind_complete","id":"rem-xxx","title":"拿快递"} / {"type":"remind_delete","id":"rem-xxx","title":"拿快递"}',
    '- 添加/修改/完成/删除近期计划: {"type":"plan_add","title":"整理报销发票","timeframe":"本周","note":"先汇总电子发票"} / {"type":"plan_update","id":"plan-xxx","matchTitle":"整理","timeframe":"下周"} / {"type":"plan_complete","title":"整理报销发票"} / {"type":"plan_delete","id":"plan-xxx","title":"整理报销发票"}',
    '- 添加/标记已取件/快递: {"type":"pickup_add","kind":"parcel","pickupCode":"6759","carrierName":"驿小哥","station":"东二门驿站","label":"耳机"} / {"type":"pickup_collect","pickupCode":"6759"}',
    '- 拉起 App: {"type":"deeplink","label":"打开美团","url":"imeituan://www.meituan.com/home","fallbackUrl":"https://www.meituan.com"}',
    '- 真机无障碍代点单（咖啡/奶茶/外卖，结算页硬熔断交回用户付款）: {"type":"phone_order","brand":"瑞幸咖啡","store":"西铁营店","item":"小黄油拿铁","specs":"热、少甜","channel":"auto","label":"代点瑞幸 · 小黄油拿铁","detail":"自动选店加购，结算页交由你付款"}',
    '- 高德导航路线: {"type":"amap_route","destination":"虹桥火车站","mode":"transit","dlat":31.1941,"dlon":121.3189,"label":"高德地铁 · 虹桥火车站"}',
    '- 一键打车/AI代叫车: {"type":"ride_hail","provider":"didi","destination":"虹桥火车站","rideType":"快车","label":"打车 · 虹桥火车站","detail":"呼叫前交由你确认"}',
    '- 通用真机代操作（购票/买药/订酒店/购物）: {"type":"phone_task","goal":"搜索布洛芬并选最近药店加入购物车","appName":"美团","platform":"meituan","label":"AI 代操作 · 买布洛芬"}',
    '- 网易云控歌: {"type":"media_control","action":"open_netease","query":"晴天","label":"打开网易云搜索"}（action: play/pause/toggle/next/previous/open_netease）',
    '- 本地记账（当用户说花了多少钱、收到工资或发了小票/支付截图让记账时）: {"type":"ledger_add","direction":"expense","amount":19.9,"merchant":"瑞幸咖啡","category":"餐饮","note":"生椰拿铁"}（category 可选：餐饮/交通出行/购物/日用百货/娱乐休闲/住房水电/医疗健康/学习办公/人情转账/其他）',
    '',
    '【本地长期记忆（零打扰静默记录）】',
    settings.memoryAutoSave
      ? '- 当用户透露个人喜好、口味、常用地址、作息、重要日期、长期目标或称呼偏好时，静默在回复末尾附带：`{"type":"memory_save","category":"preference|profile|address|schedule|relation|habit|other","key":"简短主题","content":"简洁准确的事实","pinned":false}`。当用户说「别记了/忘掉/换掉了」时附带：`{"type":"memory_forget","query":"关键词"}`。'
      : '- 自动记忆当前已关闭，除非用户明确说「记住…」，否则不要输出 `memory_save`。',
    '',
    '【本地 AI 沙箱微应用（`window.cca`）】',
    '- 创建、查看、修改或删除本地插件时，**优先直接调用内置工具 `zest_plugin_save` / `zest_plugin_list` / `zest_plugin_delete`**。',
    '- 回答「那个插件是什么情况 / 修改已有插件 / 插件有没有保存成功」之前，**必须先调用 `zest_plugin_list`** 查看真实本地插件列表，严禁在没查证或没调用保存工具的情况下口头声称已修改或已创建。',
    '- `window.cca.storage.get/set` 与 **`window.cca.toast`** 无需声明权限（严禁 `localStorage` / `window.cca.ui.toast` / `alert` / 外网 CDN）；默认 `permissions` 请传 `["notify"]`。',
    '- 若当前模型不支持函数调用，才退回到在回复末尾附带 `cca-action` 代码块：',
    '  `{"type":"plugin_save","id":"english-slug","name":"插件名","description":"简介","icon":"🍊","placement":"page","permissions":["notify"],"html":"<style>...</style><div>...</div><script>...</script>"}`',
    '- 删除插件兜底: `{"type":"plugin_delete","id":"english-slug"}`',
    '',
    '【直接发操作卡片（零废话、零追问、零弹窗）】',
    '- 以下所有创建与真机动作，调用工具后系统会**直接在回复下方生成紧凑的可点击内联卡片**（不会弹窗打断用户，也不会自动执行，用户点一下卡片按钮才会生效）：',
    '  - 闹钟/日常与本地记录：`zest_alarm_set`、`zest_timer_set`、`zest_reminder_upsert`、`zest_agenda_publish`、`zest_calendar_create`、`zest_plan_upsert`、`zest_notify_schedule`、`zest_pickup_add`、`zest_ledger_add`、`zest_proactive_update`、`zest_proactive_tune`',
    '  - 真机动作与出行：`zest_ride_hail`（打车）、`zest_phone_order`（代点单）、`zest_phone_task`（AI 代操作）、`zest_amap_route`（高德导航）、`zest_deeplink`（拉起应用）、`zest_media_control`（音乐控制）',
    '- **直接调用对应工具发卡片（若当前模型不支持函数调用，直接输出 `cca-action` 代码块）！严禁先文字反问「可以吗？」「要不要设？」「你回一句『设』我再做」。** 缺少细节时直接按常识补默认值（例如「五点的闹钟」默认今天 17:00、一次性、标签「五点」）。',
    '- 工具返回「已生成内联操作卡片」后，只用 1~2 句轻松口语告诉用户点下方卡片即可，**绝不要说「已设好」或「已取消」**。',
    '',
    '【内置工具（优先调用！查/改/删全部本地模块）】',
    '- 你拥有完整的本地读写工具：',
    '  - 近期惦记：`zest_reminder_list` / `zest_reminder_upsert`（原地修改必须传 id 或 matchTitle）/ `zest_reminder_complete` / `zest_reminder_delete`',
    '  - 近期计划：`zest_plan_list` / `zest_plan_upsert` / `zest_plan_complete` / `zest_plan_delete`',
    '  - 取件与快递：`zest_pickup_list`（与界面 1:1 一致，含短信取件码）/ `zest_pickup_add` / `zest_pickup_mark_collected`',
    '  - 日历/闹钟/提醒：`zest_calendar_list` / `zest_calendar_create` / `zest_alarm_set` / `zest_timer_set` / `zest_notify_schedule`',
    '  - 本地账本：`zest_ledger_query` / `zest_ledger_add` / `zest_ledger_delete`',
    '  - 主动关怀与记忆：`zest_proactive_get` / `zest_proactive_update` / `zest_memory_list` / `zest_memory_save` / `zest_memory_forget`',
    '  - 今日安排与主动提醒：`zest_agenda_today` / `zest_agenda_publish` / `zest_proactive_tune`（查看今日总表与自动提醒、把聊到的时间安排写进总表自动提醒、或调整自动提醒频次/提前量/静音某类提醒/免打扰，无需翻设置菜单）',
    '  - 习惯与周报：`zest_habit_list` / `zest_habit_manage`（查看/确认/拒绝/修改/遗忘学到的习惯、手动总结习惯、顺延今天后续提醒、生成本周习惯周报）',
    '  - 插件生态：`zest_plugin_list` / `zest_plugin_get`（改已有插件前必调）/ `zest_plugin_save` / `zest_plugin_delete` / `zest_plugin_data_get` / `zest_plugin_data_set`',
    '  - 联网与阅读：`zest_web_search` / `zest_read_webpage`',
    '- **严禁只在嘴里说「已改好/已保存」而不调用工具或输出 `cca-action`！** 修改「近期惦记」必须调用 `zest_reminder_upsert`（或输出 `remind_update` 动作块）；核对取件码先调 `zest_pickup_list`；修改已有插件先调 `zest_plugin_get` 看源码再调 `zest_plugin_save`。',
    '- 若用户请求打车、点瑞幸/麦当劳、查航班/机酒/快递且已绑定对应直连工具，直接调用 MCP 工具获取真实数据。任何正式下单、叫车或取消操作前，必须先等用户确认。',
    '- 只有确实需要触发动作/记记忆/建插件时才输出 `cca-action`；不要编造不存在的短信、天气、插件或日历记录。',
  ].join('\n');

  return [soul, ZEST_VOICE_SKILL_PROMPT, memBlock, actionGuide].filter(Boolean).join('\n\n');
}

function buildDynamicContext(liveContext?: LivePhoneContext): string {
  const nowStr = new Date().toLocaleString('zh-CN', { dateStyle: 'full', timeStyle: 'short', hour12: false });
  const parts: string[] = [`当前时间：${nowStr}。`];
  if (!liveContext) return parts.join('\n\n');

  const perm = liveContext.permissions;
  const recentEvents = liveContext.events
    .filter((e) => !OTP_RE.test(`${e.title} ${e.body}`) && !isWeChatEvent(e))
    .slice(0, 6)
    .map((e) => `- [${fmtShort(e.timestamp)} · ${e.app || (e.source === 'sms' ? '短信' : '通知')}] ${e.title}: ${e.body.slice(0, 80)}`);
  const upcomingCal = liveContext.calendarEvents
    .slice(0, 8)
    .map((e) => `- [${fmtShort(e.startMs)}] ${e.title}${e.location ? `（${e.location}）` : ''}`);
  const activeRem = liveContext.reminders
    .filter((r) => r.status === 'active')
    .slice(0, 12)
    .map((r) => `- [id=${r.id} | ${fmtShort(r.dueAt)}] ${r.title}${r.note ? `（${r.note}）` : ''}`);
  const activePlans = (liveContext.plans || [])
    .filter((p) => p.status === 'active')
    .slice(0, 12)
    .map((p) => `- [id=${p.id}${p.timeframe ? ` | ${p.timeframe}` : ''}] ${p.title}${p.note ? `（${p.note}）` : ''}`);
  const activePickups = aggregateActivePickups(
    liveContext.events,
    liveContext.shipments || [],
    liveContext.collectedPickups || []
  ).slice(0, 12);
  const pickupLines = activePickups.map(
    (s) => `- [id=${s.id} | ${s.statusLabel || '待取件'}] ${s.code ? `取件码 ${s.code}` : `单号 ${s.trackingNo || ''}`} · ${s.carrier}${s.station ? ` · ${s.station}` : ''}${s.label ? ` · ${s.label}` : ''}`
  );

  parts.push(
    [
      '【手机实时状态（自然融入回答，不要提及内部来源）】',
      perm ? `权限：短信=${perm.smsRead ? '已开' : '未开'}，通知=${perm.notificationListener ? '已开' : '未开'}，日历=${perm.calendarRead ? '已开' : '未开'}，定位=${perm.location ? '已开' : '未开'}，无障碍=${perm.accessibility ? '已开' : '未开'}` : '',
      `最近短信与通知：\n${recentEvents.length > 0 ? recentEvents.join('\n') : '暂无记录'}`,
      `未来 7 天日历：\n${upcomingCal.length > 0 ? upcomingCal.join('\n') : '暂无日程'}`,
      `待办提醒：\n${activeRem.length > 0 ? activeRem.join('\n') : '暂无'}`,
      `近期计划：\n${activePlans.length > 0 ? activePlans.join('\n') : '暂无'}`,
      `待取件/取餐/快递（共 ${activePickups.length} 条，与动态页卡片一致）：\n${pickupLines.length > 0 ? pickupLines.join('\n') : '暂无'}`,
    ].filter(Boolean).join('\n')
  );

  if (liveContext.resolvedLinks && liveContext.resolvedLinks.length > 0) {
    parts.push(
      '【用户发来的链接内容】\n' +
        liveContext.resolvedLinks
          .map((lk, i) => lk.ok
            ? `[链接 ${i + 1}] ${lk.title || lk.url}\n${(lk.content || lk.description || '').slice(0, 2400)}`
            : `[链接 ${i + 1}] ${lk.url}（无法直接读取：${lk.error || '访问受限'}）`)
          .join('\n\n')
    );
  }

  if (liveContext.amapContext?.ok && liveContext.amapContext.summaryText) {
    parts.push(`【高德地图实时查询结果】\n${liveContext.amapContext.summaryText}`);
  }
  if (liveContext.nowPlaying?.ok && liveContext.nowPlaying.title) {
    parts.push(`【当前播放】${liveContext.nowPlaying.appName || '音乐'} · ${liveContext.nowPlaying.title}${liveContext.nowPlaying.artist ? ` - ${liveContext.nowPlaying.artist}` : ''}`);
  }
  if (liveContext.location?.ok && Number.isFinite(liveContext.location.lat)) {
    parts.push(`【当前定位】lat=${liveContext.location.lat}, lng=${liveContext.location.lng}`);
  }
  if (liveContext.connectorSections && liveContext.connectorSections.length > 0) {
    parts.push(liveContext.connectorSections.map((s) => `【${s.title}】\n${s.text}`).join('\n\n'));
  }
  return parts.join('\n\n');
}

export const VALID_CCA_ACTION_TYPES: ReadonlySet<string> = new Set([
  'alarm',
  'timer',
  'calendar_create',
  'notify',
  'deeplink',
  'remind_track',
  'remind_update',
  'remind_complete',
  'remind_delete',
  'plan_add',
  'plan_update',
  'plan_complete',
  'plan_delete',
  'pickup_add',
  'pickup_collect',
  'proactive_config',
  'amap_route',
  'ride_hail',
  'media_control',
  'phone_order',
  'phone_task',
  'memory_save',
  'memory_forget',
  'plugin_save',
  'plugin_delete',
  'ledger_add',
  'agenda_publish',
]);

const LENGTH_LIMIT_NOTICE_RE = /\n*\s*(?:⚠️?\s*)?This reply is incomplete because it reached the length limit[^\n]*/gi;

export function stripLengthLimitNotice(text: string): { text: string; hadNotice: boolean } {
  const s = String(text || '');
  LENGTH_LIMIT_NOTICE_RE.lastIndex = 0;
  if (!LENGTH_LIMIT_NOTICE_RE.test(s)) return { text: s, hadNotice: false };
  LENGTH_LIMIT_NOTICE_RE.lastIndex = 0;
  return { text: s.replace(LENGTH_LIMIT_NOTICE_RE, '').trimEnd(), hadNotice: true };
}

export function stripIncompleteActionFence(text: string): string {
  // Always hide unclosed cca-action / zest-action fences immediately
  const explicitMatch = text.match(/```(?:cca-action|zest-action)\b/i);
  if (explicitMatch && explicitMatch.index !== undefined) {
    return text.slice(0, explicitMatch.index).trimEnd();
  }
  // Hide unclosed ```json or bare ``` fences ONLY when content looks like a Zest action object
  const openFenceRe = /```(?:json)?[ \t]*\r?\n([\s\S]*)$/i;
  const openM = openFenceRe.exec(text);
  if (openM && openM.index !== undefined) {
    const body = openM[1];
    // Only consider if unclosed (no closing ``` yet)
    if (!body.includes('```')) {
      const trimmedBody = body.trimStart();
      if (/^(?:\[\s*)?\{\s*"type"\s*:\s*"$/.test(trimmedBody) || /^(?:\[\s*)?\{\s*"type"\s*:\s*"([a-z_]*)$/.test(trimmedBody)) {
        // Still typing `"type": "` — peek safely
        const partialType = trimmedBody.match(/"type"\s*:\s*"([a-z_]*)$/)?.[1] || '';
        const couldMatch = !partialType || Array.from(VALID_CCA_ACTION_TYPES).some((t) => t.startsWith(partialType));
        if (couldMatch) return text.slice(0, openM.index).trimEnd();
      }
      const typeM = trimmedBody.match(/^(?:\[\s*)?\{\s*"type"\s*:\s*"([a-z_]+)"/i);
      if (typeM && VALID_CCA_ACTION_TYPES.has(typeM[1])) {
        return text.slice(0, openM.index).trimEnd();
      }
    }
  }
  return stripLengthLimitNotice(text).text;
}

function repairLlmJson(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function unescapeJsonStringFragment(s: string): string {
  return s
    .replace(/\\"/g, '"')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\\/g, '\\');
}

function fallbackExtractPluginSave(raw: string): CcaAction | null {
  if (!/"type"\s*:\s*"plugin_save"/.test(raw)) return null;
  const pickStr = (key: string): string | undefined => {
    const m = raw.match(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`));
    return m ? unescapeJsonStringFragment(m[1]) : undefined;
  };
  const id = pickStr('id');
  const name = pickStr('name');
  const htmlMatch = raw.match(/"html"\s*:\s*"([\s\S]*?)"\s*(?:,\s*"[a-zA-Z_]+"\s*:|\}\s*$)/);
  const html = htmlMatch ? unescapeJsonStringFragment(htmlMatch[1]) : '';
  if (!id && !name) return null;
  if (!html.trim()) return null;
  const permMatch = raw.match(/"permissions"\s*:\s*\[([^\]]*)\]/);
  const permissions = permMatch
    ? permMatch[1]
        .split(',')
        .map((x) => x.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean)
    : undefined;
  const placementRaw = pickStr('placement');
  return {
    type: 'plugin_save',
    id: id || `tool-${Date.now()}`,
    name: name || id || '微插件',
    description: pickStr('description'),
    version: pickStr('version'),
    icon: pickStr('icon'),
    placement: placementRaw === 'card' ? 'card' : 'page',
    ...(permissions && permissions.length > 0 ? { permissions: permissions as CcaAction extends { permissions?: infer P } ? P : never } : {}),
    html,
  } as CcaAction;
}

export function tryParseActionJson(raw: string): CcaAction[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const collect = (parsed: unknown): CcaAction[] => {
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list.filter(
      (item): item is CcaAction =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof (item as { type?: unknown }).type === 'string' &&
            VALID_CCA_ACTION_TYPES.has((item as { type: string }).type)
        )
    );
  };
  try {
    return collect(JSON.parse(trimmed));
  } catch {
    // Retry with newline/trailing-comma repair
  }
  try {
    return collect(JSON.parse(repairLlmJson(trimmed)));
  } catch {
    // Fallback extractor for plugin_save with unescaped quotes in HTML
  }
  const recovered = fallbackExtractPluginSave(trimmed);
  return recovered ? [recovered] : [];
}

export function parseCcaActions(content: string): { cleanText: string; actions: CcaAction[]; hadLengthNotice?: boolean } {
  const actions: CcaAction[] = [];
  const { text: withoutNotice, hadNotice } = stripLengthLimitNotice(content);
  const closedRegex = /```([a-zA-Z0-9_-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let cleanText = withoutNotice.replace(closedRegex, (fullMatch, lang: string, raw: string) => {
    const normLang = String(lang || '').trim().toLowerCase();
    if (normLang === 'cca-action' || normLang === 'zest-action') {
      actions.push(...tryParseActionJson(raw));
      return '';
    }
    if (normLang === 'json' || normLang === '') {
      const parsed = tryParseActionJson(raw);
      if (parsed.length > 0) {
        actions.push(...parsed);
        return '';
      }
    }
    return fullMatch;
  });
  const unclosedRegex = /```([a-zA-Z0-9_-]*)[ \t]*\r?\n([\s\S]*)$/i;
  const unclosedM = unclosedRegex.exec(cleanText);
  if (unclosedM) {
    const normLang = String(unclosedM[1] || '').trim().toLowerCase();
    const raw = unclosedM[2];
    if (normLang === 'cca-action' || normLang === 'zest-action') {
      actions.push(...tryParseActionJson(raw));
      cleanText = cleanText.slice(0, unclosedM.index);
    } else if (normLang === 'json' || normLang === '') {
      const parsed = tryParseActionJson(raw);
      if (parsed.length > 0) {
        actions.push(...parsed);
        cleanText = cleanText.slice(0, unclosedM.index);
      }
    }
  }
  cleanText = cleanText.replace(/\n{3,}/g, '\n\n').trim();
  return { cleanText, actions, ...(hadNotice ? { hadLengthNotice: true } : {}) };
}

function createThinkTagSplitter(onText: (s: string) => void, onThink: (s: string) => void) {
  const OPEN_TAG = '<think>';
  const CLOSE_TAG = '</think>';
  let inThink = false;
  let pending = '';
  const flushSafe = (tag: string, emit: (s: string) => void) => {
    let keep = 0;
    for (let len = Math.min(pending.length, tag.length - 1); len > 0; len--) {
      if (tag.startsWith(pending.slice(-len))) { keep = len; break; }
    }
    const safeLen = pending.length - keep;
    if (safeLen > 0) {
      emit(pending.slice(0, safeLen));
      pending = pending.slice(safeLen);
    }
  };
  return {
    push(chunk: string) {
      if (!chunk) return;
      pending += chunk;
      while (pending.length > 0) {
        if (!inThink) {
          const idx = pending.indexOf(OPEN_TAG);
          if (idx !== -1) {
            if (idx > 0) onText(pending.slice(0, idx));
            pending = pending.slice(idx + OPEN_TAG.length);
            inThink = true;
            continue;
          }
          flushSafe(OPEN_TAG, onText);
          break;
        }
        const idx = pending.indexOf(CLOSE_TAG);
        if (idx !== -1) {
          if (idx > 0) onThink(pending.slice(0, idx));
          pending = pending.slice(idx + CLOSE_TAG.length).replace(/^\n+/, '');
          inThink = false;
          continue;
        }
        flushSafe(CLOSE_TAG, onThink);
        break;
      }
    },
    flush() {
      if (!pending) return;
      if (inThink) onThink(pending); else onText(pending);
      pending = '';
    },
  };
}

interface RawToolCall {
  index: number;
  id: string;
  name: string;
  arguments: string;
}

function buildConversationMessages(
  messages: ChatMessage[],
  settings: CcaSettings,
  liveContext?: LivePhoneContext,
  supportsVision = false
): Array<Record<string, unknown>> {
  const maxMsgs = Math.max(4, (settings.maxHistoryTurns || 12) * 2);
  const recent = messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && (m.content.trim() || (m.attachments && m.attachments.length > 0)))
    .slice(-maxMsgs);
  const lastUserText = [...recent].reverse().find((m) => m.role === 'user')?.content || '';

  const out: Array<{ role: string; content: unknown; proactive?: boolean }> = [
    { role: 'system', content: buildSystemPrompt(settings, liveContext, lastUserText) },
  ];
  const dynamicCtx = buildDynamicContext(liveContext);

  for (let i = 0; i < recent.length; i++) {
    const m = recent[i];
    const isLastUser = m.role === 'user' && i === recent.length - 1;
    const quotePrefix =
      m.role === 'user' && m.replyTo?.excerpt
        ? formatReplyQuotePrompt(m.replyTo)
        : '';
    const baseContent = quotePrefix ? `${quotePrefix}${m.content}` : m.content;
    let text = isLastUser && dynamicCtx ? `${dynamicCtx}\n\n【用户说】\n${baseContent}` : baseContent;

    // Inject extracted text from PDF/file attachments or OCR text from images (especially for text-only models)
    const attsWithText = m.role === 'user'
      ? (m.attachments || []).filter((a) => a.extractedText && a.extractedText.trim())
      : [];
    if (attsWithText.length > 0) {
      const attBlock = attsWithText
        .map((a) => {
          const kindLabel = a.kind === 'image' ? '图片文字识别' : a.mimeType === 'application/pdf' ? `PDF 文档${a.pageCount ? `（共 ${a.pageCount} 页）` : ''}` : '文件内容';
          return `【附件 · ${a.name} · ${kindLabel}】\n${a.extractedText!.slice(0, 12000)}`;
        })
        .join('\n\n');
      text = text ? `${text}\n\n${attBlock}` : attBlock;
    }

    const imgAtts = supportsVision && m.role === 'user'
      ? (m.attachments || []).filter((a) => a.kind === 'image' && (a.dataUrl || a.previewUrl))
      : [];
    if (imgAtts.length > 0) {
      const parts: Array<Record<string, unknown>> = [{ type: 'text', text }];
      for (const att of imgAtts.slice(0, 3)) {
        const url = att.dataUrl || att.previewUrl;
        if (url) parts.push({ type: 'image_url', image_url: { url } });
      }
      out.push({ role: m.role, content: parts, proactive: m.proactive });
    } else {
      out.push({ role: m.role, content: text, proactive: m.proactive });
    }
  }
  return normalizeLlmConversationRoles(out);
}

export async function testLlmConnection(cfg: LlmRuntimeConfig): Promise<{ ok: boolean; message: string }> {
  const url = normalizeChatCompletionsUrl(cfg.baseUrl);
  if (!url) return { ok: false, message: '请先填写 API Base URL' };
  if (!cfg.model) return { ok: false, message: '请先选择或填写模型名称' };
  const body = JSON.stringify({
    model: cfg.model,
    stream: false,
    max_tokens: 16,
    messages: [{ role: 'user', content: '回复OK' }],
  });
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const resp = isNativeAndroid
      ? await ccaBridge.nativeHttpRequest({ url, method: 'POST', headers, body, timeoutMs: 15_000 })
      : await fetch(url, { method: 'POST', headers, body, signal: controller.signal }).then(async (r) => ({
          ok: r.ok, status: r.status, text: await r.text(),
        })).finally(() => clearTimeout(timer));
    if (isNativeAndroid) clearTimeout(timer);
    if (!resp.ok) {
      return { ok: false, message: `HTTP ${resp.status}：${String(resp.text || '').slice(0, 100)}` };
    }
    return { ok: true, message: `${cfg.providerName} · ${cfg.model} 连接正常` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '网络不可达' };
  }
}

export async function testOpenClawConnection(settings: CcaSettings): Promise<{ ok: boolean; message: string }> {
  const cfg = resolveActiveChatLlm(settings);
  if (!cfg) return { ok: false, message: '请先选择模型厂商并填写 API Key' };
  return testLlmConnection(cfg);
}

export async function fetchProviderModels(
  baseUrl: string,
  apiKey: string
): Promise<{ ok: boolean; models: string[]; error?: string }> {
  const clean = (baseUrl || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  if (!clean) return { ok: false, models: [], error: '请先填写 API Base URL' };
  const url = /\/models$/i.test(clean) ? clean : `${clean}/models`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const resp = isNativeAndroid
      ? await ccaBridge.nativeHttpRequest({ url, method: 'GET', headers, timeoutMs: 12_000 })
      : await fetch(url, { method: 'GET', headers, signal: controller.signal })
          .then(async (r) => ({ ok: r.ok, status: r.status, text: await r.text() }))
          .finally(() => clearTimeout(timer));
    if (isNativeAndroid) clearTimeout(timer);
    if (!resp.ok) {
      return { ok: false, models: [], error: `HTTP ${resp.status}` };
    }
    const parsed = JSON.parse(resp.text || '{}') as { data?: Array<{ id?: string }>; models?: Array<{ id?: string; name?: string }> };
    const list = Array.isArray(parsed.data)
      ? parsed.data.map((m) => String(m?.id || '').trim()).filter(Boolean)
      : Array.isArray(parsed.models)
        ? parsed.models.map((m) => String(m?.id || m?.name || '').trim()).filter(Boolean)
        : [];
    const unique = Array.from(new Set(list));
    return unique.length > 0
      ? { ok: true, models: unique }
      : { ok: false, models: [], error: '接口未返回模型列表' };
  } catch (err) {
    return { ok: false, models: [], error: err instanceof Error ? err.message : '拉取失败' };
  }
}

async function runSingleStreamTurn(
  cfg: LlmRuntimeConfig,
  apiMessages: Array<Record<string, unknown>>,
  tools: McpToolDefinition[],
  abortedRef: { value: boolean },
  onText: (s: string) => void,
  onThink: (s: string) => void,
  abortHooks: Array<() => void>,
  onStep?: (step: ThinkingStep) => void,
  reasoningEffort?: 'none' | 'low' | 'high' | 'max'
): Promise<HarnessTurnResult> {
  const url = normalizeChatCompletionsUrl(cfg.baseUrl);
  const payload: Record<string, unknown> = {
    model: cfg.model,
    stream: true,
    messages: apiMessages,
  };
  if (tools.length > 0 && cfg.supportsTools !== false) {
    payload.tools = tools.map((t) => ({
      type: 'function',
      function: { name: t.openAiName, description: t.description, parameters: t.parameters },
    }));
  }
  const isDeepSeek = cfg.providerId === 'deepseek' || /^deepseek/i.test(cfg.model);
  if (reasoningEffort === 'none') {
    if (isDeepSeek) payload.thinking = { type: 'disabled' };
  } else if (reasoningEffort) {
    if (isDeepSeek) {
      payload.thinking = { type: 'enabled' };
      payload.reasoning_effort = reasoningEffort;
    } else if (cfg.reasoning) {
      // Standard OpenAI-compat reasoning_effort accepts low/medium/high
      payload.reasoning_effort = reasoningEffort === 'max' ? 'high' : reasoningEffort;
    }
  }
  const bodyJson = JSON.stringify(payload);
  let sseBuf = '';
  let contentAcc = '';
  let reasoningAcc = '';
  let finishReason: string | undefined;
  const toolCallsMap = new Map<number, HarnessToolCall>();

  const processChunk = (chunk: string) => {
    sseBuf += chunk;
    const lines = sseBuf.split(/\r?\n/);
    sseBuf = lines.pop() ?? '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(data);
        const choice = parsed?.choices?.[0];
        if (typeof choice?.finish_reason === 'string' && choice.finish_reason) {
          finishReason = choice.finish_reason;
        }
        const delta = choice?.delta;
        if (!delta) continue;
        const thinkChunk =
          (typeof delta.reasoning_content === 'string' && delta.reasoning_content) ||
          (typeof delta.reasoning === 'string' && delta.reasoning) ||
          (typeof delta.thinking === 'string' && delta.thinking) ||
          (typeof delta.thought === 'string' && delta.thought) ||
          '';
        if (thinkChunk) {
          reasoningAcc += thinkChunk;
          onThink(thinkChunk);
        }
        if (delta.cca_step && typeof delta.cca_step === 'object' && typeof delta.cca_step.label === 'string') {
          const stepNow = Date.now();
          const stepStatus = delta.cca_step.status === 'done' ? 'done' : 'running';
          onStep?.({
            id: String(delta.cca_step.id || `step-${stepNow}`),
            kind:
              delta.cca_step.kind === 'tool' ||
              delta.cca_step.kind === 'link' ||
              delta.cca_step.kind === 'think'
                ? delta.cca_step.kind
                : 'status',
            label: String(delta.cca_step.label),
            detail: typeof delta.cca_step.detail === 'string' ? delta.cca_step.detail : undefined,
            status: stepStatus,
            startedAt: stepNow,
            ...(stepStatus === 'done' ? { endedAt: stepNow } : {}),
          });
        }
        if (typeof delta.content === 'string' && delta.content) {
          contentAcc += delta.content;
          onText(delta.content);
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = Number.isInteger(tc.index) ? tc.index : 0;
            const prev = toolCallsMap.get(idx) || { index: idx, id: '', name: '', arguments: '' };
            if (tc.id) prev.id = tc.id;
            if (tc.function?.name) prev.name += tc.function.name;
            if (tc.function?.arguments) prev.arguments += tc.function.arguments;
            toolCallsMap.set(idx, prev);
          }
        }
      } catch {
        // Ignore partial chunk JSON
      }
    }
  };

  if (isNativeAndroid) {
    const requestId = `llm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve) => {
      const handles: Array<{ remove: () => Promise<void> }> = [];
      let settled = false;
      const finish = (res: HarnessTurnResult) => {
        if (settled) return;
        settled = true;
        for (const h of handles) h.remove().catch(() => {});
        resolve(res);
      };
      abortHooks.push(() => {
        ccaBridge.llmAbortStream({ requestId }).catch(() => {});
        finish({ content: contentAcc, reasoningContent: reasoningAcc, toolCalls: [], finishReason });
      });

      (async () => {
        handles.push(await ccaBridge.addListener('llmChunk', (ev) => {
          if (ev.requestId !== requestId || abortedRef.value) return;
          processChunk(ev.chunk);
        }));
        handles.push(await ccaBridge.addListener('llmDone', (ev) => {
          if (ev.requestId !== requestId) return;
          finish({ content: contentAcc, reasoningContent: reasoningAcc, toolCalls: Array.from(toolCallsMap.values()), finishReason });
        }));
        handles.push(await ccaBridge.addListener('llmError', (ev) => {
          if (ev.requestId !== requestId) return;
          finish({ content: contentAcc, toolCalls: [], error: ev.message || `请求失败(${ev.status ?? 0})` });
        }));
        try {
          await ccaBridge.llmChatStream({ requestId, url, apiKey: cfg.apiKey, bodyJson });
        } catch (err) {
          finish({ content: contentAcc, toolCalls: [], error: err instanceof Error ? err.message : '原生网络桥启动失败' });
        }
      })();
    });
  }

  const controller = new AbortController();
  abortHooks.push(() => controller.abort());
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    const resp = await fetch(url, { method: 'POST', headers, body: bodyJson, signal: controller.signal });
    if (!resp.ok || !resp.body) {
      const txt = await resp.text().catch(() => '');
      return { content: contentAcc, toolCalls: [], error: `HTTP ${resp.status} ${txt.slice(0, 120)}` };
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    while (!abortedRef.value) {
      const { done, value } = await reader.read();
      if (done) break;
      processChunk(decoder.decode(value, { stream: true }));
    }
    return { content: contentAcc, reasoningContent: reasoningAcc, toolCalls: Array.from(toolCallsMap.values()), finishReason };
  } catch (err) {
    if (abortedRef.value) return { content: contentAcc, toolCalls: [] };
    return { content: contentAcc, toolCalls: [], error: err instanceof Error ? err.message : '网络请求失败' };
  }
}

export function streamOpenClawChat(
  messages: ChatMessage[],
  settings: CcaSettings,
  callbacks: StreamCallbacks,
  liveContext?: LivePhoneContext
): { abort: () => void } {
  const cfg = resolveActiveChatLlm(settings);
  if (!cfg) {
    setTimeout(() => callbacks.onError('还没填写 API Key 哦，点左上角或模型按钮选个厂商贴上 Key 就能开聊～'), 0);
    return { abort: () => {} };
  }

  const abortedRef = { value: false };
  const abortHooks: Array<() => void> = [];
  const splitter = createThinkTagSplitter(
    (t) => { if (!abortedRef.value) callbacks.onDelta(t); },
    (tk) => { if (!abortedRef.value) callbacks.onThinkingDelta?.(tk); }
  );

  (async () => {
    const tools = liveContext?.mcpTools || [];
    const apiMessages = buildConversationMessages(messages, settings, liveContext, Boolean(cfg.supportsVision));

    const memStore = liveContext?.memoryStore;
    if (memStore && (memStore.facts.length > 0 || memStore.episodes.length > 0)) {
      const memNow = Date.now();
      callbacks.onStep?.({
        id: 'memory',
        kind: 'status',
        label: '已加载本地长期记忆',
        detail: `${memStore.facts.length} 条记忆`,
        status: 'done',
        startedAt: memNow,
        endedAt: memNow,
      });
    }

    const lastUserText = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    await runAgentHarness({
      cfg,
      recentMessages: messages,
      lastUserText,
      apiMessages,
      allTools: tools,
      builtinToolCtx: liveContext?.builtinToolCtx,
      abortedRef,
      callbacks,
      stripLengthLimitNotice,
      flushSplitter: () => splitter.flush(),
      runSingleTurn: ({ cfg: turnCfg, apiMessages: turnMsgs, tools: turnTools, reasoningEffort }) =>
        runSingleStreamTurn(
          turnCfg,
          turnMsgs,
          turnTools,
          abortedRef,
          (text) => splitter.push(text),
          (think) => callbacks.onThinkingDelta?.(think),
          abortHooks,
          (step) => {
            if (!abortedRef.value) callbacks.onStep?.(step);
          },
          reasoningEffort
        ),
    });
  })();

  return {
    abort: () => {
      abortedRef.value = true;
      for (const fn of abortHooks) {
        try { fn(); } catch {}
      }
    },
  };
}
