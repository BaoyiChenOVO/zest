import { httpGetJson } from './http';

function normalizeHost(raw?: string): string {
  const clean = String(raw || '').trim().replace(/\/+$/, '');
  if (!clean) return 'https://devapi.qweather.com';
  return /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
}

async function qwGet(host: string, path: string, params: Record<string, string>, key: string) {
  const qs = new URLSearchParams({ ...params, key }).toString();
  const res = await httpGetJson<Record<string, unknown>>(`${host}${path}?${qs}`, undefined, 8000);
  if (!res.ok || !res.data) {
    throw new Error(res.error || `HTTP ${res.status}`);
  }
  return res.data;
}

export interface QWeatherQueryResult {
  ok: boolean;
  configured: boolean;
  city?: string;
  willRain?: boolean;
  rainSoon?: boolean;
  tempDrop?: number;
  summaryText: string;
  error?: string;
}

export async function queryQWeatherDirect(opts: {
  apiKey: string;
  apiHost?: string;
  city?: string;
  location?: { lat?: number; lng?: number } | null;
}): Promise<QWeatherQueryResult> {
  const key = String(opts.apiKey || '').trim();
  if (!key) return { ok: false, configured: false, summaryText: '', error: '未配置和风天气 Key' };

  const host = normalizeHost(opts.apiHost);
  let cityId = '';
  let cityName = String(opts.city || '').trim();
  let lat: number | null = null;
  let lon: number | null = null;

  if (opts.location && Number.isFinite(opts.location.lng) && Number.isFinite(opts.location.lat) && (opts.location.lng !== 0 || opts.location.lat !== 0)) {
    lon = Number(opts.location.lng);
    lat = Number(opts.location.lat);
    try {
      const geo = await qwGet(host, '/geo/v2/city/lookup', { location: `${lon.toFixed(2)},${lat.toFixed(2)}`, lang: 'zh' }, key);
      const list = Array.isArray(geo.location) ? (geo.location as Array<Record<string, string>>) : [];
      if (String(geo.code) === '200' && list[0]) {
        const g = list[0];
        cityName = `${g.adm2 && g.adm2 !== g.name ? `${g.adm2} ` : ''}${g.name}`.trim() || cityName;
        cityId = String(g.id || '');
      }
    } catch {}
  } else if (cityName) {
    try {
      const geo = await qwGet(host, '/geo/v2/city/lookup', { location: cityName, lang: 'zh' }, key);
      const list = Array.isArray(geo.location) ? (geo.location as Array<Record<string, string>>) : [];
      if (String(geo.code) === '200' && list[0]) {
        const g = list[0];
        cityName = `${g.adm2 && g.adm2 !== g.name ? `${g.adm2} ` : ''}${g.name}`.trim() || cityName;
        cityId = String(g.id || '');
        if (g.lat !== undefined && g.lon !== undefined) {
          lat = Number(g.lat);
          lon = Number(g.lon);
        }
      }
    } catch (err) {
      return { ok: false, configured: true, summaryText: '', error: err instanceof Error ? err.message : '城市查询失败' };
    }
  }

  if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { ok: false, configured: true, summaryText: '', error: '缺少有效城市或定位坐标' };
  }

  const coordStr = `${lon.toFixed(2)},${lat.toFixed(2)}`;
  const [curRes, dailyRes, minRes, idxRes] = await Promise.allSettled([
    qwGet(host, '/v7/weather/now', { location: coordStr, lang: 'zh' }, key),
    qwGet(host, '/v7/weather/3d', { location: coordStr, lang: 'zh' }, key),
    qwGet(host, '/v7/minutely/5m', { location: coordStr, lang: 'zh' }, key),
    cityId ? qwGet(host, '/v7/indices/1d', { location: cityId, type: '1,3,5', lang: 'zh' }, key) : Promise.resolve(null),
  ]);

  const lines: string[] = [];
  let willRain = false;
  let rainSoon = false;
  let tempDrop = 0;

  if (curRes.status === 'fulfilled' && String(curRes.value.code) === '200') {
    const now = curRes.value.now as Record<string, string> | undefined;
    if (now) {
      lines.push(
        `实时（${cityName || '当前位置'}）：${now.text || ''}，${now.temp || ''}°C（体感 ${now.feelsLike || ''}°C，${now.windDir || ''} ${now.windScale || ''}级，湿度 ${now.humidity || ''}%）`
      );
    }
  }

  if (minRes.status === 'fulfilled' && String(minRes.value.code) === '200') {
    const summary = String(minRes.value.summary || '').trim();
    if (summary) {
      rainSoon = /雨|雪|降水/.test(summary) && !/无降水|不会下雨|无雨/.test(summary);
      if (rainSoon) willRain = true;
      lines.push(`分钟级降水：${summary}`);
    }
  }

  if (dailyRes.status === 'fulfilled' && String(dailyRes.value.code) === '200') {
    const days = Array.isArray(dailyRes.value.daily) ? (dailyRes.value.daily as Array<Record<string, string>>) : [];
    for (const d of days.slice(0, 3)) {
      if (/雨|雪/.test(`${d.textDay || ''} ${d.textNight || ''}`)) willRain = true;
      lines.push(`- ${d.fxDate}：白天 ${d.textDay} / 夜间 ${d.textNight}，${d.tempMin}~${d.tempMax}°C`);
    }
    if (days.length >= 2) {
      const todayMin = Number(days[0].tempMin);
      const tmrMin = Number(days[1].tempMin);
      if (Number.isFinite(todayMin) && Number.isFinite(tmrMin)) {
        tempDrop = todayMin - tmrMin;
      }
    }
  }

  if (idxRes.status === 'fulfilled' && idxRes.value && String(idxRes.value.code) === '200') {
    const daily = Array.isArray(idxRes.value.daily) ? (idxRes.value.daily as Array<Record<string, string>>) : [];
    const tips = daily.slice(0, 3).map((i) => `${i.name}${i.category}`).join(' · ');
    if (tips) lines.push(`生活指数：${tips}`);
  }

  return {
    ok: lines.length > 0,
    configured: true,
    city: cityName,
    willRain,
    rainSoon,
    tempDrop,
    summaryText: lines.join('\n') || '暂无天气数据',
  };
}
