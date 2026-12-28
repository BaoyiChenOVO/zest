/**
 * Proactive planner — 纯逻辑：把 Agenda 转换成要推送的提醒触发点。
 * 负责提前量、与用户手动提醒去重、免打扰、15 分钟合并与限流。不依赖网络/原生，便于单测。
 */
import type { AgendaItem } from './agenda';
import { formatAgendaClock } from './agenda';

export const AUTO_REMIND_CONFIG_KEY = 'zest.autoRemind.v1';
export const AUTO_REMINDER_ID_PREFIX = 'auto-';
export const PHASE_REMINDER_ID_PREFIX = 'phase-';

export interface AutoRemindConfig {
  enabled: boolean;
  /** 每小时最多推送条数（紧急/截止类不受限） */
  maxPerHour: number;
  /** 每天最多推送条数（紧急/截止类不受限） */
  maxPerDay: number;
  /** 合并窗口（分钟） */
  mergeWindowMinutes: number;
  /** 普通安排默认提前量（分钟） */
  defaultLeadMinutes: number;
  /** 需要出门/带东西的安排的提前量（分钟） */
  departLeadMinutes: number;
  /** 用户说「别再提醒 xx」时记录的关键词 */
  mutedKeywords: string[];
  /** 是否用 LLM 写个性化文案 */
  llmCopy: boolean;
}

export const DEFAULT_AUTO_REMIND_CONFIG: AutoRemindConfig = {
  enabled: true,
  maxPerHour: 2,
  maxPerDay: 12,
  mergeWindowMinutes: 15,
  defaultLeadMinutes: 10,
  departLeadMinutes: 15,
  mutedKeywords: [],
  llmCopy: true,
};

export function loadAutoRemindConfig(): AutoRemindConfig {
  try {
    const raw = localStorage.getItem(AUTO_REMIND_CONFIG_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<AutoRemindConfig>) : {};
    return { ...DEFAULT_AUTO_REMIND_CONFIG, ...parsed, mutedKeywords: Array.isArray(parsed.mutedKeywords) ? parsed.mutedKeywords : [] };
  } catch {
    return { ...DEFAULT_AUTO_REMIND_CONFIG };
  }
}

