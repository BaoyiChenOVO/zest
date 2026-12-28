import { ccaBridge } from '../bridge/ccaBridge';
import { DEFAULT_PROACTIVE_CONFIG, STORAGE_KEYS } from '../data/defaults';
import { formatRenderSummaryForLlm, verifyPluginInHeadlessSandbox } from '../agent/pluginVerifier';
import { dispatchBusEvent } from '../plugins/runtime/capabilityBus';
import { getPluginTelemetry } from '../plugins/runtime/telemetry';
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
import { aggregateActivePickups, executeCcaAction } from './actions';
import { toolCallToCcaAction } from './approvalCards';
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
  rollbackLocalPluginSync,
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
  clearAgendaBucket,
  collectAgenda,
  formatAgendaClock,
  publishAgenda,
  removeAgendaItems,
} from './agenda';
import { readLocalPluginDataSync } from './hub';
import { loadAutoRemindConfig, saveAutoRemindConfig } from './proactivePlanner';
import { getLastPlannedReminders, runProactivePlanner } from './proactiveRunner';
import { applyPhaseShift, getActivePhaseShift } from './behaviorLog';
import {
  confirmHabitRule,
  forgetHabitRule,
  loadHabits,
  rejectHabitRule,
  repeatLabelZh,
  runHabitMiningIfDue,
  updateHabitRule,
  type HabitRepeat,
  type HabitStatus,
} from './habitMiner';
import { runWeeklyReportIfDue } from './weeklyReport';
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
export const BUILTIN_AGENDA_TODAY_TOOL = 'zest_agenda_today';
export const BUILTIN_AGENDA_PUBLISH_TOOL = 'zest_agenda_publish';
export const BUILTIN_PROACTIVE_TUNE_TOOL = 'zest_proactive_tune';
export const BUILTIN_HABIT_LIST_TOOL = 'zest_habit_list';
export const BUILTIN_HABIT_MANAGE_TOOL = 'zest_habit_manage';
export const BUILTIN_MEMORY_LIST_TOOL = 'zest_memory_list';
export const BUILTIN_MEMORY_SAVE_TOOL = 'zest_memory_save';
export const BUILTIN_MEMORY_FORGET_TOOL = 'zest_memory_forget';
export const BUILTIN_PLUGIN_LIST_TOOL = 'zest_plugin_list';
export const BUILTIN_PLUGIN_GET_TOOL = 'zest_plugin_get';
export const BUILTIN_PLUGIN_PLAN_TOOL = 'zest_plugin_plan';
export const BUILTIN_PLUGIN_SAVE_TOOL = 'zest_plugin_save';
export const BUILTIN_PLUGIN_PATCH_TOOL = 'zest_plugin_patch';
export const BUILTIN_PLUGIN_ROLLBACK_TOOL = 'zest_plugin_rollback';
export const BUILTIN_PLUGIN_DELETE_TOOL = 'zest_plugin_delete';
export const BUILTIN_PLUGIN_DATA_GET_TOOL = 'zest_plugin_data_get';
export const BUILTIN_PLUGIN_DATA_SET_TOOL = 'zest_plugin_data_set';
export const BUILTIN_PLUGIN_INSPECT_TOOL = 'zest_plugin_inspect';
export const BUILTIN_RIDE_HAIL_TOOL = 'zest_ride_hail';
export const BUILTIN_PHONE_ORDER_TOOL = 'zest_phone_order';
export const BUILTIN_PHONE_TASK_TOOL = 'zest_phone_task';
export const BUILTIN_AMAP_ROUTE_TOOL = 'zest_amap_route';
export const BUILTIN_DEEPLINK_TOOL = 'zest_deeplink';
export const BUILTIN_MEDIA_CONTROL_TOOL = 'zest_media_control';

