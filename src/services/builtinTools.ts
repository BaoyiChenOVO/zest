import type { CCAPermission, CloudConnectorItem, McpToolDefinition } from '../types/cca';
import { readWebpageDirect } from './connectors/linkReader';
import { webSearchDirect, type WebSearchConfig, type WebSearchFreshness, type WebSearchProvider } from './connectors/webSearch';
import {
  deleteRemotePlugin,
  listLocalPluginsSync,
  sanitizePluginPermissions,
  upsertLocalPluginSync,
} from './hub';

export const BUILTIN_TOOL_SERVER_ID = '__zest_builtin__';
export const BUILTIN_WEB_SEARCH_TOOL = 'zest_web_search';
export const BUILTIN_READ_WEBPAGE_TOOL = 'zest_read_webpage';
export const BUILTIN_LEDGER_QUERY_TOOL = 'zest_ledger_query';
export const BUILTIN_PLUGIN_LIST_TOOL = 'zest_plugin_list';
export const BUILTIN_PLUGIN_SAVE_TOOL = 'zest_plugin_save';
export const BUILTIN_PLUGIN_DELETE_TOOL = 'zest_plugin_delete';

const LOW_RISK_PLUGIN_PERMS = new Set<CCAPermission>(['assistant', 'notify', 'reminders']);

export interface BuiltinToolExecContext {
  connectors: CloudConnectorItem[];
  onPluginsChanged?: () => void;
  queryLedger?: (params: {
    month?: string;
    startDate?: string;
    endDate?: string;
    category?: string;
    keyword?: string;
    direction?: 'expense' | 'income';
  }) => Promise<string>;
}

export function getWebSearchConfigFromConnectors(connectors: CloudConnectorItem[]): { enabled: boolean; config: WebSearchConfig } {
  const conn = connectors.find((c) => c.id === 'web-search');
  if (conn && conn.access === 'off') {
    return { enabled: false, config: {} };
  }
  const cfg = conn?.config || {};
  const providerRaw = String(cfg.provider || 'auto').trim().toLowerCase();
  const provider: WebSearchProvider =
    providerRaw === 'bocha' || providerRaw === 'tavily' || providerRaw === 'serper' || providerRaw === 'free'
      ? providerRaw
      : 'auto';
  return {
    enabled: true,
    config: {
      provider,
      bochaKey: (cfg.bochaKey || '').trim(),
      tavilyKey: (cfg.tavilyKey || '').trim(),
      serperKey: (cfg.serperKey || '').trim(),
    },
  };
}

