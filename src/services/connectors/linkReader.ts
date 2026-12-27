import { httpRequest } from './http';

export interface ReadWebpageResult {
  ok: boolean;
  url: string;
  title: string;
  description: string;
  content: string;
  truncated?: boolean;
  blocked?: boolean;
  error?: string;
}

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

function decodeEntities(input: string): string {
  return String(input || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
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

function extractBalancedInner(html: string, openTagPattern: RegExp): string {
  const m = openTagPattern.exec(html);
  if (!m) return '';
  const start = m.index + m[0].length;
  const tagName = (m[0].match(/^<([a-z0-9]+)/i)?.[1] || 'div').toLowerCase();
  const tokenRe = new RegExp(`<(\\/?)${tagName}\\b[^>]*>`, 'gi');
  tokenRe.lastIndex = start;
  let depth = 1;
  let tm: RegExpExecArray | null;
  while ((tm = tokenRe.exec(html))) {
    const isClose = tm[1] === '/';
    const isSelfClose = tm[0].endsWith('/>');
    if (isSelfClose) continue;
    depth += isClose ? -1 : 1;
    if (depth === 0) {
      return html.slice(start, tm.index);
    }
  }
  return html.slice(start, Math.min(html.length, start + 120_000));
}

function htmlToMarkdown(fragment: string): string {
  let s = String(fragment || '');
  // Remove non-content elements
  s = s
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|canvas|iframe|form|nav|footer|aside|button)\b[\s\S]*?<\/\1>/gi, '');

  // Convert structural tags to markdown-friendly lines
  s = s
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, (_, inner) => `\n\n# ${stripInline(inner)}\n\n`)
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, (_, inner) => `\n\n## ${stripInline(inner)}\n\n`)
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, (_, inner) => `\n\n### ${stripInline(inner)}\n\n`)
    .replace(/<h[4-6]\b[^>]*>([\s\S]*?)<\/h[4-6]>/gi, (_, inner) => `\n\n#### ${stripInline(inner)}\n\n`)
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => `\n- ${stripInline(inner)}`)
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => `\n> ${stripInline(inner)}\n`)
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => `\n\`\`\`\n${decodeEntities(inner.replace(/<[^>]+>/g, '')).trim()}\n\`\`\`\n`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|tr)>/gi, '\n\n');

  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);

  return s
    .split('\n')
    .map((line) => line.replace(/[ \t\r]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripInline(html: string): string {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function pickMetaContent(html: string, names: string[]): string {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re1 = new RegExp(`<meta[^>]+(?:name|property)=["']${escaped}["'][^>]*content=["']([^"']*)["']`, 'i');
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']${escaped}["']`, 'i');
    const m = html.match(re1) || html.match(re2);
    if (m && m[1]?.trim()) return decodeEntities(m[1].trim());
  }
  return '';
}

export function extractWebpageContent(html: string, url: string, maxChars = 6000): ReadWebpageResult {
  const raw = String(html || '');
  const titleMatch = raw.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitle = pickMetaContent(raw, ['og:title', 'twitter:title']);
  const title = (ogTitle || (titleMatch ? stripInline(titleMatch[1]) : '') || url).slice(0, 120);
  const description = pickMetaContent(raw, ['description', 'og:description', 'twitter:description']).slice(0, 320);

  // Clean noise globally before extracting main container
  const bodyMatch = raw.match(/<body\b[^>]*>([\s\S]*)<\/body>/i);
  const bodyHtml = (bodyMatch ? bodyMatch[1] : raw)
    .replace(/<(script|style|noscript|svg|header|footer|nav|aside)\b[\s\S]*?<\/\1>/gi, '');

  const candidates = [
    extractBalancedInner(bodyHtml, /<div[^>]*id=["']js_content["'][^>]*>/i), // WeChat Official Account
    extractBalancedInner(bodyHtml, /<div[^>]*class=["'][^"']*Post-RichText[^"']*["'][^>]*>/i), // Zhihu
    extractBalancedInner(bodyHtml, /<article[^>]*class=["'][^"']*markdown-body[^"']*["'][^>]*>/i), // GitHub
    extractBalancedInner(bodyHtml, /<article\b[^>]*>/i),
    extractBalancedInner(bodyHtml, /<main\b[^>]*>/i),
    extractBalancedInner(bodyHtml, /<div[^>]*class=["'][^"']*(?:article-content|post-content|entry-content|rich_media_content)[^"']*["'][^>]*>/i),
  ];

  let bestText = '';
  for (const cand of candidates) {
    if (!cand) continue;
    const md = htmlToMarkdown(cand);
    if (md.length > bestText.length && md.length >= 60) {
      bestText = md;
    }
  }
  if (!bestText) {
    bestText = htmlToMarkdown(bodyHtml);
  }

  const antiBotHit =
    /verify you are human|just a moment|enable javascript|环境异常|请完成安全验证|访问过于频繁|请输入验证码/i.test(
      `${title} ${bestText.slice(0, 400)}`
    ) && bestText.length < 400;

  if (antiBotHit || bestText.length < 40) {
    return {
      ok: false,
      url,
      title,
      description,
      content: description || bestText,
      blocked: true,
      error: antiBotHit
        ? '该网页触发了反爬或需要登录验证，建议用「星柚看屏幕」下拉磁贴截屏发给我读取'
        : '正文内容过少（可能是纯 JS 渲染页面），建议用「星柚看屏幕」截屏读取',
    };
  }

  const truncated = bestText.length > maxChars;
  const content = truncated ? `${bestText.slice(0, maxChars)}\n\n…（正文较长，已截断前 ${maxChars} 字）` : bestText;

  return {
    ok: true,
    url,
    title,
    description,
    content,
    truncated,
  };
}

export async function readWebpageDirect(
  rawUrl: string,
  opts: { maxChars?: number; timeoutMs?: number } = {}
): Promise<ReadWebpageResult> {
  const url = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(url)) {
    return {
      ok: false,
      url,
      title: '',
      description: '',
      content: '',
      error: '仅支持读取 http / https 网页链接',
    };
  }
  const res = await httpRequest({
    url,
    method: 'GET',
    headers: {
      'User-Agent': MOBILE_UA,
      Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
    },
    timeoutMs: opts.timeoutMs || 12_000,
  });

  if (!res.ok) {
    return {
      ok: false,
      url,
      title: '',
      description: '',
      content: '',
      error: res.error || `网页请求失败（HTTP ${res.status}）`,
    };
  }

  const text = String(res.text || '').trim();
  if (!text) {
    return { ok: false, url, title: '', description: '', content: '', error: '网页返回内容为空' };
  }

  // Plain text or JSON response
  if (!/<html|<body|<p\b|<div\b/i.test(text.slice(0, 1200))) {
    const maxChars = opts.maxChars || 6000;
    const truncated = text.length > maxChars;
    return {
      ok: true,
      url,
      title: url,
      description: '',
      content: truncated ? `${text.slice(0, maxChars)}\n\n…（已截断）` : text,
      truncated,
    };
  }

  return extractWebpageContent(text, url, opts.maxChars || 6000);
}
