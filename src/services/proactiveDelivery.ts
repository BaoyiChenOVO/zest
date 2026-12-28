/**
 * Proactive delivery helpers — pure logic shared between in-app chat delivery,
 * Web/PWA due-reminder polling, and LLM role normalization.
 */
import type {
  ChatMessage,
  HubFeedItem,
  ProactiveActionMode,
  ProactiveReminder,
  ProactiveResolvedAction,
} from '../types/cca';

export function formatProactiveChatContent(item: Pick<HubFeedItem, 'title' | 'body'>): string {
  const title = String(item.title || '').trim();
  const body = String(item.body || '').trim();
  if (title && body) {
    if (body === title || body.startsWith(title)) return body;
    return `**${title}**\n\n${body}`;
  }
  if (body) return body;
  if (title) return `**${title}**\n\n到时间啦，记得看一下～`;
  return '到点啦，提醒你看一下安排～';
}

export function buildProactiveChatMessage(
  item: HubFeedItem,
  resolvedAction?: ProactiveResolvedAction
): ChatMessage {
  const fallbackMode: ProactiveActionMode = item.reminderId
    ? item.reminderId.startsWith('phase-')
      ? 'phase_check'
      : 'reminder'
    : 'scene';
  const actionMode: ProactiveActionMode = item.actionMode || fallbackMode;
  const category = item.category || (actionMode === 'habit' ? 'habit' : 'schedule');
  const createdAt =
    item.receivedAt || (typeof item.deliverAt === 'number' ? item.deliverAt : Date.now());

  return {
    id: `proactive-${item.id}`,
    role: 'assistant',
    proactive: true,
    proactiveCategory: category,
    proactiveTitle: item.title || undefined,
    proactiveReminderId: item.reminderId || undefined,
    proactiveActionMode: actionMode,
    ...(resolvedAction ? { proactiveResolvedAction: resolvedAction } : {}),
    content: formatProactiveChatContent(item),
    createdAt,
    ...(item.deepLinkUrl
      ? {
          actions: [
            {
              type: 'deeplink' as const,
              label: item.deepLinkLabel || '前往查看',
              url: item.deepLinkUrl,
            },
          ],
        }
      : {}),
  };
}

export function formatLeadPrefixZh(mins: number): string {
  if (mins >= 1440 && mins % 1440 === 0) return `${mins / 1440} 天后：`;
  if (mins >= 60 && mins % 60 === 0) return `${mins / 60} 小时后：`;
  return `${mins} 分钟后：`;
}

export function collectDueWebReminders(
  reminders: ProactiveReminder[],
  now: number,
  deliveredIds: Set<string>,
  windowMs = 10 * 60_000
): HubFeedItem[] {
  const out: HubFeedItem[] = [];
  const lowerBound = now - windowMs;

  for (const r of reminders) {
    if (!r || r.status !== 'active' || !r.id) continue;
    const actionMode: ProactiveActionMode = r.id.startsWith('phase-') ? 'phase_check' : 'reminder';
    const category = r.category || 'schedule';
    const body = r.note || '到了你记下的时间啦～';

    if (Number.isFinite(r.dueAt) && r.dueAt >= lowerBound && r.dueAt <= now) {
      const dueFeedId = `rem-${r.id}-due-${Math.floor(r.dueAt / 60_000)}`;
      if (!deliveredIds.has(dueFeedId)) {
        out.push({
          id: dueFeedId,
          title: r.title || 'Zest 提醒',
          body,
          category,
          deliverAt: r.dueAt,
          receivedAt: now,
          ...(r.deepLinkUrl ? { deepLinkUrl: r.deepLinkUrl } : {}),
          ...(r.deepLinkLabel ? { deepLinkLabel: r.deepLinkLabel } : {}),
          reminderId: r.id,
          actionMode,
          urgent: Boolean(r.urgent),
        });
      }
    }

    const leads = Array.isArray(r.leadMinutes) ? r.leadMinutes : [];
    for (const rawLead of leads) {
      const leadMin = Number(rawLead);
      if (!Number.isFinite(leadMin) || leadMin <= 0) continue;
      const fireAt = r.dueAt - leadMin * 60_000;
      if (fireAt >= lowerBound && fireAt <= now) {
        const leadFeedId = `rem-${r.id}-lead-${leadMin}-${Math.floor(fireAt / 60_000)}`;
        if (!deliveredIds.has(leadFeedId)) {
          out.push({
            id: leadFeedId,
            title: `${formatLeadPrefixZh(leadMin)}${r.title || 'Zest 提醒'}`,
            body,
            category,
            deliverAt: fireAt,
            receivedAt: now,
            ...(r.deepLinkUrl ? { deepLinkUrl: r.deepLinkUrl } : {}),
            ...(r.deepLinkLabel ? { deepLinkLabel: r.deepLinkLabel } : {}),
            reminderId: r.id,
            actionMode,
            urgent: Boolean(r.urgent),
          });
        }
      }
    }
  }

  return out.sort((a, b) => (Number(a.deliverAt) || 0) - (Number(b.deliverAt) || 0));
}

