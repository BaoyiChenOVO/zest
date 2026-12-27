import { httpRequest } from './http';

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export function isValidFeishuWebhook(url: string): boolean {
  return /^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9-]+/.test(String(url || '').trim());
}

async function feishuJson(url: string, opts: { method?: 'GET' | 'POST'; token?: string; body?: unknown }) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await httpRequest({
    url,
    method: opts.method || 'GET',
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    timeoutMs: 9000,
  });
  if (!res.ok) throw new Error(res.error || `飞书 HTTP ${res.status}`);
  return JSON.parse(res.text || '{}') as Record<string, unknown>;
}

async function getTenantAccessToken(appId: string, appSecret: string): Promise<string> {
  const cached = tokenCache.get(appId);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const data = await feishuJson('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
    method: 'POST',
    body: { app_id: appId, app_secret: appSecret },
  });
  if (data.code !== 0 || !data.tenant_access_token) {
    throw new Error(data.msg ? `飞书鉴权失败：${String(data.msg)}` : '飞书 App ID / Secret 校验失败');
  }
  const token = String(data.tenant_access_token);
  const expireSec = Math.max(300, Number(data.expire) || 7200);
  tokenCache.set(appId, { token, expiresAt: Date.now() + (expireSec - 300) * 1000 });
  return token;
}

export async function testFeishuDirect(opts: {
  appId?: string;
  appSecret?: string;
  webhookUrl?: string;
}): Promise<{ ok: boolean; message: string }> {
  const id = String(opts.appId || '').trim();
  const secret = String(opts.appSecret || '').trim();
  const hook = String(opts.webhookUrl || '').trim();
  if (!id && !secret && !hook) {
    return { ok: false, message: '请先填写飞书 App ID + Secret 或群机器人 Webhook' };
  }
  const notes: string[] = [];
  let ok = false;
  if (id && secret) {
    try {
      await getTenantAccessToken(id, secret);
      notes.push('应用鉴权通过');
      ok = true;
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '飞书应用鉴权失败' };
    }
  } else if (id || secret) {
    return { ok: false, message: 'App ID 和 App Secret 需要同时填写' };
  }
  if (hook) {
    if (!isValidFeishuWebhook(hook)) {
      return { ok: false, message: 'Webhook 需以 https://open.feishu.cn/open-apis/bot/v2/hook/ 开头' };
    }
    notes.push('Webhook 格式有效');
    ok = true;
  }
  return { ok, message: notes.join(' · ') || '配置有效' };
}

export async function getFeishuSummaryDirect(opts: {
  appId: string;
  appSecret: string;
  calendarId?: string;
}): Promise<{
  ok: boolean;
  events: Array<{ id: string; summary: string; startMs: number; location: string }>;
  tasks: Array<{ id: string; summary: string; dueMs: number }>;
  summaryText: string;
}> {
  const id = String(opts.appId || '').trim();
  const secret = String(opts.appSecret || '').trim();
  if (!id || !secret) return { ok: false, events: [], tasks: [], summaryText: '' };

  const token = await getTenantAccessToken(id, secret);
  const nowSec = Math.floor(Date.now() / 1000);
  const endSec = nowSec + 72 * 3600;
  const cal = encodeURIComponent(String(opts.calendarId || 'primary').trim() || 'primary');

  const [evRes, taskRes] = await Promise.allSettled([
    feishuJson(
      `https://open.feishu.cn/open-apis/calendar/v4/calendars/${cal}/events?start_time=${nowSec}&end_time=${endSec}&page_size=15`,
      { token }
    ),
    feishuJson('https://open.feishu.cn/open-apis/task/v2/tasks?completed=false&page_size=15', { token }),
  ]);

  const events: Array<{ id: string; summary: string; startMs: number; location: string }> = [];
  if (evRes.status === 'fulfilled' && evRes.value.code === 0) {
    const items = ((evRes.value.data as Record<string, unknown>)?.items || []) as Array<Record<string, unknown>>;
    for (const it of items) {
      if (it.status === 'cancelled') continue;
      const startObj = it.start_time as Record<string, unknown> | undefined;
      const locObj = it.location as Record<string, unknown> | undefined;
      events.push({
        id: String(it.event_id || ''),
        summary: String(it.summary || '飞书日程').trim(),
        startMs: Number(startObj?.timestamp || 0) * 1000,
        location: String(locObj?.name || '').trim(),
      });
    }
    events.sort((a, b) => a.startMs - b.startMs);
  }

  const tasks: Array<{ id: string; summary: string; dueMs: number }> = [];
  if (taskRes.status === 'fulfilled' && taskRes.value.code === 0) {
    const items = ((taskRes.value.data as Record<string, unknown>)?.items || []) as Array<Record<string, unknown>>;
    for (const t of items) {
      const dueObj = t.due as Record<string, unknown> | undefined;
      const dueMs = Number(dueObj?.timestamp || 0);
      tasks.push({
        id: String(t.guid || ''),
        summary: String(t.summary || '飞书任务').trim(),
        dueMs: dueMs > 1e11 ? dueMs : dueMs * 1000,
      });
    }
  }

  const lines: string[] = [];
  if (events.length > 0) {
    lines.push('飞书未来 72h 日程：');
    for (const e of events.slice(0, 6)) {
      const ts = e.startMs
        ? new Date(e.startMs).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
        : '';
      lines.push(`- ${ts ? `[${ts}] ` : ''}${e.summary}${e.location ? `（${e.location}）` : ''}`);
    }
  }
  if (tasks.length > 0) {
    lines.push('飞书待办任务：');
    for (const t of tasks.slice(0, 6)) lines.push(`- ${t.summary}`);
  }
  return { ok: true, events, tasks, summaryText: lines.join('\n') || '飞书近期暂无日程和待办任务' };
}

export async function sendFeishuWebhookDirect(opts: {
  webhookUrl: string;
  title?: string;
  text: string;
}): Promise<{ ok: boolean; message: string }> {
  const hook = String(opts.webhookUrl || '').trim();
  if (!isValidFeishuWebhook(hook)) return { ok: false, message: '飞书 Webhook URL 无效' };
  const contentText = [opts.title ? `【${opts.title}】` : '', String(opts.text || '').trim()].filter(Boolean).join('\n');
  const data = await feishuJson(hook, {
    method: 'POST',
    body: { msg_type: 'text', content: { text: contentText || '来自 Zest 的提醒' } },
  });
  if (data.code === 0 || data.StatusCode === 0) return { ok: true, message: '已发送到飞书群' };
  return { ok: false, message: String(data.msg || data.StatusMessage || '发送失败') };
}
