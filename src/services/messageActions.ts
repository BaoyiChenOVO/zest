import type { ChatMessage, ChatReplyQuote } from '../types/cca';

export function buildFollowUpExcerpt(content: string, maxLen = 72): string {
  if (!content) return '';
  let text = content
    // Collapse fenced code blocks to their body (without backtick fences or language tag)
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, (_, body: string) => ` ${body.trim()} `)
    // Unwrap markdown links [label](url) -> label
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Strip markdown images ![alt](url) -> alt
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    // Strip headings, blockquotes, list markers
    .replace(/^\s*(?:#{1,6}|>+|-|\*|\+|\d+\.)\s+/gm, '')
    // Strip inline code, bold, italic, strikethrough markers
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    // Collapse all whitespace/newlines
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length > maxLen) {
    text = `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
  }
  return text;
}

export function formatReplyQuotePrompt(replyTo: ChatReplyQuote): string {
  const header =
    replyTo.role === 'assistant'
      ? '【针对 Zest 刚才的回复追问】'
      : '【针对刚才这条消息追问】';
  return `${header}\n> ${replyTo.excerpt}\n\n`;
}

export function computeRecalledMessages(
  messages: ChatMessage[],
  messageId: string
): { nextMessages: ChatMessage[]; removedIds: string[]; recalledPair: boolean } {
  const idx = messages.findIndex((m) => m.id === messageId);
  if (idx < 0) {
    return { nextMessages: messages, removedIds: [], recalledPair: false };
  }

  const target = messages[idx];
  const next = messages[idx + 1];
  if (target.role === 'user' && next && next.role === 'assistant') {
    const removedIds = [target.id, next.id];
    return {
      nextMessages: messages.filter((_, i) => i !== idx && i !== idx + 1),
      removedIds,
      recalledPair: true,
    };
  }

  return {
    nextMessages: messages.filter((_, i) => i !== idx),
    removedIds: [target.id],
    recalledPair: false,
  };
}

export function computeRegenerateSlice(
  messages: ChatMessage[],
  assistantMessageId: string
): { userMessage: ChatMessage; baseMessages: ChatMessage[] } | null {
  const aIdx = messages.findIndex(
    (m) => m.id === assistantMessageId && m.role === 'assistant'
  );
  if (aIdx < 0) return null;

  for (let i = aIdx - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      return {
        userMessage: messages[i],
        baseMessages: messages.slice(0, i),
      };
    }
  }
  return null;
}

export function computeEditResendSlice(
  messages: ChatMessage[],
  userMessageId: string
): { originalMessage: ChatMessage; baseMessages: ChatMessage[] } | null {
  const uIdx = messages.findIndex(
    (m) => m.id === userMessageId && m.role === 'user'
  );
  if (uIdx < 0) return null;

  return {
    originalMessage: messages[uIdx],
    baseMessages: messages.slice(0, uIdx),
  };
}

export function hasPrecedingUserMessage(
  messages: ChatMessage[],
  index: number
): boolean {
  for (let j = 0; j < index; j += 1) {
    if (messages[j]?.role === 'user') return true;
  }
  return false;
}