// Keep low-risk auto-approval policy unchanged as requested by user
const LOW_RISK_PLUGIN_PERMS = new Set<CCAPermission>(['assistant', 'notify', 'reminders', 'agenda']);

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
  onAgendaChanged?: () => void;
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
    case BUILTIN_AGENDA_TODAY_TOOL: return '正在查看今日安排与自动提醒';
    case BUILTIN_AGENDA_PUBLISH_TOOL: return '正在更新今日安排总表';
    case BUILTIN_PROACTIVE_TUNE_TOOL: return '正在调整主动提醒策略';
    case BUILTIN_HABIT_LIST_TOOL: return '正在查看记住的习惯';
    case BUILTIN_HABIT_MANAGE_TOOL: return '正在更新习惯与提醒节奏';
    case BUILTIN_MEMORY_LIST_TOOL: return '正在查阅长期记忆';
    case BUILTIN_MEMORY_SAVE_TOOL: return '正在记住这条信息';
    case BUILTIN_MEMORY_FORGET_TOOL: return '正在清理相关记忆';
    case BUILTIN_PLUGIN_LIST_TOOL: return '正在查看本地插件列表';
    case BUILTIN_PLUGIN_GET_TOOL: return '正在读取插件源码与数据';
    case BUILTIN_PLUGIN_PLAN_TOOL: return `正在规划插件架构${label}`;
    case BUILTIN_PLUGIN_SAVE_TOOL: return `正在验证并保存插件${label}`;
    case BUILTIN_PLUGIN_PATCH_TOOL: return `正在局部修改并验证插件${label}`;
    case BUILTIN_PLUGIN_ROLLBACK_TOOL: return '正在回退插件至上一版本';
    case BUILTIN_PLUGIN_DELETE_TOOL: return '正在删除本地插件';
    case BUILTIN_PLUGIN_DATA_GET_TOOL: return '正在读取插件存储数据';
    case BUILTIN_PLUGIN_DATA_SET_TOOL: return '正在写入插件存储数据';
    case BUILTIN_PLUGIN_INSPECT_TOOL: return '正在无头沙箱真数据渲染检查';
    case BUILTIN_RIDE_HAIL_TOOL: return '正在准备打车卡片';
    case BUILTIN_PHONE_ORDER_TOOL: return '正在准备代点单卡片';
    case BUILTIN_PHONE_TASK_TOOL: return '正在准备 AI 代操作卡片';
    case BUILTIN_AMAP_ROUTE_TOOL: return '正在准备高德导航卡片';
    case BUILTIN_DEEPLINK_TOOL: return '正在准备拉起应用卡片';
    case BUILTIN_MEDIA_CONTROL_TOOL: return '正在准备音乐控制卡片';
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
      '新建或原地修改「近期惦记」提醒。修改已有提醒时间/内容时必须传 id 或 matchTitle，会直接原地更新并同步手机原生闹钟，不会产生重复条！调用后会自动弹出审批确认卡片，经用户点击同意后再保存并同步手机原生闹钟。',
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
      '弹出审批确认卡片，经用户同意后新增或按 id/matchTitle 原地修改「近期计划」。',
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
      '弹出审批确认卡片，经用户同意后添加一条取件码、取餐码或快递运单到「取件/取餐/快递」。',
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
      '弹出审批确认卡片，经用户点击「同意写入」后在手机系统日历中写入一条日程。',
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
      '弹出审批确认卡片，经用户点击「同意创建」后在手机上创建一个系统闹钟。',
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
      '弹出审批确认卡片，经用户点击「同意开始」后启动系统倒计时。',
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
      '弹出审批确认卡片，经用户同意后发送一条立即或延迟锁屏通知提醒。',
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
    // --- Real-World Phone Actions (Approval Card Gated) ---
    mkTool(
      BUILTIN_RIDE_HAIL_TOOL,
      '打车出行',
      'local-ride-hail',
      '弹出 Claw 风格审批确认卡片（可选滴滴/高德/美团/T3/曹操/微信滴滴，支持 AI 代叫车或直接拉起），经用户点击同意后再执行，呼叫前交回用户确认。',
      {
        type: 'object',
        properties: {
          destination: { type: 'string', description: '目的地名称' },
          origin: { type: 'string', description: '出发地（可选）' },
          rideType: { type: 'string', description: '车型，如 快车/特惠/专车（可选）' },
          provider: { type: 'string', enum: ['didi', 'amap'] },
          platform: {
            type: 'string',
            enum: ['didi', 'amap_taxi', 'meituan_taxi', 't3', 'caocao', 'wechat_didi'],
          },
          mode: { type: 'string', enum: ['agent', 'deeplink'], description: '默认 agent（AI 代叫车）' },
          dlat: { type: 'number' },
          dlon: { type: 'number' },
          label: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['destination'],
      }
    ),
    mkTool(
      BUILTIN_PHONE_ORDER_TOOL,
      'AI 代点单',
      'local-phone-order',
      '弹出 Claw 风格审批确认卡片（可选淘宝闪购/美团/美团外卖/饿了么/品牌App/微信小程序），经用户点击同意后开始无障碍代点单，结算页交回用户付款。',
      {
        type: 'object',
        properties: {
          brand: { type: 'string', description: '品牌名，如 瑞幸咖啡/霸王茶姬' },
          item: { type: 'string', description: '商品名称' },
          store: { type: 'string', description: '门店（可选）' },
          specs: { type: 'string', description: '规格要求，如 热、少甜（可选）' },
          channel: {
            type: 'string',
            enum: ['auto', 'app', 'delivery', 'taobao_flash', 'wechat_miniprogram'],
          },
          platform: {
            type: 'string',
            enum: ['meituan', 'meituan_waimai', 'taobao_flash', 'eleme', 'brand_app', 'wechat_miniprogram'],
          },
          label: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['brand', 'item'],
      }
    ),
    mkTool(
      BUILTIN_PHONE_TASK_TOOL,
      'AI 代操作',
      'local-phone-task',
      '弹出 Claw 风格审批确认卡片（购票/买药/订酒店/购物等通用手机代操作），经用户点击同意后启动，关键确认与付款前交回用户。',
      {
        type: 'object',
        properties: {
          goal: { type: 'string', description: '要完成的任务目标' },
          appName: { type: 'string', description: '目标应用名（可选）' },
          platform: {
            type: 'string',
            enum: ['meituan', 'taobao', 'jd', 'ctrip', '12306', 'dianping', 'amap', 'wechat_miniprogram'],
          },
          label: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['goal'],
      }
    ),
    mkTool(
      BUILTIN_AMAP_ROUTE_TOOL,
      '高德导航',
      'local-amap-route',
      '弹出 Claw 风格审批确认卡片（可选驾车/公交地铁/步行/骑行），经用户点击同意后拉起高德地图导航。',
      {
        type: 'object',
        properties: {
          destination: { type: 'string', description: '目的地' },
          origin: { type: 'string', description: '出发地（可选）' },
          mode: { type: 'string', enum: ['driving', 'transit', 'walking', 'bicycling'] },
          dlat: { type: 'number' },
          dlon: { type: 'number' },
          slat: { type: 'number' },
          slon: { type: 'number' },
          label: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['destination'],
      }
    ),
    mkTool(
      BUILTIN_DEEPLINK_TOOL,
      '拉起应用',
      'local-deeplink',
      '弹出 Claw 风格审批确认卡片，经用户点击同意后打开目标 App 或网页兜底链接。',
      {
        type: 'object',
        properties: {
          label: { type: 'string', description: '卡片展示名称，如 打开美团' },
          url: { type: 'string', description: 'App deep link 或 URL' },
          fallbackUrl: { type: 'string', description: '未安装客户端时的网页兜底链接' },
        },
        required: ['label', 'url'],
      }
    ),
    mkTool(
      BUILTIN_MEDIA_CONTROL_TOOL,
      '音乐控制',
      'local-media-control',
      '弹出 Claw 风格审批确认卡片，经用户点击同意后执行网易云音乐搜索或播放控制。',
      {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['play', 'pause', 'toggle', 'next', 'previous', 'open_netease'],
          },
          query: { type: 'string', description: 'open_netease 时的搜索关键词（可选）' },
          label: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['action'],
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
      '弹出审批确认卡片，经用户同意后在本地账本记一笔支出或收入。',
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
      '弹出审批确认卡片，经用户同意后更新主动关怀与早晚简报设置（只传需要改的字段）。',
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
    // --- Unified Agenda & Proactive Auto-Reminders ---
    mkTool(
      BUILTIN_AGENDA_TODAY_TOOL,
      '今日安排与自动提醒',
      'local-agenda',
      '查看统一「今日安排」总表（汇总一日编排/日程插件、待办计划、日历、聊天安排）以及当前自动排好的锁屏提醒。需要了解用户今天接下来安排或排查为何没提醒时调用。',
      {
        type: 'object',
        properties: {
          replan: { type: 'boolean', description: '是否立即重新生成自动提醒排期（默认 false）' },
          horizonHours: { type: 'number', description: '查看未来多少小时内的安排（默认 36）' },
        },
      }
    ),
    mkTool(
      BUILTIN_AGENDA_PUBLISH_TOOL,
      '今日安排总表',
      'local-agenda',
      '把用户聊到的明确时间安排/一日编排写入统一「今日安排」总表，并立即自动排好提前锁屏提醒。也支持按标题移除或清空聊天来源的安排。publish 时会自动弹出审批确认卡片，经用户点击「同意创建」后再写入总表并排期提醒。',
      {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['publish', 'remove', 'clear'], description: '默认 publish' },
          replace: { type: 'boolean', description: 'publish 时是否替换旧的聊天来源安排（默认 false，增量合并）' },
          matchTitle: { type: 'string', description: 'remove 时按标题模糊匹配要移除的安排' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string', description: '安排标题' },
                startTime: { type: 'string', description: '开始时间（"HH:MM" 或带 +08:00 的 ISO 字符串）' },
                endTime: { type: 'string', description: '结束时间（可选）' },
                location: { type: 'string', description: '地点/教室（可选）' },
                bring: { type: 'array', items: { type: 'string' }, description: '要带的物品列表（可选）' },
                note: { type: 'string', description: '备注（可选）' },
                kind: { type: 'string', enum: ['event', 'deadline', 'task'] },
                priority: { type: 'string', enum: ['normal', 'high'] },
                leadMinutes: { type: 'number', description: '提前提醒分钟数（可选）' },
              },
              required: ['title', 'startTime'],
            },
          },
        },
      }
    ),
    mkTool(
      BUILTIN_PROACTIVE_TUNE_TOOL,
      '主动提醒策略',
      'local-proactive',
      '用自然语言调整主动自动提醒策略：开关、每小时/每天上限、合并窗口、默认/出门提前量、静音某类关键词、取消静音、LLM 文案开关、免打扰时段。调用后会自动弹出审批确认卡片，经用户同意后应用并立即重排。',
      {
        type: 'object',
        properties: {
          enabled: { type: 'boolean' },
          maxPerHour: { type: 'number', description: '每小时最多几条（1-10，紧急不受限）' },
          maxPerDay: { type: 'number', description: '每天最多几条（1-50，紧急不受限）' },
          mergeWindowMinutes: { type: 'number', description: '多少分钟内的多条合并成一条（0-60）' },
          defaultLeadMinutes: { type: 'number', description: '普通安排提前分钟数（0-180）' },
          departLeadMinutes: { type: 'number', description: '需出门/带东西的安排提前分钟数（0-240）' },
          muteKeyword: { type: 'string', description: '追加静音关键词，如「喝水」「健身」' },
          unmuteKeyword: { type: 'string', description: '移除某个静音关键词' },
          clearMuted: { type: 'boolean', description: '清空全部静音关键词' },
          llmCopy: { type: 'boolean', description: '是否让 AI 写个性化提醒文案' },
          quietHoursEnabled: { type: 'boolean' },
          quietStart: { type: 'string', description: '免打扰开始时间 HH:MM' },
          quietEnd: { type: 'string', description: '免打扰结束时间 HH:MM' },
        },
      }
    ),
    // --- Habits, Phase Shift & Weekly Report ---
    mkTool(
      BUILTIN_HABIT_LIST_TOOL,
      '习惯与节奏',
      'local-habits',
      '查看 Zest 学到的所有习惯（已确认/待确认/已暂停）以及今天是否存在阶段顺延。用户问「你记住了我哪些习惯」时调用。',
      { type: 'object', properties: {} }
    ),
    mkTool(
      BUILTIN_HABIT_MANAGE_TOOL,
      '习惯与节奏管理',
      'local-habits',
      '管理学到的习惯或触发节奏操作：confirm(确认习惯)/reject(不要该习惯)/update(改时间/频率/提前量/暂停)/forget(彻底忘记)/mine(立刻总结最近习惯)/phase_delay(把今天后续提醒顺延 N 分钟)/weekly_report(生成本周习惯周报)。',
      {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['confirm', 'reject', 'update', 'forget', 'mine', 'phase_delay', 'weekly_report'],
          },
          target: { type: 'string', description: '习惯 id 或标题关键词' },
          title: { type: 'string', description: 'update 时新标题，或 phase_delay 时原因名称' },
          time: { type: 'string', description: 'update 时新时间 HH:MM' },
          repeat: { type: 'string', enum: ['daily', 'weekdays', 'weekends'] },
          leadMinutes: { type: 'number', description: 'update 时提前提醒分钟数' },
          status: { type: 'string', enum: ['confirmed', 'paused'] },
          delayMinutes: { type: 'number', description: 'phase_delay 时顺延分钟数（默认 15）' },
        },
        required: ['action'],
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
      BUILTIN_PLUGIN_PLAN_TOOL,
      '本地插件规划',
      'local-plugins',
      '开发新微插件前必先调用此工具输出简洁蓝图（数据结构、权限、页面分区与交互校验点），确认方案后再调用 zest_plugin_save 编写代码。',
      {
        type: 'object',
        properties: {
          id: { type: 'string', description: '英文短横线 slug' },
          name: { type: 'string', description: '插件中文名' },
          goals: { type: 'string', description: '核心目标一句话' },
          storageKeys: { type: 'array', items: { type: 'string' }, description: '要存入 window.cca.storage 的键名列表' },
          uiSections: { type: 'array', items: { type: 'string' }, description: '页面区块规划' },
          permissions: { type: 'array', items: { type: 'string' }, description: '最小必要权限（默认 ["notify"]）' },
          checks: { type: 'array', items: { type: 'string' }, description: '要验证的关键交互点' },
        },
        required: ['id', 'name', 'goals'],
      }
    ),
    mkTool(
      BUILTIN_PLUGIN_SAVE_TOOL,
      '本地插件',
      'local-plugins',
      '创建或全量更新一个运行在 CSP iframe 沙箱中的本地 HTML 微插件。保存前会自动执行【静态规则检查 + JS 语法校验 + 无头沙箱加载/DOM/按钮点击冒烟自检】，未通过会返回 PLUGIN_VERIFY_FAILED 并拒绝保存！注意：提示用 window.cca.toast(...)（勿用 ui.toast），存储用异步 await window.cca.storage.get/set（禁 localStorage），禁 alert/confirm/prompt，禁外网 CDN/fetch。',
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
              '可选权限数组（仅允许 assistant/notify/deeplink/calendar.read/calendar.write/inbox.read/alarm/reminders/agenda/tasks/plugins.bridge）。storage、ledger 与 toast 无需声明权限。',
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
      BUILTIN_PLUGIN_PATCH_TOOL,
      '本地插件局部修改',
      'local-plugins',
      '对已有微插件 HTML 做精确局部 Search & Replace 修改（无需重写整篇代码），会自动保留上一版快照并执行完整沙箱自检。修改小功能或修 Bug 时优先使用此工具！',
      {
        type: 'object',
        properties: {
          id: { type: 'string', description: '已有插件 id' },
          target: { type: 'string', description: '单处修改：要替换的原始精确文本' },
          replacement: { type: 'string', description: '单处修改：替换后的新文本' },
          edits: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                target: { type: 'string' },
                replacement: { type: 'string' },
              },
              required: ['target', 'replacement'],
            },
            description: '批量局部修改数组（与单处 target/replacement 二选一）',
          },
        },
        required: ['id'],
      }
    ),
    mkTool(
      BUILTIN_PLUGIN_ROLLBACK_TOOL,
      '本地插件回滚',
      'local-plugins',
      '将本地微插件回滚到上一次修改前的快照版本（最多保留最近 5 个历史快照）。',
      {
        type: 'object',
        properties: { id: { type: 'string', description: '插件 id' } },
        required: ['id'],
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
      '写入或删除某个本地微插件的持久存储数据（与插件内 window.cca.storage 完全同源实时互通）。写入前建议先用 zest_plugin_get 查看该插件的 storageTypes 与源码解析方式；写入后会自动跑只读 Dry-Run 真数据渲染预览。',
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
    ),
    mkTool(
      BUILTIN_PLUGIN_INSPECT_TOOL,
      '本地插件真渲染自检',
      'local-plugins',
      '在 390px 只读 Dry-Run 无头沙箱中加载真实 storage 数据运行指定插件，返回 JS 报错、插件实际读取了哪些 storage key、页面真实可见文本预览以及横向溢出/按钮热区/对比度/重叠体检报告（不修改数据、不触发通知或闹钟）。',
      {
        type: 'object',
        properties: {
          id: { type: 'string', description: '插件 id' },
          theme: { type: 'string', enum: ['light', 'dark'], description: '可选预览主题，默认 light' },
        },
        required: ['id'],
      }
    )
  );

  return tools;
}