export function saveAutoRemindConfig(patch: Partial<AutoRemindConfig>): AutoRemindConfig {
  const cur = loadAutoRemindConfig();
  const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : dflt;
  };
  const next: AutoRemindConfig = {
    ...cur,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.llmCopy !== undefined ? { llmCopy: Boolean(patch.llmCopy) } : {}),
    maxPerHour: patch.maxPerHour !== undefined ? clampInt(patch.maxPerHour, 1, 10, cur.maxPerHour) : cur.maxPerHour,
    maxPerDay: patch.maxPerDay !== undefined ? clampInt(patch.maxPerDay, 1, 50, cur.maxPerDay) : cur.maxPerDay,
    mergeWindowMinutes: patch.mergeWindowMinutes !== undefined ? clampInt(patch.mergeWindowMinutes, 0, 60, cur.mergeWindowMinutes) : cur.mergeWindowMinutes,
    defaultLeadMinutes: patch.defaultLeadMinutes !== undefined ? clampInt(patch.defaultLeadMinutes, 0, 180, cur.defaultLeadMinutes) : cur.defaultLeadMinutes,
    departLeadMinutes: patch.departLeadMinutes !== undefined ? clampInt(patch.departLeadMinutes, 0, 240, cur.departLeadMinutes) : cur.departLeadMinutes,
    mutedKeywords: Array.isArray(patch.mutedKeywords)
      ? Array.from(new Set(patch.mutedKeywords.map((k) => String(k).trim()).filter(Boolean))).slice(0, 30)
      : cur.mutedKeywords,
  };
  try {
    localStorage.setItem(AUTO_REMIND_CONFIG_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

export interface ExistingReminderLite {
  id: string;
  title: string;
  dueAt: number;
  status: 'active' | 'done';
}

export interface QuietWindow {
  enabled: boolean;
  start: string; // HH:MM
  end: string; // HH:MM
}

export interface ReminderTrigger {
  /** 稳定 key，用于生成 reminder id 与文案缓存 */
  key: string;
  fireAt: number;
  items: AgendaItem[];
  urgent: boolean;
  /** 阶段结束检查提醒（询问上一段做完了没、是否顺延后续安排） */
  isPhaseCheck?: boolean;
}

function minutesOfDay(ms: number): number {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
}

function parseHm(raw: string, dflt: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw || '').trim());
  if (!m) return dflt;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function isInQuietWindow(ms: number, quiet?: QuietWindow): boolean {
  if (!quiet?.enabled) return false;
  const s = parseHm(quiet.start, 23 * 60 + 30);
  const e = parseHm(quiet.end, 7 * 60);
  const m = minutesOfDay(ms);
  if (s === e) return false;
  return s < e ? m >= s && m < e : m >= s || m < e;
}

function bigrams(t: string): Set<string> {
  const s = t.replace(/\s+/g, '').toLowerCase();
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  if (s.length === 1) out.add(s);
  return out;
}

export function titlesSimilar(a: string, b: string): boolean {
  const x = a.replace(/\s+/g, '').toLowerCase();
  const y = b.replace(/\s+/g, '').toLowerCase();
  if (!x || !y) return false;
  if (x.includes(y) || y.includes(x)) return true;
  const A = bigrams(x);
  const B = bigrams(y);
  let inter = 0;
  for (const g of A) if (B.has(g)) inter += 1;
  return inter / Math.min(A.size, B.size) >= 0.5;
}

function hashKey(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i++) h = ((h << 5) + h + input.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function leadMinutesFor(item: AgendaItem, cfg: AutoRemindConfig): number {
  if (typeof item.leadMinutes === 'number') return item.leadMinutes;
  if (item.kind === 'deadline') return Math.max(120, cfg.defaultLeadMinutes);
  if (item.location || (item.bring && item.bring.length > 0)) return cfg.departLeadMinutes;
  return cfg.defaultLeadMinutes;
}

/**
 * 把 Agenda 转换为提醒触发点：
 * 1) 计算提前量 → fireAt；2) 跳过已过去、被静音、与手动提醒重复的；
 * 3) 免打扰时段内的非紧急提醒丢弃；4) 合并窗口内的合成一条；5) 超出限流的并入上一条。
 */
export function buildReminderTriggers(
  agenda: AgendaItem[],
  cfg: AutoRemindConfig,
  opts: {
    now: number;
    existing?: ExistingReminderLite[];
    quiet?: QuietWindow;
    leadAdjustments?: Record<string, number>;
    autoCooldownTopics?: string[];
    phaseShift?: { afterMs: number; shiftMinutes: number } | null;
    includePhaseChecks?: boolean;
    normalizeTopicFn?: (title: string) => string;
  }
): ReminderTrigger[] {
  const { now } = opts;
  const manual = (opts.existing || []).filter(
    (r) => r.status === 'active' && !r.id.startsWith(AUTO_REMINDER_ID_PREFIX) && !r.id.startsWith(PHASE_REMINDER_ID_PREFIX)
  );
  const muted = cfg.mutedKeywords.map((k) => k.toLowerCase());
  const normTopic = opts.normalizeTopicFn || ((s: string) => s.replace(/[\s·・,，。.!！?？:：、\-—()（）【】[\]「」]/g, '').toLowerCase().slice(0, 30));
  const cooldownSet = new Set((opts.autoCooldownTopics || []).map((t) => normTopic(t)).filter(Boolean));
  const shift = opts.phaseShift && opts.phaseShift.shiftMinutes > 0 ? opts.phaseShift : null;
  const shiftDayStr = shift ? new Date(shift.afterMs).toDateString() : '';

  const applyShift = (item: AgendaItem): AgendaItem => {
    if (!shift || item.kind === 'deadline') return item;
    if (new Date(item.startAt).toDateString() !== shiftDayStr) return item;
    if (item.startAt < shift.afterMs) return item;
    const delta = shift.shiftMinutes * 60_000;
    return {
      ...item,
      startAt: item.startAt + delta,
      endAt: item.endAt ? item.endAt + delta : undefined,
    };
  };

  const shiftedAgenda = agenda.map(applyShift).sort((a, b) => a.startAt - b.startAt);

  type Raw = { item: AgendaItem; fireAt: number; urgent: boolean };
  const raws: Raw[] = [];
  for (const item of shiftedAgenda) {
    if (muted.some((k) => k && item.title.toLowerCase().includes(k))) continue;
    const topicKey = normTopic(item.title);
    if (cooldownSet.has(topicKey)) continue;
    const adj = opts.leadAdjustments?.[topicKey] || 0;
    const lead = Math.max(0, leadMinutesFor(item, cfg) + adj);
    const fireAt = item.startAt - lead * 60_000;
    if (fireAt <= now + 30_000) continue;
    const dupManual = manual.some(
      (r) => Math.abs(r.dueAt - item.startAt) <= 30 * 60_000 && titlesSimilar(r.title, item.title)
    );
    if (dupManual) continue;
    const urgent = item.priority === 'high' || item.kind === 'deadline';
    if (!urgent && isInQuietWindow(fireAt, opts.quiet)) continue;
    raws.push({ item, fireAt, urgent });
  }
  raws.sort((a, b) => a.fireAt - b.fireAt);

  // 合并窗口
  const mergeMs = cfg.mergeWindowMinutes * 60_000;
  const groups: Array<{ fireAt: number; items: AgendaItem[]; urgent: boolean }> = [];
  for (const r of raws) {
    const last = groups[groups.length - 1];
    if (last && mergeMs > 0 && r.fireAt - last.fireAt <= mergeMs && last.items.length < 4) {
      last.items.push(r.item);
      last.urgent = last.urgent || r.urgent;
      continue;
    }
    groups.push({ fireAt: r.fireAt, items: [r.item], urgent: r.urgent });
  }

  // 限流：滚动 60 分钟 maxPerHour；按自然日 maxPerDay；紧急不受限。超额并入上一条非紧急触发。
  const kept: typeof groups = [];
  const dayCount = new Map<string, number>();
  for (const g of groups) {
    const dayKey = new Date(g.fireAt).toDateString();
    const inHour = kept.filter((k) => !k.urgent && g.fireAt - k.fireAt < 3600_000).length;
    const inDay = dayCount.get(dayKey) || 0;
    if (!g.urgent && (inHour >= cfg.maxPerHour || inDay >= cfg.maxPerDay)) {
      const prev = [...kept].reverse().find((k) => !k.urgent && new Date(k.fireAt).toDateString() === dayKey);
      if (prev && prev.items.length < 6) {
        prev.items.push(...g.items);
      }
      continue;
    }
    kept.push(g);
    if (!g.urgent) dayCount.set(dayKey, inDay + 1);
  }

  const triggers: ReminderTrigger[] = kept.map((g) => ({
    key: hashKey(g.items.map((i) => `${i.id}@${i.startAt}`).join('|')),
    fireAt: g.fireAt,
    items: g.items,
    urgent: g.urgent,
  }));

  // 阶段衔接检查：有结束时间（时长 ≥30m）且后面 0..60m 内紧跟着下一段安排
  if (opts.includePhaseChecks !== false) {
    for (let i = 0; i < shiftedAgenda.length; i++) {
      const cur = shiftedAgenda[i];
      if (!cur.endAt || cur.endAt - cur.startAt < 30 * 60_000) continue;
      if (muted.some((k) => k && cur.title.toLowerCase().includes(k))) continue;
      if (cooldownSet.has(normTopic(cur.title))) continue;
      const fireAt = cur.endAt;
      if (fireAt <= now + 30_000 || isInQuietWindow(fireAt, opts.quiet)) continue;
      const next = shiftedAgenda.find(
        (other, j) => j !== i && other.startAt >= fireAt && other.startAt - fireAt <= 60 * 60_000
      );
      if (!next) continue;
      triggers.push({
        key: `${PHASE_REMINDER_ID_PREFIX}${hashKey(`${cur.id}@${fireAt}->${next.id}`)}`,
        fireAt,
        items: [cur, next],
        urgent: false,
        isPhaseCheck: true,
      });
    }
    triggers.sort((a, b) => a.fireAt - b.fireAt);
  }

  return triggers;
}

export interface TriggerCopy {
  title: string;
  body: string;
}

function minutesUntil(from: number, to: number): number {
  return Math.max(0, Math.round((to - from) / 60_000));
}

/** 无 LLM / 断网时的兜底文案 */
export function templateTriggerCopy(
  trigger: ReminderTrigger,
  extras: { pickupHints?: string[]; weatherRain?: boolean } = {}
): TriggerCopy {
  const [first, ...rest] = trigger.items;
  if (trigger.isPhaseCheck) {
    const second = rest[0];
    return {
      title: `上一段「${first.title}」做完了吗？`.slice(0, 40),
      body: second
        ? `下一段 ${formatAgendaClock(second.startAt)} ${second.title}，没做完点「顺延15分」我帮你把后面提醒往后挪`.slice(0, 120)
        : '没做完点「顺延15分」，我帮你把后面的安排往后挪一下',
    };
  }
  const describe = (it: AgendaItem) => {
    const parts = [`${formatAgendaClock(it.startAt)} ${it.title}`];
    if (it.location) parts.push(`在${it.location}`);
    if (it.bring?.length) parts.push(`带上${it.bring.join('、')}`);
    return parts.join('，');
  };
  const rainHint = extras.weatherRain && trigger.items.some((i) => Boolean(i.location)) ? '下雨记得带伞' : '';
  if (rest.length === 0) {
    const mins = minutesUntil(trigger.fireAt, first.startAt);
    const head = first.kind === 'deadline'
      ? `${first.title}快截止了`
      : mins > 0 ? `${mins} 分钟后：${first.title}` : `该${first.title}了`;
    const bodyParts: string[] = [];
    if (first.location) bodyParts.push(`地点 ${first.location}`);
    if (first.bring?.length) bodyParts.push(`记得带上${first.bring.join('、')}`);
    if (first.note) bodyParts.push(first.note);
    if (rainHint) bodyParts.push(rainHint);
    const pickup = /快递|取件|驿站|丰巢/.test(first.title) ? extras.pickupHints?.[0] : undefined;
    if (pickup) bodyParts.push(pickup);
    return {
      title: head.slice(0, 40),
      body: (bodyParts.join('；') || `${formatAgendaClock(first.startAt)} 开始，准备一下吧`).slice(0, 120),
    };
  }
  const body = trigger.items.map(describe).join('\n') + (rainHint ? `\n${rainHint}` : '');
  return {
    title: `接下来：${trigger.items.map((i) => i.title).join('、')}`.slice(0, 40),
    body: body.slice(0, 160),
  };
}

/** 触发点集合签名，用于判断是否需要重排 */
export function triggersSignature(triggers: ReminderTrigger[]): string {
  return triggers.map((t) => `${t.key}:${t.fireAt}`).join(',');
}
