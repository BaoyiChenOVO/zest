/**
 * Habit Miner — 每晚本地统计扫描最近 14 天行为，找同类 ±30 分钟内出现 ≥3 次（≥3 天）的候选习惯，
 * 再交 LLM 复核命名。遵循分级策略：推断出来的习惯先问一句（通知 + 聊天双端），用户确认后才固化进记忆与 Agenda。
 */
import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import { normalizeChatCompletionsUrl, resolveActiveChatLlm } from '../data/providers';
import type { CcaSettings } from '../types/cca';
import { publishAgenda, type AgendaItem } from './agenda';
import {
  formatLocalDateKey,
  getBehaviorEvents,
  normalizeTopic,
  recordBehaviorEvent,
  type BehaviorEvent,
} from './behaviorLog';
import { httpRequest } from './connectors/http';
import {
  deleteMemoryFactFromNative,
  forgetMemoryFact,
  loadMemoryStore,
  saveMemoryStore,
  syncMemoryFactToNative,
  upsertMemoryFact,
} from './memoryEngine';

export const HABITS_STORAGE_KEY = 'zest.habits.v1';
export const HABIT_MINE_STATE_KEY = 'zest.habitMine.state.v1';

export type HabitRepeat = 'daily' | 'weekdays' | 'weekends';
export type HabitStatus = 'pending' | 'confirmed' | 'rejected' | 'paused';

