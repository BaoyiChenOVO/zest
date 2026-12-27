import { normalizeChatCompletionsUrl, resolveActiveChatLlm } from '../data/providers';
import type { CcaSettings, PlanItem, ProactiveCategory, ProactiveReminder, ReminderRepeat, ShipmentItem } from '../types/cca';
import { httpRequest } from './connectors/http';
import { addShipment, createPlan, createReminder, fetchPlans, fetchReminders, fetchShipments } from './hub';

const REPEATS = new Set<ReminderRepeat>(['none', 'daily', 'weekdays', 'weekends', 'weekly', 'monthly']);
const CATEGORIES = new Set<ProactiveCategory>([
  'schedule', 'weather', 'sleep', 'parcel', 'health', 'bill', 'travel', 'food', 'briefing', 'habit', 'general', 'other',
]);

function computeNextRepeatMs(dueMs: number, repeat: ReminderRepeat, nowMs = Date.now()): number {
  let next = dueMs;
  const maxIter = 400;
  for (let i = 0; i < maxIter && next <= nowMs + 5 * 60_000; i++) {
    const d = new Date(next);
    if (repeat === 'daily') d.setDate(d.getDate() + 1);
    else if (repeat === 'weekly') d.setDate(d.getDate() + 7);
    else if (repeat === 'monthly') d.setMonth(d.getMonth() + 1);
    else if (repeat === 'weekdays') {
      do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
    } else if (repeat === 'weekends') {
      do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 0 && d.getDay() !== 6);
    } else break;
    next = d.getTime();
  }
  return next;
}

