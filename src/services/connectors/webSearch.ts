import { httpRequest } from './http';

export type WebSearchProvider = 'auto' | 'bocha' | 'tavily' | 'serper' | 'free';
export type WebSearchFreshness = 'day' | 'week' | 'month' | 'any';

export interface WebSearchConfig {
  provider?: WebSearchProvider;
  bochaKey?: string;
  tavilyKey?: string;
  serperKey?: string;
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  publishedAt?: string;
  source?: string;
}

export interface WebSearchResponse {
  ok: boolean;
  provider: string;
  query: string;
  results: WebSearchResultItem[];
  formattedText: string;
  error?: string;
}

function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return '';
      }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return '';
      }
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

export function formatSearchResults(query: string, provider: string, results: WebSearchResultItem[]): string {
  if (results.length === 0) return `未找到与「${query}」相关的网页结果。`;
  const lines = [`搜索「${query}」（来源：${provider}，共 ${results.length} 条）：`];
  results.forEach((r, idx) => {
    lines.push(
      `${idx + 1}. ${r.title}${r.publishedAt ? `（${r.publishedAt}）` : ''}\n   链接：${r.url}${r.snippet ? `\n   摘要：${r.snippet.slice(0, 260)}` : ''}`
    );
  });
  return lines.join('\n');
}

export function parseBochaResponse(rawJson: string, query: string, count: number): WebSearchResponse {
  try {
    const j = JSON.parse(rawJson) as {
      data?: {
        webPages?: {
          value?: Array<{
            name?: string;
            url?: string;
            snippet?: string;
            summary?: string;
            datePublished?: string;
            siteName?: string;
          }>;
        };
      };
      message?: string;
    };
    const items = j?.data?.webPages?.value || [];
    const results: WebSearchResultItem[] = items
      .slice(0, count)
      .filter((it) => it && it.url && it.name)
      .map((it) => ({
        title: String(it.name || '').trim(),
        url: String(it.url || '').trim(),
        snippet: String(it.summary || it.snippet || '').trim(),
        publishedAt: it.datePublished ? String(it.datePublished).slice(0, 10) : undefined,
        source: it.siteName,
      }));
    if (results.length === 0) {
      return { ok: false, provider: 'bocha', query, results: [], formattedText: '', error: j?.message || '博查未返回结果' };
    }
    return { ok: true, provider: 'bocha', query, results, formattedText: formatSearchResults(query, '博查搜索', results) };
  } catch {
    return { ok: false, provider: 'bocha', query, results: [], formattedText: '', error: '博查响应解析失败' };
  }
}

export function parseTavilyResponse(rawJson: string, query: string, count: number): WebSearchResponse {
  try {
    const j = JSON.parse(rawJson) as {
      results?: Array<{ title?: string; url?: string; content?: string; published_date?: string }>;
      detail?: string;
    };
    const results: WebSearchResultItem[] = (j.results || [])
      .slice(0, count)
      .filter((it) => it && it.url && it.title)
      .map((it) => ({
        title: String(it.title || '').trim(),
        url: String(it.url || '').trim(),
        snippet: String(it.content || '').trim(),
        publishedAt: it.published_date ? String(it.published_date).slice(0, 10) : undefined,
      }));
    if (results.length === 0) {
      return { ok: false, provider: 'tavily', query, results: [], formattedText: '', error: j.detail || 'Tavily 未返回结果' };
    }
    return { ok: true, provider: 'tavily', query, results, formattedText: formatSearchResults(query, 'Tavily', results) };
  } catch {
    return { ok: false, provider: 'tavily', query, results: [], formattedText: '', error: 'Tavily 响应解析失败' };
  }
}

export function parseSerperResponse(rawJson: string, query: string, count: number): WebSearchResponse {
  try {
    const j = JSON.parse(rawJson) as {
      organic?: Array<{ title?: string; link?: string; snippet?: string; date?: string }>;
      message?: string;
    };
    const results: WebSearchResultItem[] = (j.organic || [])
      .slice(0, count)
      .filter((it) => it && it.link && it.title)
      .map((it) => ({
        title: String(it.title || '').trim(),
        url: String(it.link || '').trim(),
        snippet: String(it.snippet || '').trim(),
        publishedAt: it.date,
      }));
    if (results.length === 0) {
      return { ok: false, provider: 'serper', query, results: [], formattedText: '', error: j.message || 'Serper 未返回结果' };
    }
    return { ok: true, provider: 'serper', query, results, formattedText: formatSearchResults(query, 'Serper', results) };
  } catch {
    return { ok: false, provider: 'serper', query, results: [], formattedText: '', error: 'Serper 响应解析失败' };
  }
}