export function getEnabledBuiltinTools(connectors: CloudConnectorItem[]): McpToolDefinition[] {
  const tools: McpToolDefinition[] = [];
  const search = getWebSearchConfigFromConnectors(connectors);

  if (search.enabled) {
    tools.push({
      serverId: BUILTIN_TOOL_SERVER_ID,
      serverName: '联网搜索',
      connectorId: 'web-search',
      toolName: BUILTIN_WEB_SEARCH_TOOL,
      openAiName: BUILTIN_WEB_SEARCH_TOOL,
      description:
        '实时联网搜索最新资讯、新闻、攻略、商品价格、百科、政策等。当问题涉及时效性信息、不确定事实或用户要求上网查时必须调用。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '简洁准确的搜索关键词' },
          count: { type: 'number', description: '返回条数（1-8，默认 6）' },
          freshness: {
            type: 'string',
            enum: ['day', 'week', 'month', 'any'],
            description: '时效性过滤：近1天/近1周/近1月/不限',
          },
        },
        required: ['query'],
      },
      sensitive: false,
      entryUrl: 'local://web-search',
    });
  }

  tools.push({
    serverId: BUILTIN_TOOL_SERVER_ID,
    serverName: '网页阅读器',
    connectorId: 'link-reader',
    toolName: BUILTIN_READ_WEBPAGE_TOOL,
    openAiName: BUILTIN_READ_WEBPAGE_TOOL,
    description:
      '抓取并提取指定 http/https 网页链接的标题与正文 Markdown（自动识别 UTF-8/GBK 编码、清洗广告）。适合阅读用户发来的链接或深读搜索结果。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '要读取的完整 http/https URL' },
        maxChars: { type: 'number', description: '最多返回字数（默认 5000）' },
      },
      required: ['url'],
    },
    sensitive: false,
    entryUrl: 'local://link-reader',
  });

  tools.push({
    serverId: BUILTIN_TOOL_SERVER_ID,
    serverName: '本地账本',
    connectorId: 'local-ledger',
    toolName: BUILTIN_LEDGER_QUERY_TOOL,
    openAiName: BUILTIN_LEDGER_QUERY_TOOL,
    description:
      '查询用户保存在手机本地的记账记录与月度/分类消费统计（完全本地隐私）。当用户问「这个月花了多少」「外卖消费」「本周账单复盘」等时调用。',
    parameters: {
      type: 'object',
      properties: {
        month: { type: 'string', description: '月份筛选，格式 YYYY-MM（如 2026-12），不填默认本月' },
        startDate: { type: 'string', description: '起始日期 YYYY-MM-DD（可选）' },
        endDate: { type: 'string', description: '结束日期 YYYY-MM-DD（可选）' },
        category: {
          type: 'string',
          description: '消费分类：餐饮/交通出行/购物/日用百货/娱乐休闲/住房水电/医疗健康/学习办公/人情转账/其他',
        },
        keyword: { type: 'string', description: '商户或备注关键词（可选）' },
        direction: { type: 'string', enum: ['expense', 'income'], description: '支出或收入（可选）' },
      },
    },
    sensitive: false,
    entryUrl: 'local://ledger',
  });

  tools.push({
    serverId: BUILTIN_TOOL_SERVER_ID,
    serverName: '本地插件管理',
    connectorId: 'local-plugins',
    toolName: BUILTIN_PLUGIN_LIST_TOOL,
    openAiName: BUILTIN_PLUGIN_LIST_TOOL,
    description:
      '查看用户手机本地已安装的所有微插件（含 id、名称、版本、简介、权限和展示模式）。在回答「插件怎么了/有没有某个插件/修改已有插件」前必须先调用此工具，严禁臆造状态。',
    parameters: {
      type: 'object',
      properties: {},
    },
    sensitive: false,
    entryUrl: 'local://plugins',
  });

  tools.push({
    serverId: BUILTIN_TOOL_SERVER_ID,
    serverName: '本地插件创建',
    connectorId: 'local-plugins',
    toolName: BUILTIN_PLUGIN_SAVE_TOOL,
    openAiName: BUILTIN_PLUGIN_SAVE_TOOL,
    description:
      '创建或更新一个运行在严格 CSP iframe 沙箱中的本地 HTML 微插件。window.cca.storage.get/set 和 window.cca.ui.toast 无需声明任何权限；默认 permissions 请传 ["notify"]，除非用户明确需要读取短信/日历等能力。保存后立即可在「左上角菜单 → 更多」中打开。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '英文短横线 slug（如 express-helper）' },
        name: { type: 'string', description: '插件中文名称' },
        description: { type: 'string', description: '一句话简介' },
        icon: { type: 'string', description: '单个 emoji 图标，如 📦' },
        placement: { type: 'string', enum: ['page', 'card'], description: '展示模式，默认 page' },
        permissions: {
          type: 'array',
          items: { type: 'string' },
          description:
            '可选权限数组（仅允许 assistant/notify/deeplink/calendar.read/calendar.write/inbox.read/alarm/reminders/tasks/plugins.bridge）。storage 与 toast 无需权限，默认传 ["notify"]。',
        },
        html: {
          type: 'string',
          description: '完整可运行的单文件 HTML 片段（可含 <style>、DOM 与 <script>，禁外网请求，继承 --bg/--surface/--text/--accent 变量）',
        },
      },
      required: ['id', 'name', 'html'],
    },
    sensitive: false,
    entryUrl: 'local://plugins',
  });

  tools.push({
    serverId: BUILTIN_TOOL_SERVER_ID,
    serverName: '本地插件删除',
    connectorId: 'local-plugins',
    toolName: BUILTIN_PLUGIN_DELETE_TOOL,
    openAiName: BUILTIN_PLUGIN_DELETE_TOOL,
    description: '按 id 删除手机本地已安装的微插件。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '要删除的插件 id' },
      },
      required: ['id'],
    },
    sensitive: false,
    entryUrl: 'local://plugins',
  });

  return tools;
}

export function isBuiltinTool(def: McpToolDefinition): boolean {
  return def.serverId === BUILTIN_TOOL_SERVER_ID;
}

