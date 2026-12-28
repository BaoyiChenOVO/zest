import type {
  CcaAction,
  LedgerCategory,
  PhoneOrderPlatform,
  ProactiveCategory,
  ReminderRepeat,
} from '../types/cca';

export const CREATION_APPROVAL_TOOL_NAMES: ReadonlySet<string> = new Set([
  'zest_alarm_set',
  'zest_timer_set',
  'zest_calendar_create',
  'zest_reminder_upsert',
  'zest_agenda_publish',
  'zest_plan_upsert',
  'zest_notify_schedule',
  'zest_ride_hail',
  'zest_phone_order',
  'zest_phone_task',
  'zest_amap_route',
  'zest_deeplink',
  'zest_media_control',
  'zest_pickup_add',
  'zest_ledger_add',
  'zest_proactive_update',
  'zest_proactive_tune',
]);

export const CREATION_APPROVAL_ACTION_TYPES: ReadonlySet<CcaAction['type']> = new Set([
  'alarm',
  'timer',
  'calendar_create',
  'remind_track',
  'plan_add',
  'notify',
  'agenda_publish',
  'ride_hail',
  'phone_order',
  'phone_task',
  'amap_route',
  'deeplink',
  'media_control',
  'pickup_add',
  'ledger_add',
  'proactive_config',
]);

export function needsCreationApproval(
  toolName: string,
  args?: Record<string, unknown>
): boolean {
  if (!CREATION_APPROVAL_TOOL_NAMES.has(toolName)) return false;
  if (toolName === 'zest_agenda_publish') {
    const act = String(args?.action || 'publish').trim().toLowerCase();
    if (act === 'remove' || act === 'clear') return false;
  }
  return true;
}

export function isCreationApprovalAction(action: CcaAction): boolean {
  return CREATION_APPROVAL_ACTION_TYPES.has(action.type);
}

const DAY_LABELS: Record<number, string> = {
  1: '周日',
  2: '周一',
  3: '周二',
  4: '周三',
  5: '周四',
  6: '周五',
  7: '周六',
};

function normalizeAlarmDays(days?: unknown): number[] | undefined {
  if (!Array.isArray(days)) return undefined;
  const unique = Array.from(
    new Set(
      days
        .map((d) => Number(d))
        .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
    )
  ).sort((a, b) => a - b);
  return unique.length > 0 ? unique : undefined;
}

export function formatAlarmDaysLabel(days?: unknown): string {
  const norm = normalizeAlarmDays(days);
  if (!norm) return '仅今天';
  if (norm.length === 7) return '每天';
  if (norm.length === 5 && [2, 3, 4, 5, 6].every((d) => norm.includes(d))) return '工作日';
  if (norm.length === 2 && norm.includes(1) && norm.includes(7)) return '周末';
  return norm.map((d) => DAY_LABELS[d]).join('、');
}

export function formatReminderRepeatLabel(repeat?: unknown): string {
  switch (String(repeat || 'none').toLowerCase()) {
    case 'daily':
      return '每天';
    case 'weekdays':
      return '工作日';
    case 'weekends':
      return '周末';
    case 'weekly':
      return '每周';
    case 'monthly':
      return '每月';
    default:
      return '仅一次';
  }
}

export function formatTimerDuration(secondsRaw: unknown): string {
  const seconds = Math.max(1, Math.round(Number(secondsRaw) || 60));
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins > 0) {
    return secs > 0 ? `${mins} 分 ${secs} 秒` : `${mins} 分钟`;
  }
  return `${secs} 秒`;
}

function formatIsoClock(isoRaw: unknown): string {
  const s = String(isoRaw || '').trim();
  if (!s) return '';
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return s;
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  const now = new Date();
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  if (sameDay) return `今天 ${hh}:${mm}`;
  const tmr = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const isTmr =
    dt.getFullYear() === tmr.getFullYear() &&
    dt.getMonth() === tmr.getMonth() &&
    dt.getDate() === tmr.getDate();
  if (isTmr) return `明天 ${hh}:${mm}`;
  return `${dt.getMonth() + 1}月${dt.getDate()}日 ${hh}:${mm}`;
}

function formatCalendarRange(startIsoRaw: unknown, endIsoRaw?: unknown): string {
  const startLabel = formatIsoClock(startIsoRaw);
  if (!startLabel || !endIsoRaw) return startLabel;
  const startDt = new Date(String(startIsoRaw || ''));
  const endDt = new Date(String(endIsoRaw || ''));
  if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime())) {
    return startLabel;
  }
  const sameDay =
    startDt.getFullYear() === endDt.getFullYear() &&
    startDt.getMonth() === endDt.getMonth() &&
    startDt.getDate() === endDt.getDate();
  if (sameDay) {
    const eh = String(endDt.getHours()).padStart(2, '0');
    const em = String(endDt.getMinutes()).padStart(2, '0');
    return `${startLabel} - ${eh}:${em}`;
  }
  return `${startLabel} 至 ${formatIsoClock(endIsoRaw)}`;
}

function formatLeadMinutes(raw: unknown): string {
  if (!Array.isArray(raw) || raw.length === 0) return '';
  const nums = raw
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => b - a);
  if (nums.length === 0) return '';
  return nums
    .map((m) => {
      if (m === 0) return '准点';
      if (m >= 1440 && m % 1440 === 0) return `提前 ${m / 1440} 天`;
      if (m >= 60 && m % 60 === 0) return `提前 ${m / 60} 小时`;
      return `提前 ${m} 分钟`;
    })
    .join('、');
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export type ApprovalCardKind =
  | 'alarm'
  | 'timer'
  | 'reminder'
  | 'agenda'
  | 'calendar'
  | 'plan'
  | 'notify'
  | 'ride'
  | 'order'
  | 'phone_task'
  | 'route'
  | 'deeplink'
  | 'media'
  | 'pickup'
  | 'ledger'
  | 'proactive'
  | 'mcp';

export interface ApprovalCardField {
  label: string;
  value: string;
}

export interface ApprovalAgendaPreviewItem {
  time: string;
  title: string;
  meta?: string;
}

