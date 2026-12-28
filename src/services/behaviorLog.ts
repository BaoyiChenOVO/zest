/**
 * Behavior Log — 纯本地用户行为日志、自适应提前量、连续忽略自动降频、语气状态与阶段顺延。
 * 仅保存在本机 localStorage（保留 30 天，上限 1500 条），零网络/原生依赖，便于单测。
 */

export const BEHAVIOR_LOG_KEY = 'zest.behaviorLog.v1';
export const PHASE_SHIFT_KEY = 'zest.phaseShift.v1';
export const COOLDOWN_NOTIFIED_KEY = 'zest.cooldownNotified.v1';

const DAY_MS = 24 * 3600_000;
const MAX_RETENTION_DAYS = 30;
const MAX_EVENTS = 1500;

export type BehaviorEventType =
  | 'app_open'
  | 'reminder_done'
  | 'reminder_snooze'
  | 'reminder_dismiss'
  | 'reminder_mute'
  | 'phase_done'
  | 'phase_delay'
  | 'agenda_event';

export interface BehaviorEvent {
  id: string;
  type: BehaviorEventType;
  at: number;
  minuteOfDay: number;
  dayOfWeek: number; // 0 = Sun, 1 = Mon ... 6 = Sat
  title?: string;
  topic?: string;
  reminderId?: string;
  category?: string;
}

export interface PhaseShiftState {
  dateKey: string; // YYYY-MM-DD
  afterMs: number;
  shiftMinutes: number;
  reasonTitle: string;
  updatedAt: number;
}

export type UserToneState = 'procrastinating' | 'high_momentum' | 'steady';

