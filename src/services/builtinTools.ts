import { ccaBridge } from '../bridge/ccaBridge';
import { DEFAULT_PROACTIVE_CONFIG, STORAGE_KEYS } from '../data/defaults';
import { dispatchBusEvent } from '../plugins/runtime/capabilityBus';
import type {
  CalendarEventItem,
  CapturedEvent,
  CCAPermission,
  CcaSettings,
  CloudConnectorItem,
  InstalledPlugin,
  LedgerCategory,
  McpToolDefinition,
  ProactiveCategory,
  ReminderRepeat,
} from '../types/cca';
import { aggregateActivePickups } from './actions';
import { readWebpageDirect } from './connectors/linkReader';
import { webSearchDirect, type WebSearchConfig, type WebSearchFreshness, type WebSearchProvider } from './connectors/webSearch';
import {
  addShipment,
  completePlanByTitle,
  completeReminder,
  createPlan,
  deletePlanByMatch,
  deleteReminder,
  deleteRemotePlugin,
  fetchPlans,
  fetchPluginData,
  fetchProactiveConfig,
  fetchReminders,
  fetchShipments,
  getLocalPluginByIdSync,
  listLocalPluginsSync,
  markPickupCollectedHub,
  sanitizePluginPermissions,
  saveBriefingConfig,
  savePluginData,
  saveProactiveConfig,
  updatePlan,
  upsertLocalPluginSync,
  upsertReminderByTitle,
} from './hub';
import { addLedgerEntry, deleteLedgerEntry, LEDGER_CATEGORIES } from './ledger';
import {
  deleteMemoryFactFromNative,
  forgetMemoryFact,
  loadMemoryStore,
  saveMemoryStore,
  syncMemoryFactToNative,
  upsertMemoryFact,
} from './memoryEngine';

export const BUILTIN_TOOL_SERVER_ID = '__zest_builtin__';
export const BUILTIN_WEB_SEARCH_TOOL = 'zest_web_search';
export const BUILTIN_READ_WEBPAGE_TOOL = 'zest_read_webpage';
export const BUILTIN_LEDGER_QUERY_TOOL = 'zest_ledger_query';
export const BUILTIN_LEDGER_ADD_TOOL = 'zest_ledger_add';
export const BUILTIN_LEDGER_DELETE_TOOL = 'zest_ledger_delete';
export const BUILTIN_REMINDER_LIST_TOOL = 'zest_reminder_list';
export const BUILTIN_REMINDER_UPSERT_TOOL = 'zest_reminder_upsert';
export const BUILTIN_REMINDER_COMPLETE_TOOL = 'zest_reminder_complete';
export const BUILTIN_REMINDER_DELETE_TOOL = 'zest_reminder_delete';
export const BUILTIN_PLAN_LIST_TOOL = 'zest_plan_list';
export const BUILTIN_PLAN_UPSERT_TOOL = 'zest_plan_upsert';
export const BUILTIN_PLAN_COMPLETE_TOOL = 'zest_plan_complete';
export const BUILTIN_PLAN_DELETE_TOOL = 'zest_plan_delete';
export const BUILTIN_PICKUP_LIST_TOOL = 'zest_pickup_list';
export const BUILTIN_PICKUP_ADD_TOOL = 'zest_pickup_add';
export const BUILTIN_PICKUP_MARK_COLLECTED_TOOL = 'zest_pickup_mark_collected';
export const BUILTIN_CALENDAR_LIST_TOOL = 'zest_calendar_list';
export const BUILTIN_CALENDAR_CREATE_TOOL = 'zest_calendar_create';
export const BUILTIN_ALARM_SET_TOOL = 'zest_alarm_set';
export const BUILTIN_TIMER_SET_TOOL = 'zest_timer_set';
export const BUILTIN_NOTIFY_SCHEDULE_TOOL = 'zest_notify_schedule';
export const BUILTIN_PROACTIVE_GET_TOOL = 'zest_proactive_get';
export const BUILTIN_PROACTIVE_UPDATE_TOOL = 'zest_proactive_update';
export const BUILTIN_MEMORY_LIST_TOOL = 'zest_memory_list';
export const BUILTIN_MEMORY_SAVE_TOOL = 'zest_memory_save';
export const BUILTIN_MEMORY_FORGET_TOOL = 'zest_memory_forget';
export const BUILTIN_PLUGIN_LIST_TOOL = 'zest_plugin_list';
export const BUILTIN_PLUGIN_GET_TOOL = 'zest_plugin_get';
export const BUILTIN_PLUGIN_SAVE_TOOL = 'zest_plugin_save';
export const BUILTIN_PLUGIN_DELETE_TOOL = 'zest_plugin_delete';
export const BUILTIN_PLUGIN_DATA_GET_TOOL = 'zest_plugin_data_get';
export const BUILTIN_PLUGIN_DATA_SET_TOOL = 'zest_plugin_data_set';

// Keep low-risk auto-approval policy unchanged as requested by user
const LOW_RISK_PLUGIN_PERMS = new Set<CCAPermission>(['assistant', 'notify', 'reminders']);

const VALID_REPEATS = new Set<ReminderRepeat>(['none', 'daily', 'weekdays', 'weekends', 'weekly', 'monthly']);
const VALID_CATEGORIES = new Set<ProactiveCategory>([
  'schedule', 'weather', 'sleep', 'parcel', 'health', 'bill', 'travel', 'food', 'briefing', 'habit', 'general', 'other',
]);

export interface BuiltinToolExecContext {
  connectors: CloudConnectorItem[];
  settings?: CcaSettings;
  events?: CapturedEvent[];
  calendarEvents?: CalendarEventItem[];
  collectedPickups?: string[];
  onRemindersChanged?: () => void;
  onPlansChanged?: () => void;
  onPickupsChanged?: () => void;
  onMarkPickupCollected?: (keys: string[]) => void;
  onProactiveChanged?: () => void;
  onLedgerChanged?: () => void;
  onPluginsChanged?: () => void;
  onPluginSaved?: (meta: { id: string; name: string; description?: string; icon?: string; permissions: CCAPermission[]; placement: 'card' | 'page'; html: string }) => void;
  queryLedger?: (params: {
    month?: string;
    startDate?: string;
    endDate?: string;
    category?: string;
    keyword?: string;
    direction?: 'expense' | 'income';
  }) => Promise<string>;
}

function readInstalledPluginsMap(): Map<string, InstalledPlugin> {
  const map = new Map<string, InstalledPlugin>();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.installedPlugins);
    if (!raw) return map;
    const list = JSON.parse(raw) as InstalledPlugin[];
    if (Array.isArray(list)) {
      for (const p of list) {
        if (p && p.id) map.set(p.id, p);
      }
    }
  } catch {
    // ignore storage errors
  }
  return map;
}

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function mkTool(
  toolName: string,
  serverName: string,
  connectorId: string,
  description: string,
  parameters: Record<string, unknown>
): McpToolDefinition {
  return {
    serverId: BUILTIN_TOOL_SERVER_ID,
    serverName,
    connectorId,
    toolName,
    openAiName: toolName,
    description,
    parameters,
    sensitive: false,
    entryUrl: `local://${connectorId}`,
  };
}