export interface ApprovalCardViewModel {
  kind: ApprovalCardKind;
  categoryLabel: string;
  subtitle: string;
  badge: string;
  headline: string;
  heroTime?: string;
  repeatLabel?: string;
  urgent?: boolean;
  fields: ApprovalCardField[];
  agendaItems?: ApprovalAgendaPreviewItem[];
  confirmLabel: string;
  rejectLabel: string;
  allowSession: boolean;
  editable:
    | 'alarm'
    | 'timer'
    | 'reminder'
    | 'calendar'
    | 'plan'
    | 'notify'
    | 'ride'
    | 'order'
    | 'phone_task'
    | 'route'
    | 'media'
    | 'pickup'
    | 'ledger'
    | 'none';
  rawArgs: Record<string, unknown>;
}

const ROUTE_MODE_LABELS: Record<string, string> = {
  driving: '驾车',
  transit: '公交地铁',
  walking: '步行',
  bicycling: '骑行',
};

const MEDIA_ACTION_LABELS: Record<string, string> = {
  play: '播放音乐',
  pause: '暂停播放',
  toggle: '播放 / 暂停',
  next: '下一首',
  previous: '上一首',
  open_netease: '打开网易云搜索',
};

const PROACTIVE_BOOL_LABELS: Record<string, string> = {
  enabled: '主动关怀总开关',
  quietHoursEnabled: '免打扰时段',
  morningWeatherEnabled: '早安天气',
  rainAlertEnabled: '降雨提醒',
  coldFrontEnabled: '降温提醒',
  departureAlertEnabled: '出发提醒',
  bedtimeEnabled: '早睡提醒',
  lunchEnabled: '午饭提醒',
  anniversaryEnabled: '纪念日提醒',
  parcelInstantEnabled: '快递即时提醒',
  parcelFollowupEnabled: '晚间取件提醒',
  hydrationEnabled: '喝水提醒',
  briefingEnabled: '每日简报',
  llmCopy: 'AI 个性化文案',
};

const PROACTIVE_VALUE_LABELS: Record<string, string> = {
  quietStart: '免打扰开始',
  quietEnd: '免打扰结束',
  morningWeatherTime: '早安天气时间',
  weatherCity: '天气城市',
  bedtimeTime: '早睡时间',
  lunchTime: '午饭时间',
  parcelFollowupTime: '取件跟进时间',
  hydrationStart: '喝水开始',
  hydrationEnd: '喝水结束',
  hydrationIntervalMinutes: '喝水间隔（分钟）',
  briefingMorningTime: '早报时间',
  briefingEveningTime: '晚报时间',
  maxPerHour: '每小时上限',
  maxPerDay: '每天上限',
  mergeWindowMinutes: '合并窗口（分钟）',
  defaultLeadMinutes: '普通提前（分钟）',
  departLeadMinutes: '出门提前（分钟）',
  muteKeyword: '静音关键词',
  unmuteKeyword: '取消静音',
};

function buildProactiveFields(args: Record<string, unknown>): ApprovalCardField[] {
  const fields: ApprovalCardField[] = [];
  for (const [k, label] of Object.entries(PROACTIVE_BOOL_LABELS)) {
    if (typeof args[k] === 'boolean') {
      fields.push({ label, value: args[k] ? '开启' : '关闭' });
    }
  }
  for (const [k, label] of Object.entries(PROACTIVE_VALUE_LABELS)) {
    const v = args[k];
    if (v === undefined || v === null || v === '') continue;
    fields.push({ label, value: String(v) });
  }
  if (args.clearMuted === true) {
    fields.push({ label: '静音列表', value: '清空全部静音关键词' });
  }
  return fields.slice(0, 8);
}