export function formatLocalDateKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function normalizeTopic(title: string): string {
  let s = String(title || '').trim();
  if (!s) return '';
  s = s
    .replace(/^\d+\s*(?:分钟|小时|天)后[：:]\s*/, '')
    .replace(/^(?:提醒|接下来|上一段|阶段结束|该)[：:「\s]*/, '')
    .replace(/^\d{1,2}[:：]\d{2}\s*/, '')
    .replace(/[」]?做完了吗[？?]*$/, '')
    .replace(/快截止了$/, '')
    .replace(/了$/, '')
    .replace(/[\s·・,，。.!！?？:：、\-—()（）【】[\]「」"'“”]/g, '')
    .toLowerCase();
  return s.slice(0, 30);
}

function readAllEvents(): BehaviorEvent[] {
  try {
    const raw = localStorage.getItem(BEHAVIOR_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BehaviorEvent[]) : [];
  } catch {
    return [];
  }
}

function writeAllEvents(events: BehaviorEvent[]): void {
  try {
    localStorage.setItem(BEHAVIOR_LOG_KEY, JSON.stringify(events));
  } catch {}
}

export function recordBehaviorEvent(input: {
  type: BehaviorEventType;
  at?: number;
  title?: string;
  reminderId?: string;
  category?: string;
}): BehaviorEvent | null {
  const at = input.at ?? Date.now();
  const d = new Date(at);
  const title = input.title ? String(input.title).trim().slice(0, 80) : undefined;
  const topic = title ? normalizeTopic(title) : undefined;
  const all = readAllEvents();
  const cutoff = at - MAX_RETENTION_DAYS * DAY_MS;
  const pruned = all.filter((e) => e.at >= cutoff);

  const key = input.reminderId || topic || '';
  if (input.type === 'agenda_event') {
    const dayKey = formatLocalDateKey(at);
    const dup = pruned.some(
      (e) => e.type === 'agenda_event' && e.topic === topic && formatLocalDateKey(e.at) === dayKey
    );
    if (dup) return null;
  } else {
    const dup = pruned.some(
      (e) =>
        e.type === input.type &&
        (e.reminderId || e.topic || '') === key &&
        Math.abs(e.at - at) < 60_000
    );
    if (dup) return null;
  }

  const ev: BehaviorEvent = {
    id: `bev-${at}-${Math.random().toString(36).slice(2, 6)}`,
    type: input.type,
    at,
    minuteOfDay: d.getHours() * 60 + d.getMinutes(),
    dayOfWeek: d.getDay(),
    title,
    topic: topic || undefined,
    reminderId: input.reminderId || undefined,
    category: input.category || undefined,
  };
  pruned.push(ev);
  writeAllEvents(pruned.slice(-MAX_EVENTS));
  return ev;
}

export function getBehaviorEvents(days = MAX_RETENTION_DAYS, now = Date.now()): BehaviorEvent[] {
  const cutoff = now - Math.max(1, days) * DAY_MS;
  return readAllEvents().filter((e) => e.at >= cutoff && e.at <= now + 5 * 60_000);
}

/**
 * 如果用户过去 14 天对某个主题经常点「推迟10分」而不是直接完成，
 * 把下次提醒往后推（返回负数，单位分钟，加到 leadMinutes 上，最多推迟 15 分钟）。
 */
export function computeLeadAdjustment(topic: string, events: BehaviorEvent[], now = Date.now()): number {
  const key = normalizeTopic(topic);
  if (!key) return 0;
  const cutoff = now - 14 * DAY_MS;
  let snoozes = 0;
  let dones = 0;
  for (const e of events) {
    if (e.at < cutoff) continue;
    if ((e.topic || normalizeTopic(e.title || '')) !== key) continue;
    if (e.type === 'reminder_snooze') snoozes += 1;
    else if (e.type === 'reminder_done') dones += 1;
  }
  if (snoozes >= 2 && snoozes > dones) {
    return -Math.min(15, (snoozes - dones) * 5);
  }
  return 0;
}

export function computeAllLeadAdjustments(events: BehaviorEvent[], now = Date.now()): Record<string, number> {
  const topics = new Set<string>();
  const cutoff = now - 14 * DAY_MS;
  for (const e of events) {
    if (e.at < cutoff) continue;
    const t = e.topic || normalizeTopic(e.title || '');
    if (t && (e.type === 'reminder_snooze' || e.type === 'reminder_done')) topics.add(t);
  }
  const out: Record<string, number> = {};
  for (const t of topics) {
    const adj = computeLeadAdjustment(t, events, now);
    if (adj !== 0) out[t] = adj;
  }
  return out;
}

/**
 * 返回过去 14 天内最近 3 次反馈全部是「划掉忽略」（reminder_dismiss）的主题，用于自动降频。
 */
export function getConsecutiveDismissTopics(events: BehaviorEvent[], now = Date.now()): string[] {
  const cutoff = now - 14 * DAY_MS;
  const byTopic = new Map<string, BehaviorEvent[]>();
  for (const e of events) {
    if (e.at < cutoff) continue;
    if (e.type !== 'reminder_done' && e.type !== 'reminder_snooze' && e.type !== 'reminder_dismiss') continue;
    const t = e.topic || normalizeTopic(e.title || '');
    if (!t || t.length < 2) continue;
    const list = byTopic.get(t) || [];
    list.push(e);
    byTopic.set(t, list);
  }
  const out: string[] = [];
  for (const [topic, list] of byTopic.entries()) {
    list.sort((a, b) => b.at - a.at);
    const latest3 = list.slice(0, 3);
    if (latest3.length === 3 && latest3.every((e) => e.type === 'reminder_dismiss')) {
      out.push(topic);
    }
  }
  return out;
}

/**
 * 对每个自动降频的主题只通知用户一次（7 天内不重复提醒）。
 */
export function consumeNewCooldownNotices(topics: string[], now = Date.now()): string[] {
  if (topics.length === 0) return [];
  let notified: Record<string, number> = {};
  try {
    const raw = localStorage.getItem(COOLDOWN_NOTIFIED_KEY);
    if (raw) notified = JSON.parse(raw) as Record<string, number>;
  } catch {
    notified = {};
  }
  const cutoff = now - 7 * DAY_MS;
  const fresh: string[] = [];
  const next: Record<string, number> = {};
  for (const [k, v] of Object.entries(notified)) {
    if (typeof v === 'number' && v >= cutoff) next[k] = v;
  }
  for (const t of topics) {
    if (!next[t]) {
      fresh.push(t);
      next[t] = now;
    }
  }
  try {
    localStorage.setItem(COOLDOWN_NOTIFIED_KEY, JSON.stringify(next));
  } catch {}
  return fresh;
}

/**
 * 根据近期行为判断语气状态：
 * - 近 4 小时推迟 ≥2 次 -> procrastinating（温和但别放任）
 * - 今日完成 ≥3 次 -> high_momentum（轻快鼓励）
 * - 其他 -> steady
 */
export function computeUserToneState(topic: string, events: BehaviorEvent[], now = Date.now()): UserToneState {
  const fourHoursAgo = now - 4 * 3600_000;
  const todayKey = formatLocalDateKey(now);
  const key = normalizeTopic(topic);
  let recentSnoozes = 0;
  let topicSnoozes = 0;
  let todayDone = 0;
  for (const e of events) {
    if (e.at >= fourHoursAgo && e.type === 'reminder_snooze') {
      recentSnoozes += 1;
      if (key && (e.topic || normalizeTopic(e.title || '')) === key) topicSnoozes += 1;
    }
    if (formatLocalDateKey(e.at) === todayKey && (e.type === 'reminder_done' || e.type === 'phase_done')) {
      todayDone += 1;
    }
  }
  if (recentSnoozes >= 2 || topicSnoozes >= 2) return 'procrastinating';
  if (todayDone >= 3) return 'high_momentum';
  return 'steady';
}

// ---------------- Phase cascade shift ----------------

export function getActivePhaseShift(now = Date.now()): PhaseShiftState | null {
  try {
    const raw = localStorage.getItem(PHASE_SHIFT_KEY);
    if (!raw) return null;
    const st = JSON.parse(raw) as PhaseShiftState;
    if (!st || st.dateKey !== formatLocalDateKey(now) || !Number.isFinite(st.shiftMinutes) || st.shiftMinutes <= 0) {
      return null;
    }
    return st;
  } catch {
    return null;
  }
}

export function applyPhaseShift(
  afterMs: number,
  addMinutes: number,
  reasonTitle: string,
  now = Date.now()
): PhaseShiftState {
  const todayKey = formatLocalDateKey(now);
  const cur = getActivePhaseShift(now);
  const baseShift = cur ? cur.shiftMinutes : 0;
  const next: PhaseShiftState = {
    dateKey: todayKey,
    afterMs: cur ? Math.min(cur.afterMs, afterMs) : afterMs,
    shiftMinutes: Math.max(0, Math.min(120, baseShift + Math.round(addMinutes))),
    reasonTitle: reasonTitle || cur?.reasonTitle || '当前阶段',
    updatedAt: now,
  };
  try {
    localStorage.setItem(PHASE_SHIFT_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

export function clearPhaseShift(): void {
  try {
    localStorage.removeItem(PHASE_SHIFT_KEY);
  } catch {}
}