export function parseBingHtmlResults(html: string, count: number): WebSearchResultItem[] {
  const results: WebSearchResultItem[] = [];
  const blockRe = /<li[^>]*class="[^"]*b_algo[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(html)) && results.length < count) {
    const block = m[1];
    const linkMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;
    const url = decodeHtmlEntities(linkMatch[1]);
    if (!/^https?:\/\//i.test(url)) continue;
    const title = stripTags(linkMatch[2]);
    const snippetMatch =
      block.match(/<div[^>]*class="[^"]*b_caption[^"]*"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i) ||
      block.match(/<p[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/i) ||
      block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = snippetMatch ? stripTags(snippetMatch[1]) : '';
    if (title) {
      results.push({ title, url, snippet });
    }
  }
  return results;
}

export function parseDuckDuckGoHtmlResults(html: string, count: number): WebSearchResultItem[] {
  const results: WebSearchResultItem[] = [];
  const blockRe = /<div[^>]*class="[^"]*result__body[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(html)) && results.length < count) {
    const block = m[1];
    const aMatch = block.match(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!aMatch) continue;
    let url = decodeHtmlEntities(aMatch[1]);
    const uddg = url.match(/[?&]uddg=([^&]+)/);
    if (uddg) {
      try { url = decodeURIComponent(uddg[1]); } catch {}
    }
    if (url.startsWith('//')) url = `https:${url}`;
    if (!/^https?:\/\//i.test(url)) continue;
    const title = stripTags(aMatch[2]);
    const snipMatch = block.match(/<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i)
      || block.match(/<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const snippet = snipMatch ? stripTags(snipMatch[1]) : '';
    if (title) {
      results.push({ title, url, snippet });
    }
  }
  return results;
}

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

async function searchBocha(query: string, apiKey: string, count: number, freshness: WebSearchFreshness): Promise<WebSearchResponse> {
  const freshMap: Record<WebSearchFreshness, string> = {
    day: 'oneDay',
    week: 'oneWeek',
    month: 'oneMonth',
    any: 'noLimit',
  };
  const res = await httpRequest({
    url: 'https://api.bochaai.com/v1/web-search',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    body: JSON.stringify({
      query,
      freshness: freshMap[freshness] || 'noLimit',
      summary: true,
      count,
    }),
    timeoutMs: 12_000,
  });
  if (!res.ok) {
    return { ok: false, provider: 'bocha', query, results: [], formattedText: '', error: res.error || `博查 HTTP ${res.status}` };
  }
  return parseBochaResponse(res.text, query, count);
}

async function searchTavily(query: string, apiKey: string, count: number, freshness: WebSearchFreshness): Promise<WebSearchResponse> {
  const daysMap: Record<WebSearchFreshness, number | undefined> = {
    day: 1,
    week: 7,
    month: 30,
    any: undefined,
  };
  const payload: Record<string, unknown> = {
    api_key: apiKey.trim(),
    query,
    max_results: count,
    search_depth: 'basic',
    include_answer: false,
  };
  if (daysMap[freshness]) payload.days = daysMap[freshness];
  const res = await httpRequest({
    url: 'https://api.tavily.com/search',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    timeoutMs: 12_000,
  });
  if (!res.ok) {
    return { ok: false, provider: 'tavily', query, results: [], formattedText: '', error: res.error || `Tavily HTTP ${res.status}` };
  }
  return parseTavilyResponse(res.text, query, count);
}

async function searchSerper(query: string, apiKey: string, count: number, freshness: WebSearchFreshness): Promise<WebSearchResponse> {
  const tbsMap: Record<WebSearchFreshness, string | undefined> = {
    day: 'qdr:d',
    week: 'qdr:w',
    month: 'qdr:m',
    any: undefined,
  };
  const payload: Record<string, unknown> = {
    q: query,
    hl: 'zh-cn',
    gl: 'cn',
    num: count,
  };
  if (tbsMap[freshness]) payload.tbs = tbsMap[freshness];
  const res = await httpRequest({
    url: 'https://google.serper.dev/search',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-KEY': apiKey.trim(),
    },
    body: JSON.stringify(payload),
    timeoutMs: 12_000,
  });
  if (!res.ok) {
    return { ok: false, provider: 'serper', query, results: [], formattedText: '', error: res.error || `Serper HTTP ${res.status}` };
  }
  return parseSerperResponse(res.text, query, count);
}

