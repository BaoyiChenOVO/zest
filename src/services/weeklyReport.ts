/**
 * Weekly Report — 每周日晚上生成习惯与完成率周报，使用 Zest 人设口吻（soulPersona）。
 */
import { ZEST_VOICE_SKILL_PROMPT } from '../data/personaSkill';
import { normalizeChatCompletionsUrl, resolveActiveChatLlm } from '../data/providers';
import type { BriefingItem, CcaSettings } from '../types/cca';
import { getBehaviorEvents, type BehaviorEvent } from './behaviorLog';
import { httpRequest } from './connectors/http';
import { loadHabits, type HabitRule } from './habitMiner';
import { saveLatestBriefingLocal } from './hub';
import { loadMemoryStore } from './memoryEngine';

const LAST_WEEK_KEY = 'zest.weeklyReport.lastWeek';
const DAY_MS = 24 * 3600_000;

export interface WeeklyStats {
  weekKey: string;
  doneCount: number;
  snoozeCount: number;
  dismissCount: number;
  completionRate: number; // 0..100
  topTopics: Array<{ topic: string; count: number }>;
  mostSnoozedTopics: Array<{ topic: string; count: number }>;
  confirmedHabitsCount: number;
  peakHourLabel: string;
}

export function getIsoWeekKey(now = Date.now()): string {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const week1 = new Date(d.getFullYear(), 0, 4);
  const weekNo = 1 + Math.round(((d.getTime() - week1.getTime()) / DAY_MS - 3 + ((week1.getDay() + 6) % 7)) / 7);
  return `${d.getFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function buildWeeklyStats(
  events: BehaviorEvent[],
  habits: HabitRule[],
  now = Date.now()
): WeeklyStats {
  const cutoff = now - 7 * DAY_MS;
  let doneCount = 0;
  let snoozeCount = 0;
  let dismissCount = 0;
  const doneByTopic = new Map<string, number>();
  const snoozeByTopic = new Map<string, number>();
  const hourCounts = new Array<number>(24).fill(0);

  for (const e of events) {
    if (e.at < cutoff) continue;
    const topic = e.topic || e.title || '';
    if (e.type === 'reminder_done' || e.type === 'phase_done') {
      doneCount += 1;
      if (topic) doneByTopic.set(topic, (doneByTopic.get(topic) || 0) + 1);
      hourCounts[Math.floor(e.minuteOfDay / 60) % 24] += 1;
    } else if (e.type === 'reminder_snooze' || e.type === 'phase_delay') {
      snoozeCount += 1;
      if (topic) snoozeByTopic.set(topic, (snoozeByTopic.get(topic) || 0) + 1);
    } else if (e.type === 'reminder_dismiss') {
      dismissCount += 1;
    }
  }

  const total = doneCount + snoozeCount + dismissCount;
  const completionRate = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  const topTopics = Array.from(doneByTopic.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([topic, count]) => ({ topic, count }));
  const mostSnoozedTopics = Array.from(snoozeByTopic.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([topic, count]) => ({ topic, count }));

  let peakHour = -1;
  let peakVal = 0;
  for (let h = 0; h < 24; h++) {
    if (hourCounts[h] > peakVal) {
      peakVal = hourCounts[h];
      peakHour = h;
    }
  }

  return {
    weekKey: getIsoWeekKey(now),
    doneCount,
    snoozeCount,
    dismissCount,
    completionRate,
    topTopics,
    mostSnoozedTopics,
    confirmedHabitsCount: habits.filter((h) => h.status === 'confirmed').length,
    peakHourLabel: peakHour >= 0 ? `${String(peakHour).padStart(2, '0')}:00 左右` : '暂无明显高峰',
  };
}

export function formatWeeklyReportFallback(stats: WeeklyStats): string {
  const total = stats.doneCount + stats.snoozeCount + stats.dismissCount;
  if (total === 0) {
    return `这周刚起步，已记住 ${stats.confirmedHabitsCount} 个固定习惯。下周继续一起按节奏走就行。`;
  }
  const lines = [
    `这周你完成了 ${stats.doneCount} 次提醒，完成率 ${stats.completionRate}%（推迟 ${stats.snoozeCount} 次，划掉 ${stats.dismissCount} 次）。`,
  ];
  if (stats.topTopics.length > 0) {
    lines.push(`最稳的是：${stats.topTopics.map((t) => `${t.topic}（${t.count}次）`).join('、')}。`);
  }
  if (stats.mostSnoozedTopics.length > 0) {
    lines.push(`最常推迟的是：${stats.mostSnoozedTopics.map((t) => `${t.topic}（${t.count}次）`).join('、')}，下周要不要把时间往后挪一点？`);
  }
  lines.push(`高效时段在 ${stats.peakHourLabel}，目前共记住 ${stats.confirmedHabitsCount} 个固定习惯。`);
  return lines.join('\n');
}

export async function runWeeklyReportIfDue(
  settings: CcaSettings,
  opts: { force?: boolean; now?: number } = {}
): Promise<{ generated: boolean; title: string; body: string; stats: WeeklyStats }> {
  const now = opts.now ?? Date.now();
  const d = new Date(now);
  const weekKey = getIsoWeekKey(now);
  const events = getBehaviorEvents(7, now);
  const habits = loadHabits();
  const stats = buildWeeklyStats(events, habits, now);

  let lastWeek = '';
  try {
    lastWeek = localStorage.getItem(LAST_WEEK_KEY) || '';
  } catch {}

  if (!opts.force && !(d.getDay() === 0 && d.getHours() >= 20 && lastWeek !== weekKey)) {
    return { generated: false, title: '', body: '', stats };
  }

  try {
    localStorage.setItem(LAST_WEEK_KEY, weekKey);
  } catch {}

  const title = '本周习惯与提醒小结';
  let body = formatWeeklyReportFallback(stats);
  const llm = resolveActiveChatLlm(settings);
  if (llm && stats.doneCount + stats.snoozeCount + stats.dismissCount > 0) {
    const store = loadMemoryStore();
    const prompt = [
      ZEST_VOICE_SKILL_PROMPT,
      store.soulPersona ? `人设口吻：${store.soulPersona}` : '',
      '请根据用户这周的提醒与习惯数据，写一份 3~5 句温暖、真实、有洞见的周小结（160 字以内，不用 emoji、不要标题、不要 markdown）。',
      `数据：${JSON.stringify(stats)}`,
    ].filter(Boolean).join('\n');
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
          max_tokens: 500,
          temperature: 0.55,
          messages: [{ role: 'user', content: prompt }],
        }),
        timeoutMs: 20_000,
      });
      if (resp.ok) {
        const j = JSON.parse(resp.text || '{}') as { choices?: Array<{ message?: { content?: string } }> };
        const txt = String(j.choices?.[0]?.message?.content || '')
          .replace(/<think>[\s\S]*?<\/think>/gi, '')
          .trim();
        if (txt.length >= 16) body = txt.slice(0, 320);
      }
    } catch {}
  }

  const item: BriefingItem = {
    id: `weekly-${weekKey}`,
    kind: 'evening',
    title,
    summary: body,
    generatedAt: now,
  };
  saveLatestBriefingLocal(item);
  return { generated: true, title, body, stats };
}