export function isJsonEncodedObjectOrArray(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
  try {
    const parsed = JSON.parse(trimmed);
    return typeof parsed === 'object' && parsed !== null;
  } catch {
    return false;
  }
}

export function describeStorageValueType(val: unknown): string {
  if (val === null) return 'null';
  if (Array.isArray(val)) return 'array';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return 'json-string(array)';
        if (typeof parsed === 'object' && parsed !== null) return 'json-string(object)';
      } catch {
        // plain string
      }
    }
    return 'string';
  }
  return typeof val;
}

export function detectPluginStorageExpectsJsonString(html: string): boolean {
  const src = String(html || '');
  if (/storage\.set\s*\([^)]*JSON\.stringify\s*\(/s.test(src)) return true;
  if (/storage\.get\s*\([\s\S]{0,160}JSON\.parse\s*\(/s.test(src)) {
    const hasGuard = /typeof\s+\w+\s*===\s*['"]string['"]|Array\.isArray\s*\(/.test(src);
    if (!hasGuard) return true;
  }
  return false;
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

  // --- Unified Agenda & Proactive Auto-Reminders ---
  if (def.toolName === BUILTIN_AGENDA_TODAY_TOOL) {
    const replan = args.replan === true;
    const horizonHours = Math.max(4, Math.min(168, Number(args.horizonHours) || 36));
    const planRes = await fetchPlans(conn);
    const plugins = listLocalPluginsSync().map((p) => ({
      id: p.id,
      name: p.name,
      data: readLocalPluginDataSync(p.id),
    }));
    const agenda = collectAgenda({
      now: Date.now(),
      plugins,
      plans: planRes.items,
      calendarEvents: ctx.calendarEvents,
      horizonHours,
    });
    let replanNote = '';
    if (replan && ctx.settings) {
      const rp = await runProactivePlanner(ctx.settings, {
        calendarEvents: ctx.calendarEvents,
        force: true,
        reason: 'tool',
      });
      ctx.onRemindersChanged?.();
      replanNote = `\n（已重排自动提醒：共 ${rp.planned.length} 条${rp.usedLlm > 0 ? `，AI 新写 ${rp.usedLlm} 条文案` : ''}）`;
    }
    const planned = getLastPlannedReminders();
    const agendaText = agenda.length === 0
      ? '暂无带时间的安排。'
      : agenda.map((it) => {
          const extras: string[] = [];
          if (it.location) extras.push(`@${it.location}`);
          if (it.bring?.length) extras.push(`带:${it.bring.join('/')}`);
          if (it.priority === 'high') extras.push('高优');
          return `- ${formatAgendaClock(it.startAt)}${it.endAt ? `-${formatAgendaClock(it.endAt)}` : ''} ${it.title}${extras.length ? `（${extras.join(' · ')}）` : ''} [${it.sourceLabel || it.source}]`;
        }).join('\n');
    const plannedText = planned.length === 0
      ? '暂无已排期的自动提醒。'
      : planned.map((p) => `- ${formatAgendaClock(p.fireAt)} 推送：${p.title}${p.body ? ` —— ${p.body}` : ''}`).join('\n');
    const cfg = loadAutoRemindConfig();
    return {
      ok: true,
      text: `今日安排总表（未来 ${horizonHours}h，共 ${agenda.length} 项）：\n${agendaText}\n\n当前自动提醒（开关=${cfg.enabled ? '开' : '关'}，上限 ${cfg.maxPerHour}/h · ${cfg.maxPerDay}/d${cfg.mutedKeywords.length ? `，静音=${cfg.mutedKeywords.join('/')}` : ''}）：\n${plannedText}${replanNote}`,
    };
  }

  if (def.toolName === BUILTIN_AGENDA_PUBLISH_TOOL) {
    const action = String(args.action || 'publish').toLowerCase();
    let msg = '';
    if (action === 'clear') {
      clearAgendaBucket('chat');
      msg = '已清空聊天来源的安排。';
    } else if (action === 'remove') {
      const matchTitle = String(args.matchTitle || '').trim();
      const removed = removeAgendaItems({ title: matchTitle });
      msg = removed > 0 ? `已从今日安排总表移除 ${removed} 条匹配「${matchTitle}」的记录。` : `未找到匹配「${matchTitle}」的安排。`;
    } else {
      const rawItems = Array.isArray(args.items) ? args.items : [];
      if (rawItems.length === 0) return { ok: false, text: '失败：publish 需要非空 items 数组。' };
      const res = publishAgenda('chat', rawItems, {
        source: 'chat',
        label: '聊天安排',
        replace: args.replace === true,
      });
      msg = `已写入今日安排总表：接收 ${res.accepted} 条${res.rejected > 0 ? `（跳过 ${res.rejected} 条无效项）` : ''}。`;
    }
    dispatchBusEvent('agenda.changed', { bucket: 'chat', action }, 'llm');
    ctx.onAgendaChanged?.();
    if (ctx.settings) {
      const rp = await runProactivePlanner(ctx.settings, {
        calendarEvents: ctx.calendarEvents,
        force: true,
        reason: 'chat_publish',
      });
      ctx.onRemindersChanged?.();
      msg += `已自动重排锁屏提醒（共 ${rp.planned.length} 条）。`;
    }
    return { ok: true, text: msg };
  }

  if (def.toolName === BUILTIN_PROACTIVE_TUNE_TOOL) {
    const cur = loadAutoRemindConfig();
    const patch: Parameters<typeof saveAutoRemindConfig>[0] = {};
    if (args.enabled !== undefined) patch.enabled = Boolean(args.enabled);
    if (args.llmCopy !== undefined) patch.llmCopy = Boolean(args.llmCopy);
    if (args.maxPerHour !== undefined) patch.maxPerHour = Number(args.maxPerHour);
    if (args.maxPerDay !== undefined) patch.maxPerDay = Number(args.maxPerDay);
    if (args.mergeWindowMinutes !== undefined) patch.mergeWindowMinutes = Number(args.mergeWindowMinutes);
    if (args.defaultLeadMinutes !== undefined) patch.defaultLeadMinutes = Number(args.defaultLeadMinutes);
    if (args.departLeadMinutes !== undefined) patch.departLeadMinutes = Number(args.departLeadMinutes);

    let muted = [...cur.mutedKeywords];
    if (args.clearMuted === true) muted = [];
    if (typeof args.unmuteKeyword === 'string' && args.unmuteKeyword.trim()) {
      const target = args.unmuteKeyword.trim().toLowerCase();
      muted = muted.filter((k) => k.toLowerCase() !== target);
    }
    if (typeof args.muteKeyword === 'string' && args.muteKeyword.trim()) {
      muted.push(args.muteKeyword.trim());
    }
    if (args.clearMuted === true || args.unmuteKeyword !== undefined || args.muteKeyword !== undefined) {
      patch.mutedKeywords = muted;
    }

    const next = saveAutoRemindConfig(patch);

    const quietPatch: Record<string, unknown> = {};
    if (args.quietHoursEnabled !== undefined) quietPatch.quietHoursEnabled = Boolean(args.quietHoursEnabled);
    if (typeof args.quietStart === 'string' && args.quietStart.trim()) quietPatch.quietStart = args.quietStart.trim();
    if (typeof args.quietEnd === 'string' && args.quietEnd.trim()) quietPatch.quietEnd = args.quietEnd.trim();
    if (Object.keys(quietPatch).length > 0) {
      await saveProactiveConfig(conn, quietPatch);
    }

    ctx.onProactiveChanged?.();
    let replanInfo = '';
    if (ctx.settings) {
      const rp = await runProactivePlanner(ctx.settings, {
        calendarEvents: ctx.calendarEvents,
        force: true,
        reason: 'tune',
      });
      ctx.onRemindersChanged?.();
      replanInfo = `，已重排自动提醒（当前 ${rp.planned.length} 条）`;
    }
    return {
      ok: true,
      text: `已调整主动提醒策略：开关=${next.enabled ? '开' : '关'}，上限 ${next.maxPerHour} 条/小时、${next.maxPerDay} 条/天，${next.mergeWindowMinutes} 分钟内合并，提前量 普通 ${next.defaultLeadMinutes} 分钟 / 出门 ${next.departLeadMinutes} 分钟，AI 文案=${next.llmCopy ? '开' : '关'}${next.mutedKeywords.length ? `，已静音：${next.mutedKeywords.join('、')}` : ''}${Object.keys(quietPatch).length ? `，免打扰=${JSON.stringify(quietPatch)}` : ''}${replanInfo}。`,
    };
  }

  // --- Habits, Phase Shift & Weekly Report ---
  if (def.toolName === BUILTIN_HABIT_LIST_TOOL) {
    const habits = loadHabits();
    const confirmed = habits.filter((h) => h.status === 'confirmed');
    const pending = habits.filter((h) => h.status === 'pending');
    const paused = habits.filter((h) => h.status === 'paused');
    const shift = getActivePhaseShift();
    const fmt = (list: typeof habits) => list.map((h) =>
      `- id=${h.id} | ${h.title}（${repeatLabelZh(h.repeat)} ${h.time}，提前 ${h.leadMinutes} 分，出现 ${h.occurrences} 次）`
    ).join('\n');
    const parts: string[] = [];
    parts.push(`已确认习惯（${confirmed.length}）：\n${confirmed.length ? fmt(confirmed) : '暂无'}`);
    if (pending.length) parts.push(`待你确认的习惯（${pending.length}）：\n${fmt(pending)}`);
    if (paused.length) parts.push(`已暂停（${paused.length}）：\n${fmt(paused)}`);
    if (shift) parts.push(`今日顺延状态：后续安排已顺延 +${shift.shiftMinutes} 分钟（原因：${shift.reasonTitle}）`);
    return { ok: true, text: parts.join('\n\n') };
  }

  if (def.toolName === BUILTIN_HABIT_MANAGE_TOOL) {
    const action = String(args.action || '').trim().toLowerCase();
    const target = String(args.target || args.title || '').trim();
    if (action === 'confirm') {
      const res = confirmHabitRule(target);
      if (!res.ok || !res.habit) return { ok: false, text: `未找到待确认习惯：${target}` };
      if (ctx.settings) await runProactivePlanner(ctx.settings, { calendarEvents: ctx.calendarEvents, force: true, reason: 'habit_confirm' });
      ctx.onRemindersChanged?.();
      return { ok: true, text: `已确认习惯「${res.habit.title}」（${repeatLabelZh(res.habit.repeat)} ${res.habit.time}），以后会自动提前 ${res.habit.leadMinutes} 分钟提醒你。` };
    }
    if (action === 'reject') {
      const res = rejectHabitRule(target);
      return res.ok && res.habit
        ? { ok: true, text: `好的，不会再把「${res.habit.title}」设为自动提醒。` }
        : { ok: false, text: `未找到习惯：${target}` };
    }
    if (action === 'update') {
      const repRaw = typeof args.repeat === 'string' ? args.repeat : undefined;
      const repeat: HabitRepeat | undefined = repRaw === 'daily' || repRaw === 'weekdays' || repRaw === 'weekends' ? repRaw : undefined;
      const stRaw = typeof args.status === 'string' ? args.status : undefined;
      const status: HabitStatus | undefined = stRaw === 'confirmed' || stRaw === 'paused' ? stRaw : undefined;
      const res = updateHabitRule(target, {
        title: typeof args.title === 'string' ? args.title : undefined,
        time: typeof args.time === 'string' ? args.time : undefined,
        repeat,
        leadMinutes: args.leadMinutes !== undefined ? Number(args.leadMinutes) : undefined,
        status,
      });
      if (!res.ok || !res.habit) return { ok: false, text: `未找到习惯：${target}` };
      if (ctx.settings) await runProactivePlanner(ctx.settings, { calendarEvents: ctx.calendarEvents, force: true, reason: 'habit_update' });
      ctx.onRemindersChanged?.();
      return { ok: true, text: `已更新习惯「${res.habit.title}」：${repeatLabelZh(res.habit.repeat)} ${res.habit.time}，提前 ${res.habit.leadMinutes} 分钟，状态=${res.habit.status}。` };
    }
    if (action === 'forget') {
      const res = forgetHabitRule(target);
      if (!res.ok) return { ok: false, text: `未找到要忘记的习惯：${target}` };
      if (ctx.settings) await runProactivePlanner(ctx.settings, { calendarEvents: ctx.calendarEvents, force: true, reason: 'habit_forget' });
      ctx.onRemindersChanged?.();
      return { ok: true, text: `已彻底忘记习惯「${res.removedTitle}」并取消后续自动提醒。` };
    }
    if (action === 'mine') {
      if (!ctx.settings) return { ok: false, text: '缺少上下文，暂无法总结习惯。' };
      const res = await runHabitMiningIfDue(ctx.settings, { force: true });
      if (res.newPending.length === 0) return { ok: true, text: '扫描完最近 14 天的日常，暂时还没有新出现的稳定规律（需要同类事件在相近时间出现 ≥3 天）。' };
      return {
        ok: true,
        text: `新发现 ${res.newPending.length} 个可能习惯（等你确认后再固化）：\n` +
          res.newPending.map((h) => `- ${h.title}（${repeatLabelZh(h.repeat)} ${h.time}，出现 ${h.occurrences} 次）`).join('\n'),
      };
    }
    if (action === 'phase_delay') {
      const mins = Math.max(5, Math.min(120, Number(args.delayMinutes) || 15));
      const shift = applyPhaseShift(Date.now(), mins, typeof args.title === 'string' ? args.title : '当前阶段');
      let count = 0;
      if (ctx.settings) {
        const rp = await runProactivePlanner(ctx.settings, { calendarEvents: ctx.calendarEvents, force: true, reason: 'phase_delay_tool' });
        count = rp.planned.length;
        ctx.onRemindersChanged?.();
      }
      return { ok: true, text: `已把今天后续安排的提醒累计顺延 +${shift.shiftMinutes} 分钟（当前共 ${count} 条提醒）。` };
    }
    if (action === 'weekly_report') {
      if (!ctx.settings) return { ok: false, text: '缺少上下文，暂无法生成周报。' };
      const rep = await runWeeklyReportIfDue(ctx.settings, { force: true });
      return { ok: true, text: `${rep.title}\n\n${rep.body}` };
    }
    return { ok: false, text: `不支持的操作：${action}` };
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
          storageTypes: Object.fromEntries(
            Object.entries(data.data || {}).map(([k, v]) => [k, describeStorageValueType(v)])
          ),
          runtimeTelemetry: getPluginTelemetry(p.id) || undefined,
          html: p.html,
        },
        null,
        2
      ),
    };
  }

  if (def.toolName === BUILTIN_PLUGIN_PLAN_TOOL) {
    const id = String(args.id || '').trim() || `tool-${Date.now()}`;
    const name = String(args.name || id).trim();
    const goals = String(args.goals || '').trim();
    const storageKeys = Array.isArray(args.storageKeys) ? args.storageKeys.map(String) : [];
    const uiSections = Array.isArray(args.uiSections) ? args.uiSections.map(String) : [];
    const perms = sanitizePluginPermissions(args.permissions);
    const checks = Array.isArray(args.checks) ? args.checks.map(String) : [];
    return {
      ok: true,
      text: [
        `插件架构蓝图已确认：「${name}」(id=${id})`,
        `- 目标：${goals || '按用户需求构建微工具'}`,
        `- 权限：[${perms.join(', ')}]`,
        storageKeys.length ? `- 存储键：[${storageKeys.join(', ')}]` : '',
        uiSections.length ? `- 页面区块：[${uiSections.join(' / ')}]` : '',
        checks.length ? `- 自检清单：[${checks.join('；')}]` : '',
        '现在请严格按上述蓝图编写单文件 HTML 并调用 zest_plugin_save（遵循 window.cca.toast 与异步 window.cca.storage 规范）。',
      ].filter(Boolean).join('\n'),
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

    // Agent Harness Verification Gate: static lint + JS syntax + headless sandbox real-data Dry-Run load/layout test
    const existingStoreData = (await fetchPluginData(conn, id).catch(() => ({ data: {} as Record<string, unknown> }))).data;
    const check = await verifyPluginInHeadlessSandbox({
      id,
      name,
      html: rawHtml,
      permissions,
      placement,
      initialStorage: existingStoreData,
    });
    if (!check.ok) {
      return {
        ok: false,
        text:
          'PLUGIN_VERIFY_FAILED（沙箱自检未通过，已拦截未保存，请修复以下问题后重新调用 zest_plugin_save 或 zest_plugin_patch）：\n' +
          check.errors.map((e, i) => `${i + 1}. ${e}`).join('\n') +
          formatRenderSummaryForLlm(check),
      };
    }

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
    const renderFeedback = formatRenderSummaryForLlm(check);
    return {
      ok: true,
      text: (lowRisk
        ? `已通过静态语法检查与无头沙箱自检（${check.stage}）并保存本地插件「${name}」（id=${id}，v${saved?.version || '1.0.0'}，权限=${permissions.join('/')}），已自动启用，用户可直接点聊天卡片「立即打开」。`
        : `已通过静态语法检查与无头沙箱自检（${check.stage}）并保存本地插件「${name}」（id=${id}，v${saved?.version || '1.0.0'}，权限=${permissions.join('/')}），因涉及较高权限，需用户点击聊天卡片「批准并打开」后使用。`) + renderFeedback,
    };
  }

  if (def.toolName === BUILTIN_PLUGIN_PATCH_TOOL) {
    const id = String(args.id || '').trim();
    const existing = getLocalPluginByIdSync(id);
    if (!existing) {
      return { ok: false, text: `未找到本地插件 id=${id}，请先调用 zest_plugin_list 确认真实 id。` };
    }
    const edits: Array<{ target: string; replacement: string }> = [];
    if (Array.isArray(args.edits)) {
      for (const e of args.edits) {
        if (e && typeof e === 'object' && typeof (e as { target?: unknown }).target === 'string') {
          edits.push({
            target: (e as { target: string }).target,
            replacement: String((e as { replacement?: unknown }).replacement ?? ''),
          });
        }
      }
    } else if (typeof args.target === 'string') {
      edits.push({ target: args.target, replacement: String(args.replacement ?? '') });
    }
    if (edits.length === 0) {
      return { ok: false, text: 'PATCH_ERROR：未提供有效的 target/replacement 或 edits 数组。' };
    }

    let nextHtml = existing.html;
    for (let i = 0; i < edits.length; i++) {
      const { target, replacement } = edits[i];
      if (!target || !nextHtml.includes(target)) {
        return {
          ok: false,
          text: `PATCH_TARGET_NOT_FOUND：第 ${i + 1} 处 target 未在插件源码中匹配到，请先调用 zest_plugin_get(id="${id}") 查看最新源码后重试。`,
        };
      }
      nextHtml = nextHtml.replace(target, replacement);
    }

    const existingStoreData = (await fetchPluginData(conn, existing.id).catch(() => ({ data: {} as Record<string, unknown> }))).data;
    const check = await verifyPluginInHeadlessSandbox({
      id: existing.id,
      name: existing.name,
      html: nextHtml,
      permissions: existing.permissions,
      placement: existing.placement,
      initialStorage: existingStoreData,
    });
    if (!check.ok) {
      return {
        ok: false,
        text:
          'PLUGIN_VERIFY_FAILED（局部修改后沙箱自检未通过，已拦截未覆盖原版本）：\n' +
          check.errors.map((e, i) => `${i + 1}. ${e}`).join('\n') +
          formatRenderSummaryForLlm(check),
      };
    }

    const list = upsertLocalPluginSync({ ...existing, html: nextHtml, updatedAt: Date.now() });
    const saved = list.find((p) => p.id === existing.id);
    ctx.onPluginSaved?.({
      id: existing.id,
      name: existing.name,
      description: existing.description,
      icon: existing.icon,
      permissions: existing.permissions,
      placement: existing.placement,
      html: nextHtml,
    });
    ctx.onPluginsChanged?.();
    return {
      ok: true,
      text:
        `已应用 ${edits.length} 处局部修改并通过沙箱自检（${check.stage}），插件「${existing.name}」已更新至 v${saved?.version || existing.version}（已自动保存上一版快照，支持回滚）。` +
        formatRenderSummaryForLlm(check),
    };
  }

  if (def.toolName === BUILTIN_PLUGIN_ROLLBACK_TOOL) {
    const id = String(args.id || '').trim();
    const res = rollbackLocalPluginSync(id);
    if (!res.ok || !res.plugin) {
      return { ok: false, text: `插件 id=${id} 没有可回滚的历史快照。` };
    }
    ctx.onPluginsChanged?.();
    return { ok: true, text: `已将插件「${res.plugin.name}」回滚至上一版快照（当前版本 v${res.plugin.version}）。` };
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
    let valueToSave: unknown = args.value;
    let compatNote = '';
    if (args.remove !== true) {
      const existingRes = await fetchPluginData(conn, id).catch(() => ({ data: {} as Record<string, unknown> }));
      const prev = existingRes.data[key];
      const plugin = getLocalPluginByIdSync(id);
      const htmlExpectsJsonString = plugin?.html ? detectPluginStorageExpectsJsonString(plugin.html) : false;
      if (
        typeof args.value === 'object' &&
        args.value !== null &&
        (isJsonEncodedObjectOrArray(prev) || htmlExpectsJsonString)
      ) {
        valueToSave = JSON.stringify(args.value);
        compatNote = '（检测到该插件按 JSON 字符串存储，已自动序列化以兼容 JSON.parse 读取）';
      } else if (
        isJsonEncodedObjectOrArray(args.value) &&
        prev !== undefined &&
        typeof prev === 'object' &&
        prev !== null &&
        !htmlExpectsJsonString
      ) {
        valueToSave = JSON.parse(args.value as string);
        compatNote = '（检测到该键原有值为原生对象/数组，已自动还原为原生结构保存）';
      }
    }
    await savePluginData(conn, id, {
      key,
      value: valueToSave,
      remove: args.remove === true,
      source: 'llm',
    });
    if (args.remove === true) {
      return { ok: true, text: `已删除插件 ${id} 的键 ${key}（已同步至插件 storage）。` };
    }
    const targetPlugin = getLocalPluginByIdSync(id);
    let renderNote = '';
    if (targetPlugin) {
      const updatedStore = (await fetchPluginData(conn, id).catch(() => ({ data: {} as Record<string, unknown> }))).data;
      const check = await verifyPluginInHeadlessSandbox({
        id: targetPlugin.id,
        name: targetPlugin.name,
        html: targetPlugin.html,
        permissions: targetPlugin.permissions,
        placement: targetPlugin.placement,
        initialStorage: updatedStore,
        clickButtons: false,
      });
      if (!check.ok) {
        renderNote += `\n⚠️ 写入后沙箱真数据渲染发现问题：\n${check.errors.map((e, i) => `${i + 1}. ${e}`).join('\n')}`;
      }
      renderNote += formatRenderSummaryForLlm(check);
    }
    return {
      ok: true,
      text: `已写入插件 ${id} 的键 ${key}（类型：${describeStorageValueType(valueToSave)}，已同步至插件 storage）。${compatNote}${renderNote}`,
    };
  }

  if (def.toolName === BUILTIN_PLUGIN_INSPECT_TOOL) {
    const id = String(args.id || '').trim();
    const targetPlugin = getLocalPluginByIdSync(id);
    if (!targetPlugin) return { ok: false, text: `未找到本地插件 id=${id}` };
    const theme = args.theme === 'dark' ? 'dark' : 'light';
    const storeData = (await fetchPluginData(conn, id).catch(() => ({ data: {} as Record<string, unknown> }))).data;
    const check = await verifyPluginInHeadlessSandbox({
      id: targetPlugin.id,
      name: targetPlugin.name,
      html: targetPlugin.html,
      permissions: targetPlugin.permissions,
      placement: targetPlugin.placement,
      initialStorage: storeData,
      theme,
      clickButtons: false,
    });
    const statusLine = check.ok
      ? `✅ 插件「${targetPlugin.name}」（${theme} 主题）390px 真数据 Dry-Run 渲染检查通过。`
      : `⚠️ 插件「${targetPlugin.name}」（${theme} 主题）发现以下问题：\n${check.errors.map((e, i) => `${i + 1}. ${e}`).join('\n')}`;
    return {
      ok: check.ok,
      text: statusLine + formatRenderSummaryForLlm(check),
    };
  }

  // --- Real-World Phone Actions ---
  if (
    def.toolName === BUILTIN_RIDE_HAIL_TOOL ||
    def.toolName === BUILTIN_PHONE_ORDER_TOOL ||
    def.toolName === BUILTIN_PHONE_TASK_TOOL ||
    def.toolName === BUILTIN_AMAP_ROUTE_TOOL ||
    def.toolName === BUILTIN_DEEPLINK_TOOL ||
    def.toolName === BUILTIN_MEDIA_CONTROL_TOOL
  ) {
    const action = toolCallToCcaAction(def.toolName, args);
    if (!action) {
      return { ok: false, text: `参数错误：无法构造 ${def.toolName} 动作。` };
    }
    try {
      const msg = await executeCcaAction(action, ctx.settings);
      return { ok: true, text: msg };
    } catch (err) {
      return {
        ok: false,
        text: err instanceof Error ? err.message : `执行 ${def.toolName} 失败`,
      };
    }
  }

  return { ok: false, text: `未知内置工具：${def.toolName}` };
}