export async function executeBuiltinTool(
  def: McpToolDefinition,
  args: Record<string, unknown>,
  ctx: BuiltinToolExecContext
): Promise<{ ok: boolean; text: string }> {
  if (def.toolName === BUILTIN_WEB_SEARCH_TOOL) {
    const query = String(args.query || '').trim();
    const count = Number(args.count) || 6;
    const fRaw = String(args.freshness || 'any');
    const freshness: WebSearchFreshness =
      fRaw === 'day' || fRaw === 'week' || fRaw === 'month' ? fRaw : 'any';
    const searchCfg = getWebSearchConfigFromConnectors(ctx.connectors);
    const res = await webSearchDirect({ query, count, freshness, config: searchCfg.config });
    return {
      ok: res.ok,
      text: res.ok ? res.formattedText : `搜索失败：${res.error || '网络异常'}`,
    };
  }

  if (def.toolName === BUILTIN_READ_WEBPAGE_TOOL) {
    const url = String(args.url || '').trim();
    const maxChars = Math.max(800, Math.min(10000, Number(args.maxChars) || 5000));
    const res = await readWebpageDirect(url, { maxChars });
    if (!res.ok) {
      return { ok: false, text: `读取网页失败（${url}）：${res.error || '无法提取正文'}` };
    }
    return {
      ok: true,
      text: `# ${res.title}\n来源：${res.url}\n${res.description ? `摘要：${res.description}\n` : ''}\n${res.content}`,
    };
  }

  if (def.toolName === BUILTIN_LEDGER_QUERY_TOOL) {
    if (!ctx.queryLedger) {
      return { ok: false, text: '本地账本暂未就绪。' };
    }
    try {
      const text = await ctx.queryLedger({
        month: typeof args.month === 'string' ? args.month : undefined,
        startDate: typeof args.startDate === 'string' ? args.startDate : undefined,
        endDate: typeof args.endDate === 'string' ? args.endDate : undefined,
        category: typeof args.category === 'string' ? args.category : undefined,
        keyword: typeof args.keyword === 'string' ? args.keyword : undefined,
        direction: args.direction === 'expense' || args.direction === 'income' ? args.direction : undefined,
      });
      return { ok: true, text };
    } catch (err) {
      return { ok: false, text: `查询账本失败：${err instanceof Error ? err.message : '未知错误'}` };
    }
  }

  if (def.toolName === BUILTIN_PLUGIN_LIST_TOOL) {
    const list = listLocalPluginsSync();
    if (list.length === 0) {
      return { ok: true, text: '当前还没有已安装的本地插件。' };
    }
    const lines = list.map(
      (p) =>
        `- id=${p.id} | 名称=${p.name} | 版本=${p.version} | 模式=${p.placement} | 权限=[${p.permissions.join(',')}] | 简介=${p.description || '无'}`
    );
    return { ok: true, text: `当前本地插件（共 ${list.length} 个）：\n${lines.join('\n')}` };
  }

  if (def.toolName === BUILTIN_PLUGIN_SAVE_TOOL) {
    const rawHtml = typeof args.html === 'string' ? args.html.trim() : '';
    if (!rawHtml) {
      return { ok: false, text: '保存失败：html 内容为空，请传入完整可运行的 HTML 代码。' };
    }
    const rawId = String(args.id || '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
    const id = rawId || `tool-${Date.now()}`;
    const name = String(args.name || id).trim() || id;
    const description = String(args.description || 'Zest 为你生成的本地微工具').trim();
    const icon = String(args.icon || '🍊').trim() || '🍊';
    const placement = args.placement === 'card' ? 'card' : 'page';
    const permissions = sanitizePluginPermissions(args.permissions);
    const list = upsertLocalPluginSync({
      id,
      name,
      description,
      version: '1.0.0',
      placement,
      permissions,
      icon,
      author: 'Zest',
      updatedAt: Date.now(),
      html: rawHtml,
    });
    const saved = list.find((p) => p.id === id);
    ctx.onPluginsChanged?.();
    const lowRisk = permissions.every((p) => LOW_RISK_PLUGIN_PERMS.has(p));
    return {
      ok: true,
      text: lowRisk
        ? `已保存本地插件「${name}」（id=${id}，v${saved?.version || '1.0.0'}，权限=${permissions.join('/')}），已可在「左上角菜单 → 更多」直接打开。`
        : `已保存本地插件「${name}」（id=${id}，v${saved?.version || '1.0.0'}，权限=${permissions.join('/')}），因涉及较高权限，需用户到「审批」页批准后使用。`,
    };
  }

  if (def.toolName === BUILTIN_PLUGIN_DELETE_TOOL) {
    const id = String(args.id || '').trim();
    if (!id) {
      return { ok: false, text: '删除失败：缺少插件 id。' };
    }
    await deleteRemotePlugin({ hubUrl: '', token: '' }, id);
    ctx.onPluginsChanged?.();
    return { ok: true, text: `已删除本地插件（id=${id}）。` };
  }

  return { ok: false, text: `未知内置工具：${def.toolName}` };
}