export interface HabitRule {
  id: string;
  title: string;
  topic: string;
  time: string; // HH:MM
  repeat: HabitRepeat;
  leadMinutes: number;
  note?: string;
  bring?: string[];
  location?: string;
  status: HabitStatus;
  confidence: number;
  occurrences: number;
  askedNotifAt?: number;
  askedChatAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface HabitCandidate {
  title: string;
  topic: string;
  time: string; // HH:MM
  repeat: HabitRepeat;
  occurrences: number;
  distinctDays: number;
  confidence: number;
}

const DAY_MS = 24 * 3600_000;

export function loadHabits(): HabitRule[] {
  try {
    const raw = localStorage.getItem(HABITS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HabitRule[]) : [];
  } catch {
    return [];
  }
}

export function saveHabits(list: HabitRule[]): void {
  try {
    localStorage.setItem(HABITS_STORAGE_KEY, JSON.stringify(list));
  } catch {}
}

export function findHabit(list: HabitRule[], idOrTitle: string): number {
  const q = String(idOrTitle || '').trim();
  if (!q) return -1;
  const byId = list.findIndex((h) => h.id === q);
  if (byId >= 0) return byId;
  const t = normalizeTopic(q);
  const byTopic = list.findIndex((h) => h.topic === t || h.title.trim().toLowerCase() === q.toLowerCase());
  if (byTopic >= 0) return byTopic;
  return list.findIndex(
    (h) =>
      h.title.toLowerCase().includes(q.toLowerCase()) ||
      q.toLowerCase().includes(h.title.toLowerCase()) ||
      (t.length >= 2 && (h.topic.includes(t) || t.includes(h.topic)))
  );
}

function formatMinuteOfDay(mins: number): string {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function repeatLabelZh(repeat: HabitRepeat): string {
  if (repeat === 'weekdays') return '工作日';
  if (repeat === 'weekends') return '周末';
  return '每天';
}

/**
 * 纯统计挖掘：从过去 14 天行为日志里找出同类事件在 ±30 分钟内出现 ≥3 次且跨 ≥3 个不同自然日的习惯候选。
 */
export function mineHabitCandidates(
  events: BehaviorEvent[],
  existing: HabitRule[],
  now = Date.now()
): HabitCandidate[] {
  const cutoff = now - 14 * DAY_MS;
  const existingTopics = new Set(existing.map((h) => h.topic));
  const groups = new Map<string, BehaviorEvent[]>();

  for (const e of events) {
    if (e.at < cutoff) continue;
    if (e.type !== 'reminder_done' && e.type !== 'agenda_event' && e.type !== 'phase_done') continue;
    const topic = e.topic || normalizeTopic(e.title || '');
    if (!topic || topic.length < 2) continue;
    if (existingTopics.has(topic)) continue;
    const list = groups.get(topic) || [];
    list.push(e);
    groups.set(topic, list);
  }

  const candidates: HabitCandidate[] = [];
  for (const [topic, list] of groups.entries()) {
    if (list.length < 3) continue;
    // 复制 <60 的点到 +1440 处理跨午夜聚类（如 23:45 和 00:10）
    const points: Array<{ min: number; ev: BehaviorEvent }> = [];
    for (const ev of list) {
      points.push({ min: ev.minuteOfDay, ev });
      if (ev.minuteOfDay < 60) points.push({ min: ev.minuteOfDay + 1440, ev });
    }
    points.sort((a, b) => a.min - b.min);

    let bestSlice: typeof points = [];
    let bestDayCount = 0;
    let left = 0;
    for (let right = 0; right < points.length; right++) {
      while (points[right].min - points[left].min > 60) left++;
      const slice = points.slice(left, right + 1);
      const daySet = new Set(slice.map((p) => formatLocalDateKey(p.ev.at)));
      if (daySet.size > bestDayCount || (daySet.size === bestDayCount && slice.length > bestSlice.length)) {
        bestDayCount = daySet.size;
        bestSlice = slice;
      }
    }
    if (bestDayCount < 3) continue;

    // 去重同一天的重复事件后统计分布
    const uniqueByDay = new Map<string, { min: number; ev: BehaviorEvent }>();
    for (const p of bestSlice) {
      const dk = formatLocalDateKey(p.ev.at);
      if (!uniqueByDay.has(dk)) uniqueByDay.set(dk, p);
    }
    const cluster = Array.from(uniqueByDay.values());
    const minsSorted = cluster.map((p) => p.min).sort((a, b) => a - b);
    const medianMin = minsSorted[Math.floor(minsSorted.length / 2)];
    const weekdays = cluster.filter((p) => p.ev.dayOfWeek >= 1 && p.ev.dayOfWeek <= 5).length;
    const weekends = cluster.length - weekdays;
    const repeat: HabitRepeat =
      weekdays / cluster.length >= 0.85
        ? 'weekdays'
        : weekends / cluster.length >= 0.85
          ? 'weekends'
          : 'daily';
    const sampleTitle = cluster.find((p) => p.ev.title)?.ev.title || topic;
    const cleanTitle = sampleTitle
      .replace(/^\d+\s*(?:分钟|小时|天)后[：:]\s*/, '')
      .replace(/^(?:提醒|接下来|上一段|阶段结束|该)[：:「\s]*/, '')
      .replace(/^\d{1,2}[:：]\d{2}\s*/, '')
      .replace(/[」]?做完了吗[？?]*$/, '')
      .trim() || topic;

    candidates.push({
      title: cleanTitle.slice(0, 24),
      topic,
      time: formatMinuteOfDay(medianMin),
      repeat,
      occurrences: list.length,
      distinctDays: bestDayCount,
      confidence: Math.min(0.98, Number((0.5 + bestDayCount * 0.08).toFixed(2))),
    });
  }

  candidates.sort((a, b) => b.distinctDays - a.distinctDays || b.occurrences - a.occurrences);
  return candidates.slice(0, 3);
}

/** 把已确认的习惯展开成今天和明天的 Agenda 输入 */
export function buildHabitAgendaInputs(
  habits: HabitRule[],
  now = Date.now()
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const h of habits) {
    if (h.status !== 'confirmed') continue;
    const m = /^(\d{1,2}):(\d{2})$/.exec(h.time);
    if (!m) continue;
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    for (const dayOffset of [0, 1]) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() + dayOffset);
      const dow = d.getDay();
      if (h.repeat === 'weekdays' && (dow === 0 || dow === 6)) continue;
      if (h.repeat === 'weekends' && dow !== 0 && dow !== 6) continue;
      d.setHours(hh, mm, 0, 0);
      out.push({
        id: `${h.id}-${dayOffset}`,
        title: h.title,
        startAt: d.getTime(),
        leadMinutes: h.leadMinutes,
        note: h.note,
        bring: h.bring,
        location: h.location,
        repeat: h.repeat,
        kind: 'event',
      });
    }
  }
  return out;
}

export function syncConfirmedHabitsToAgenda(now = Date.now()): void {
  const items = buildHabitAgendaInputs(loadHabits(), now);
  publishAgenda('habit', items, { source: 'habit', label: '习惯', now, replace: true });
}

export function ingestAgendaToBehaviorLog(items: AgendaItem[], now = Date.now()): void {
  const todayKey = formatLocalDateKey(now);
  for (const it of items) {
    if (it.source === 'habit') continue;
    if (formatLocalDateKey(it.startAt) !== todayKey) continue;
    recordBehaviorEvent({
      type: 'agenda_event',
      at: it.startAt,
      title: it.title,
      category: it.source,
    });
  }
}

function syncHabitToMemory(h: HabitRule): void {
  const cur = loadMemoryStore();
  const content = `习惯：${repeatLabelZh(h.repeat)} ${h.time} ${h.title}${h.location ? `（${h.location}）` : ''}${h.bring?.length ? `，带${h.bring.join('、')}` : ''}`;
  const { store, fact } = upsertMemoryFact(cur, {
    category: 'habit',
    key: `habit:${h.topic}`,
    content,
    source: 'chat',
  });
  saveMemoryStore(store);
  syncMemoryFactToNative(fact);
}

