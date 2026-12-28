/**
 * Agenda — 统一「今日安排」总表。
 *
 * 所有带时间的来源（插件时间轴、聊天里说的安排、待办计划、系统日历）都汇总到这里，
 * 主动提醒引擎（proactivePlanner）只读这一层。本模块是纯本地逻辑，不依赖 Hub / 原生桥，便于单测。
 */
import type { CalendarEventItem, PlanItem, ReminderRepeat } from '../types/cca';

export const AGENDA_STORAGE_KEY = 'zest.agenda.v1';
export const AGENDA_CHANGED_EVENT = 'zest:agenda-changed';

export type AgendaSource = 'plugin' | 'chat' | 'plan' | 'calendar' | 'habit';
export type AgendaKind = 'event' | 'deadline' | 'task';

export interface AgendaItem {
  id: string;
  source: AgendaSource;
  /** 来源标识，如 plugin:day-planner / chat / plan-xxx */
  sourceRef?: string;
  sourceLabel?: string;
  title: string;
  startAt: number;
  endAt?: number;
  kind: AgendaKind;
  location?: string;
  bring?: string[];
  note?: string;
  priority?: 'normal' | 'high';
  repeat?: ReminderRepeat;
  /** 该条希望提前多少分钟提醒（缺省由引擎决定） */
  leadMinutes?: number;
}

interface AgendaBucket {
  label?: string;
  items: AgendaItem[];
  updatedAt: number;
}

interface AgendaStore {
  buckets: Record<string, AgendaBucket>;
}

const MAX_ITEMS_PER_BUCKET = 80;
const DAY_MS = 24 * 3600_000;

// ---------------- storage ----------------

function readAgendaStore(): AgendaStore {
  try {
    const raw = localStorage.getItem(AGENDA_STORAGE_KEY);
    if (!raw) return { buckets: {} };
    const parsed = JSON.parse(raw) as AgendaStore;
    if (!parsed || typeof parsed !== 'object' || !parsed.buckets) return { buckets: {} };
    return parsed;
  } catch {
    return { buckets: {} };
  }
}

function writeAgendaStore(store: AgendaStore): void {
  try {
    localStorage.setItem(AGENDA_STORAGE_KEY, JSON.stringify(store));
  } catch {}
}

function emitAgendaChanged(bucket: string): void {
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(AGENDA_CHANGED_EVENT, { detail: { bucket } }));
  }
}

// ---------------- time parsing ----------------

const CLOCK_RE = /(\d{1,2})\s*[:：点]\s*(\d{1,2})?/;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 把 "13:20" / "13点" / "下午1:20" 解析为 baseDay 当天的毫秒时间戳 */
export function parseClockOnDay(raw: string, baseDayMs: number): number | null {
  const text = String(raw || '').trim();
  const m = CLOCK_RE.exec(text);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (!Number.isFinite(h) || !Number.isFinite(min) || min > 59) return null;
  if (/下午|晚上|傍晚|pm/i.test(text) && h < 12) h += 12;
  if (/中午/.test(text) && h < 11) h += 12;
  if (h > 23) return null;
  const d = new Date(startOfDay(baseDayMs));
  d.setHours(h, min, 0, 0);
  return d.getTime();
}

/** 解析任意时间输入：毫秒数 / ISO 字符串 / "HH:MM"（落在 baseDay） */
export function parseAnyTime(raw: unknown, baseDayMs: number): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e11 ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}/.test(text)) {
    const ms = Date.parse(text.replace(' ', 'T'));
    return Number.isFinite(ms) ? ms : null;
  }
  return parseClockOnDay(text, baseDayMs);
}

function parseDateKey(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw.trim());
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
}