export function buildApprovalCardFromTool(
  toolName: string,
  serverName: string,
  args: Record<string, unknown>,
  reason?: string
): ApprovalCardViewModel {
  switch (toolName) {
    case 'zest_alarm_set': {
      const hour = clampInt(args.hour, 0, 23, 8);
      const minute = clampInt(args.minute, 0, 59, 0);
      const hh = String(hour).padStart(2, '0');
      const mm = String(minute).padStart(2, '0');
      const message = String(args.message || '').trim() || '闹钟提醒';
      const repeatLabel = formatAlarmDaysLabel(args.days);
      const fields: ApprovalCardField[] = [{ label: '重复', value: repeatLabel }];
      if (message) fields.push({ label: '标签', value: message });
      return {
        kind: 'alarm',
        categoryLabel: '系统闹钟',
        subtitle: 'Zest 请求创建',
        badge: '待你确认',
        headline: message,
        heroTime: `${hh}:${mm}`,
        repeatLabel,
        fields,
        confirmLabel: '同意创建',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'alarm',
        rawArgs: args,
      };
    }
    case 'zest_timer_set': {
      const durText = formatTimerDuration(args.seconds);
      const message = String(args.message || '').trim() || '倒计时';
      return {
        kind: 'timer',
        categoryLabel: '系统倒计时',
        subtitle: 'Zest 请求启动',
        badge: '待你确认',
        headline: message,
        heroTime: durText,
        fields: [{ label: '标签', value: message }],
        confirmLabel: '同意开始',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'timer',
        rawArgs: args,
      };
    }
    case 'zest_reminder_upsert': {
      const title = String(args.title || '').trim() || '日常提醒';
      const dueRaw = args.dueAtIso ?? args.dueAt;
      const heroTime = formatIsoClock(dueRaw);
      const repeatLabel = formatReminderRepeatLabel(args.repeat);
      const leadText = formatLeadMinutes(args.leadMinutes);
      const note = String(args.note || '').trim();
      const isUpdate = Boolean(args.id || args.matchTitle);
      const fields: ApprovalCardField[] = [{ label: '重复', value: repeatLabel }];
      if (leadText) fields.push({ label: '提前提醒', value: leadText });
      if (note) fields.push({ label: '备注', value: note });
      return {
        kind: 'reminder',
        categoryLabel: '日常提醒',
        subtitle: isUpdate ? 'Zest 请求更新' : 'Zest 请求创建',
        badge: '待你确认',
        headline: title,
        heroTime: heroTime || undefined,
        repeatLabel,
        urgent: Boolean(args.urgent),
        fields,
        confirmLabel: isUpdate ? '同意更新' : '同意创建',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'reminder',
        rawArgs: args,
      };
    }
    case 'zest_agenda_publish': {
      const rawItems = Array.isArray(args.items) ? args.items : [];
      const agendaItems: ApprovalAgendaPreviewItem[] = rawItems.map((raw) => {
        const it = (raw || {}) as Record<string, unknown>;
        const start = String(it.startTime || '').trim();
        const end = String(it.endTime || '').trim();
        const time = start && end ? `${start}-${end}` : start || '未设时间';
        const title = String(it.title || '').trim() || '安排';
        const metaParts: string[] = [];
        if (typeof it.location === 'string' && it.location.trim()) metaParts.push(it.location.trim());
        if (Array.isArray(it.bring) && it.bring.length > 0) {
          const bringText = it.bring.map((x) => String(x || '').trim()).filter(Boolean).join('、');
          if (bringText) metaParts.push(`带：${bringText}`);
        }
        if (typeof it.note === 'string' && it.note.trim()) metaParts.push(it.note.trim());
        if (it.leadMinutes !== undefined && Number.isFinite(Number(it.leadMinutes))) {
          metaParts.push(`提前 ${Number(it.leadMinutes)} 分钟`);
        }
        return {
          time,
          title,
          meta: metaParts.length > 0 ? metaParts.join(' · ') : undefined,
        };
      });
      return {
        kind: 'agenda',
        categoryLabel: '今日安排',
        subtitle: 'Zest 请求加入',
        badge: '待你确认',
        headline: `共 ${agendaItems.length} 项日常安排`,
        repeatLabel: args.replace === true ? '替换聊天安排' : '加入今日安排',
        fields: [],
        agendaItems,
        confirmLabel: '同意创建',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'none',
        rawArgs: args,
      };
    }
    case 'zest_calendar_create': {
      const title = String(args.title || '').trim() || '日程';
      const heroTime = formatCalendarRange(args.startIso, args.endIso);
      const location = String(args.location || '').trim();
      const description = String(args.description || '').trim();
      const fields: ApprovalCardField[] = [];
      if (location) fields.push({ label: '地点', value: location });
      if (description) fields.push({ label: '说明', value: description });
      return {
        kind: 'calendar',
        categoryLabel: '系统日历',
        subtitle: 'Zest 请求写入',
        badge: '待你确认',
        headline: title,
        heroTime: heroTime || undefined,
        fields,
        confirmLabel: '同意写入',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'calendar',
        rawArgs: args,
      };
    }
    case 'zest_plan_upsert': {
      const title = String(args.title || '').trim() || '近期计划';
      const timeframe = String(args.timeframe || '').trim() || '近期';
      const isHigh = args.priority === 'high';
      const note = String(args.note || '').trim();
      const isUpdate = Boolean(args.id || args.matchTitle);
      const fields: ApprovalCardField[] = [{ label: '优先级', value: isHigh ? '高优先级' : '普通' }];
      if (note) fields.push({ label: '备注', value: note });
      return {
        kind: 'plan',
        categoryLabel: '近期计划',
        subtitle: isUpdate ? 'Zest 请求更新' : 'Zest 请求创建',
        badge: '待你确认',
        headline: title,
        repeatLabel: timeframe,
        urgent: isHigh,
        fields,
        confirmLabel: isUpdate ? '同意更新' : '同意创建',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'plan',
        rawArgs: args,
      };
    }
    case 'zest_notify_schedule': {
      const title = String(args.title || '').trim() || '锁屏提醒';
      const body = String(args.body || '').trim();
      const delayMinutes = Math.max(0, Number(args.delayMinutes) || 0);
      const heroTime = delayMinutes > 0 ? `${delayMinutes} 分钟后` : '立即发送';
      const fields: ApprovalCardField[] = [];
      if (body) fields.push({ label: '提醒内容', value: body });
      return {
        kind: 'notify',
        categoryLabel: '锁屏提醒',
        subtitle: 'Zest 请求创建',
        badge: '待你确认',
        headline: title,
        heroTime,
        urgent: Boolean(args.urgent),
        fields,
        confirmLabel: '同意创建',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'notify',
        rawArgs: args,
      };
    }
    case 'zest_ride_hail': {
      const destination = String(args.destination || '').trim() || '目的地';
      const origin = String(args.origin || '').trim();
      const rideType = String(args.rideType || '').trim() || '快车';
      const mode = String(args.mode || 'agent').toLowerCase();
      const fields: ApprovalCardField[] = [];
      if (origin) fields.push({ label: '出发地', value: origin });
      fields.push({ label: '安全保护', value: '呼叫前交由你确认' });
      return {
        kind: 'ride',
        categoryLabel: '打车出行',
        subtitle: 'Zest 请求叫车',
        badge: '待你确认',
        headline: destination,
        repeatLabel: rideType,
        fields,
        confirmLabel: mode === 'deeplink' ? '同意直接打开' : '同意叫车',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'ride',
        rawArgs: args,
      };
    }
    case 'zest_phone_order': {
      const brand = String(args.brand || '').trim();
      const item = String(args.item || '').trim();
      const store = String(args.store || '').trim();
      const specs = String(args.specs || '').trim();
      const headline = [brand, item].filter(Boolean).join(' · ') || '代点商品';
      const fields: ApprovalCardField[] = [];
      if (specs) fields.push({ label: '规格', value: specs });
      if (store) fields.push({ label: '门店', value: store });
      fields.push({ label: '安全保护', value: '结算页交由你付款' });
      return {
        kind: 'order',
        categoryLabel: 'AI 代点单',
        subtitle: 'Zest 请求代点',
        badge: '待你确认',
        headline,
        repeatLabel: store || undefined,
        fields,
        confirmLabel: '同意代点单',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'order',
        rawArgs: args,
      };
    }
    case 'zest_phone_task': {
      const goal = String(args.goal || '').trim() || '执行手机操作';
      const appName = String(args.appName || '').trim();
      const fields: ApprovalCardField[] = [];
      if (appName) fields.push({ label: '目标应用', value: appName });
      fields.push({ label: '安全保护', value: '关键确认/付款前交回给你' });
      return {
        kind: 'phone_task',
        categoryLabel: 'AI 代操作',
        subtitle: 'Zest 请求执行',
        badge: '待你确认',
        headline: goal,
        repeatLabel: appName || undefined,
        fields,
        confirmLabel: '同意开始',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'phone_task',
        rawArgs: args,
      };
    }
    case 'zest_amap_route': {
      const destination = String(args.destination || '').trim() || '目的地';
      const origin = String(args.origin || '').trim();
      const modeKey = String(args.mode || 'driving').toLowerCase();
      const modeLabel = ROUTE_MODE_LABELS[modeKey] || '驾车';
      const detail = String(args.detail || '').trim();
      const fields: ApprovalCardField[] = [];
      if (origin) fields.push({ label: '出发地', value: origin });
      if (detail) fields.push({ label: '说明', value: detail });
      return {
        kind: 'route',
        categoryLabel: '高德导航',
        subtitle: 'Zest 请求导航',
        badge: '待你确认',
        headline: destination,
        repeatLabel: modeLabel,
        fields,
        confirmLabel: '同意打开导航',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'route',
        rawArgs: args,
      };
    }
    case 'zest_deeplink': {
      const label = String(args.label || '').trim() || '外部应用';
      const url = String(args.url || '').trim();
      const fallbackUrl = String(args.fallbackUrl || '').trim();
      const fields: ApprovalCardField[] = [];
      if (url) fields.push({ label: '目标链接', value: url.length > 72 ? `${url.slice(0, 69)}...` : url });
      if (fallbackUrl) {
        fields.push({ label: '网页兜底', value: fallbackUrl.length > 72 ? `${fallbackUrl.slice(0, 69)}...` : fallbackUrl });
      }
      return {
        kind: 'deeplink',
        categoryLabel: '拉起应用',
        subtitle: 'Zest 请求打开',
        badge: '待你确认',
        headline: label,
        fields,
        confirmLabel: '同意打开',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'none',
        rawArgs: args,
      };
    }
    case 'zest_media_control': {
      const actKey = String(args.action || 'toggle').toLowerCase();
      const headline = MEDIA_ACTION_LABELS[actKey] || '控制播放';
      const query = String(args.query || '').trim();
      const fields: ApprovalCardField[] = [];
      if (query) fields.push({ label: '搜索词', value: query });
      return {
        kind: 'media',
        categoryLabel: '音乐控制',
        subtitle: 'Zest 请求控制播放',
        badge: '待你确认',
        headline,
        repeatLabel: query || undefined,
        fields,
        confirmLabel: '同意执行',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'media',
        rawArgs: args,
      };
    }
    case 'zest_pickup_add': {
      const isFood = args.kind === 'food';
      const pickupCode = String(args.pickupCode || '').trim();
      const trackingNo = String(args.trackingNo || '').trim();
      const carrierName = String(args.carrierName || '').trim();
      const station = String(args.station || '').trim();
      const deadline = String(args.deadline || '').trim();
      const label = String(args.label || '').trim();
      const note = String(args.note || '').trim();
      const fields: ApprovalCardField[] = [];
      if (carrierName) fields.push({ label: isFood ? '品牌' : '快递', value: carrierName });
      if (station) fields.push({ label: '地点', value: station });
      if (deadline) fields.push({ label: '截止', value: deadline });
      if (note) fields.push({ label: '备注', value: note });
      return {
        kind: 'pickup',
        categoryLabel: isFood ? '取餐码' : '取件 / 快递',
        subtitle: 'Zest 请求记录',
        badge: '待你确认',
        heroTime: pickupCode || trackingNo || undefined,
        headline: label || carrierName || '待取包裹',
        fields,
        confirmLabel: '同意添加',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'pickup',
        rawArgs: args,
      };
    }
    case 'zest_ledger_add': {
      const isIncome = args.direction === 'income';
      const amountNum = Math.max(0, Number(args.amount) || 0);
      const sign = isIncome ? '+' : '-';
      const category = String(args.category || '').trim() || '自动分类';
      const merchant = String(args.merchant || '').trim() || category || '账单';
      const account = String(args.account || '').trim();
      const note = String(args.note || '').trim();
      const fields: ApprovalCardField[] = [{ label: '分类', value: category }];
      if (account) fields.push({ label: '账户', value: account });
      if (note) fields.push({ label: '备注', value: note });
      return {
        kind: 'ledger',
        categoryLabel: '本地记账',
        subtitle: isIncome ? 'Zest 请求记收入' : 'Zest 请求记支出',
        badge: '待你确认',
        heroTime: `${sign}¥${amountNum.toFixed(2)}`,
        repeatLabel: category,
        headline: merchant,
        fields,
        confirmLabel: '同意记账',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'ledger',
        rawArgs: args,
      };
    }
    case 'zest_proactive_update':
    case 'zest_proactive_tune': {
      const summary = String(args.summary || '').trim();
      const fields = buildProactiveFields(args);
      return {
        kind: 'proactive',
        categoryLabel: '主动关怀与提醒设置',
        subtitle: 'Zest 请求调整',
        badge: '待你确认',
        headline: summary || '更新主动提醒设置',
        fields,
        confirmLabel: '同意应用',
        rejectLabel: '拒绝',
        allowSession: false,
        editable: 'none',
        rawArgs: args,
      };
    }
    default: {
      const fields: ApprovalCardField[] = [];
      for (const [k, v] of Object.entries(args || {})) {
        if (fields.length >= 6) break;
        if (v === null || v === undefined) continue;
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          const text = String(v).trim();
          if (text) fields.push({ label: k, value: text.length > 80 ? `${text.slice(0, 77)}...` : text });
        }
      }
      return {
        kind: 'mcp',
        categoryLabel: serverName || '外部工具',
        subtitle: toolName,
        badge: '敏感操作',
        headline: reason || `调用 ${toolName}`,
        fields,
        confirmLabel: '批准本次',
        rejectLabel: '拒绝',
        allowSession: true,
        editable: 'none',
        rawArgs: args,
      };
    }
  }
}

