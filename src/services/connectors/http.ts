import { ccaBridge, isNativeAndroid } from '../../bridge/ccaBridge';

export interface HttpResult {
  ok: boolean;
  status: number;
  text: string;
  error?: string;
}

export async function httpRequest(opts: {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}): Promise<HttpResult> {
  const method = opts.method || 'GET';
  const timeoutMs = opts.timeoutMs || 9000;
  try {
    if (isNativeAndroid) {
      const res = await ccaBridge.nativeHttpRequest({
        url: opts.url,
        method,
        headers: opts.headers,
        body: opts.body,
        timeoutMs,
      });
      return { ok: res.ok, status: res.status, text: res.text || '', error: res.error };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(opts.url, {
        method,
        headers: opts.headers,
        body: opts.body,
        signal: controller.signal,
      });
      return { ok: res.ok, status: res.status, text: await res.text() };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      text: '',
      error: err instanceof Error ? err.message : '网络请求失败',
    };
  }
}

export async function httpGetJson<T = Record<string, unknown>>(
  url: string,
  headers?: Record<string, string>,
  timeoutMs = 9000
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const res = await httpRequest({ url, method: 'GET', headers, timeoutMs });
  if (!res.ok) return { ok: false, status: res.status, data: null, error: res.error || `HTTP ${res.status}` };
  try {
    return { ok: true, status: res.status, data: JSON.parse(res.text) as T };
  } catch {
    return { ok: false, status: res.status, data: null, error: '响应解析失败' };
  }
}

export async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Pure TypeScript UTF-8 MD5 hex (uppercase optional) for Kuaidi100 signing with zero Node dependencies.
 */
export function md5Hex(input: string, upper = false): string {
  const bytes = new TextEncoder().encode(input);
  const len = bytes.length;
  const wordCount = (((len + 8) >>> 6) + 1) << 4;
  const words = new Uint32Array(wordCount);
  for (let i = 0; i < len; i++) {
    words[i >>> 2] |= bytes[i] << ((i % 4) << 3);
  }
  words[len >>> 2] |= 0x80 << ((len % 4) << 3);
  const bitLen = len * 8;
  words[wordCount - 2] = bitLen >>> 0;
  words[wordCount - 1] = Math.floor(bitLen / 0x100000000) >>> 0;

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  for (let i = 0; i < wordCount; i += 16) {
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let j = 0; j < 64; j++) {
      let F = 0;
      let g = 0;
      if (j < 16) {
        F = (B & C) | (~B & D);
        g = j;
      } else if (j < 32) {
        F = (D & B) | (~D & C);
        g = (5 * j + 1) % 16;
      } else if (j < 48) {
        F = B ^ C ^ D;
        g = (3 * j + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * j) % 16;
      }
      const tmp = D;
      D = C;
      C = B;
      const sum = (A + F + K[j] + words[i + g]) >>> 0;
      const rot = ((sum << s[j]) | (sum >>> (32 - s[j]))) >>> 0;
      B = (B + rot) >>> 0;
      A = tmp;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const toHexLE = (n: number) => {
    let out = '';
    for (let i = 0; i < 4; i++) {
      out += ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
    }
    return out;
  };
  const hex = toHexLE(a0) + toHexLE(b0) + toHexLE(c0) + toHexLE(d0);
  return upper ? hex.toUpperCase() : hex;
}