/** 把 PlanItem.timeframe（今天/今晚/明天/周五前/12-30 18:00）粗略解析为截止时间 */
export function parsePlanTimeframe(timeframe: string | undefined, now: number): number | null {
  const tf = String(timeframe || '').trim();
  if (!tf) return null;
  const today = startOfDay(now);
  let day: number | null = null;
  if (/今天|今日|今晚|今早|今天下午|今天上午/.test(tf)) day = today;
  else if (/明天|明早|明晚|明日/.test(tf)) day = today + DAY_MS;
  else if (/后天/.test(tf)) day = today + 2 * DAY_MS;
  else {
    const md = /(\d{1,2})[-/月](\d{1,2})/.exec(tf);
    if (md) {
      const d = new Date(now);
      d.setMonth(Number(md[1]) - 1, Number(md[2]));
      d.setHours(0, 0, 0, 0);
      day = d.getTime() < today - 30 * DAY_MS ? d.getTime() + 365 * DAY_MS : d.getTime();
    } else {
      const wk = /(?:周|星期)([一二三四五六日天])/.exec(tf);
      if (wk) {
        const map: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
        const target = map[wk[1]];
        const cur = new Date(now).getDay();
        let diff = (target - cur + 7) % 7;
        if (/下周|下星期/.test(tf)) diff += 7;
        day = today + diff * DAY_MS;
      }
    }
  }
  if (day === null) {
    const clockOnly = parseClockOnDay(tf, today);
    return clockOnly && clockOnly > now ? clockOnly : null;
  }
  const clock = parseClockOnDay(tf.replace(/\d{1,2}[-/月]\d{1,2}日?/, ''), day);
  if (clock) return clock;
  if (/早|上午/.test(tf)) return day + 9 * 3600_000;
  if (/中午/.test(tf)) return day + 12 * 3600_000;
  if (/下午/.test(tf)) return day + 15 * 3600_000;
  return day + 20 * 3600_000; // 当天截止默认 20:00
}

// ---------------- normalization ----------------

function str(v: unknown, max = 80): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : '';
}

function pickField(obj: Record<string, unknown>, names: string[]): unknown {
  for (const n of names) {
    if (obj[n] !== undefined && obj[n] !== null && obj[n] !== '') return obj[n];
  }
  return undefined;
}

const TITLE_FIELDS = ['title', 'name', 'text', 'label', 'task', 'event', 'activity', 'content', 'subject', 'course', 'what'];
const START_FIELDS = ['startAt', 'start', 'startTime', 'start_time', 'time', 'begin', 'from', 'at', 'when', 'startIso', 'clock'];
const END_FIELDS = ['endAt', 'end', 'endTime', 'end_time', 'to', 'until', 'endIso'];
const LOCATION_FIELDS = ['location', 'place', 'room', 'where', 'address', 'venue', 'classroom'];
const NOTE_FIELDS = ['note', 'notes', 'remark', 'detail', 'details', 'desc', 'description', 'memo', 'tip'];
const BRING_FIELDS = ['bring', 'items', 'carry', 'checklist', 'take'];
const DONE_FIELDS = ['done', 'completed', 'finished', 'checked', 'isDone'];

function normalizeBring(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const out = raw.map((x) => (typeof x === 'string' ? x.trim() : typeof x === 'object' && x ? str((x as Record<string, unknown>).name || (x as Record<string, unknown>).title) : '')).filter(Boolean);
    return out.length ? out.slice(0, 8) : undefined;
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(/[、,，;；\s]+/).map((s) => s.trim()).filter(Boolean).slice(0, 8);
  }
  return undefined;
}

function shortHash(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i++) h = ((h << 5) + h + input.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** 把任意形状的条目规范化为 AgendaItem，失败返回 null */
export function normalizeAgendaInput(
  raw: unknown,
  opts: { source: AgendaSource; sourceRef?: string; sourceLabel?: string; baseDayMs: number }
): AgendaItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (DONE_FIELDS.some((f) => obj[f] === true) || obj.status === 'done') return null;
  const title = str(pickField(obj, TITLE_FIELDS), 60);
  if (!title) return null;
  const dayFromField = parseDateKey(obj.date ?? obj.day);
  const baseDay = dayFromField ?? opts.baseDayMs;
  const startAt = parseAnyTime(pickField(obj, START_FIELDS), baseDay);
  if (!startAt) return null;
  let endAt = parseAnyTime(pickField(obj, END_FIELDS), baseDay) ?? undefined;
  if (endAt !== undefined && endAt <= startAt) endAt = undefined;
  const kindRaw = str(obj.kind || obj.type, 20).toLowerCase();
  const kind: AgendaKind = kindRaw === 'deadline' || /截止|ddl|due/.test(kindRaw) ? 'deadline' : kindRaw === 'task' ? 'task' : 'event';
  const priorityRaw = str(obj.priority, 10).toLowerCase();
  const lead = Number(obj.leadMinutes ?? obj.lead);
  const repeatRaw = str(obj.repeat, 12) as ReminderRepeat;
  const item: AgendaItem = {
    id: typeof obj.id === 'string' && obj.id.trim()
      ? `${opts.sourceRef || opts.source}:${obj.id.trim().slice(0, 40)}`
      : `${opts.sourceRef || opts.source}:${shortHash(`${title}|${startAt}`)}`,
    source: opts.source,
    sourceRef: opts.sourceRef,
    sourceLabel: opts.sourceLabel,
    title,
    startAt,
    endAt,
    kind,
    location: str(pickField(obj, LOCATION_FIELDS), 40) || undefined,
    bring: normalizeBring(pickField(obj, BRING_FIELDS)),
    note: str(pickField(obj, NOTE_FIELDS), 120) || undefined,
    priority: priorityRaw === 'high' || obj.urgent === true || obj.important === true ? 'high' : 'normal',
    repeat: ['daily', 'weekdays', 'weekends', 'weekly', 'monthly'].includes(repeatRaw) ? repeatRaw : undefined,
    leadMinutes: Number.isFinite(lead) && lead >= 0 && lead <= 24 * 60 ? Math.round(lead) : undefined,
  };
  return item;
}