export function actionToToolLikeArgs(action: CcaAction): {
  toolName: string;
  serverName: string;
  args: Record<string, unknown>;
} {
  switch (action.type) {
    case 'alarm':
      return {
        toolName: 'zest_alarm_set',
        serverName: '系统闹钟',
        args: {
          hour: action.hour,
          minute: action.minute,
          message: action.message,
          ...(action.days && action.days.length > 0 ? { days: action.days } : {}),
        },
      };
    case 'timer':
      return {
        toolName: 'zest_timer_set',
        serverName: '系统倒计时',
        args: {
          seconds: action.seconds,
          message: action.message,
        },
      };
    case 'remind_track':
      return {
        toolName: 'zest_reminder_upsert',
        serverName: '日常提醒',
        args: {
          title: action.title,
          dueAtIso: action.dueAt,
          ...(action.leadMinutes ? { leadMinutes: action.leadMinutes } : {}),
          ...(action.note ? { note: action.note } : {}),
          ...(action.repeat ? { repeat: action.repeat } : {}),
          ...(action.category ? { category: action.category } : {}),
          ...(action.urgent !== undefined ? { urgent: action.urgent } : {}),
        },
      };
    case 'agenda_publish':
      return {
        toolName: 'zest_agenda_publish',
        serverName: '今日安排',
        args: {
          action: 'publish',
          items: action.items,
          ...(action.replace ? { replace: true } : {}),
        },
      };
    case 'calendar_create':
      return {
        toolName: 'zest_calendar_create',
        serverName: '系统日历',
        args: {
          title: action.title,
          startIso: action.startIso,
          ...(action.endIso ? { endIso: action.endIso } : {}),
          ...(action.location ? { location: action.location } : {}),
          ...(action.description ? { description: action.description } : {}),
        },
      };
    case 'plan_add':
      return {
        toolName: 'zest_plan_upsert',
        serverName: '近期计划',
        args: {
          title: action.title,
          ...(action.timeframe ? { timeframe: action.timeframe } : {}),
          ...(action.note ? { note: action.note } : {}),
          ...(action.priority ? { priority: action.priority } : {}),
        },
      };
    case 'notify':
      return {
        toolName: 'zest_notify_schedule',
        serverName: '锁屏提醒',
        args: {
          title: action.title,
          body: action.body,
          ...(action.delayMinutes !== undefined ? { delayMinutes: action.delayMinutes } : {}),
          ...(action.urgent !== undefined ? { urgent: action.urgent } : {}),
        },
      };
    case 'ride_hail':
      return {
        toolName: 'zest_ride_hail',
        serverName: '打车出行',
        args: {
          destination: action.destination,
          ...(action.origin ? { origin: action.origin } : {}),
          ...(action.provider ? { provider: action.provider } : {}),
          ...(action.platform ? { platform: action.platform } : {}),
          ...(action.mode ? { mode: action.mode } : {}),
          ...(action.rideType ? { rideType: action.rideType } : {}),
          ...(action.dlat !== undefined ? { dlat: action.dlat } : {}),
          ...(action.dlon !== undefined ? { dlon: action.dlon } : {}),
          ...(action.label ? { label: action.label } : {}),
          ...(action.detail ? { detail: action.detail } : {}),
        },
      };
    case 'phone_order':
      return {
        toolName: 'zest_phone_order',
        serverName: 'AI 代点单',
        args: {
          brand: action.brand,
          item: action.item,
          ...(action.store ? { store: action.store } : {}),
          ...(action.specs ? { specs: action.specs } : {}),
          ...(action.channel ? { channel: action.channel } : {}),
          ...(action.platform ? { platform: action.platform } : {}),
          ...(action.miniProgramName ? { miniProgramName: action.miniProgramName } : {}),
          ...(action.appPackage ? { appPackage: action.appPackage } : {}),
          ...(action.deepLinkUrl ? { deepLinkUrl: action.deepLinkUrl } : {}),
          ...(action.label ? { label: action.label } : {}),
          ...(action.detail ? { detail: action.detail } : {}),
        },
      };
    case 'phone_task':
      return {
        toolName: 'zest_phone_task',
        serverName: 'AI 代操作',
        args: {
          goal: action.goal,
          ...(action.appName ? { appName: action.appName } : {}),
          ...(action.platform ? { platform: action.platform } : {}),
          ...(action.appPackage ? { appPackage: action.appPackage } : {}),
          ...(action.deepLinkUrl ? { deepLinkUrl: action.deepLinkUrl } : {}),
          ...(action.miniProgramName ? { miniProgramName: action.miniProgramName } : {}),
          ...(action.label ? { label: action.label } : {}),
          ...(action.detail ? { detail: action.detail } : {}),
        },
      };
    case 'amap_route':
      return {
        toolName: 'zest_amap_route',
        serverName: '高德导航',
        args: {
          destination: action.destination,
          ...(action.origin ? { origin: action.origin } : {}),
          ...(action.mode ? { mode: action.mode } : {}),
          ...(action.dlat !== undefined ? { dlat: action.dlat } : {}),
          ...(action.dlon !== undefined ? { dlon: action.dlon } : {}),
          ...(action.slat !== undefined ? { slat: action.slat } : {}),
          ...(action.slon !== undefined ? { slon: action.slon } : {}),
          ...(action.label ? { label: action.label } : {}),
          ...(action.detail ? { detail: action.detail } : {}),
        },
      };
    case 'deeplink':
      return {
        toolName: 'zest_deeplink',
        serverName: '拉起应用',
        args: {
          label: action.label,
          url: action.url,
          ...(action.fallbackUrl ? { fallbackUrl: action.fallbackUrl } : {}),
        },
      };
    case 'media_control':
      return {
        toolName: 'zest_media_control',
        serverName: '音乐控制',
        args: {
          action: action.action,
          ...(action.query ? { query: action.query } : {}),
          ...(action.label ? { label: action.label } : {}),
          ...(action.detail ? { detail: action.detail } : {}),
        },
      };
    case 'pickup_add':
      return {
        toolName: 'zest_pickup_add',
        serverName: action.kind === 'food' ? '取餐码' : '取件 / 快递',
        args: {
          ...(action.kind ? { kind: action.kind } : {}),
          ...(action.trackingNo ? { trackingNo: action.trackingNo } : {}),
          ...(action.pickupCode ? { pickupCode: action.pickupCode } : {}),
          ...(action.carrierName ? { carrierName: action.carrierName } : {}),
          ...(action.station ? { station: action.station } : {}),
          ...(action.deadline ? { deadline: action.deadline } : {}),
          ...(action.label ? { label: action.label } : {}),
          ...(action.note ? { note: action.note } : {}),
        },
      };
    case 'ledger_add':
      return {
        toolName: 'zest_ledger_add',
        serverName: '本地记账',
        args: {
          direction: action.direction || 'expense',
          amount: action.amount,
          ...(action.merchant ? { merchant: action.merchant } : {}),
          ...(action.category ? { category: action.category } : {}),
          ...(action.account ? { account: action.account } : {}),
          ...(action.note ? { note: action.note } : {}),
          ...(action.occurredAt !== undefined ? { occurredAt: action.occurredAt } : {}),
        },
      };
    case 'proactive_config': {
      const { type: _t, ...rest } = action;
      return {
        toolName: 'zest_proactive_update',
        serverName: '主动关怀与提醒设置',
        args: rest as Record<string, unknown>,
      };
    }
    default:
      return {
        toolName: action.type,
        serverName: '本地动作',
        args: action as unknown as Record<string, unknown>,
      };
  }
}

