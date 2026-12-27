import { httpRequest } from './http';

function splitList(raw?: string, limit = 10): string[] {
  return Array.from(
    new Set(
      String(raw || '')
        .split(/[\n,，、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  ).slice(0, limit);
}

function decodeXmlEntities(str: string): string {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- GitHub ----------
async function ghGet(apiPath: string, token: string): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Zest-Android',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await httpRequest({ url: `https://api.github.com${apiPath}`, headers, timeoutMs: 8000 });
  if (res.status === 401) throw new Error('GitHub Token 无效或已过期');
  if (res.status === 403) throw new Error('GitHub API 访问受限或超出频率限制');
  if (!res.ok) throw new Error(res.error || `GitHub HTTP ${res.status}`);
  return JSON.parse(res.text || '[]');
}

export async function testGitHubDirect(opts: { token?: string; repos?: string }): Promise<{ ok: boolean; message: string }> {
  const tok = String(opts.token || '').trim();
  const repoList = splitList(opts.repos, 6).filter((r) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r));
  if (!tok && repoList.length === 0) return { ok: false, message: '请填写 GitHub Token 或至少一个仓库（owner/repo）' };
  try {
    if (tok) {
      const user = (await ghGet('/user', tok)) as { login?: string };
      return { ok: true, message: `已连接 GitHub @${user.login || ''}${repoList.length ? ` · 监控 ${repoList.length} 个仓库` : ''}` };
    }
    const repo = (await ghGet(`/repos/${repoList[0]}`, '')) as { full_name?: string; stargazers_count?: number };
    return { ok: true, message: `已连通公开仓库 ${repo.full_name}（★ ${repo.stargazers_count ?? 0}）` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '连接 GitHub 失败' };
  }
}

export async function fetchGitHubDigestDirect(opts: { token?: string; repos?: string }): Promise<{
  ok: boolean;
  notifications: number;
  openPrs: number;
  failedRuns: number;
  summaryText: string;
}> {
  const tok = String(opts.token || '').trim();
  const repoList = splitList(opts.repos, 6).filter((r) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r));
  if (!tok && repoList.length === 0) return { ok: false, notifications: 0, openPrs: 0, failedRuns: 0, summaryText: '' };

  const notifs: string[] = [];
  const prs: string[] = [];
  const failed: string[] = [];
  const jobs: Array<Promise<void>> = [];

  if (tok) {
    jobs.push((async () => {
      const list = (await ghGet('/notifications?per_page=8', tok)) as Array<{ repository?: { full_name?: string }; subject?: { title?: string } }>;
      if (Array.isArray(list)) {
        for (const n of list) notifs.push(`[${n.repository?.full_name || ''}] ${n.subject?.title || ''}`);
      }
    })());
  }
  for (const r of repoList) {
    jobs.push((async () => {
      const list = (await ghGet(`/repos/${r}/pulls?state=open&per_page=3`, tok)) as Array<{ number?: number; title?: string }>;
      if (Array.isArray(list)) {
        for (const p of list) prs.push(`${r} #${p.number} ${p.title || ''}`);
      }
    })());
    jobs.push((async () => {
      const data = (await ghGet(`/repos/${r}/actions/runs?status=failure&per_page=2`, tok)) as { workflow_runs?: Array<{ name?: string; head_branch?: string }> };
      for (const run of data?.workflow_runs || []) {
        failed.push(`${r} · ${run.name || 'CI'} (${run.head_branch || ''})`);
      }
    })());
  }
  await Promise.allSettled(jobs);

  const lines: string[] = [];
  if (failed.length > 0) lines.push(`CI 失败（${failed.length}）：\n${failed.slice(0, 4).map((x) => `- ${x}`).join('\n')}`);
  if (prs.length > 0) lines.push(`待处理 PR（${prs.length}）：\n${prs.slice(0, 4).map((x) => `- ${x}`).join('\n')}`);
  if (notifs.length > 0) lines.push(`未读通知（${notifs.length}）：\n${notifs.slice(0, 4).map((x) => `- ${x}`).join('\n')}`);

  return {
    ok: true,
    notifications: notifs.length,
    openPrs: prs.length,
    failedRuns: failed.length,
    summaryText: lines.join('\n') || 'GitHub 暂无新的 PR、失败 CI 或未读通知',
  };
}

// ---------- RSS / RSSHub ----------
function parseFeedXml(xml: string, fallbackTitle = ''): { feedTitle: string; items: Array<{ feedTitle: string; title: string; link: string; timestamp: number }> } {
  const src = String(xml || '');
  const isAtom = /<feed[\s>]/i.test(src) && !/<rss[\s>]/i.test(src);
  const feedTitle = decodeXmlEntities(src.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || fallbackTitle).slice(0, 40) || '订阅源';
  const items: Array<{ feedTitle: string; title: string; link: string; timestamp: number }> = [];

  if (isAtom) {
    const entryRe = /<entry[\s>]([\s\S]*?)<\/entry>/gi;
    let m: RegExpExecArray | null;
    while ((m = entryRe.exec(src)) !== null && items.length < 10) {
      const b = m[1];
      const title = decodeXmlEntities(b.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
      const link = decodeXmlEntities(b.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i)?.[1] || '');
      const dateStr = b.match(/<(?:updated|published)[^>]*>([\s\S]*?)<\/(?:updated|published)>/i)?.[1] || '';
      if (title) items.push({ feedTitle, title: title.slice(0, 90), link, timestamp: Date.parse(decodeXmlEntities(dateStr)) || 0 });
    }
  } else {
    const itemRe = /<item[\s>]([\s\S]*?)<\/item>/gi;
    let m: RegExpExecArray | null;
    while ((m = itemRe.exec(src)) !== null && items.length < 10) {
      const b = m[1];
      const title = decodeXmlEntities(b.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
      const link = decodeXmlEntities(b.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '');
      const dateStr = b.match(/<(?:pubDate|dc:date)[^>]*>([\s\S]*?)<\/(?:pubDate|dc:date)>/i)?.[1] || '';
      if (title) items.push({ feedTitle, title: title.slice(0, 90), link, timestamp: Date.parse(decodeXmlEntities(dateStr)) || 0 });
    }
  }
  return { feedTitle, items };
}

export async function testRssDirect(opts: { urls?: string }): Promise<{ ok: boolean; message: string }> {
  const list = splitList(opts.urls, 10).filter((u) => /^https?:\/\//i.test(u));
  if (list.length === 0) return { ok: false, message: '请至少填写一个 http/https RSS 或 RSSHub 地址' };
  const res = await httpRequest({ url: list[0], timeoutMs: 8000 });
  if (!res.ok) return { ok: false, message: res.error || `订阅源 HTTP ${res.status}` };
  const parsed = parseFeedXml(res.text, list[0]);
  if (parsed.items.length === 0) return { ok: false, message: '已请求成功，但未解析到 RSS/Atom 条目' };
  return { ok: true, message: `解析成功：「${parsed.feedTitle}」（${parsed.items.length} 条，最新：${parsed.items[0].title.slice(0, 22)}）` };
}

export async function fetchRssDigestDirect(opts: { urls?: string; maxPerFeed?: number }): Promise<{
  ok: boolean;
  items: Array<{ feedTitle: string; title: string; link: string; timestamp: number }>;
  summaryText: string;
}> {
  const list = splitList(opts.urls, 6).filter((u) => /^https?:\/\//i.test(u));
  if (list.length === 0) return { ok: false, items: [], summaryText: '' };
  const cap = Math.max(1, Math.min(5, opts.maxPerFeed || 3));
  const settled = await Promise.allSettled(
    list.map(async (u) => {
      const res = await httpRequest({ url: u, timeoutMs: 8000 });
      if (!res.ok) return [];
      return parseFeedXml(res.text, u).items.slice(0, cap);
    })
  );
  const items = settled
    .flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, 10);
  return {
    ok: items.length > 0,
    items,
    summaryText: items.map((it) => `- [${it.feedTitle}] ${it.title}`).join('\n'),
  };
}

// ---------- Steam ----------
export async function fetchSteamDigestDirect(opts: {
  apiKey?: string;
  steamId?: string;
  watchAppIds?: string;
}): Promise<{ ok: boolean; summaryText: string }> {
  const key = String(opts.apiKey || '').trim();
  const sid = String(opts.steamId || '').trim();
  const appIdSet = new Set(splitList(opts.watchAppIds, 12).filter((x) => /^\d+$/.test(x)));

  if (sid) {
    const wlUrl = `https://api.steampowered.com/IWishlistService/GetWishlist/v1/?steamid=${encodeURIComponent(sid)}${key ? `&key=${encodeURIComponent(key)}` : ''}`;
    const wl = await httpRequest({ url: wlUrl, timeoutMs: 8000 });
    if (wl.ok) {
      try {
        const j = JSON.parse(wl.text) as { response?: { items?: Array<{ appid?: number }> } };
        for (const it of (j.response?.items || []).slice(0, 10)) {
          if (it.appid) appIdSet.add(String(it.appid));
        }
      } catch {}
    }
  }
  const appIds = Array.from(appIdSet).slice(0, 12);
  if (appIds.length === 0) return { ok: false, summaryText: '' };

  const res = await httpRequest({
    url: `https://store.steampowered.com/api/appdetails?appids=${appIds.join(',')}&cc=cn&l=schinese&filters=price_overview`,
    timeoutMs: 9000,
  });
  if (!res.ok) return { ok: false, summaryText: '' };

  let data: Record<string, { success?: boolean; data?: { price_overview?: { discount_percent?: number; final_formatted?: string; initial_formatted?: string } } }> = {};
  try {
    data = JSON.parse(res.text);
  } catch {
    return { ok: false, summaryText: '' };
  }

  const deals: string[] = [];
  for (const id of appIds) {
    const pv = data[id]?.success ? data[id]?.data?.price_overview : undefined;
    if (pv && (pv.discount_percent || 0) > 0) {
      let name = `App ${id}`;
      const br = await httpRequest({
        url: `https://store.steampowered.com/api/appdetails?appids=${id}&cc=cn&l=schinese&filters=basic`,
        timeoutMs: 6000,
      });
      if (br.ok) {
        try {
          const bj = JSON.parse(br.text) as Record<string, { data?: { name?: string } }>;
          name = bj[id]?.data?.name || name;
        } catch {}
      }
      deals.push(`- ${name}：-${pv.discount_percent}% 现价 ${pv.final_formatted || ''}${pv.initial_formatted ? `（原价 ${pv.initial_formatted}）` : ''}`);
    }
  }
  return {
    ok: true,
    summaryText: deals.length > 0 ? `正在打折：\n${deals.join('\n')}` : `已监控 ${appIds.length} 款 Steam 游戏，暂无打折`,
  };
}

export async function testSteamDirect(opts: { apiKey?: string; steamId?: string; watchAppIds?: string }): Promise<{ ok: boolean; message: string }> {
  const sid = String(opts.steamId || '').trim();
  const apps = splitList(opts.watchAppIds, 12).filter((x) => /^\d+$/.test(x));
  if (!sid && apps.length === 0) return { ok: false, message: '请填写 SteamID 或至少一个游戏 AppID' };
  const res = await fetchSteamDigestDirect(opts);
  return res.ok
    ? { ok: true, message: res.summaryText.split('\n')[0] || 'Steam 连接正常' }
    : { ok: false, message: '暂时无法读取 Steam 商店数据' };
}