export async function extractRemindersFromChatDirect(
  settings: CcaSettings,
  userText: string,
  assistantText: string,
  opts: { skipReminders?: boolean; skipPlans?: boolean; skipPickups?: boolean } = {}
): Promise<{
  ok: boolean;
  added: ProactiveReminder[];
  addedPlans: PlanItem[];
  addedShipments: ShipmentItem[];
  created: ProactiveReminder[];
  plansCreated: PlanItem[];
  plansCompleted: PlanItem[];
}> {
  const empty = { ok: true, added: [], addedPlans: [], addedShipments: [], created: [], plansCreated: [], plansCompleted: [] };
  if (opts.skipReminders && opts.skipPlans && opts.skipPickups) return empty;
  if (!userText.trim()) return empty;

  const llm = resolveActiveChatLlm(settings);
  if (!llm) return empty;

  const [remRes, planRes, shipRes] = await Promise.all([
    fetchReminders(settings),
    fetchPlans(settings),
    fetchShipments(settings),
  ]);

  const activeRem = remRes.items.filter((r) => r.status === 'active').slice(0, 12);
  const activePlans = planRes.items.filter((p) => p.status === 'active').slice(0, 12);
  const activeShips = shipRes.items.filter((s) => s.status !== 'signed').slice(0, 12);

  const bjNow = new Date().toLocaleString('zh-CN', { dateStyle: 'full', timeStyle: 'short', hour12: false });
  const prompt = [
    '你是日程提醒、近期计划与快递取件提取器。请从下面对话中提取：',
    !opts.skipReminders ? '1) items（日程提醒）：有明确未来时间/截止日/周期的提醒事项。' : '',
    !opts.skipPlans ? '2) plans（近期计划）：用户表达的近期想做的事、阶段计划或明确要记的计划（无需精确时刻）。' : '',
    !opts.skipPickups ? '3) pickups（快递/取件/取餐）：用户明确提供运单号、取件码、取餐码或要求记录新包裹时提取。只是查询已有快递时不要输出。' : '',
    `当前时间：${bjNow}（ISO: ${new Date().toISOString()}）`,
    !opts.skipReminders && activeRem.length ? `已有提醒（不要重复）：\n${activeRem.map((r) => `- ${r.title}`).join('\n')}` : '',
    !opts.skipPlans && activePlans.length ? `已有计划（不要重复）：\n${activePlans.map((p) => `- ${p.title}`).join('\n')}` : '',
    !opts.skipPickups && activeShips.length ? `已有快递（不要重复）：\n${activeShips.map((s) => `- ${s.pickupCode ? `取件码${s.pickupCode}` : s.trackingNo} ${s.label || ''}`).join('\n')}` : '',
    '',
    `用户说：${userText.slice(0, 600)}`,
    `助手回复：${assistantText.slice(0, 600)}`,
    '',
    '只输出严格 JSON，不要 markdown 或解释：',
    '{"items":[{"title":"简短标题","dueAtIso":"YYYY-MM-DDTHH:mm:00+08:00","leadMinutes":[1440,60,15],"note":"","urgent":false,"repeat":"none","category":"schedule"}],"plans":[{"title":"简短计划","timeframe":"本周","note":"","priority":"normal"}],"pickups":[{"kind":"parcel","trackingNo":"","pickupCode":"","carrierName":"","station":"","deadline":"","label":"","note":""}]}',
    '没有可提取内容时对应数组输出 []。',
  ].filter(Boolean).join('\n');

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
      temperature: 0.1,
      messages: [{ role: 'user', content: prompt }],
    }),
    timeoutMs: 25_000,
  });
  if (!resp.ok) return empty;

  let raw = '';
  try {
    const j = JSON.parse(resp.text || '{}') as { choices?: Array<{ message?: { content?: string } }> };
    raw = String(j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  } catch {
    return empty;
  }

  const cleaned = raw.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
  const sIdx = cleaned.indexOf('{');
  const eIdx = cleaned.lastIndexOf('}');
  if (sIdx === -1 || eIdx <= sIdx) return empty;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(cleaned.slice(sIdx, eIdx + 1)) as Record<string, unknown>;
  } catch {
    return empty;
  }

  const now = Date.now();
  const added: ProactiveReminder[] = [];
  if (!opts.skipReminders && Array.isArray(parsed.items)) {
    const existingTitles = new Set(activeRem.map((r) => r.title.trim().toLowerCase()));
    for (const it of (parsed.items as Array<Record<string, unknown>>).slice(0, 4)) {
      const title = String(it?.title || '').trim();
      if (!title || existingTitles.has(title.toLowerCase())) continue;
      let dueMs = Date.parse(String(it?.dueAtIso || it?.dueAt || ''));
      const rawRep = String(it?.repeat || 'none').toLowerCase() as ReminderRepeat;
      const repeat: ReminderRepeat = REPEATS.has(rawRep) ? rawRep : 'none';
      if (!Number.isFinite(dueMs)) continue;
      if (repeat !== 'none' && dueMs <= now + 5 * 60_000) {
        dueMs = computeNextRepeatMs(dueMs, repeat, now);
      }
      if (dueMs <= now + 5 * 60_000) continue;
      const rawCat = String(it?.category || 'schedule').toLowerCase() as ProactiveCategory;
      const category: ProactiveCategory = CATEGORIES.has(rawCat) ? rawCat : 'schedule';
      const leadMinutes = Array.isArray(it?.leadMinutes)
        ? (it.leadMinutes as unknown[]).map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= 10080).slice(0, 4)
        : [60, 15];
      const res = await createReminder(settings, {
        title,
        dueAt: dueMs,
        leadMinutes,
        source: 'chat',
        category,
        repeat,
        note: String(it?.note || '').trim() || undefined,
        urgent: Boolean(it?.urgent),
      });
      if (res.ok) {
        existingTitles.add(title.toLowerCase());
        added.push(res.item);
      }
    }
  }

  const addedPlans: PlanItem[] = [];
  if (!opts.skipPlans && Array.isArray(parsed.plans)) {
    const existingTitles = new Set(activePlans.map((p) => p.title.trim().toLowerCase()));
    for (const p of (parsed.plans as Array<Record<string, unknown>>).slice(0, 4)) {
      const title = String(p?.title || '').trim();
      if (!title || existingTitles.has(title.toLowerCase())) continue;
      const res = await createPlan(settings, {
        title,
        timeframe: String(p?.timeframe || '').trim() || undefined,
        note: String(p?.note || '').trim() || undefined,
        priority: p?.priority === 'high' ? 'high' : 'normal',
        source: 'chat',
      });
      if (res.ok) {
        existingTitles.add(title.toLowerCase());
        addedPlans.push(res.item);
      }
    }
  }

  const addedShipments: ShipmentItem[] = [];
  if (!opts.skipPickups && Array.isArray(parsed.pickups)) {
    const existingKeys = new Set(
      activeShips.flatMap((s) => [s.trackingNo.toUpperCase(), (s.pickupCode || '').toUpperCase()].filter(Boolean))
    );
    for (const pk of (parsed.pickups as Array<Record<string, unknown>>).slice(0, 4)) {
      const trackingNo = String(pk?.trackingNo || '').trim().toUpperCase();
      const pickupCode = String(pk?.pickupCode || '').trim().toUpperCase();
      const label = String(pk?.label || '').trim();
      if (!trackingNo && !pickupCode && !label) continue;
      if ((trackingNo && existingKeys.has(trackingNo)) || (pickupCode && existingKeys.has(pickupCode))) continue;
      const res = await addShipment(settings, {
        kind: (pk?.kind as ShipmentItem['kind']) || (pickupCode ? 'parcel' : 'shipment'),
        trackingNo: trackingNo || undefined,
        pickupCode: pickupCode || undefined,
        carrierName: String(pk?.carrierName || '').trim() || undefined,
        station: String(pk?.station || '').trim() || undefined,
        deadline: String(pk?.deadline || '').trim() || undefined,
        label: label || undefined,
        note: String(pk?.note || '').trim() || undefined,
        source: 'chat',
      });
      if (res.ok) {
        if (trackingNo) existingKeys.add(trackingNo);
        if (pickupCode) existingKeys.add(pickupCode);
        addedShipments.push(res.item);
      }
    }
  }

  return { ok: true, added, addedPlans, addedShipments, created: added, plansCreated: addedPlans, plansCompleted: [] };
}
