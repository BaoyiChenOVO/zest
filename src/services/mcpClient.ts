import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import type { CloudConnectorItem, McpToolDefinition } from '../types/cca';

export interface McpConnectorSpec {
  connectorId: string;
  serverName: string;
  label: string;
  defaultUrl?: string;
  authType: 'query_key' | 'bearer' | 'x_api_key' | 'http_optional';
  keyField?: string;
  allowAmapKeyReuse?: boolean;
  optionalToggleField?: string;
}

export const MCP_CONNECTOR_SPECS: McpConnectorSpec[] = [
  {
    connectorId: 'amap-ride',
    serverName: 'cca-amap-ride',
    label: '高德打车',
    defaultUrl: 'https://mcp.amap.com/rest/amap_car/dev/mcp',
    authType: 'query_key',
    keyField: 'apiKey',
    allowAmapKeyReuse: true,
  },
  {
    connectorId: 'didi-ride',
    serverName: 'cca-didi-ride',
    label: '滴滴出行',
    defaultUrl: 'https://mcp.didichuxing.com/mcp-servers',
    authType: 'query_key',
    keyField: 'apiKey',
  },
  {
    connectorId: 'luckin-mcp',
    serverName: 'cca-luckin',
    label: '瑞幸咖啡',
    defaultUrl: 'https://gwmcp.lkcoffee.com/order/user/mcp',
    authType: 'bearer',
    keyField: 'token',
  },
  {
    connectorId: 'mcd-mcp',
    serverName: 'cca-mcd',
    label: '麦当劳中国',
    defaultUrl: 'https://mcp.mcd.cn',
    authType: 'bearer',
    keyField: 'token',
  },
  {
    connectorId: 'variflight-mcp',
    serverName: 'cca-variflight',
    label: '飞常准航班',
    defaultUrl: 'https://ai.variflight.com/servers/aviation/mcp',
    authType: 'x_api_key',
    keyField: 'apiKey',
  },
  {
    connectorId: 'train-12306',
    serverName: 'cca-12306',
    label: '12306 火车票',
    authType: 'http_optional',
  },
  {
    connectorId: 'fliggy-travel',
    serverName: 'cca-fliggy',
    label: '飞猪旅行',
    defaultUrl: 'https://flyai.open.fliggy.com/mcp',
    authType: 'bearer',
    keyField: 'apiKey',
  },
  {
    connectorId: 'express-track',
    serverName: 'cca-kuaidi100',
    label: '快递 100 MCP',
    defaultUrl: 'https://api.kuaidi100.com/mcp/streamable',
    authType: 'query_key',
    keyField: 'key',
    optionalToggleField: 'mcpEnabled',
  },
];

const SENSITIVE_TOOL_RE =
  /create_order|submit|place_order|book|reserve|cancel|pay|call_car|dispatch|hail|buy|checkout|delete|send_order|request_ride|order_taxi|taxi_order|下单|叫车|打车下单|提交订单|预约叫车|取消订单|预订|购票|支付|结算/i;

const READONLY_PREFIX_RE = /^(?:query|search|list|get|estimate|price|status|detail|check)_/i;

export function isSensitiveMcpTool(toolName: string, description = ''): boolean {
  const name = String(toolName || '').trim();
  const isReadOnlyName = READONLY_PREFIX_RE.test(name) && !SENSITIVE_TOOL_RE.test(name);
  if (isReadOnlyName) return false;
  return SENSITIVE_TOOL_RE.test(`${name} ${description}`);
}

export function stripBearerPrefix(val: string): string {
  return String(val || '').trim().replace(/^Bearer\s+/i, '').trim();
}

export interface ResolvedMcpEntry {
  connectorId: string;
  serverName: string;
  label: string;
  url: string;
  headers: Record<string, string>;
}