async function searchFreeFallback(query: string, count: number): Promise<WebSearchResponse> {
  // 1. Try Bing CN first (fast & accessible on mainland mobile networks)
  const bingRes = await httpRequest({
    url: `https://cn.bing.com/search?q=${encodeURIComponent(query)}&ensearch=0`,
    method: 'GET',
    headers: {
      'User-Agent': MOBILE_UA,
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
      Accept: 'text/html,application/xhtml+xml',
    },
    timeoutMs: 10_000,
  });
  if (bingRes.ok && bingRes.text) {
    const items = parseBingHtmlResults(bingRes.text, count);
    if (items.length > 0) {
      return {
        ok: true,
        provider: 'bing-free',
        query,
        results: items,
        formattedText: formatSearchResults(query, 'Bing 免 Key 搜索', items),
      };
    }
  }

  // 2. Fallback to DuckDuckGo HTML
  const ddgRes = await httpRequest({
    url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=cn-zh`,
    method: 'GET',
    headers: {
      'User-Agent': MOBILE_UA,
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
      Accept: 'text/html,application/xhtml+xml',
    },
    timeoutMs: 10_000,
  });
  if (ddgRes.ok && ddgRes.text) {
    const items = parseDuckDuckGoHtmlResults(ddgRes.text, count);
    if (items.length > 0) {
      return {
        ok: true,
        provider: 'ddg-free',
        query,
        results: items,
        formattedText: formatSearchResults(query, 'DuckDuckGo 免 Key 搜索', items),
      };
    }
  }

  return {
    ok: false,
    provider: 'free',
    query,
    results: [],
    formattedText: '',
    error: bingRes.error || ddgRes.error || '免 Key 搜索暂时被限流或网络不可达，建议在「连接器 → 联网搜索」填写博查或 Tavily Key',
  };
}

export async function webSearchDirect(params: {
  query: string;
  count?: number;
  freshness?: WebSearchFreshness;
  config?: WebSearchConfig;
}): Promise<WebSearchResponse> {
  const query = String(params.query || '').trim();
  if (!query) {
    return { ok: false, provider: 'none', query: '', results: [], formattedText: '', error: '搜索关键词不能为空' };
  }
  const count = Math.max(1, Math.min(10, Number(params.count) || 6));
  const freshness: WebSearchFreshness = params.freshness || 'any';
  const cfg = params.config || {};
  const preferred: WebSearchProvider = cfg.provider || 'auto';
  const bochaKey = (cfg.bochaKey || '').trim();
  const tavilyKey = (cfg.tavilyKey || '').trim();
  const serperKey = (cfg.serperKey || '').trim();

  if (preferred === 'bocha' && bochaKey) return searchBocha(query, bochaKey, count, freshness);
  if (preferred === 'tavily' && tavilyKey) return searchTavily(query, tavilyKey, count, freshness);
  if (preferred === 'serper' && serperKey) return searchSerper(query, serperKey, count, freshness);
  if (preferred === 'free') return searchFreeFallback(query, count);

  // Auto priority: Bocha -> Tavily -> Serper -> Free fallback
  if (bochaKey) {
    const r = await searchBocha(query, bochaKey, count, freshness);
    if (r.ok) return r;
  }
  if (tavilyKey) {
    const r = await searchTavily(query, tavilyKey, count, freshness);
    if (r.ok) return r;
  }
  if (serperKey) {
    const r = await searchSerper(query, serperKey, count, freshness);
    if (r.ok) return r;
  }
  return searchFreeFallback(query, count);
}

export async function testWebSearchDirect(config: WebSearchConfig): Promise<{ ok: boolean; message: string }> {
  const res = await webSearchDirect({ query: '今日北京天气', count: 3, config });
  if (res.ok) {
    return { ok: true, message: `联网搜索正常（${res.provider}，返回 ${res.results.length} 条）` };
  }
  return { ok: false, message: res.error || '搜索测试失败' };
}