function contentToText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (part && typeof part === 'object' && (part as { type?: string }).type === 'text') {
          return String((part as { text?: unknown }).text ?? '');
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

/**
 * Normalize role ordering for strict-alternation LLM providers (e.g., DeepSeek Reasoner):
 * - Leading assistant messages (before the first user turn) are folded into the system prompt.
 * - Consecutive assistant messages (e.g., normal reply + proactive reminders) are merged into one turn.
 * - Consecutive user messages are merged cleanly without losing multimodal content arrays.
 */
export function normalizeLlmConversationRoles(
  messages: Array<{ role: string; content: unknown; proactive?: boolean }>
): Array<Record<string, unknown>> {
  if (!messages || messages.length === 0) return [];

  let systemContent: string | null = null;
  let startIdx = 0;
  if (messages[0].role === 'system') {
    systemContent = contentToText(messages[0].content);
    startIdx = 1;
  }

  const leadingAssistants: string[] = [];
  let idx = startIdx;
  while (idx < messages.length && messages[idx].role === 'assistant') {
    const txt = contentToText(messages[idx].content).trim();
    if (txt) leadingAssistants.push(txt);
    idx += 1;
  }

  const out: Array<Record<string, unknown>> = [];
  if (systemContent !== null) {
    let sys = systemContent;
    if (leadingAssistants.length > 0) {
      const block = leadingAssistants.map((t) => `- ${t}`).join('\n');
      sys = `${sys}\n\n【本轮对话前你刚刚主动发给用户的提醒（供上下文参考）】\n${block}`;
    }
    out.push({ role: 'system', content: sys });
  }

  for (let i = idx; i < messages.length; i++) {
    const cur = messages[i];
    if (cur.role !== 'user' && cur.role !== 'assistant') {
      out.push({ role: cur.role, content: cur.content });
      continue;
    }

    const prev = out[out.length - 1];
    const canMergeWithPrev = Boolean(prev && prev.role === cur.role);

    if (cur.role === 'assistant') {
      const curText = contentToText(cur.content);
      if (canMergeWithPrev) {
        const prevText = contentToText(prev.content);
        const formattedCur = cur.proactive && curText.trim() ? `[主动提醒] ${curText}` : curText;
        prev.content = [prevText, formattedCur].filter((s) => s.length > 0).join('\n\n');
      } else {
        out.push({ role: 'assistant', content: curText });
      }
      continue;
    }

    // cur.role === 'user'
    if (canMergeWithPrev) {
      if (typeof prev.content === 'string' && typeof cur.content === 'string') {
        prev.content = [prev.content, cur.content].filter((s) => s.length > 0).join('\n\n');
      } else {
        const prevParts = Array.isArray(prev.content)
          ? [...prev.content]
          : prev.content
            ? [{ type: 'text', text: contentToText(prev.content) }]
            : [];
        const curParts = Array.isArray(cur.content)
          ? [...cur.content]
          : cur.content
            ? [{ type: 'text', text: contentToText(cur.content) }]
            : [];
        prev.content = [...prevParts, ...curParts];
      }
    } else {
      out.push({ role: 'user', content: cur.content });
    }
  }

  return out;
}
