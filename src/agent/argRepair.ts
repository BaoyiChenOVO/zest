/**
 * Tolerant JSON argument repair & structured error reporting for Agent Harness tool calls.
 * Never silently swallows parse failures into `{}`.
 */

export type ParsedToolArgsResult =
  | { ok: true; args: Record<string, unknown>; repaired: boolean }
  | { ok: false; error: string; preview: string };

export function repairJsonString(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function unescapeJsonFragment(s: string): string {
  return s
    .replace(/\\"/g, '"')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\\/g, '\\');
}

function recoverPluginSaveArgs(raw: string): Record<string, unknown> | null {
  const pickStr = (key: string): string | undefined => {
    const m = raw.match(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`));
    return m ? unescapeJsonFragment(m[1]) : undefined;
  };
  const id = pickStr('id');
  const name = pickStr('name');
  const htmlMatch = raw.match(/"html"\s*:\s*"([\s\S]*?)"\s*(?:,\s*"[a-zA-Z_]+"\s*:|\}\s*$)/);
  const html = htmlMatch ? unescapeJsonFragment(htmlMatch[1]) : '';
  if (!id && !name) return null;
  if (!html.trim()) return null;

  const permMatch = raw.match(/"permissions"\s*:\s*\[([^\]]*)\]/);
  const permissions = permMatch
    ? permMatch[1]
        .split(',')
        .map((x) => x.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean)
    : undefined;
  const placementRaw = pickStr('placement');

  return {
    ...(id ? { id } : {}),
    ...(name ? { name } : {}),
    ...(pickStr('description') ? { description: pickStr('description') } : {}),
    ...(pickStr('icon') ? { icon: pickStr('icon') } : {}),
    placement: placementRaw === 'card' ? 'card' : 'page',
    ...(permissions && permissions.length > 0 ? { permissions } : {}),
    html,
  };
}

export function parseToolCallArgs(toolName: string, rawArgs: string): ParsedToolArgsResult {
  const trimmed = String(rawArgs || '').trim();
  if (!trimmed) {
    return { ok: true, args: {}, repaired: false };
  }

  let firstErr = '';
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, args: parsed as Record<string, unknown>, repaired: false };
    }
    firstErr = '参数必须是 JSON 对象（{...}）';
  } catch (err) {
    firstErr = err instanceof Error ? err.message : 'JSON 解析失败';
  }

  try {
    const repairedText = repairJsonString(trimmed);
    const parsed = JSON.parse(repairedText);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, args: parsed as Record<string, unknown>, repaired: true };
    }
  } catch {
    // Continue to tool-specific recovery
  }

  if (toolName === 'zest_plugin_save') {
    const recovered = recoverPluginSaveArgs(trimmed);
    if (recovered) {
      return { ok: true, args: recovered, repaired: true };
    }
  }

  return {
    ok: false,
    error: firstErr,
    preview: trimmed.slice(0, 220),
  };
}