export function resolveMcpEntry(
  connector: CloudConnectorItem | undefined,
  allConnectors: CloudConnectorItem[] = []
): ResolvedMcpEntry | null {
  if (!connector || connector.access === 'off') return null;
  const spec = MCP_CONNECTOR_SPECS.find((s) => s.connectorId === connector.id);
  if (!spec) return null;
  const cfg = connector.config || {};
  if (spec.optionalToggleField && cfg[spec.optionalToggleField] === 'false') return null;

  const customUrl = String(cfg.customUrl || '').trim();
  const safeCustom = /^https?:\/\//i.test(customUrl) ? customUrl : '';

  if (spec.authType === 'http_optional') {
    if (!safeCustom) return null;
    return { connectorId: spec.connectorId, serverName: spec.serverName, label: spec.label, url: safeCustom, headers: {} };
  }

  let cred = spec.keyField ? String(cfg[spec.keyField] || '').trim() : '';
  if (cred && spec.authType === 'bearer') cred = stripBearerPrefix(cred);
  if (!cred && spec.allowAmapKeyReuse && cfg.reuseAmapKey !== 'false') {
    const amap = allConnectors.find((c) => c.id === 'amap');
    cred = String(amap?.config?.apiKey || '').trim();
  }
  if (!cred) return null;

  const baseUrl = safeCustom || spec.defaultUrl || '';
  if (!baseUrl) return null;

  if (spec.authType === 'query_key') {
    const u = new URL(baseUrl);
    u.searchParams.set('key', cred);
    return { connectorId: spec.connectorId, serverName: spec.serverName, label: spec.label, url: u.toString(), headers: {} };
  }
  if (spec.authType === 'x_api_key') {
    return { connectorId: spec.connectorId, serverName: spec.serverName, label: spec.label, url: baseUrl, headers: { 'X-API-Key': cred } };
  }
  return { connectorId: spec.connectorId, serverName: spec.serverName, label: spec.label, url: baseUrl, headers: { Authorization: `Bearer ${cred}` } };
}

export function extractJsonRpcPayload(text: string, contentType = ''): Record<string, unknown> | null {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  const tryParse = (raw: string) => {
    try {
      const p = JSON.parse(raw);
      return p && typeof p === 'object' ? (p as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  if (contentType.includes('text/event-stream') || /^event:|^data:/m.test(trimmed)) {
    let lastObj: Record<string, unknown> | null = null;
    for (const line of trimmed.split(/\r?\n/)) {
      const l = line.trim();
      if (!l.startsWith('data:')) continue;
      const data = l.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      const parsed = tryParse(data);
      if (parsed) {
        lastObj = parsed;
        if (parsed.result !== undefined || parsed.error !== undefined) return parsed;
      }
    }
    return lastObj;
  }
  return tryParse(trimmed);
}

async function rawHttpPost(url: string, headers: Record<string, string>, body: string, timeoutMs = 15_000) {
  if (isNativeAndroid) {
    return ccaBridge.nativeHttpRequest({ url, method: 'POST', headers, body, timeoutMs });
  }
  try {
    const resp = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs) });
    const respHeaders: Record<string, string> = {};
    resp.headers.forEach((v, k) => { respHeaders[k.toLowerCase()] = v; });
    return { ok: resp.ok, status: resp.status, headers: respHeaders, text: await resp.text() };
  } catch (err) {
    return { ok: false, status: 0, text: '', error: err instanceof Error ? err.message : '网络错误' };
  }
}

async function mcpHandshakeAndList(entry: ResolvedMcpEntry): Promise<{
  ok: boolean;
  sessionId?: string;
  serverName?: string;
  tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>;
  message: string;
}> {
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...entry.headers,
  };
  const initResp = await rawHttpPost(
    entry.url,
    baseHeaders,
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'xiaocuicheng', version: '1.0.0' },
      },
    }),
    12_000
  );
  if (initResp.status === 401 || initResp.status === 403) {
    return { ok: false, tools: [], message: '授权 Key / Token 无效或已过期，请检查后重试' };
  }
  if (!initResp.ok) {
    return { ok: false, tools: [], message: initResp.error || `MCP 返回 HTTP ${initResp.status}` };
  }
  const initJson = extractJsonRpcPayload(initResp.text, initResp.headers?.['content-type'] || '');
  if (!initJson || initJson.result === undefined) {
    return { ok: false, tools: [], message: `授权或协议校验失败：${initResp.text.slice(0, 80)}` };
  }
  const sessionId = initResp.headers?.['mcp-session-id'] || '';
  const serverInfo = (initJson.result as { serverInfo?: { name?: string } })?.serverInfo;
  const followHeaders = sessionId ? { ...baseHeaders, 'Mcp-Session-Id': sessionId } : baseHeaders;

  // Fire-and-forget initialized notification
  rawHttpPost(
    entry.url,
    followHeaders,
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }),
    4000
  ).catch(() => {});

  const listResp = await rawHttpPost(
    entry.url,
    followHeaders,
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    10_000
  );
  const listJson = extractJsonRpcPayload(listResp.text, listResp.headers?.['content-type'] || '');
  const rawTools = (listJson?.result as { tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }> })?.tools || [];
  return {
    ok: true,
    sessionId,
    serverName: serverInfo?.name || entry.label,
    tools: rawTools,
    message: rawTools.length > 0
      ? `连接成功，已发现 ${rawTools.length} 个工具（${rawTools.slice(0, 4).map((t) => t.name).join('、')}）`
      : `MCP 握手成功（${serverInfo?.name || entry.label}）`,
  };
}