export function confirmHabitRule(idOrTitle: string): { ok: boolean; habit?: HabitRule } {
  const list = loadHabits();
  const idx = findHabit(list, idOrTitle);
  if (idx < 0) return { ok: false };
  const updated: HabitRule = { ...list[idx], status: 'confirmed', updatedAt: Date.now() };
  list[idx] = updated;
  saveHabits(list);
  syncHabitToMemory(updated);
  syncConfirmedHabitsToAgenda();
  return { ok: true, habit: updated };
}

export function rejectHabitRule(idOrTitle: string): { ok: boolean; habit?: HabitRule } {
  const list = loadHabits();
  const idx = findHabit(list, idOrTitle);
  if (idx < 0) return { ok: false };
  const updated: HabitRule = { ...list[idx], status: 'rejected', updatedAt: Date.now() };
  list[idx] = updated;
  saveHabits(list);
  return { ok: true, habit: updated };
}

export function updateHabitRule(
  idOrTitle: string,
  patch: Partial<Pick<HabitRule, 'title' | 'time' | 'repeat' | 'leadMinutes' | 'status' | 'note' | 'location'>>
): { ok: boolean; habit?: HabitRule } {
  const list = loadHabits();
  const idx = findHabit(list, idOrTitle);
  if (idx < 0) return { ok: false };
  const prev = list[idx];
  const updated: HabitRule = {
    ...prev,
    ...(patch.title?.trim() ? { title: patch.title.trim().slice(0, 30) } : {}),
    ...(patch.time && /^\d{1,2}:\d{2}$/.test(patch.time.trim()) ? { time: patch.time.trim() } : {}),
    ...(patch.repeat ? { repeat: patch.repeat } : {}),
    ...(typeof patch.leadMinutes === 'number' && Number.isFinite(patch.leadMinutes)
      ? { leadMinutes: Math.max(0, Math.min(180, Math.round(patch.leadMinutes))) }
      : {}),
    ...(patch.status ? { status: patch.status } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    ...(patch.location !== undefined ? { location: patch.location } : {}),
    updatedAt: Date.now(),
  };
  list[idx] = updated;
  saveHabits(list);
  if (updated.status === 'confirmed') syncHabitToMemory(updated);
  syncConfirmedHabitsToAgenda();
  return { ok: true, habit: updated };
}

export function forgetHabitRule(idOrTitle: string): { ok: boolean; removedTitle?: string } {
  const list = loadHabits();
  const idx = findHabit(list, idOrTitle);
  if (idx < 0) return { ok: false };
  const target = list[idx];
  saveHabits(list.filter((_, i) => i !== idx));
  const cur = loadMemoryStore();
  const { store } = forgetMemoryFact(cur, target.title, undefined);
  saveMemoryStore(store);
  deleteMemoryFactFromNative(target.title, undefined);
  syncConfirmedHabitsToAgenda();
  return { ok: true, removedTitle: target.title };
}

export function markHabitsAskedChat(ids: string[], now = Date.now()): void {
  if (ids.length === 0) return;
  const set = new Set(ids);
  const list = loadHabits();
  let changed = false;
  for (let i = 0; i < list.length; i++) {
    if (set.has(list[i].id) && !list[i].askedChatAt) {
      list[i] = { ...list[i], askedChatAt: now };
      changed = true;
    }
  }
  if (changed) saveHabits(list);
}

async function reviewHabitCandidatesWithLlm(
  settings: CcaSettings,
  candidates: HabitCandidate[]
): Promise<Array<{ topic: string; title: string; leadMinutes: number; note?: string }>> {
  const fallback = candidates.map((c) => ({ topic: c.topic, title: c.title, leadMinutes: 10 }));
  const llm = resolveActiveChatLlm(settings);
  if (!llm || candidates.length === 0) return fallback;
  const prompt = [
    '你是用户的个人习惯助理。下面是系统从用户最近 14 天日常里统计出的规律候选。',
    '请过滤掉无意义/一次性杂项，为真正值得主动提醒的日常习惯起一个自然简短的中文名字（2~8字），并给出建议提前分钟数（5~20）。',
    `候选：${JSON.stringify(candidates)}`,
    '只输出严格 JSON，不要 markdown：{"keep":[{"topic":"原样返回","title":"简短习惯名","leadMinutes":10,"note":""}]}',
  ].join('\n');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (llm.apiKey) headers.Authorization = `Bearer ${llm.apiKey}`;
  try {
    const resp = await httpRequest({
      url: normalizeChatCompletionsUrl(llm.baseUrl),
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: llm.model,
        stream: false,
        max_tokens: 600,
        temperature: 0.2,
        messages: [{ role: 'user', content: prompt }],
      }),
      timeoutMs: 20_000,
    });
    if (!resp.ok) return fallback;
    const j = JSON.parse(resp.text || '{}') as { choices?: Array<{ message?: { content?: string } }> };
    const raw = String(j.choices?.[0]?.message?.content || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/```json\s*/gi, '')
      .replace(/```/g, '');
    const s = raw.indexOf('{');
    const e = raw.lastIndexOf('}');
    if (s < 0 || e <= s) return fallback;
    const parsed = JSON.parse(raw.slice(s, e + 1)) as { keep?: Array<Record<string, unknown>> };
    if (!Array.isArray(parsed.keep)) return fallback;
    return parsed.keep
      .map((k) => ({
        topic: String(k.topic || '').trim(),
        title: String(k.title || '').trim().slice(0, 24),
        leadMinutes: Math.max(0, Math.min(60, Number(k.leadMinutes) || 10)),
        note: typeof k.note === 'string' && k.note.trim() ? k.note.trim().slice(0, 80) : undefined,
      }))
      .filter((k) => k.topic && k.title);
  } catch {
    return fallback;
  }
}