// ---------------- public bucket API ----------------

export function publishAgenda(
  bucket: string,
  rawItems: unknown[],
  opts: { source: AgendaSource; label?: string; now?: number; replace?: boolean } = { source: 'plugin' }
): { ok: boolean; accepted: number; rejected: number; items: AgendaItem[] } {
  const now = opts.now ?? Date.now();
  const baseDay = startOfDay(now);
  const accepted: AgendaItem[] = [];
  let rejected = 0;
  for (const raw of (Array.isArray(rawItems) ? rawItems : []).slice(0, MAX_ITEMS_PER_BUCKET * 2)) {
    const it = normalizeAgendaInput(raw, { source: opts.source, sourceRef: bucket, sourceLabel: opts.label, baseDayMs: baseDay });
    if (it) accepted.push(it);
    else rejected += 1;
  }
  const store = readAgendaStore();
  const prev = opts.replace === false ? store.buckets[bucket]?.items || [] : [];
  const map = new Map<string, AgendaItem>();
  for (const it of [...prev, ...accepted]) map.set(it.id, it);
  const items = Array.from(map.values())
    .filter((it) => it.startAt >= now - 2 * DAY_MS)
    .sort((a, b) => a.startAt - b.startAt)
    .slice(0, MAX_ITEMS_PER_BUCKET);
  store.buckets[bucket] = { label: opts.label, items, updatedAt: now };
  writeAgendaStore(store);
  emitAgendaChanged(bucket);
  return { ok: true, accepted: accepted.length, rejected, items };
}

export function clearAgendaBucket(bucket: string): void {
  const store = readAgendaStore();
  if (!store.buckets[bucket]) return;
  delete store.buckets[bucket];
  writeAgendaStore(store);
  emitAgendaChanged(bucket);
}

export function removeAgendaItems(match: { id?: string; title?: string }): number {
  const store = readAgendaStore();
  const id = String(match.id || '').trim();
  const q = String(match.title || '').trim().toLowerCase();
  if (!id && !q) return 0;
  let removed = 0;
  for (const [key, bucket] of Object.entries(store.buckets)) {
    const next = bucket.items.filter((it) => {
      const hit = (id && it.id === id) || (q && it.title.toLowerCase().includes(q));
      if (hit) removed += 1;
      return !hit;
    });
    store.buckets[key] = { ...bucket, items: next };
  }
  if (removed > 0) {
    writeAgendaStore(store);
    emitAgendaChanged('*');
  }
  return removed;
}

export function listAgendaBuckets(): Record<string, AgendaBucket> {
  return readAgendaStore().buckets;
}

// ---------------- plugin heuristic adapter ----------------

function tryParseJson(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if (!(t.startsWith('[') || t.startsWith('{'))) return v;
  try {
    return JSON.parse(t);
  } catch {
    return v;
  }
}

function looksLikeTimelineArray(arr: unknown[]): boolean {
  if (arr.length === 0) return false;
  let hits = 0;
  for (const x of arr.slice(0, 30)) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
    const o = x as Record<string, unknown>;
    const t = pickField(o, START_FIELDS);
    const title = pickField(o, TITLE_FIELDS);
    if (title && (typeof t === 'number' || (typeof t === 'string' && (CLOCK_RE.test(t) || /^\d{4}-\d{2}-\d{2}T/.test(t))))) hits += 1;
  }
  return hits >= Math.max(1, Math.ceil(Math.min(arr.length, 30) * 0.5));
}

/**
 * 兼容还没接入 agenda.publish 的旧插件（如 AI 生成的「一日编排」）：
 * 在插件 storage 里寻找“像时间轴”的数组（含时间 + 标题字段），按今天/日期键解析。
 */