export function describeBuiltinToolStep(toolName: string, args: Record<string, unknown>): string {
  const label = typeof args.title === 'string' && args.title.trim()
    ? `「${args.title.trim().slice(0, 14)}」`
    : typeof args.name === 'string' && args.name.trim()
      ? `「${args.name.trim().slice(0, 14)}」`
      : '';
  switch (toolName) {
    case BUILTIN_WEB_SEARCH_TOOL: return `正在联网搜索${typeof args.query === 'string' ? `「${args.query.slice(0, 16)}」` : ''}`;
    case BUILTIN_READ_WEBPAGE_TOOL: return '正在读取网页内容';
    case BUILTIN_LEDGER_QUERY_TOOL: return '正在查询本地账本';
    case BUILTIN_LEDGER_ADD_TOOL: return '正在记一笔账单';
    case BUILTIN_LEDGER_DELETE_TOOL: return '正在删除账单记录';
    case BUILTIN_REMINDER_LIST_TOOL: return '正在查看近期惦记';
    case BUILTIN_REMINDER_UPSERT_TOOL: return `正在更新提醒${label}`;
    case BUILTIN_REMINDER_COMPLETE_TOOL: return `正在完成提醒${label}`;
    case BUILTIN_REMINDER_DELETE_TOOL: return `正在删除提醒${label}`;
    case BUILTIN_PLAN_LIST_TOOL: return '正在查看近期计划';
    case BUILTIN_PLAN_UPSERT_TOOL: return `正在更新计划${label}`;
    case BUILTIN_PLAN_COMPLETE_TOOL: return `正在完成计划${label}`;
    case BUILTIN_PLAN_DELETE_TOOL: return `正在删除计划${label}`;
    case BUILTIN_PICKUP_LIST_TOOL: return '正在核对待取快递与取件码';
    case BUILTIN_PICKUP_ADD_TOOL: return '正在添加快递/取件码';
    case BUILTIN_PICKUP_MARK_COLLECTED_TOOL: return '正在标记已取件';
    case BUILTIN_CALENDAR_LIST_TOOL: return '正在查看系统日历';
    case BUILTIN_CALENDAR_CREATE_TOOL: return `正在写入日历${label}`;
    case BUILTIN_ALARM_SET_TOOL: return '正在设置系统闹钟';
    case BUILTIN_TIMER_SET_TOOL: return '正在启动倒计时';
    case BUILTIN_NOTIFY_SCHEDULE_TOOL: return `正在预约锁屏提醒${label}`;
    case BUILTIN_PROACTIVE_GET_TOOL: return '正在查看主动关怀设置';
    case BUILTIN_PROACTIVE_UPDATE_TOOL: return '正在更新主动关怀设置';
    case BUILTIN_MEMORY_LIST_TOOL: return '正在查阅长期记忆';
    case BUILTIN_MEMORY_SAVE_TOOL: return '正在记住这条信息';
    case BUILTIN_MEMORY_FORGET_TOOL: return '正在清理相关记忆';
    case BUILTIN_PLUGIN_LIST_TOOL: return '正在查看本地插件列表';
    case BUILTIN_PLUGIN_GET_TOOL: return '正在读取插件源码与数据';
    case BUILTIN_PLUGIN_SAVE_TOOL: return `正在保存插件${label}`;
    case BUILTIN_PLUGIN_DELETE_TOOL: return '正在删除本地插件';
    case BUILTIN_PLUGIN_DATA_GET_TOOL: return '正在读取插件存储数据';
    case BUILTIN_PLUGIN_DATA_SET_TOOL: return '正在写入插件存储数据';
    default: return `正在调用 ${toolName}`;
  }
}

export function getWebSearchConfigFromConnectors(connectors: CloudConnectorItem[]): { enabled: boolean; config: WebSearchConfig } {
  const conn = connectors.find((c) => c.id === 'web-search');
  if (conn && conn.access === 'off') {
    return { enabled: false, config: {} };
  }
  const cfg = conn?.config || {};
  const providerRaw = String(cfg.provider || 'auto').trim().toLowerCase();
  const provider: WebSearchProvider =
    providerRaw === 'bocha' || providerRaw === 'tavily' || providerRaw === 'serper' || providerRaw === 'free'
      ? providerRaw
      : 'auto';
  return {
    enabled: true,
    config: {
      provider,
      bochaKey: (cfg.bochaKey || '').trim(),
      tavilyKey: (cfg.tavilyKey || '').trim(),
      serperKey: (cfg.serperKey || '').trim(),
    },
  };
}

