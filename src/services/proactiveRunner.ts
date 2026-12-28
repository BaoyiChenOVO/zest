/**
 * Proactive runner — 把 Agenda、已确认习惯、行为日志、天气汇总到一起，
 * 规划触发点、用 LLM（带 soulPersona + 语气自适应 + 天气）一次性写好个性化文案，
 * 再写入本机提醒（id 以 auto- 或 phase- 开头），由原生 AlarmManager 准点推送（息屏/断网也能响）。
 */
import { ZEST_PROACTIVE_VOICE_RULES } from '../data/personaSkill';
import { normalizeChatCompletionsUrl, resolveActiveChatLlm } from '../data/providers';
import type { CalendarEventItem, CcaSettings, ProactiveConfig, ProactiveReminder } from '../types/cca';
import { collectAgenda, formatAgendaClock, type AgendaItem } from './agenda';
import {
  computeAllLeadAdjustments,
  computeUserToneState,
  consumeNewCooldownNotices,
  getActivePhaseShift,
  getBehaviorEvents,
  getConsecutiveDismissTopics,
  normalizeTopic,
  type BehaviorEvent,
  type UserToneState,
} from './behaviorLog';
import { httpRequest } from './connectors/http';
import { queryQWeatherDirect } from './connectors/qweather';
import { ingestAgendaToBehaviorLog, syncConfirmedHabitsToAgenda } from './habitMiner';
import {
  fetchConnectors,
  fetchPlans,
  fetchProactiveConfig,
  fetchReminders,
  fetchShipments,
  listLocalPluginsSync,
  readLocalPluginDataSync,
  replaceAutoReminders,
} from './hub';
import { buildMemoryPromptSection, loadMemoryStore } from './memoryEngine';
import {
  AUTO_REMINDER_ID_PREFIX,
  buildReminderTriggers,
  loadAutoRemindConfig,
  templateTriggerCopy,
  triggersSignature,
  type ReminderTrigger,
  type TriggerCopy,
} from './proactivePlanner';

const STATE_KEY = 'zest.autoRemind.state.v1';
const WEATHER_CACHE_KEY = 'zest.weatherCache.v1';
const WEATHER_TTL_MS = 60 * 60_000;
/** 即使签名没变，也至少每隔这么久重新落一次（防止原生侧被系统清掉） */
const MIN_REFRESH_MS = 6 * 3600_000;

export interface PlannedReminderSummary {
  id: string;
  fireAt: number;
  title: string;
  body: string;
  items: Array<{ title: string; startAt: number; source: string }>;
  urgent: boolean;
  isPhaseCheck?: boolean;
}

interface PlannerState {
  lastRunAt: number;
  signature: string;
  copyCache: Record<string, TriggerCopy & { at: number }>;
  planned: PlannedReminderSummary[];
  agendaCount: number;
}

interface CachedWeather {
  at: number;
  summaryText: string;
  willRain: boolean;
  rainSoon: boolean;
}

function loadState(): PlannerState {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<PlannerState>) : {};
    return {
      lastRunAt: Number(parsed.lastRunAt) || 0,
      signature: String(parsed.signature || ''),
      copyCache: parsed.copyCache && typeof parsed.copyCache === 'object' ? parsed.copyCache : {},
      planned: Array.isArray(parsed.planned) ? parsed.planned : [],
      agendaCount: Number(parsed.agendaCount) || 0,
    };
  } catch {
    return { lastRunAt: 0, signature: '', copyCache: {}, planned: [], agendaCount: 0 };
  }
}

function saveState(state: PlannerState): void {
  try {
    const cutoff = Date.now() - 3 * 24 * 3600_000;
    const copyCache = Object.fromEntries(Object.entries(state.copyCache).filter(([, v]) => v.at >= cutoff));
    localStorage.setItem(STATE_KEY, JSON.stringify({ ...state, copyCache }));
  } catch {}
}

export function getLastPlannedReminders(): PlannedReminderSummary[] {
  return loadState().planned.filter((p) => p.fireAt > Date.now() - 3600_000);
}

function pickupHints(shipments: Awaited<ReturnType<typeof fetchShipments>>['items']): string[] {
  return shipments
    .filter((s) => s.status !== 'signed' && s.pickupCode)
    .slice(0, 5)
    .map((s) => `${s.carrierName || s.label || '快递'}${s.station ? `（${s.station}）` : ''}取件码 ${s.pickupCode}`);
}