export async function testDirectMcpConnector(
  connectorId: string,
  config: Record<string, string>,
  allConnectors: CloudConnectorItem[] = []
): Promise<{ ok: boolean; toolCount?: number; tools?: string[]; message: string }> {
  if (connectorId === 'train-12306' && !String(config.customUrl || '').trim()) {
    return {
      ok: true,
      toolCount: 0,
      tools: [],
      message: '纯手机模式无本机 npx；填写远程 12306 HTTP MCP 地址可直连，否则自动兜底拉起 12306 App',
    };
  }
  const fake: CloudConnectorItem = {
    id: connectorId,
    name: connectorId,
    category: '',
    access: 'auto',
    config,
  };
  const entry = resolveMcpEntry(fake, allConnectors);
  if (!entry) return { ok: false, message: '请先填写有效的授权 Key / Token 或地址' };
  const res = await mcpHandshakeAndList(entry);
  return {
    ok: res.ok,
    toolCount: res.tools.length,
    tools: res.tools.map((t) => t.name).slice(0, 12),
    message: res.message,
  };
}

const toolCache = new Map<string, { at: number; tools: McpToolDefinition[] }>();

export function sanitizeToolName(serverName: string, toolName: string): string {
  const safeSrv = serverName.replace(/^cca-/, '').replace(/[^a-zA-Z0-9_]/g, '_');
  const safeTool = toolName.replace(/[^a-zA-Z0-9_]/g, '_');
  return `mcp_${safeSrv}_${safeTool}`.slice(0, 64);
}

export async function discoverEnabledMcpTools(connectors: CloudConnectorItem[]): Promise<McpToolDefinition[]> {
  const entries = MCP_CONNECTOR_SPECS
    .map((s) => resolveMcpEntry(connectors.find((c) => c.id === s.connectorId), connectors))
    .filter((e): e is ResolvedMcpEntry => Boolean(e));

  const out: McpToolDefinition[] = [];
  await Promise.all(
    entries.map(async (entry) => {
      const cacheKey = `${entry.url}:${JSON.stringify(entry.headers)}`;
      const cached = toolCache.get(cacheKey);
      if (cached && Date.now() - cached.at < 5 * 60_000) {
        out.push(...cached.tools);
        return;
      }
      try {
        const res = await mcpHandshakeAndList(entry);
        if (!res.ok) return;
        const defs: McpToolDefinition[] = res.tools.slice(0, 20).map((t) => ({
          serverId: entry.serverName,
          serverName: entry.label,
          connectorId: entry.connectorId,
          toolName: t.name,
          openAiName: sanitizeToolName(entry.serverName, t.name),
          description: `[${entry.label}] ${t.description || t.name}`.slice(0, 260),
          parameters: t.inputSchema && typeof t.inputSchema === 'object'
            ? t.inputSchema
            : { type: 'object', properties: {} },
          sensitive: isSensitiveMcpTool(t.name, t.description || ''),
          entryUrl: entry.url,
          entryHeaders: entry.headers,
        }));
        toolCache.set(cacheKey, { at: Date.now(), tools: defs });
        out.push(...defs);
      } catch {
        // Best-effort discovery per MCP server
      }
    })
  );
  return out;
}

export async function callMcpTool(
  def: McpToolDefinition,
  args: Record<string, unknown>
): Promise<{ ok: boolean; text: string }> {
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...(def.entryHeaders || {}),
  };
  const initResp = await rawHttpPost(
    def.entryUrl,
    baseHeaders,
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'xiaocuicheng', version: '1.0.0' },
      },
    }),
    10_000
  );
  const sessionId = initResp.headers?.['mcp-session-id'] || '';
  const callHeaders = sessionId ? { ...baseHeaders, 'Mcp-Session-Id': sessionId } : baseHeaders;
  const resp = await rawHttpPost(
    def.entryUrl,
    callHeaders,
    JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: def.toolName, arguments: args || {} },
    }),
    20_000
  );
  if (!resp.ok) {
    return { ok: false, text: resp.error || `MCP 工具调用失败 HTTP ${resp.status}` };
  }
  const json = extractJsonRpcPayload(resp.text, resp.headers?.['content-type'] || '');
  if (json?.error) {
    const errMsg = (json.error as { message?: string })?.message || '工具调用返回错误';
    return { ok: false, text: errMsg };
  }
  const result = json?.result as { content?: Array<{ type?: string; text?: string }>; structuredContent?: unknown } | undefined;
  if (Array.isArray(result?.content)) {
    const joined = result.content.map((c) => c.text || JSON.stringify(c)).join('\n').trim();
    return { ok: true, text: joined.slice(0, 6000) || JSON.stringify(result) };
  }
  return { ok: true, text: JSON.stringify(result ?? json ?? resp.text).slice(0, 6000) };
}