export function getEnabledBuiltinTools(connectors: CloudConnectorItem[]): McpToolDefinition[] {
  const tools: McpToolDefinition[] = [];
  const search = getWebSearchConfigFromConnectors(connectors);

  if (search.enabled) {
    tools.push(
      mkTool(
        BUILTIN_WEB_SEARCH_TOOL,
        '联网搜索',
        'web-search',
        '实时联网搜索最新资讯、新闻、攻略、商品价格、百科、政策等。当问题涉及时效性信息、不确定事实或用户要求上网查时必须调用。',
        {
          type: 'object',
          properties: {
            query: { type: 'string', description: '简洁准确的搜索关键词' },
            count: { type: 'number', description: '返回条数（1-8，默认 6）' },
            freshness: {
              type: 'string',
              enum: ['day', 'week', 'month', 'any'],
              description: '时效性过滤：近1天/近1周/近1月/不限',
            },
          },
          required: ['query'],
        }
      )
    );
  }

  tools.push(
    mkTool(
      BUILTIN_READ_WEBPAGE_TOOL,
      '网页阅读器',
      'link-reader',
      '抓取并提取指定 http/https 网页链接的标题与正文 Markdown。',
      {
        type: 'object',
        properties: {
          url: { type: 'string', description: '完整 http/https URL' },
          maxChars: { type: 'number', description: '最多返回字数（默认 5000）' },
        },
        required: ['url'],
      }
    ),
    // --- Reminders (近期惦记) ---
    mkTool(
      BUILTIN_REMINDER_LIST_TOOL,
      '近期惦记',
      'local-reminders',
      '查看用户「近期惦记」里的所有提醒（含 id、标题、到期时间、备注、重复规则、状态）。在回答或修改/删除某条提醒前必须先调用确认真实 id。',
      {
        type: 'object',
        properties: {
          includeDone: { type: 'boolean', description: '是否包含已完成条目（默认 false）' },
        },
      }
    ),
    mkTool(
      BUILTIN_REMINDER_UPSERT_TOOL,
      '近期惦记',
      'local-reminders',
      '新建或原地修改「近期惦记」提醒。修改已有提醒时间/内容时必须传 id 或 matchTitle，会直接原地更新并同步手机原生闹钟，不会产生重复条！',
      {
        type: 'object',
        properties: {
          id: { type: 'string', description: '已有提醒的精确 id（优先传此字段）' },
          matchTitle: { type: 'string', description: '按标题模糊匹配已有未完成提醒（如「拿快递」）' },
          title: { type: 'string', description: '提醒标题' },
          dueAtIso: { type: 'string', description: '到期时间 ISO 8601（带 +08:00 时区，如 2026-12-27T23:00:00+08:00）' },
          leadMinutes: { type: 'array', items: { type: 'number' }, description: '提前提醒分钟数数组，如 [60, 15]' },
          note: { type: 'string', description: '备注细节' },
          repeat: { type: 'string', enum: ['none', 'daily', 'weekdays', 'weekends', 'weekly', 'monthly'] },
          category: { type: 'string', enum: ['schedule', 'weather', 'sleep', 'parcel', 'health', 'bill', 'travel', 'food', 'briefing', 'habit', 'general', 'other'] },
          urgent: { type: 'boolean' },
        },
        required: ['title', 'dueAtIso'],
      }
    ),
    mkTool(
      BUILTIN_REMINDER_COMPLETE_TOOL,
      '近期惦记',
      'local-reminders',
      '将「近期惦记」里的某条提醒标记已完成。',
      {
        type: 'object',
        properties: {
          id: { type: 'string', description: '提醒 id' },
          title: { type: 'string', description: '或按标题匹配' },
        },
      }
    ),
    mkTool(
      BUILTIN_REMINDER_DELETE_TOOL,
      '近期惦记',
      'local-reminders',
      '从「近期惦记」里彻底删除一条提醒并取消对应闹钟。',
      {
        type: 'object',
        properties: {
          id: { type: 'string', description: '提醒 id' },
          title: { type: 'string', description: '或按标题匹配' },
        },
      }
    ),
    // --- Plans (近期计划) ---
    mkTool(
      BUILTIN_PLAN_LIST_TOOL,
      '近期计划',
      'local-plans',
      '查看用户「近期计划」列表（含 id、标题、时间范围、备注、优先级、状态）。',
      {
        type: 'object',
        properties: {
          includeDone: { type: 'boolean', description: '是否包含已完成计划（默认 false）' },
        },
      }
    ),
    mkTool(
      BUILTIN_PLAN_UPSERT_TOOL,
      '近期计划',
      'local-plans',
      '新增或按 id/matchTitle 原地修改「近期计划」。',
      {
        type: 'object',
        properties: {
          id: { type: 'string' },
          matchTitle: { type: 'string' },
          title: { type: 'string' },
          timeframe: { type: 'string', description: '如 本周/月底前/近期' },
          note: { type: 'string' },
          priority: { type: 'string', enum: ['normal', 'high'] },
        },
        required: ['title'],
      }
    ),
    mkTool(
      BUILTIN_PLAN_COMPLETE_TOOL,
      '近期计划',
      'local-plans',
      '将一条近期计划标记已完成。',
      {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
        },
      }
    ),
    mkTool(
      BUILTIN_PLAN_DELETE_TOOL,
      '近期计划',
      'local-plans',
      '删除一条近期计划。',
      {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
        },
      }
    ),
    // --- Pickups & Shipments (取件/取餐/快递) ---
    mkTool(
      BUILTIN_PICKUP_LIST_TOOL,
      '快递取件',
      'local-pickups',
      '汇总当前界面「取件/取餐/快递」卡片里的全部待取件码（包括短信自动提取的取件码与手工添加的快递，与 UI 严格 1:1 一致）。核对取件码前必调！',
      { type: 'object', properties: {} }
    ),
    mkTool(
      BUILTIN_PICKUP_ADD_TOOL,
      '快递取件',
      'local-pickups',
      '添加一条取件码、取餐码或快递运单到「取件/取餐/快递」。',
      {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['parcel', 'locker', 'food', 'shipment'] },
          pickupCode: { type: 'string' },
          trackingNo: { type: 'string' },
          carrierName: { type: 'string' },
          station: { type: 'string' },
          deadline: { type: 'string' },
          label: { type: 'string' },
          note: { type: 'string' },
        },
      }
    ),
    mkTool(
      BUILTIN_PICKUP_MARK_COLLECTED_TOOL,
      '快递取件',
      'local-pickups',
      '把一个或多个取件码/快递标记为「已取件」，同步从界面待取列表移除。',
      {
        type: 'object',
        properties: {
          ids: { type: 'array', items: { type: 'string' }, description: '事件或快递 id 数组' },
          codes: { type: 'array', items: { type: 'string' }, description: '取件码或运单号数组（如 ["3-3-6877", "6759"]）' },
        },
      }
    ),
    // --- Calendar, Alarm, Timer, Notify ---
    mkTool(
      BUILTIN_CALENDAR_LIST_TOOL,
      '系统日历',
      'local-calendar',
      '查看未来几天手机系统日历中的日程。',
      {
        type: 'object',
        properties: {
          daysAhead: { type: 'number', description: '向后查看天数（默认 7）' },
        },
      }
    ),
    mkTool(
      BUILTIN_CALENDAR_CREATE_TOOL,
      '系统日历',
      'local-calendar',
      '在手机系统日历中写入一条日程。',
      {
        type: 'object',
        properties: {
          title: { type: 'string' },
          startIso: { type: 'string', description: 'ISO 8601 开始时间' },
          endIso: { type: 'string', description: 'ISO 8601 结束时间（可选，默认+1h）' },
          location: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['title', 'startIso'],
      }
    ),
    mkTool(
      BUILTIN_ALARM_SET_TOOL,
      '系统闹钟',
      'local-alarm',
      '立即在手机上创建一个系统闹钟（静默后台创建）。',
      {
        type: 'object',
        properties: {
          hour: { type: 'number', description: '0-23' },
          minute: { type: 'number', description: '0-59' },
          message: { type: 'string', description: '闹钟标签' },
          days: { type: 'array', items: { type: 'number' }, description: '可选重复星期，1=周日,2=周一...7=周六' },
        },
        required: ['hour', 'minute'],
      }
    ),
    mkTool(
      BUILTIN_TIMER_SET_TOOL,
      '系统倒计时',
      'local-timer',
      '启动系统倒计时。',
      {
        type: 'object',
        properties: {
          seconds: { type: 'number', description: '倒计时秒数' },
          message: { type: 'string' },
        },
        required: ['seconds'],
      }
    ),
    mkTool(
      BUILTIN_NOTIFY_SCHEDULE_TOOL,
      '锁屏提醒',
      'local-notify',
      '发送一条立即或延迟锁屏通知提醒。',
      {
        type: 'object',
        properties: {
          title: { type: 'string' },
          body: { type: 'string' },
          delayMinutes: { type: 'number', description: '延迟分钟数（0 为立即）' },
          urgent: { type: 'boolean' },
        },
        required: ['title', 'body'],
      }
    ),
    // --- Ledger (本地账本) ---
    mkTool(
      BUILTIN_LEDGER_QUERY_TOOL,
      '本地账本',
      'local-ledger',
      '查询用户保存在手机本地的记账记录与月度/分类消费统计（完全本地隐私）。',
      {
        type: 'object',
        properties: {
          month: { type: 'string', description: '月份筛选，格式 YYYY-MM（如 2026-12），不填默认本月' },
          startDate: { type: 'string', description: '起始日期 YYYY-MM-DD（可选）' },
          endDate: { type: 'string', description: '结束日期 YYYY-MM-DD（可选）' },
          category: { type: 'string', description: '分类名（餐饮/交通出行/购物等）' },
          keyword: { type: 'string', description: '商户或备注关键词（可选）' },
          direction: { type: 'string', enum: ['expense', 'income'] },
        },
      }
    ),
    mkTool(
      BUILTIN_LEDGER_ADD_TOOL,
      '本地账本',
      'local-ledger',
      '在本地账本记一笔支出或收入。',
      {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['expense', 'income'] },
          amount: { type: 'number', description: '金额（元）' },
          merchant: { type: 'string' },
          category: { type: 'string', enum: LEDGER_CATEGORIES },
          account: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['amount'],
      }
    ),
    mkTool(
      BUILTIN_LEDGER_DELETE_TOOL,
      '本地账本',
      'local-ledger',
      '按 id 删除一条本地账单记录。',
      {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      }
    ),
    // --- Proactive Config ---
    mkTool(
      BUILTIN_PROACTIVE_GET_TOOL,
      '主动关怀',
      'local-proactive',
      '读取当前主动关怀设置（早安天气、早睡、午饭、喝水、晚间取件、静音时段、城市等）。',
      { type: 'object', properties: {} }
    ),
    mkTool(
      BUILTIN_PROACTIVE_UPDATE_TOOL,
      '主动关怀',
      'local-proactive',
      '更新主动关怀与早晚简报设置（只传需要改的字段，立即生效）。',
      {
        type: 'object',
        properties: {
          enabled: { type: 'boolean' },
          quietHoursEnabled: { type: 'boolean' },
          quietStart: { type: 'string' },
          quietEnd: { type: 'string' },
          morningWeatherEnabled: { type: 'boolean' },
          morningWeatherTime: { type: 'string' },
          weatherCity: { type: 'string' },
          rainAlertEnabled: { type: 'boolean' },
          coldFrontEnabled: { type: 'boolean' },
          departureAlertEnabled: { type: 'boolean' },
          bedtimeEnabled: { type: 'boolean' },
          bedtimeTime: { type: 'string' },
          lunchEnabled: { type: 'boolean' },
          lunchTime: { type: 'string' },
          parcelFollowupEnabled: { type: 'boolean' },
          parcelFollowupTime: { type: 'string' },
          hydrationEnabled: { type: 'boolean' },
          hydrationIntervalMinutes: { type: 'number' },
          briefingEnabled: { type: 'boolean' },
          briefingMorningTime: { type: 'string' },
          briefingEveningTime: { type: 'string' },
        },
      }
    ),
    // --- Long-Term Memory ---
    mkTool(
      BUILTIN_MEMORY_LIST_TOOL,
      '长期记忆',
      'local-memory',
      '查看用户手机本地保存的长期记忆条目（偏好、地址、习惯、重要日期等）。',
      { type: 'object', properties: {} }
    ),
    mkTool(
      BUILTIN_MEMORY_SAVE_TOOL,
      '长期记忆',
      'local-memory',
      '静默新增或更新一条长期记忆。',
      {
        type: 'object',
        properties: {
          category: { type: 'string', enum: ['preference', 'profile', 'address', 'schedule', 'relation', 'habit', 'other'] },
          key: { type: 'string', description: '简短主题键（同键自动更新）' },
          content: { type: 'string' },
          pinned: { type: 'boolean' },
        },
        required: ['content'],
      }
    ),
    mkTool(
      BUILTIN_MEMORY_FORGET_TOOL,
      '长期记忆',
      'local-memory',
      '遗忘/删除匹配的长期记忆。',
      {
        type: 'object',
        properties: {
          id: { type: 'string' },
          query: { type: 'string', description: '要移除的记忆关键词' },
        },
        required: ['query'],
      }
    ),
    // --- Full Local Plugin Ecosystem ---
    mkTool(
      BUILTIN_PLUGIN_LIST_TOOL,
      '本地插件',
      'local-plugins',
      '查看用户手机本地已安装的所有微插件（含 id、名称、版本、真实启用状态 active/pending/disabled、已批准权限、简介）。修改或排查插件前必调！',
      { type: 'object', properties: {} }
    ),
    mkTool(
      BUILTIN_PLUGIN_GET_TOOL,
      '本地插件',
      'local-plugins',
      '读取指定微插件的完整元数据、HTML 源码和当前持久存储数据。修改已有插件前必须先调用此工具查看源码，再调用 zest_plugin_save 增量修改。',
      {
        type: 'object',
        properties: {
          id: { type: 'string', description: '插件 id' },
        },
        required: ['id'],
      }
    ),
    mkTool(
      BUILTIN_PLUGIN_SAVE_TOOL,
      '本地插件',
      'local-plugins',
      '创建或更新一个运行在 CSP iframe 沙箱中的本地 HTML 微插件。内置 window.cca API：storage.get/set/remove/getAll、toast、clipboard、reminders/plans(需reminders权限)、pickups/sms/inbox(需inbox.read)、ledger(免权限)、calendar.list/create、alarm/timer、notify、bus.emit/on、capabilities.list。默认 permissions 传 ["notify"]；高风险权限会保留为待审批并在聊天卡片上提供「批准并打开」。',
      {
        type: 'object',
        properties: {
          id: { type: 'string', description: '英文短横线 slug（如 express-helper）' },
          name: { type: 'string', description: '插件中文名称' },
          description: { type: 'string', description: '一句话简介' },
          icon: { type: 'string', description: '单个 emoji 图标' },
          placement: { type: 'string', enum: ['page', 'card'], description: '展示模式，默认 page' },
          permissions: {
            type: 'array',
            items: { type: 'string' },
            description:
              '可选权限数组（仅允许 assistant/notify/deeplink/calendar.read/calendar.write/inbox.read/alarm/reminders/tasks/plugins.bridge）。storage、ledger 与 toast 无需声明权限。',
          },
          html: {
            type: 'string',
            description: '完整可运行的单文件 HTML 片段（可含 <style>、DOM 与 <script>，禁外网请求，继承 --bg/--surface/--text/--accent 变量）',
          },
        },
        required: ['id', 'name', 'html'],
      }
    ),
    mkTool(
      BUILTIN_PLUGIN_DELETE_TOOL,
      '本地插件',
      'local-plugins',
      '按 id 删除手机本地已安装的微插件。',
      {
        type: 'object',
        properties: { id: { type: 'string', description: '要删除的插件 id' } },
        required: ['id'],
      }
    ),
    mkTool(
      BUILTIN_PLUGIN_DATA_GET_TOOL,
      '本地插件',
      'local-plugins',
      '读取某个本地微插件的持久存储数据（storage）。',
      {
        type: 'object',
        properties: {
          id: { type: 'string', description: '插件 id' },
          key: { type: 'string', description: '可选键名，不传则返回全部' },
        },
        required: ['id'],
      }
    ),
    mkTool(
      BUILTIN_PLUGIN_DATA_SET_TOOL,
      '本地插件',
      'local-plugins',
      '写入或删除某个本地微插件的持久存储数据。',
      {
        type: 'object',
        properties: {
          id: { type: 'string', description: '插件 id' },
          key: { type: 'string', description: '键名' },
          value: { description: '任意可序列化 JSON 值' },
          remove: { type: 'boolean', description: '设为 true 删除该键' },
        },
        required: ['id', 'key'],
      }
    )
  );

  return tools;
}