async function fetchCachedWeatherSummary(
  settings: CcaSettings,
  proCfg: ProactiveConfig
): Promise<CachedWeather | null> {
  const now = Date.now();
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (raw) {
      const cached = JSON.parse(raw) as CachedWeather;
      if (cached && now - cached.at < WEATHER_TTL_MS && cached.summaryText) return cached;
    }
  } catch {}

  try {
    const conn = { hubUrl: settings.hubUrl || '', token: settings.token || '' };
    const conns = await fetchConnectors(conn);
    const qw = conns.items.find((c) => c.id === 'qweather');
    let loc: { lat?: number; lng?: number } | null = null;
    try {
      const rawLoc = localStorage.getItem('xcc.local.location');
      if (rawLoc) loc = JSON.parse(rawLoc) as { lat?: number; lng?: number };
    } catch {}

    let result: CachedWeather | null = null;
    if (qw?.config?.apiKey?.trim()) {
      const r = await queryQWeatherDirect({
        apiKey: qw.config.apiKey.trim(),
        apiHost: qw.config.apiHost,
        city: proCfg.weatherCity || '',
        location: loc,
      });
      if (r.ok && r.summaryText) {
        result = {
          at: now,
          summaryText: r.summaryText.slice(0, 180),
          willRain: Boolean(r.willRain || r.rainSoon),
          rainSoon: Boolean(r.rainSoon),
        };
      }
    } else if (loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng) && (loc.lat !== 0 || loc.lng !== 0)) {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lng}&current=temperature_2m,weather_code&hourly=precipitation_probability&forecast_days=1&timezone=auto`;
      const resp = await httpRequest({ url, method: 'GET', timeoutMs: 4000 });
      if (resp.ok && resp.text) {
        const data = JSON.parse(resp.text) as {
          current?: { temperature_2m?: number; weather_code?: number };
          hourly?: { precipitation_probability?: number[] };
        };
        const temp = data.current?.temperature_2m;
        const maxProb = Math.max(0, ...(data.hourly?.precipitation_probability || []).slice(0, 8));
        const willRain = maxProb >= 50 || (data.current?.weather_code ?? 0) >= 51;
        const summary = [
          Number.isFinite(temp) ? `当前 ${Math.round(temp!)}°C` : '',
          willRain ? `未来几小时有降水可能（${maxProb}%）` : '暂未见明显降雨',
        ].filter(Boolean).join('，');
        if (summary) result = { at: now, summaryText: summary, willRain, rainSoon: maxProb >= 60 };
      }
    }
    if (result) {
      try { localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(result)); } catch {}
    }
    return result;
  } catch {
    return null;
  }
}

function describeItemForLlm(it: AgendaItem) {
  return {
    时间: formatAgendaClock(it.startAt),
    结束: it.endAt ? formatAgendaClock(it.endAt) : undefined,
    事项: it.title,
    类型: it.kind === 'deadline' ? '截止' : it.source === 'habit' ? '习惯' : '安排',
    地点: it.location,
    要带: it.bring,
    备注: it.note,
    来源: it.sourceLabel || it.source,
  };
}

function toneHintLabel(tone: UserToneState, urgent: boolean): string {
  if (urgent) return '快截止/高优先：语气干脆直接，先说核心';
  if (tone === 'procrastinating') return '用户近期连续推迟：语气温和包容但不放任，给一个最小启动动作';
  if (tone === 'high_momentum') return '用户今天状态不错、完成率高：轻快肯定一句';
  return '自然松弛的老朋友语气';
}

async function writeCopyWithLlm(
  settings: CcaSettings,
  triggers: ReminderTrigger[],
  ctx: { pickups: string[]; agenda: AgendaItem[]; weather: CachedWeather | null; events: BehaviorEvent[] }
): Promise<Record<string, TriggerCopy>> {
  const llm = resolveActiveChatLlm(settings);
  if (!llm || triggers.length === 0) return {};
  const store = loadMemoryStore();
  const memory = buildMemoryPromptSection(store, triggers.flatMap((t) => t.items.map((i) => i.title)).join(' ')).slice(0, 1800);
  const now = new Date();
  const dayOverview = ctx.agenda
    .slice(0, 16)
    .map((it) => `${formatAgendaClock(it.startAt)} ${it.title}${it.location ? `@${it.location}` : ''}`)
    .join('；');
  const payload = triggers.map((t) => ({
    key: t.key,
    类型: t.isPhaseCheck ? '阶段衔接询问' : '普通提醒',
    推送时间: formatAgendaClock(t.fireAt),
    语气建议: toneHintLabel(computeUserToneState(t.items[0]?.title || '', ctx.events, now.getTime()), t.urgent),
    安排: t.items.map(describeItemForLlm),
  }));
  const prompt = [
    '你是用户的随身朋友 Zest，现在要提前写好今天接下来要推送到锁屏的提醒文案。',
    ZEST_PROACTIVE_VOICE_RULES,
    store.soulPersona ? `人设口吻：${store.soulPersona}` : '',
    '写作要求：',
    '- title：18 字以内，直接点明接下来要做什么（可带时间），不加引号和 emoji。',
    '- body：1~2 句、60 字以内。优先写真正有用的个人细节：要带的东西、地点/教室、同行人、取件码、和下一段安排的衔接（如“吃完回宿舍眯 20 分钟”）。',
    '- 若为「阶段衔接询问」，问清楚上一段是否完成，并自然提示“没做完点「顺延15分」”。',
    '- 若天气提示有雨且事项涉及地点/出门，顺口提醒带伞或提前出门。',
    '- 多条合并的提醒要把几件事按时间串起来说清楚。',
    '- 严格贴合每条的「语气建议」与「人设口吻」，只能使用下面给出的信息和用户记忆，绝不编造不存在的地点、物品或人。',
    `当前时间：${now.toLocaleString('zh-CN', { hour12: false })}`,
    ctx.weather ? `当前天气：${ctx.weather.summaryText}` : '',
    dayOverview ? `今天的整体安排：${dayOverview}` : '',
    ctx.pickups.length ? `待取快递：${ctx.pickups.join('；')}` : '',
    memory ? `用户记忆：\n${memory}` : '',
    `待写文案的提醒：${JSON.stringify(payload)}`,
    '只输出严格 JSON，不要 markdown：{"items":[{"key":"原样返回","title":"...","body":"..."}]}',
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
        max_tokens: 1400,
        temperature: 0.5,
        messages: [{ role: 'user', content: prompt }],
      }),
      timeoutMs: 30_000,
    });
    if (!resp.ok) return {};
    const j = JSON.parse(resp.text || '{}') as { choices?: Array<{ message?: { content?: string } }> };
    const raw = String(j.choices?.[0]?.message?.content || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/```json\s*/gi, '')
      .replace(/```/g, '');
    const s = raw.indexOf('{');
    const e = raw.lastIndexOf('}');
    if (s < 0 || e <= s) return {};
    const parsed = JSON.parse(raw.slice(s, e + 1)) as { items?: Array<{ key?: string; title?: string; body?: string }> };
    const out: Record<string, TriggerCopy> = {};
    for (const it of parsed.items || []) {
      const key = String(it.key || '').trim();
      const title = String(it.title || '').trim();
      if (!key || !title) continue;
      out[key] = { title: title.slice(0, 40), body: String(it.body || '').trim().slice(0, 160) };
    }
    return out;
  } catch {
    return {};
  }
}

export interface RunPlannerOptions {
  calendarEvents?: CalendarEventItem[];
  force?: boolean;
  reason?: string;
}

export interface RunPlannerResult {
  ok: boolean;
  skipped?: boolean;
  disabled?: boolean;
  agendaCount: number;
  planned: PlannedReminderSummary[];
  usedLlm: number;
  cooldownNotices: string[];
}

let inflight: Promise<RunPlannerResult> | null = null;

export function runProactivePlanner(settings: CcaSettings, opts: RunPlannerOptions = {}): Promise<RunPlannerResult> {
  if (inflight) return inflight;
  inflight = runInternal(settings, opts).finally(() => {
    inflight = null;
  });
  return inflight;
}

async function runInternal(settings: CcaSettings, opts: RunPlannerOptions): Promise<RunPlannerResult> {
  const cfg = loadAutoRemindConfig();
  const state = loadState();
  const now = Date.now();
  const conn = { hubUrl: settings.hubUrl || '', token: settings.token || '' };

  if (!cfg.enabled) {
    replaceAutoReminders([]);
    saveState({ ...state, planned: [], signature: '', lastRunAt: now });
    return { ok: true, disabled: true, agendaCount: 0, planned: [], usedLlm: 0, cooldownNotices: [] };
  }

  // 把已确认习惯同步到 Agenda 的 habit 桶
  syncConfirmedHabitsToAgenda(now);

  const [remRes, planRes, shipRes, proRes] = await Promise.all([
    fetchReminders(conn),
    fetchPlans(conn),
    fetchShipments(conn),
    fetchProactiveConfig(conn),
  ]);

  const plugins = listLocalPluginsSync().map((p) => ({ id: p.id, name: p.name, data: readLocalPluginDataSync(p.id) }));
  const agenda = collectAgenda({
    now,
    plugins,
    plans: planRes.items,
    calendarEvents: opts.calendarEvents,
  });

  // 回流今日安排进本机行为日志，用于夜间习惯挖掘
  ingestAgendaToBehaviorLog(agenda, now);

  const events = getBehaviorEvents(14, now);
  const leadAdjustments = computeAllLeadAdjustments(events, now);
  const autoCooldownTopics = getConsecutiveDismissTopics(events, now);
  const cooldownNotices = consumeNewCooldownNotices(autoCooldownTopics, now);
  const phaseShift = getActivePhaseShift(now);

  const triggers = buildReminderTriggers(agenda, cfg, {
    now,
    existing: remRes.items,
    quiet: proRes.config.quietHoursEnabled
      ? { enabled: true, start: proRes.config.quietStart, end: proRes.config.quietEnd }
      : undefined,
    leadAdjustments,
    autoCooldownTopics,
    phaseShift: phaseShift ? { afterMs: phaseShift.afterMs, shiftMinutes: phaseShift.shiftMinutes } : null,
    normalizeTopicFn: normalizeTopic,
  });

  const signature = triggersSignature(triggers);
  if (!opts.force && signature === state.signature && now - state.lastRunAt < MIN_REFRESH_MS) {
    return {
      ok: true,
      skipped: true,
      agendaCount: agenda.length,
      planned: getLastPlannedReminders(),
      usedLlm: 0,
      cooldownNotices,
    };
  }

  const pickups = pickupHints(shipRes.items);
  const missing = triggers.filter((t) => !state.copyCache[t.key]);
  const weather = await fetchCachedWeatherSummary(settings, proRes.config);
  let usedLlm = 0;
  if (missing.length > 0 && cfg.llmCopy) {
    const fresh = await writeCopyWithLlm(settings, missing.slice(0, 12), { pickups, agenda, weather, events });
    for (const [k, v] of Object.entries(fresh)) {
      state.copyCache[k] = { ...v, at: now };
      usedLlm += 1;
    }
  }

  const planned: PlannedReminderSummary[] = [];
  const reminders: Array<Omit<ProactiveReminder, 'status' | 'createdAt' | 'updatedAt'>> = [];
  for (const t of triggers) {
    const copy = state.copyCache[t.key] || templateTriggerCopy(t, { pickupHints: pickups, weatherRain: weather?.willRain });
    // 阶段衔接提醒保留 phase- 前缀，原生通知层据此渲染「做完了 / 还没，顺延15分」按钮
    const id = t.isPhaseCheck ? t.key : `${AUTO_REMINDER_ID_PREFIX}${t.key}`;
    reminders.push({
      id,
      title: copy.title,
      note: copy.body,
      dueAt: t.fireAt,
      leadMinutes: [],
      source: 'auto',
      category: 'schedule',
      repeat: 'none',
      urgent: t.urgent,
    });
    planned.push({
      id,
      fireAt: t.fireAt,
      title: copy.title,
      body: copy.body,
      items: t.items.map((i) => ({ title: i.title, startAt: i.startAt, source: i.sourceLabel || i.source })),
      urgent: t.urgent,
      isPhaseCheck: t.isPhaseCheck,
    });
  }

  replaceAutoReminders(reminders);
  saveState({ lastRunAt: now, signature, copyCache: state.copyCache, planned, agendaCount: agenda.length });
  return { ok: true, agendaCount: agenda.length, planned, usedLlm, cooldownNotices };
}