export function extractTimelineFromPluginData(
  pluginId: string,
  pluginName: string,
  data: Record<string, unknown>,
  now: number
): AgendaItem[] {
  const today = startOfDay(now);
  const out: AgendaItem[] = [];
  const seen = new Set<string>();
  const sourceRef = `plugin:${pluginId}`;

  const ingestArray = (arr: unknown[], dayMs: number) => {
    if (!looksLikeTimelineArray(arr)) return;
    for (const raw of arr.slice(0, MAX_ITEMS_PER_BUCKET)) {
      const it = normalizeAgendaInput(raw, { source: 'plugin', sourceRef, sourceLabel: pluginName, baseDayMs: dayMs });
      if (it && !seen.has(it.id)) {
        seen.add(it.id);
        out.push(it);
      }
    }
  };

  const visit = (value: unknown, depth: number, dayHint: number | null) => {
    if (depth > 3) return;
    const v = tryParseJson(value);
    if (Array.isArray(v)) {
      ingestArray(v, dayHint ?? today);
      return;
    }
    if (v && typeof v === 'object') {
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
        const keyDay = parseDateKey(k);
        if (keyDay !== null) {
          // 日期键：只取今天和明天
          if (keyDay === today || keyDay === today + DAY_MS) visit(child, depth + 1, keyDay);
          continue;
        }
        visit(child, depth + 1, dayHint);
      }
    }
  };

  for (const [key, value] of Object.entries(data || {})) {
    if (/^(_|settings|config|theme|prefs?)/i.test(key)) continue;
    visit(value, 0, null);
  }
  return out;
}

// ---------------- aggregation ----------------

export interface CollectAgendaInput {
  now: number;
  plugins?: Array<{ id: string; name: string; data: Record<string, unknown> }>;
  plans?: PlanItem[];
  calendarEvents?: CalendarEventItem[];
  /** 计划窗口（小时），默认 36 */
  horizonHours?: number;
}

function normTitle(t: string): string {
  return t.replace(/[\s·・,，。.!！?？:：、\-—()（）【】[\]]/g, '').toLowerCase();
}

/** 汇总所有来源，去重并按时间排序 */
export function collectAgenda(input: CollectAgendaInput): AgendaItem[] {
  const { now } = input;
  const horizon = now + (input.horizonHours ?? 36) * 3600_000;
  const buckets = listAgendaBuckets();
  const all: AgendaItem[] = [];

  for (const bucket of Object.values(buckets)) all.push(...bucket.items);

  for (const p of input.plugins || []) {
    if (buckets[`plugin:${p.id}`]) continue; // 已主动发布的插件不再启发式扫描
    all.push(...extractTimelineFromPluginData(p.id, p.name, p.data, now));
  }

  for (const plan of input.plans || []) {
    if (plan.status !== 'active') continue;
    const due = parsePlanTimeframe(plan.timeframe, now);
    if (!due) continue;
    all.push({
      id: `plan:${plan.id}`,
      source: 'plan',
      sourceRef: plan.id,
      sourceLabel: '待办',
      title: plan.title,
      startAt: due,
      kind: 'deadline',
      note: plan.note,
      priority: plan.priority === 'high' ? 'high' : 'normal',
    });
  }

  for (const ev of input.calendarEvents || []) {
    if (ev.allDay) continue;
    all.push({
      id: `calendar:${ev.id}`,
      source: 'calendar',
      sourceRef: ev.id,
      sourceLabel: '日历',
      title: ev.title,
      startAt: ev.startMs,
      endAt: ev.endMs,
      kind: 'event',
      location: ev.location || undefined,
      note: ev.description ? ev.description.slice(0, 120) : undefined,
    });
  }

  // 去重：同标题且开始时间相差 20 分钟内视为同一件事，保留信息更丰富的
  const sorted = all
    .filter((it) => it.startAt >= now - 3600_000 && it.startAt <= horizon)
    .sort((a, b) => a.startAt - b.startAt);
  const result: AgendaItem[] = [];
  for (const it of sorted) {
    const key = normTitle(it.title);
    const dupIdx = result.findIndex(
      (r) => Math.abs(r.startAt - it.startAt) <= 20 * 60_000 && (normTitle(r.title) === key || normTitle(r.title).includes(key) || key.includes(normTitle(r.title)))
    );
    if (dupIdx >= 0) {
      const prev = result[dupIdx];
      result[dupIdx] = {
        ...prev,
        location: prev.location || it.location,
        bring: prev.bring || it.bring,
        note: prev.note || it.note,
        priority: prev.priority === 'high' || it.priority === 'high' ? 'high' : prev.priority,
      };
      continue;
    }
    result.push(it);
  }
  return result;
}

export function formatAgendaClock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
