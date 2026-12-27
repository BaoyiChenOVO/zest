import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import type { CcaAppInfo, CcaSettings, RemoteAppUpdate } from '../types/cca';

export interface ParsedAppUpdate extends RemoteAppUpdate {
  downloadUrl?: string;
  source?: 'hub' | 'github' | 'static';
}

function compareSemver(a: string, b: string): number {
  const pa = String(a || '0').replace(/^v/i, '').split(/[.-]/).map((x) => Number(x) || 0);
  const pb = String(b || '0').replace(/^v/i, '').split(/[.-]/).map((x) => Number(x) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da - db;
  }
  return 0;
}

export function isRemoteNewer(info: CcaAppInfo | null, remote: ParsedAppUpdate | null): boolean {
  if (!remote?.available) return false;
  if (!info) return true;
  if (typeof remote.versionCode === 'number' && remote.versionCode > 0 && remote.versionCode > info.versionCode) {
    return true;
  }
  if (remote.versionName && info.versionName && compareSemver(remote.versionName, info.versionName) > 0) {
    return true;
  }
  if (
    typeof remote.builtAt === 'number' &&
    remote.builtAt > 0 &&
    info.lastUpdateTime > 0 &&
    remote.builtAt > info.lastUpdateTime + 60_000
  ) {
    return true;
  }
  return false;
}

export function parseUpdatePayload(rawText: string, updateUrl: string): ParsedAppUpdate {
  const data = JSON.parse(rawText);
  if (!data || typeof data !== 'object') {
    return { available: false };
  }

  // Channel A: GitHub Releases API response
  if (typeof data.tag_name === 'string' && Array.isArray(data.assets)) {
    const apkAsset = data.assets.find(
      (a: { name?: string; browser_download_url?: string }) =>
        typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk') && a.browser_download_url
    );
    if (!apkAsset) {
      return { available: false };
    }
    const versionName = data.tag_name.replace(/^v/i, '');
    const digest = typeof apkAsset.digest === 'string' ? apkAsset.digest.replace(/^sha256:/i, '') : undefined;
    return {
      available: true,
      versionName,
      size: typeof apkAsset.size === 'number' ? apkAsset.size : undefined,
      builtAt: data.published_at ? new Date(data.published_at).getTime() : undefined,
      sha256: digest,
      notes: typeof data.body === 'string' ? data.body.slice(0, 400) : '',
      downloadUrl: String(apkAsset.browser_download_url),
      source: 'github',
    };
  }

  // Channel B: Standard latest.json (cca-hub ?app=zest OR static host)
  if (data.available === false) {
    return { available: false };
  }
  const versionName = typeof data.versionName === 'string' ? data.versionName : undefined;
  const versionCode = typeof data.versionCode === 'number' ? data.versionCode : undefined;
  let downloadUrl: string | undefined;
  if (typeof data.downloadUrl === 'string' && /^https?:\/\//i.test(data.downloadUrl)) {
    downloadUrl = data.downloadUrl;
  } else if (typeof data.downloadPath === 'string' && data.downloadPath) {
    try {
      downloadUrl = new URL(data.downloadPath, updateUrl).toString();
    } catch {
      downloadUrl = data.downloadPath;
    }
  }
  const available = Boolean(data.available || downloadUrl || versionName);
  return {
    available,
    versionName,
    versionCode,
    size: typeof data.size === 'number' ? data.size : undefined,
    builtAt: typeof data.builtAt === 'number' ? data.builtAt : undefined,
    sha256: typeof data.sha256 === 'string' ? data.sha256 : undefined,
    notes: typeof data.notes === 'string' ? data.notes.slice(0, 400) : '',
    downloadPath: typeof data.downloadPath === 'string' ? data.downloadPath : undefined,
    downloadUrl,
    source: updateUrl.includes('/api/app/latest') ? 'hub' : 'static',
  };
}

export async function checkForAppUpdate(
  settings: Pick<CcaSettings, 'updateUrl' | 'updateToken'>
): Promise<{ ok: boolean; update: ParsedAppUpdate; error?: string }> {
  const url = String(settings.updateUrl || '').trim();
  if (!url) {
    return { ok: false, update: { available: false }, error: '尚未配置更新源地址' };
  }
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = String(settings.updateToken || '').trim();
  if (token && !url.includes('api.github.com')) {
    headers.Authorization = `Bearer ${token}`;
  } else if (token && url.includes('api.github.com')) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const resp = isNativeAndroid
      ? await ccaBridge.nativeHttpRequest({ url, method: 'GET', headers, timeoutMs: 12_000 })
      : await fetch(url, { headers, signal: controller.signal }).then(async (r) => ({
          ok: r.ok,
          status: r.status,
          text: await r.text(),
          error: undefined as string | undefined,
        })).finally(() => clearTimeout(timer));
    if (isNativeAndroid) clearTimeout(timer);
    if (!resp.ok) {
      return {
        ok: false,
        update: { available: false },
        error: resp.error || `HTTP ${resp.status}`,
      };
    }
    const update = parseUpdatePayload(resp.text, url);
    return { ok: true, update };
  } catch (err) {
    return {
      ok: false,
      update: { available: false },
      error: err instanceof Error ? err.message : '检查更新失败',
    };
  }
}