export function buildApprovalCardFromAction(action: CcaAction): ApprovalCardViewModel {
  const mapped = actionToToolLikeArgs(action);
  return buildApprovalCardFromTool(mapped.toolName, mapped.serverName, mapped.args);
}

const VALID_REMINDER_REPEATS = new Set<ReminderRepeat>([
  'none',
  'daily',
  'weekdays',
  'weekends',
  'weekly',
  'monthly',
]);

const VALID_REMINDER_CATEGORIES = new Set<ProactiveCategory>([
  'schedule',
  'weather',
  'sleep',
  'parcel',
  'health',
  'bill',
  'travel',
  'food',
  'briefing',
  'habit',
  'general',
  'other',
]);

export function toolCallToCcaAction(
  toolName: string,
  args: Record<string, unknown>
): CcaAction | null {
  switch (toolName) {
    case 'zest_alarm_set': {
      const days = normalizeAlarmDays(args.days);
      return {
        type: 'alarm',
        hour: clampInt(args.hour, 0, 23, 8),
        minute: clampInt(args.minute, 0, 59, 0),
        message: String(args.message || 'Zest 闹钟').trim(),
        ...(days ? { days } : {}),
      };
    }
    case 'zest_timer_set':
      return {
        type: 'timer',
        seconds: Math.max(1, Math.round(Number(args.seconds) || 60)),
        message: String(args.message || 'Zest 倒计时').trim(),
      };
    case 'zest_reminder_upsert': {
      const dueAt = String(args.dueAtIso || args.dueAt || '').trim();
      const title = String(args.title || '').trim();
      if (!title || !dueAt) return null;
      const repRaw = String(args.repeat || 'none').toLowerCase() as ReminderRepeat;
      const catRaw = String(args.category || 'schedule').toLowerCase() as ProactiveCategory;
      const leadMinutes = Array.isArray(args.leadMinutes)
        ? args.leadMinutes.map(Number).filter((n) => Number.isFinite(n) && n >= 0)
        : undefined;
      return {
        type: 'remind_track',
        title,
        dueAt,
        ...(leadMinutes && leadMinutes.length > 0 ? { leadMinutes } : {}),
        ...(typeof args.note === 'string' && args.note.trim() ? { note: args.note.trim() } : {}),
        ...(typeof args.urgent === 'boolean' ? { urgent: args.urgent } : {}),
        repeat: VALID_REMINDER_REPEATS.has(repRaw) ? repRaw : 'none',
        category: VALID_REMINDER_CATEGORIES.has(catRaw) ? catRaw : 'schedule',
      };
    }
    case 'zest_agenda_publish': {
      const act = String(args.action || 'publish').trim().toLowerCase();
      if (act === 'remove' || act === 'clear') return null;
      const rawItems = Array.isArray(args.items) ? args.items : [];
      if (rawItems.length === 0) return null;
      const items = rawItems
        .map((raw) => {
          const it = (raw || {}) as Record<string, unknown>;
          const title = String(it.title || '').trim();
          const startTime = String(it.startTime || '').trim();
          if (!title || !startTime) return null;
          const kindRaw = String(it.kind || '').toLowerCase();
          const kind: 'event' | 'deadline' | 'task' | undefined =
            kindRaw === 'event' || kindRaw === 'deadline' || kindRaw === 'task'
              ? kindRaw
              : undefined;
          const priority: 'normal' | 'high' | undefined =
            it.priority === 'high' ? 'high' : it.priority === 'normal' ? 'normal' : undefined;
          const bring = Array.isArray(it.bring)
            ? it.bring.map((x) => String(x || '').trim()).filter(Boolean)
            : undefined;
          return {
            title,
            startTime,
            ...(typeof it.endTime === 'string' && it.endTime.trim() ? { endTime: it.endTime.trim() } : {}),
            ...(typeof it.location === 'string' && it.location.trim() ? { location: it.location.trim() } : {}),
            ...(bring && bring.length > 0 ? { bring } : {}),
            ...(typeof it.note === 'string' && it.note.trim() ? { note: it.note.trim() } : {}),
            ...(kind ? { kind } : {}),
            ...(priority ? { priority } : {}),
            ...(it.leadMinutes !== undefined && Number.isFinite(Number(it.leadMinutes))
              ? { leadMinutes: Number(it.leadMinutes) }
              : {}),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      if (items.length === 0) return null;
      return {
        type: 'agenda_publish',
        items,
        ...(args.replace === true ? { replace: true } : {}),
      };
    }
    case 'zest_calendar_create': {
      const title = String(args.title || '').trim();
      const startIso = String(args.startIso || '').trim();
      if (!title || !startIso) return null;
      return {
        type: 'calendar_create',
        title,
        startIso,
        ...(typeof args.endIso === 'string' && args.endIso.trim() ? { endIso: args.endIso.trim() } : {}),
        ...(typeof args.location === 'string' && args.location.trim() ? { location: args.location.trim() } : {}),
        ...(typeof args.description === 'string' && args.description.trim()
          ? { description: args.description.trim() }
          : {}),
      };
    }
    case 'zest_plan_upsert': {
      const title = String(args.title || '').trim();
      if (!title) return null;
      return {
        type: 'plan_add',
        title,
        ...(typeof args.timeframe === 'string' && args.timeframe.trim()
          ? { timeframe: args.timeframe.trim() }
          : {}),
        ...(typeof args.note === 'string' && args.note.trim() ? { note: args.note.trim() } : {}),
        priority: args.priority === 'high' ? 'high' : 'normal',
      };
    }
    case 'zest_notify_schedule': {
      const title = String(args.title || '').trim();
      const body = String(args.body || '').trim();
      if (!title) return null;
      return {
        type: 'notify',
        title,
        body,
        ...(args.delayMinutes !== undefined && Number.isFinite(Number(args.delayMinutes))
          ? { delayMinutes: Math.max(0, Number(args.delayMinutes)) }
          : {}),
        ...(typeof args.urgent === 'boolean' ? { urgent: args.urgent } : {}),
      };
    }
    case 'zest_ride_hail': {
      const destination = String(args.destination || '').trim();
      if (!destination) return null;
      const modeRaw = String(args.mode || 'agent').toLowerCase();
      const mode: 'agent' | 'deeplink' = modeRaw === 'deeplink' ? 'deeplink' : 'agent';
      const platform =
        typeof args.platform === 'string' && args.platform.trim()
          ? (args.platform.trim() as PhoneOrderPlatform)
          : undefined;
      const provider: 'didi' | 'amap' | undefined =
        args.provider === 'amap' || platform === 'amap_taxi'
          ? 'amap'
          : args.provider === 'didi'
            ? 'didi'
            : undefined;
      return {
        type: 'ride_hail',
        destination,
        mode,
        ...(provider ? { provider } : {}),
        ...(platform ? { platform } : {}),
        ...(typeof args.origin === 'string' && args.origin.trim() ? { origin: args.origin.trim() } : {}),
        ...(typeof args.rideType === 'string' && args.rideType.trim() ? { rideType: args.rideType.trim() } : {}),
        ...(typeof args.dlat === 'number' && Number.isFinite(args.dlat) ? { dlat: args.dlat } : {}),
        ...(typeof args.dlon === 'number' && Number.isFinite(args.dlon) ? { dlon: args.dlon } : {}),
        ...(typeof args.slat === 'number' && Number.isFinite(args.slat) ? { slat: args.slat } : {}),
        ...(typeof args.slon === 'number' && Number.isFinite(args.slon) ? { slon: args.slon } : {}),
        ...(typeof args.label === 'string' && args.label.trim() ? { label: args.label.trim() } : {}),
        ...(typeof args.detail === 'string' && args.detail.trim() ? { detail: args.detail.trim() } : {}),
      };
    }
    case 'zest_phone_order': {
      const brand = String(args.brand || '').trim();
      const item = String(args.item || '').trim();
      if (!brand || !item) return null;
      const platform =
        typeof args.platform === 'string' && args.platform.trim()
          ? (args.platform.trim() as PhoneOrderPlatform)
          : undefined;
      const chRaw = String(args.channel || '').trim();
      const channel =
        chRaw === 'auto' ||
        chRaw === 'app' ||
        chRaw === 'delivery' ||
        chRaw === 'taobao_flash' ||
        chRaw === 'wechat_miniprogram'
          ? chRaw
          : undefined;
      return {
        type: 'phone_order',
        brand,
        item,
        ...(typeof args.store === 'string' && args.store.trim() ? { store: args.store.trim() } : {}),
        ...(typeof args.specs === 'string' && args.specs.trim() ? { specs: args.specs.trim() } : {}),
        ...(channel ? { channel } : {}),
        ...(platform ? { platform } : {}),
        ...(typeof args.miniProgramName === 'string' && args.miniProgramName.trim()
          ? { miniProgramName: args.miniProgramName.trim() }
          : {}),
        ...(typeof args.appPackage === 'string' && args.appPackage.trim()
          ? { appPackage: args.appPackage.trim() }
          : {}),
        ...(typeof args.deepLinkUrl === 'string' && args.deepLinkUrl.trim()
          ? { deepLinkUrl: args.deepLinkUrl.trim() }
          : {}),
        ...(typeof args.label === 'string' && args.label.trim() ? { label: args.label.trim() } : {}),
        ...(typeof args.detail === 'string' && args.detail.trim() ? { detail: args.detail.trim() } : {}),
      };
    }
    case 'zest_phone_task': {
      const goal = String(args.goal || '').trim();
      if (!goal) return null;
      const platform =
        typeof args.platform === 'string' && args.platform.trim()
          ? (args.platform.trim() as PhoneOrderPlatform)
          : undefined;
      return {
        type: 'phone_task',
        goal,
        ...(typeof args.appName === 'string' && args.appName.trim() ? { appName: args.appName.trim() } : {}),
        ...(platform ? { platform } : {}),
        ...(typeof args.appPackage === 'string' && args.appPackage.trim()
          ? { appPackage: args.appPackage.trim() }
          : {}),
        ...(typeof args.deepLinkUrl === 'string' && args.deepLinkUrl.trim()
          ? { deepLinkUrl: args.deepLinkUrl.trim() }
          : {}),
        ...(typeof args.miniProgramName === 'string' && args.miniProgramName.trim()
          ? { miniProgramName: args.miniProgramName.trim() }
          : {}),
        ...(typeof args.label === 'string' && args.label.trim() ? { label: args.label.trim() } : {}),
        ...(typeof args.detail === 'string' && args.detail.trim() ? { detail: args.detail.trim() } : {}),
      };
    }
    case 'zest_amap_route': {
      const destination = String(args.destination || '').trim();
      if (!destination) return null;
      const modeRaw = String(args.mode || 'driving').toLowerCase();
      const mode: 'driving' | 'transit' | 'walking' | 'bicycling' =
        modeRaw === 'transit' || modeRaw === 'walking' || modeRaw === 'bicycling'
          ? modeRaw
          : 'driving';
      return {
        type: 'amap_route',
        destination,
        mode,
        ...(typeof args.origin === 'string' && args.origin.trim() ? { origin: args.origin.trim() } : {}),
        ...(typeof args.dlat === 'number' && Number.isFinite(args.dlat) ? { dlat: args.dlat } : {}),
        ...(typeof args.dlon === 'number' && Number.isFinite(args.dlon) ? { dlon: args.dlon } : {}),
        ...(typeof args.slat === 'number' && Number.isFinite(args.slat) ? { slat: args.slat } : {}),
        ...(typeof args.slon === 'number' && Number.isFinite(args.slon) ? { slon: args.slon } : {}),
        ...(typeof args.label === 'string' && args.label.trim() ? { label: args.label.trim() } : {}),
        ...(typeof args.detail === 'string' && args.detail.trim() ? { detail: args.detail.trim() } : {}),
      };
    }
    case 'zest_deeplink': {
      const url = String(args.url || '').trim();
      if (!url) return null;
      const label = String(args.label || '').trim() || '打开应用';
      return {
        type: 'deeplink',
        label,
        url,
        ...(typeof args.fallbackUrl === 'string' && args.fallbackUrl.trim()
          ? { fallbackUrl: args.fallbackUrl.trim() }
          : {}),
      };
    }
    case 'zest_media_control': {
      const rawAct = String(args.action || 'toggle').toLowerCase();
      const action: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'open_netease' =
        rawAct === 'play' ||
        rawAct === 'pause' ||
        rawAct === 'toggle' ||
        rawAct === 'next' ||
        rawAct === 'previous' ||
        rawAct === 'open_netease'
          ? rawAct
          : 'toggle';
      return {
        type: 'media_control',
        action,
        ...(typeof args.query === 'string' && args.query.trim() ? { query: args.query.trim() } : {}),
        ...(typeof args.label === 'string' && args.label.trim() ? { label: args.label.trim() } : {}),
        ...(typeof args.detail === 'string' && args.detail.trim() ? { detail: args.detail.trim() } : {}),
      };
    }
    case 'zest_pickup_add': {
      const kRaw = String(args.kind || 'parcel').toLowerCase();
      const kind: 'parcel' | 'locker' | 'food' | 'shipment' =
        kRaw === 'locker' || kRaw === 'food' || kRaw === 'shipment' ? kRaw : 'parcel';
      return {
        type: 'pickup_add',
        kind,
        ...(typeof args.trackingNo === 'string' && args.trackingNo.trim()
          ? { trackingNo: args.trackingNo.trim() }
          : {}),
        ...(typeof args.pickupCode === 'string' && args.pickupCode.trim()
          ? { pickupCode: args.pickupCode.trim() }
          : {}),
        ...(typeof args.carrierName === 'string' && args.carrierName.trim()
          ? { carrierName: args.carrierName.trim() }
          : {}),
        ...(typeof args.station === 'string' && args.station.trim() ? { station: args.station.trim() } : {}),
        ...(typeof args.deadline === 'string' && args.deadline.trim() ? { deadline: args.deadline.trim() } : {}),
        ...(typeof args.label === 'string' && args.label.trim() ? { label: args.label.trim() } : {}),
        ...(typeof args.note === 'string' && args.note.trim() ? { note: args.note.trim() } : {}),
      };
    }
    case 'zest_ledger_add': {
      const amount = Number(args.amount);
      if (!Number.isFinite(amount) || amount <= 0) return null;
      const direction: 'expense' | 'income' = args.direction === 'income' ? 'income' : 'expense';
      return {
        type: 'ledger_add',
        direction,
        amount,
        ...(typeof args.merchant === 'string' && args.merchant.trim() ? { merchant: args.merchant.trim() } : {}),
        ...(typeof args.category === 'string' && args.category.trim()
          ? { category: args.category.trim() as LedgerCategory }
          : {}),
        ...(typeof args.account === 'string' && args.account.trim() ? { account: args.account.trim() } : {}),
        ...(typeof args.note === 'string' && args.note.trim() ? { note: args.note.trim() } : {}),
      };
    }
    case 'zest_proactive_update':
    case 'zest_proactive_tune': {
      return {
        type: 'proactive_config',
        ...(args as Record<string, unknown>),
      } as CcaAction;
    }
    default:
      return null;
  }
}

export function applyEditedArgsToAction(
  action: CcaAction,
  editedArgs: Record<string, unknown>
): CcaAction {
  const mapped = actionToToolLikeArgs(action);
  const merged: Record<string, unknown> = { ...mapped.args, ...editedArgs };
  if ('days' in editedArgs && !Array.isArray(editedArgs.days)) {
    delete merged.days;
  }
  const rebuilt = toolCallToCcaAction(mapped.toolName, merged);
  if (!rebuilt) return action;
  if (action.type === 'alarm' && rebuilt.type === 'alarm' && action.skipUi !== undefined) {
    return { ...rebuilt, skipUi: action.skipUi };
  }
  if (action.type === 'notify' && rebuilt.type === 'notify') {
    return {
      ...rebuilt,
      ...(action.deepLinkUrl ? { deepLinkUrl: action.deepLinkUrl } : {}),
      ...(action.deepLinkLabel ? { deepLinkLabel: action.deepLinkLabel } : {}),
    };
  }
  return rebuilt;
}