/**
 * 每晚 20:00 后最多运行一次习惯挖掘（支持 force: true 手动触发）。
 * 新发现的 pending 习惯会双端询问：先推一条带「好，以后提醒 / 不用」按钮的通知，再返回给聊天端弹一次确认气泡。
 */
export async function runHabitMiningIfDue(
  settings: CcaSettings,
  opts: { force?: boolean; now?: number } = {}
): Promise<{ ran: boolean; newPending: HabitRule[]; unaskedForChat: HabitRule[] }> {
  const now = opts.now ?? Date.now();
  const d = new Date(now);
  const todayKey = formatLocalDateKey(now);
  let lastDay = '';
  try {
    lastDay = localStorage.getItem(HABIT_MINE_STATE_KEY) || '';
  } catch {}

  const curHabits = loadHabits();
  if (!opts.force && (d.getHours() < 20 || lastDay === todayKey)) {
    return {
      ran: false,
      newPending: [],
      unaskedForChat: curHabits.filter((h) => h.status === 'pending' && !h.askedChatAt),
    };
  }

  try {
    localStorage.setItem(HABIT_MINE_STATE_KEY, todayKey);
  } catch {}

  const events = getBehaviorEvents(14, now);
  const candidates = mineHabitCandidates(events, curHabits, now);
  const newPending: HabitRule[] = [];

  if (candidates.length > 0) {
    const kept = await reviewHabitCandidatesWithLlm(settings, candidates);
    const keptMap = new Map(kept.map((k) => [k.topic, k]));
    for (const c of candidates) {
      const k = keptMap.get(c.topic);
      if (!k) continue;
      const rule: HabitRule = {
        id: `habit-${c.topic.slice(0, 12)}-${now.toString(36).slice(-4)}`,
        title: k.title || c.title,
        topic: c.topic,
        time: c.time,
        repeat: c.repeat,
        leadMinutes: k.leadMinutes,
        note: k.note,
        status: 'pending',
        confidence: c.confidence,
        occurrences: c.occurrences,
        createdAt: now,
        updatedAt: now,
      };
      curHabits.push(rule);
      newPending.push(rule);
    }
    if (newPending.length > 0) saveHabits(curHabits);
  }

  // 对尚未发通知的待确认习惯发送带按钮通知
  if (isNativeAndroid) {
    let dirty = false;
    for (const h of curHabits) {
      if (h.status !== 'pending' || h.askedNotifAt) continue;
      const notifId = 6_200_000 + (Math.abs(h.id.split('').reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0)) % 100_000);
      ccaBridge
        .scheduleNotification({
          id: notifId,
          title: `发现一个习惯：${h.title}`,
          body: `你最近经常在${repeatLabelZh(h.repeat)} ${h.time} 左右「${h.title}」，要不要以后自动提前 ${h.leadMinutes} 分钟提醒你？`,
          delaySeconds: 0,
          urgent: false,
          reminderId: h.id,
          actionMode: 'habit',
          category: 'habit',
          deliverToChat: false,
        })
        .catch(() => {});
      h.askedNotifAt = now;
      dirty = true;
    }
    if (dirty) saveHabits(curHabits);
  }

  return {
    ran: true,
    newPending,
    unaskedForChat: curHabits.filter((h) => h.status === 'pending' && !h.askedChatAt),
  };
}
