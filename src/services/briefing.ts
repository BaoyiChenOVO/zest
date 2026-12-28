import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import { ZEST_VOICE_SKILL_PROMPT } from '../data/personaSkill';
import { normalizeChatCompletionsUrl, resolveActiveChatLlm } from '../data/providers';
import type { BriefingItem, CcaSettings } from '../types/cca';
import { isWeChatEvent } from './actions';
import { httpRequest } from './connectors/http';
import {
  fetchBriefings,
  fetchConnectorContext,
  fetchPlans,
  fetchReminders,
  fetchShipments,
  fetchTasks,
  saveLatestBriefingLocal,
} from './hub';
import { loadMemoryStore } from './memoryEngine';

export async function runBriefingDirect(
  settings: CcaSettings,
  kind: 'morning' | 'evening' | 'manual' = 'manual',
  push = true
): Promise<{ ok: boolean; latest: BriefingItem | null; error?: string }> {
  const llm = resolveActiveChatLlm(settings);
  if (!llm) {
    return { ok: false, latest: null, error: '请先配置模型 API Key 后再生成简报' };
  }

  const [{ config: cfg }, tasksRes, remRes, plansRes, shipRes, connRes] = await Promise.all([
    fetchBriefings(settings),
    fetchTasks(settings),
    fetchReminders(settings),
    fetchPlans(settings),
    fetchShipments(settings),
    fetchConnectorContext(settings, { allForBriefing: true }),
  ]);

  const parts: string[] = [];
  if (cfg.includeMemory) {
    const mem = loadMemoryStore();
    if (mem.userProfile.trim()) parts.push(`【用户档案】\n${mem.userProfile.slice(0, 600)}`);
    if (mem.facts.length > 0) {
      parts.push(`【记住的事】\n${mem.facts.slice(0, 12).map((f) => `- ${f.content}`).join('\n')}`);
    }
  }
  if (cfg.includeTasks && tasksRes.items.length > 0) {
    parts.push(`【目标进度】\n${tasksRes.items.slice(0, 6).map((t) => `- [${t.status}] ${t.title}`).join('\n')}`);
  }
  if (cfg.includeEvents) {
    const now = Date.now();
    if (isNativeAndroid) {
      try {
        const cal = await ccaBridge.listCalendarEvents({ daysAhead: 2 });
        const soonCal = (cal.items || [])
          .filter((e) => e.startMs >= now - 30 * 60_000 && e.startMs <= now + 48 * 3600_000)
          .slice(0, 6)
          .map((e) => {
            const t = new Date(e.startMs).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
            return `- ${t} ${e.title}${e.location ? `（${e.location}）` : ''}`;
          });
        if (soonCal.length > 0) parts.push(`【今明两天日程】\n${soonCal.join('\n')}`);
      } catch {}
    }

    const activeRem = remRes.items
      .filter((r) => r.status === 'active' && r.dueAt >= now && r.dueAt <= now + 72 * 3600_000)
      .slice(0, 5)
      .map((r) => `- ${new Date(r.dueAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} ${r.title}`);
    if (activeRem.length > 0) parts.push(`【近期提醒】\n${activeRem.join('\n')}`);

    const activePlans = plansRes.items
      .filter((p) => p.status === 'active')
      .slice(0, 6)
      .map((p) => `- ${p.timeframe ? `[${p.timeframe}] ` : ''}${p.title}`);
    if (activePlans.length > 0) parts.push(`【近期计划】\n${activePlans.join('\n')}`);

    const activeShip = shipRes.items.filter((s) => s.status !== 'signed').slice(0, 5);
    if (activeShip.length > 0) {
      parts.push(`【快递包裹】\n${activeShip.map((s) => `- [${s.statusLabel}] ${s.label || s.carrierName}${s.pickupCode ? ` 取件码 ${s.pickupCode}` : ''}`).join('\n')}`);
    }

    if (isNativeAndroid) {
      try {
        const cap = await ccaBridge.getCapturedEvents();
        const evLines = (cap.items || [])
          .filter((e) => !isWeChatEvent(e))
          .slice(0, 6)
          .map((e) => `- ${e.title}: ${String(e.body || '').slice(0, 60)}`);
        if (evLines.length > 0) parts.push(`【近期通知】\n${evLines.join('\n')}`);
      } catch {}
    }
  }

  for (const sec of connRes.sections) {
    if (sec.text) parts.push(`【${sec.title}】\n${sec.text}`);
  }

  const label = kind === 'morning' ? '早间简报' : kind === 'evening' ? '晚间简报' : '今日简报';
  const prompt = [
    ZEST_VOICE_SKILL_PROMPT,
    '',
    `请生成一条「${label}」放在首页卡片上：`,
    connRes.sections.length > 0
      ? '- 简体中文，3~5 条极短要点，总字数不超过 150 字，不要任何 emoji。'
      : '- 简体中文，2~3 条极短要点，总字数不超过 80 字，不要任何 emoji。',
    '- 有天气/降雨、日程、取件、飞书、GitHub PR/CI 失败、订阅或打折就顺口提重点；没有就温柔说今天很安静并给一句轻松小建议。',
    '- 严禁编造不存在的事，严禁输出元说明或技术词。',
    '',
    ...parts,
  ].join('\n');

  const url = normalizeChatCompletionsUrl(llm.baseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (llm.apiKey) headers.Authorization = `Bearer ${llm.apiKey}`;
  const resp = await httpRequest({
    url,
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: llm.model,
      stream: false,
      max_tokens: 1536,
      temperature: 0.65,
      messages: [{ role: 'user', content: prompt }],
    }),
    timeoutMs: 25_000,
  });

  if (!resp.ok) {
    return { ok: false, latest: null, error: resp.error || `生成失败 (HTTP ${resp.status})` };
  }

  let summary = '';
  try {
    const j = JSON.parse(resp.text || '{}') as { choices?: Array<{ message?: { content?: string } }> };
    summary = String(j.choices?.[0]?.message?.content || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/\n*\s*(?:⚠️?\s*)?This reply is incomplete because it reached the length limit[^\n]*/gi, '')
      .trim();
  } catch {
    return { ok: false, latest: null, error: '简报响应解析失败' };
  }

  const dayStr = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(new Date());
  const item: BriefingItem = {
    id: `brief-${Date.now()}`,
    kind,
    title: `${label} · ${dayStr}`,
    summary: summary || '今天很安静，暂无特别需要操心的事。',
    generatedAt: Date.now(),
  };
  saveLatestBriefingLocal(item);

  if (push && isNativeAndroid) {
    let h = 7;
    for (let i = 0; i < item.id.length; i++) h = (h * 31 + item.id.charCodeAt(i)) | 0;
    await ccaBridge.scheduleNotification({
      id: 4_110_000 + (Math.abs(h) % 1000),
      title: item.title,
      body: item.summary.slice(0, 220),
      delaySeconds: 1,
      urgent: false,
      category: 'briefing',
      actionMode: 'scene',
      feedId: item.id,
      deliverToChat: true,
    }).catch(() => {});
  }
  return { ok: true, latest: item };
}