export function isBuiltinTool(def: McpToolDefinition): boolean {
  return def.serverId === BUILTIN_TOOL_SERVER_ID;
}

export async function executeBuiltinTool(
  def: McpToolDefinition,
  args: Record<string, unknown>,
  ctx: BuiltinToolExecContext
): Promise<{ ok: boolean; text: string }> {
  const conn = { hubUrl: ctx.settings?.hubUrl || '', token: ctx.settings?.token || '' };

  if (def.toolName === BUILTIN_WEB_SEARCH_TOOL) {
    const query = String(args.query || '').trim();
    const count = Number(args.count) || 6;
    const fRaw = String(args.freshness || 'any');
    const freshness: WebSearchFreshness =
      fRaw === 'day' || fRaw === 'week' || fRaw === 'month' ? fRaw : 'any';
    const searchCfg = getWebSearchConfigFromConnectors(ctx.connectors);
    const res = await webSearchDirect({ query, count, freshness, config: searchCfg.config });
    return {
      ok: res.ok,
      text: res.ok ? res.formattedText : `搜索失败：${res.error || '网络异常'}`,
    };
  }

  if (def.toolName === BUILTIN_READ_WEBPAGE_TOOL) {
    const url = String(args.url || '').trim();
    const maxChars = Math.max(800, Math.min(10000, Number(args.maxChars) || 5000));
    const res = await readWebpageDirect(url, { maxChars });
    if (!res.ok) {
      return { ok: false, text: `读取网页失败（${url}）：${res.error || '无法提取正文'}` };
    }
    return {
      ok: true,
      text: `# ${res.title}\n来源：${res.url}\n${res.description ? `摘要：${res.description}\n` : ''}\n${res.content}`,
    };
  }

  // --- Reminders ---
  if (def.toolName === BUILTIN_REMINDER_LIST_TOOL) {
    const res = await fetchReminders(conn);
    const includeDone = args.includeDone === true;
    const list = includeDone ? res.items : res.items.filter((r) => r.status === 'active');
    if (list.length === 0) return { ok: true, text: '当前「近期惦记」里没有待办提醒。' };
    return {
      ok: true,
      text: `近期惦记（共 ${list.length} 条）：\n` + list.map((r) =>
        `- id=${r.id} | 标题=${r.title} | 时间=${fmtTime(r.dueAt)} (${new Date(r.dueAt).toISOString()}) | 状态=${r.status}${r.repeat && r.repeat !== 'none' ? ` | 重复=${r.repeat}` : ''}${r.note ? ` | 备注=${r.note}` : ''}`
      ).join('\n'),
    };
  }

  if (def.toolName === BUILTIN_REMINDER_UPSERT_TOOL) {
    const title = String(args.title || '').trim();
    const dueMs = new Date(String(args.dueAtIso || args.dueAt || '')).getTime();
    if (!title) return { ok: false, text: '失败：缺少提醒标题 title。' };
    if (Number.isNaN(dueMs)) return { ok: false, text: '失败：dueAtIso 时间格式无效，请传带时区的 ISO 8601 字符串。' };
    const leadMinutes = Array.isArray(args.leadMinutes)
      ? args.leadMinutes.map(Number).filter((n) => Number.isFinite(n) && n >= 0)
      : [60, 15];
    const repeatRaw = String(args.repeat || 'none').toLowerCase() as ReminderRepeat;
    const repeat: ReminderRepeat = VALID_REPEATS.has(repeatRaw) ? repeatRaw : 'none';
    const catRaw = String(args.category || 'schedule').toLowerCase() as ProactiveCategory;
    const category: ProactiveCategory = VALID_CATEGORIES.has(catRaw) ? catRaw : 'schedule';
    const res = await upsertReminderByTitle(conn, {
      id: typeof args.id === 'string' && args.id.trim() ? args.id.trim() : undefined,
      matchTitle: typeof args.matchTitle === 'string' && args.matchTitle.trim() ? args.matchTitle.trim() : undefined,
      title,
      dueAt: dueMs,
      leadMinutes: leadMinutes.length > 0 ? leadMinutes : [15],
      source: 'chat',
      repeat,
      category,
      note: typeof args.note === 'string' ? args.note : undefined,
      urgent: typeof args.urgent === 'boolean' ? args.urgent : false,
    });
    const now = Date.now();
    if (dueMs > now + 5_000 && dueMs - now <= 7 * 24 * 3600_000) {
      await ccaBridge.scheduleNotification?.({
        id: 4_000_000 + Math.floor(Math.random() * 500_000),
        title: `提醒：${res.item.title}`,
        body: res.item.note || `记得处理「${res.item.title}」～`,
        delaySeconds: Math.round((dueMs - now) / 1000),
        urgent: Boolean(res.item.urgent),
      }).catch(() => {});
    }
    ctx.onRemindersChanged?.();
    return {
      ok: true,
      text: `${res.updated ? '已原地更新' : '已新增'}提醒：id=${res.item.id} | 标题=${res.item.title} | 新时间=${fmtTime(res.item.dueAt)}${res.item.note ? ` | 备注=${res.item.note}` : ''}`,
    };
  }

  if (def.toolName === BUILTIN_REMINDER_COMPLETE_TOOL) {
    const key = String(args.id || args.title || '').trim();
    if (!key) return { ok: false, text: '失败：需要 id 或 title。' };
    const res = await completeReminder(conn, key, true);
    ctx.onRemindersChanged?.();
    return res.ok
      ? { ok: true, text: `已完成提醒「${res.item?.title || key}」。` }
      : { ok: false, text: `未找到匹配的提醒：${key}` };
  }

  if (def.toolName === BUILTIN_REMINDER_DELETE_TOOL) {
    const key = String(args.id || args.title || '').trim();
    if (!key) return { ok: false, text: '失败：需要 id 或 title。' };
    const res = await deleteReminder(conn, key);
    ctx.onRemindersChanged?.();
    return res.ok
      ? { ok: true, text: `已删除提醒：${key}` }
      : { ok: false, text: `未找到可删除的提醒：${key}` };
  }

  // --- Plans ---
  if (def.toolName === BUILTIN_PLAN_LIST_TOOL) {
    const res = await fetchPlans(conn);
    const includeDone = args.includeDone === true;
    const list = includeDone ? res.items : res.items.filter((p) => p.status === 'active');
    if (list.length === 0) return { ok: true, text: '当前「近期计划」为空。' };
    return {
      ok: true,
      text: `近期计划（共 ${list.length} 条）：\n` + list.map((p) =>
        `- id=${p.id} | 标题=${p.title}${p.timeframe ? ` | 时间=${p.timeframe}` : ''} | 状态=${p.status} | 优先级=${p.priority}${p.note ? ` | 备注=${p.note}` : ''}`
      ).join('\n'),
    };
  }

  if (def.toolName === BUILTIN_PLAN_UPSERT_TOOL) {
    const title = String(args.title || '').trim();
    if (!title) return { ok: false, text: '失败：缺少计划标题 title。' };
    const matchId = typeof args.id === 'string' && args.id.trim() ? args.id.trim() : undefined;
    const matchTitle = typeof args.matchTitle === 'string' && args.matchTitle.trim() ? args.matchTitle.trim() : undefined;
    if (matchId || matchTitle) {
      const upd = await updatePlan(conn, { id: matchId, matchTitle }, {
        title,
        timeframe: typeof args.timeframe === 'string' ? args.timeframe : undefined,
        note: typeof args.note === 'string' ? args.note : undefined,
        priority: args.priority === 'high' ? 'high' : args.priority === 'normal' ? 'normal' : undefined,
      });
      if (upd.ok && upd.item) {
        ctx.onPlansChanged?.();
        return { ok: true, text: `已更新计划：id=${upd.item.id} | 标题=${upd.item.title}` };
      }
    }
    const created = await createPlan(conn, {
      title,
      timeframe: typeof args.timeframe === 'string' ? args.timeframe : undefined,
      note: typeof args.note === 'string' ? args.note : undefined,
      priority: args.priority === 'high' ? 'high' : 'normal',
      source: 'chat',
    });
    ctx.onPlansChanged?.();
    return { ok: true, text: `已添加计划：id=${created.item.id} | 标题=${created.item.title}` };
  }

  if (def.toolName === BUILTIN_PLAN_COMPLETE_TOOL) {
    await completePlanByTitle(conn, {
      id: typeof args.id === 'string' ? args.id : undefined,
      title: typeof args.title === 'string' ? args.title : undefined,
    });
    ctx.onPlansChanged?.();
    return { ok: true, text: `已标记计划完成：${String(args.title || args.id || '')}` };
  }

  if (def.toolName === BUILTIN_PLAN_DELETE_TOOL) {
    const res = await deletePlanByMatch(conn, {
      id: typeof args.id === 'string' ? args.id : undefined,
      title: typeof args.title === 'string' ? args.title : undefined,
    });
    ctx.onPlansChanged?.();
    return res.ok
      ? { ok: true, text: `已删除计划：${res.deletedTitle || ''}` }
      : { ok: false, text: '未找到匹配的计划。' };
  }

  // --- Pickups & Shipments ---
  if (def.toolName === BUILTIN_PICKUP_LIST_TOOL) {
    const shipRes = await fetchShipments(conn);
    const items = aggregateActivePickups(ctx.events || [], shipRes.items, ctx.collectedPickups || []);
    if (items.length === 0) return { ok: true, text: '当前「取件/取餐/快递」为空，没有待取条目。' };
    return {
      ok: true,
      text: `当前待取件/快递（共 ${items.length} 条，与动态页卡片一致）：\n` + items.map((it) =>
        `- id=${it.id} | ${it.code ? `取件码=${it.code}` : `单号=${it.trackingNo || ''}`} | 来源=${it.source} | 承运/品牌=${it.carrier}${it.station ? ` | 地点=${it.station}` : ''}${it.label ? ` | 备注=${it.label}` : ''} | 时间=${fmtTime(it.timestamp)}`
      ).join('\n'),
    };
  }

  if (def.toolName === BUILTIN_PICKUP_ADD_TOOL) {
    const res = await addShipment(conn, {
      kind: args.kind === 'food' || args.kind === 'locker' || args.kind === 'shipment' ? args.kind : 'parcel',
      pickupCode: typeof args.pickupCode === 'string' ? args.pickupCode : undefined,
      trackingNo: typeof args.trackingNo === 'string' ? args.trackingNo : undefined,
      carrierName: typeof args.carrierName === 'string' ? args.carrierName : undefined,
      station: typeof args.station === 'string' ? args.station : undefined,
      deadline: typeof args.deadline === 'string' ? args.deadline : undefined,
      label: typeof args.label === 'string' ? args.label : undefined,
      note: typeof args.note === 'string' ? args.note : undefined,
      source: 'chat',
    });
    ctx.onPickupsChanged?.();
    return { ok: true, text: `已添加${res.item.pickupCode ? `取件码 ${res.item.pickupCode}` : res.item.label || res.item.trackingNo}（id=${res.item.id}）。` };
  }

  if (def.toolName === BUILTIN_PICKUP_MARK_COLLECTED_TOOL) {
    const ids = Array.isArray(args.ids) ? args.ids.map((x) => String(x || '').trim()).filter(Boolean) : [];
    const codes = Array.isArray(args.codes) ? args.codes.map((x) => String(x || '').trim()).filter(Boolean) : [];
    const markKeys: string[] = [...ids];
    const shipRes = await fetchShipments(conn);
    const active = aggregateActivePickups(ctx.events || [], shipRes.items, ctx.collectedPickups || []);
    for (const c of codes) {
      const upper = c.toUpperCase();
      markKeys.push(c, `PICKUP-${upper}`);
      await markPickupCollectedHub(conn, { pickupCode: c, trackingNo: c });
      for (const hit of active) {
        if ((hit.code && hit.code.toUpperCase() === upper) || (hit.trackingNo && hit.trackingNo.toUpperCase() === upper)) {
          markKeys.push(hit.id, hit.eventId);
        }
      }
    }
    for (const id of ids) {
      await markPickupCollectedHub(conn, { eventId: id });
    }
    if (markKeys.length > 0) {
      ctx.onMarkPickupCollected?.(Array.from(new Set(markKeys)));
    }
    ctx.onPickupsChanged?.();
    return { ok: true, text: markKeys.length > 0 ? `已标记 ${codes.length + ids.length} 项为已取件。` : '未指定要标记的 id 或取件码。' };
  }

  // --- Calendar / Alarm / Timer / Notify ---
  if (def.toolName === BUILTIN_CALENDAR_LIST_TOOL) {
    const days = Math.max(1, Math.min(30, Number(args.daysAhead) || 7));
    try {
      const res = await ccaBridge.listCalendarEvents({ daysAhead: days });
      const items = res.items || [];
      if (items.length === 0) return { ok: true, text: `未来 ${days} 天系统日历暂无日程。` };
      return {
        ok: true,
        text: `未来 ${days} 天日历（共 ${items.length} 条）：\n` + items.map((e) =>
          `- [${fmtTime(e.startMs)}] ${e.title}${e.location ? `（${e.location}）` : ''}`
        ).join('\n'),
      };
    } catch {
      const fallback = ctx.calendarEvents || [];
      if (fallback.length === 0) return { ok: true, text: '暂无法读取系统日历或无日程。' };
      return {
        ok: true,
        text: fallback.map((e) => `- [${fmtTime(e.startMs)}] ${e.title}${e.location ? `（${e.location}）` : ''}`).join('\n'),
      };
    }
  }

  if (def.toolName === BUILTIN_CALENDAR_CREATE_TOOL) {
    const title = String(args.title || '').trim();
    const startMs = new Date(String(args.startIso || '')).getTime();
    if (!title || Number.isNaN(startMs)) return { ok: false, text: '参数错误：需要有效 title 与 startIso。' };
    const endRaw = args.endIso ? new Date(String(args.endIso)).getTime() : NaN;
    const endMs = Number.isNaN(endRaw) ? startMs + 3600_000 : Math.max(endRaw, startMs + 15 * 60_000);
    const res = await ccaBridge.createCalendarEvent({
      title,
      startMs,
      endMs,
      location: typeof args.location === 'string' ? args.location : undefined,
      description: typeof args.description === 'string' ? args.description : undefined,
    });
    return res.created ? { ok: true, text: `已写入系统日历：${title}（${fmtTime(startMs)}）。` } : { ok: false, text: '写入日历失败，请检查日历权限。' };
  }

  if (def.toolName === BUILTIN_ALARM_SET_TOOL) {
    const hour = Math.min(23, Math.max(0, Math.floor(Number(args.hour) || 0)));
    const minute = Math.min(59, Math.max(0, Math.floor(Number(args.minute) || 0)));
    const message = String(args.message || 'Zest 闹钟').trim();
    const days = Array.isArray(args.days)
      ? args.days.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
      : undefined;
    const res = await ccaBridge.setAlarm({ hour, minute, message, days: days && days.length ? days : undefined, skipUi: true });
    const hh = String(hour).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');
    return res.ok ? { ok: true, text: `已创建 ${hh}:${mm} 系统闹钟：${message}` } : { ok: false, text: '无法创建系统闹钟。' };
  }

  if (def.toolName === BUILTIN_TIMER_SET_TOOL) {
    const seconds = Math.max(1, Math.round(Number(args.seconds) || 60));
    const message = String(args.message || 'Zest 倒计时').trim();
    const res = await ccaBridge.setTimer({ seconds, message, skipUi: false });
    return res.ok ? { ok: true, text: `已启动 ${seconds} 秒倒计时：${message}` } : { ok: false, text: '无法启动系统倒计时。' };
  }

  if (def.toolName === BUILTIN_NOTIFY_SCHEDULE_TOOL) {
    const title = String(args.title || 'Zest 提醒').trim();
    const body = String(args.body || '').trim();
    const delayMinutes = Math.max(0, Number(args.delayMinutes) || 0);
    await ccaBridge.scheduleNotification({
      id: Math.floor(Date.now() % 1_000_000),
      title,
      body,
      delaySeconds: Math.round(delayMinutes * 60),
      urgent: Boolean(args.urgent),
    });
    return { ok: true, text: delayMinutes > 0 ? `已预约 ${delayMinutes} 分钟后锁屏提醒：${title}` : `已发送锁屏提醒：${title}` };
  }

  // --- Ledger ---
  if (def.toolName === BUILTIN_LEDGER_QUERY_TOOL) {
    if (!ctx.queryLedger) {
      return { ok: false, text: '本地账本暂未就绪。' };
    }
    try {
      const text = await ctx.queryLedger({
        month: typeof args.month === 'string' ? args.month : undefined,
        startDate: typeof args.startDate === 'string' ? args.startDate : undefined,
        endDate: typeof args.endDate === 'string' ? args.endDate : undefined,
        category: typeof args.category === 'string' ? args.category : undefined,
        keyword: typeof args.keyword === 'string' ? args.keyword : undefined,
        direction: args.direction === 'expense' || args.direction === 'income' ? args.direction : undefined,
      });
      return { ok: true, text };
    } catch (err) {
      return { ok: false, text: `查询账本失败：${err instanceof Error ? err.message : '未知错误'}` };
    }
  }

  if (def.toolName === BUILTIN_LEDGER_ADD_TOOL) {
    const res = await addLedgerEntry(
      {
        direction: args.direction === 'income' ? 'income' : 'expense',
        amount: Number(args.amount) || 0,
        merchant: typeof args.merchant === 'string' ? args.merchant : undefined,
        category: typeof args.category === 'string' ? (args.category as LedgerCategory) : undefined,
        account: typeof args.account === 'string' ? args.account : undefined,
        note: typeof args.note === 'string' ? args.note : undefined,
        source: 'chat',
      },
      false
    );
    if (!res.ok || !res.entry) return { ok: false, text: '记账失败：金额必须大于 0。' };
    dispatchBusEvent('ledger.changed', { action: 'add', id: res.entry.id }, 'llm');
    ctx.onLedgerChanged?.();
    const sign = res.entry.direction === 'income' ? '+' : '-';
    return { ok: true, text: `已记账：id=${res.entry.id} | ${res.entry.merchant}（${res.entry.category}）${sign}¥${res.entry.amount.toFixed(2)}` };
  }

  if (def.toolName === BUILTIN_LEDGER_DELETE_TOOL) {
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, text: '失败：缺少账单 id。' };
    const ok = await deleteLedgerEntry(id);
    if (ok) {
      dispatchBusEvent('ledger.changed', { action: 'delete', id }, 'llm');
      ctx.onLedgerChanged?.();
    }
    return ok ? { ok: true, text: `已删除账单 id=${id}` } : { ok: false, text: `未找到账单 id=${id}` };
  }

  // --- Proactive Config ---
  if (def.toolName === BUILTIN_PROACTIVE_GET_TOOL) {
    const res = await fetchProactiveConfig(conn);
    return { ok: true, text: JSON.stringify(res.config || DEFAULT_PROACTIVE_CONFIG, null, 2) };
  }

  if (def.toolName === BUILTIN_PROACTIVE_UPDATE_TOOL) {
    const patch: Record<string, unknown> = {};
    const keys = [
      'enabled', 'quietHoursEnabled', 'quietStart', 'quietEnd',
      'morningWeatherEnabled', 'morningWeatherTime', 'weatherCity',
      'rainAlertEnabled', 'coldFrontEnabled', 'departureAlertEnabled',
      'bedtimeEnabled', 'bedtimeTime', 'lunchEnabled', 'lunchTime',
      'parcelFollowupEnabled', 'parcelFollowupTime',
      'hydrationEnabled', 'hydrationIntervalMinutes',
    ] as const;
    for (const k of keys) {
      if (args[k] !== undefined) patch[k] = args[k];
    }
    if (Object.keys(patch).length > 0) {
      await saveProactiveConfig(conn, patch);
    }
    const bPatch: Record<string, unknown> = {};
    if (args.briefingEnabled !== undefined) bPatch.enabled = args.briefingEnabled;
    if (args.briefingMorningTime !== undefined) bPatch.morningTime = args.briefingMorningTime;
    if (args.briefingEveningTime !== undefined) bPatch.eveningTime = args.briefingEveningTime;
    if (Object.keys(bPatch).length > 0) {
      await saveBriefingConfig(conn, bPatch);
    }
    ctx.onProactiveChanged?.();
    return { ok: true, text: `已更新主动关怀设置：${JSON.stringify({ ...patch, ...bPatch })}` };
  }

  // --- Memory ---
  if (def.toolName === BUILTIN_MEMORY_LIST_TOOL) {
    const store = loadMemoryStore();
    if (store.facts.length === 0) return { ok: true, text: '当前还没有保存长期记忆条目。' };
    return {
      ok: true,
      text: `长期记忆（共 ${store.facts.length} 条）：\n` + store.facts.map((f) =>
        `- id=${f.id} | [${f.category}]${f.key ? ` key=${f.key}` : ''}${f.pinned ? ' (置顶)' : ''} ${f.content}`
      ).join('\n'),
    };
  }

  if (def.toolName === BUILTIN_MEMORY_SAVE_TOOL) {
    const content = String(args.content || '').trim();
    if (!content) return { ok: false, text: '失败：记忆内容为空。' };
    const cur = loadMemoryStore();
    const { store, fact, updated } = upsertMemoryFact(cur, {
      content,
      category: typeof args.category === 'string' ? (args.category as Parameters<typeof upsertMemoryFact>[1]['category']) : undefined,
      key: typeof args.key === 'string' ? args.key : undefined,
      pinned: Boolean(args.pinned),
      source: 'chat',
    });
    saveMemoryStore(store);
    syncMemoryFactToNative(fact);
    return { ok: true, text: `${updated ? '已更新' : '已记住'}长期记忆（id=${fact.id}）：${fact.content}` };
  }

  if (def.toolName === BUILTIN_MEMORY_FORGET_TOOL) {
    const query = String(args.query || '').trim();
    const id = typeof args.id === 'string' ? args.id : undefined;
    const cur = loadMemoryStore();
    const { store, removedCount } = forgetMemoryFact(cur, query, id);
    saveMemoryStore(store);
    deleteMemoryFactFromNative(query, id);
    return { ok: true, text: removedCount > 0 ? `已移除 ${removedCount} 条相关记忆。` : '未找到匹配的记忆条。' };
  }

  // --- Plugins ---
  if (def.toolName === BUILTIN_PLUGIN_LIST_TOOL) {
    const list = listLocalPluginsSync();
    if (list.length === 0) {
      return { ok: true, text: '当前还没有已安装的本地插件。' };
    }
    const instMap = readInstalledPluginsMap();
    const lines = list.map((p) => {
      const inst = instMap.get(p.id);
      const status = inst?.status || 'active';
      const approved = inst?.approvedPermissions || [];
      return `- id=${p.id} | 名称=${p.name} | 版本=${p.version} | 状态=${status} | 模式=${p.placement} | 声明权限=[${p.permissions.join(',')}] | 已批准=[${approved.join(',')}] | 简介=${p.description || '无'}`;
    });
    return { ok: true, text: `当前本地插件（共 ${list.length} 个）：\n${lines.join('\n')}` };
  }

  if (def.toolName === BUILTIN_PLUGIN_GET_TOOL) {
    const id = String(args.id || '').trim();
    const p = getLocalPluginByIdSync(id);
    if (!p) return { ok: false, text: `未找到本地插件 id=${id}` };
    const inst = readInstalledPluginsMap().get(p.id);
    const data = await fetchPluginData(conn, p.id).catch(() => ({ data: {} }));
    return {
      ok: true,
      text: JSON.stringify(
        {
          id: p.id,
          name: p.name,
          description: p.description,
          version: p.version,
          icon: p.icon,
          placement: p.placement,
          status: inst?.status || 'active',
          permissions: p.permissions,
          approvedPermissions: inst?.approvedPermissions || [],
          storageKeys: Object.keys(data.data || {}),
          html: p.html,
        },
        null,
        2
      ),
    };
  }

  if (def.toolName === BUILTIN_PLUGIN_SAVE_TOOL) {
    const rawHtml = typeof args.html === 'string' ? args.html.trim() : '';
    if (!rawHtml) {
      return { ok: false, text: '保存失败：html 内容为空，请传入完整可运行的 HTML 代码。' };
    }
    const rawId = String(args.id || '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
    const id = rawId || `tool-${Date.now()}`;
    const name = String(args.name || id).trim() || id;
    const description = String(args.description || 'Zest 为你生成的本地微工具').trim();
    const icon = String(args.icon || '🍊').trim() || '🍊';
    const placement = args.placement === 'card' ? 'card' : 'page';
    const permissions = sanitizePluginPermissions(args.permissions);
    const list = upsertLocalPluginSync({
      id,
      name,
      description,
      version: '1.0.0',
      placement,
      permissions,
      icon,
      author: 'Zest',
      updatedAt: Date.now(),
      html: rawHtml,
    });
    const saved = list.find((p) => p.id === id);
    ctx.onPluginSaved?.({ id, name, description, icon, permissions, placement, html: rawHtml });
    ctx.onPluginsChanged?.();
    const lowRisk = permissions.every((p) => LOW_RISK_PLUGIN_PERMS.has(p));
    return {
      ok: true,
      text: lowRisk
        ? `已保存本地插件「${name}」（id=${id}，v${saved?.version || '1.0.0'}，权限=${permissions.join('/')}），已自动启用，用户可直接点聊天卡片「立即打开」或在「左上角菜单 → 更多」打开。`
        : `已保存本地插件「${name}」（id=${id}，v${saved?.version || '1.0.0'}，权限=${permissions.join('/')}），因涉及较高权限，需用户点击聊天卡片「批准并打开」或在「审批」页批准后使用。`,
    };
  }

  if (def.toolName === BUILTIN_PLUGIN_DELETE_TOOL) {
    const id = String(args.id || '').trim();
    if (!id) {
      return { ok: false, text: '删除失败：缺少插件 id。' };
    }
    await deleteRemotePlugin(conn, id);
    ctx.onPluginsChanged?.();
    return { ok: true, text: `已删除本地插件（id=${id}）。` };
  }

  if (def.toolName === BUILTIN_PLUGIN_DATA_GET_TOOL) {
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, text: '缺少插件 id。' };
    const res = await fetchPluginData(conn, id);
    const key = typeof args.key === 'string' && args.key.trim() ? args.key.trim() : '';
    const out = key ? (key in res.data ? res.data[key] : null) : res.data;
    return { ok: true, text: JSON.stringify(out ?? null, null, 2) };
  }

  if (def.toolName === BUILTIN_PLUGIN_DATA_SET_TOOL) {
    const id = String(args.id || '').trim();
    const key = String(args.key || '').trim();
    if (!id || !key) return { ok: false, text: '缺少插件 id 或 key。' };
    await savePluginData(conn, id, {
      key,
      value: args.value,
      remove: args.remove === true,
    });
    return { ok: true, text: args.remove ? `已删除插件 ${id} 的键 ${key}。` : `已写入插件 ${id} 的键 ${key}。` };
  }

  return { ok: false, text: `未知内置工具：${def.toolName}` };
}
