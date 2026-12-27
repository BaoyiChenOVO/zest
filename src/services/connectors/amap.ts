import type { AmapAutoResult, AmapPoiItem, AmapRouteModeSummary, PhoneLocation } from '../../types/cca';
import { httpGetJson } from './http';

function formatMeters(m: number): string {
  if (!Number.isFinite(m) || m <= 0) return '';
  return m >= 1000 ? `${(m / 1000).toFixed(1)} 公里` : `${Math.round(m)} 米`;
}

function formatMinutes(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const mins = Math.max(1, Math.round(sec / 60));
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const r = mins % 60;
    return r ? `${h} 小时 ${r} 分` : `${h} 小时`;
  }
  return `${mins} 分钟`;
}

function buildDeepLinks(opts: {
  originName?: string;
  originLng?: number;
  originLat?: number;
  destName: string;
  destLng: number;
  destLat: number;
  mode: 'driving' | 'transit' | 'walking' | 'bicycling';
}) {
  const tMap = { driving: 0, transit: 1, walking: 2, bicycling: 3 };
  const uriMap = { driving: 'car', transit: 'bus', walking: 'walk', bicycling: 'ride' };
  const dname = encodeURIComponent(opts.destName);
  const sPart = opts.originLat && opts.originLng
    ? `&slat=${opts.originLat}&slon=${opts.originLng}&sname=${encodeURIComponent(opts.originName || '当前位置')}`
    : '';
  const deepLinkUrl = `amapuri://route/plan/?sourceApplication=Zest${sPart}&dlat=${opts.destLat}&dlon=${opts.destLng}&dname=${dname}&dev=0&t=${tMap[opts.mode]}`;
  const fallbackUrl = `https://uri.amap.com/navigation?to=${opts.destLng},${opts.destLat},${dname}&mode=${uriMap[opts.mode]}&src=Zest`;
  return { deepLinkUrl, fallbackUrl };
}

async function amapGet(path: string, params: Record<string, string>, apiKey: string) {
  const qs = new URLSearchParams({ ...params, key: apiKey }).toString();
  const res = await httpGetJson<Record<string, unknown>>(`https://restapi.amap.com${path}?${qs}`, undefined, 8000);
  if (!res.ok || !res.data) throw new Error(res.error || `高德 HTTP ${res.status}`);
  if (String(res.data.status) !== '1') throw new Error(String(res.data.info || '高德请求失败'));
  return res.data;
}

export async function amapResolvePlace(query: string, city: string, apiKey: string): Promise<{
  name: string;
  address: string;
  lng: number;
  lat: number;
  city: string;
} | null> {
  const q = query.trim();
  if (!q) return null;
  try {
    const params: Record<string, string> = { keywords: q, offset: '1', page: '1' };
    if (city) params.city = city;
    const data = await amapGet('/v3/place/text', params, apiKey);
    const pois = Array.isArray(data.pois) ? (data.pois as Array<Record<string, string>>) : [];
    if (pois[0]?.location) {
      const [lng, lat] = pois[0].location.split(',').map(Number);
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        return { name: pois[0].name || q, address: pois[0].address || '', lng, lat, city: pois[0].cityname || city };
      }
    }
  } catch {}
  try {
    const params: Record<string, string> = { address: q };
    if (city) params.city = city;
    const data = await amapGet('/v3/geocode/geo', params, apiKey);
    const geos = Array.isArray(data.geocodes) ? (data.geocodes as Array<Record<string, string>>) : [];
    if (geos[0]?.location) {
      const [lng, lat] = geos[0].location.split(',').map(Number);
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        return { name: q, address: geos[0].formatted_address || '', lng, lat, city: geos[0].city || city };
      }
    }
  } catch {}
  return null;
}

export function cleanPlacePhrase(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^(一下|下|帮我|请问|我想|我要|现在|明天|今天|待会|一会|查一下|看看|查查|算一下|规划一下|规划|去|到|从)+/, '')
    .replace(/(怎么走|怎么去|如何去|如何走|路线规划|路线|导航|最[快近省]|要多久|多久|多远|距离|打车多少钱|打车费|坐什么车|坐地铁|坐公交|打车还是地铁|还是地铁|还是打车|还是公交|骑行|步行|驾车|的路线|吧|呀|啊|呢|嘛|\?|？|。|，|,)+$/g, '')
    .replace(/[「」『』“”"'‘’]/g, '')
    .trim()
    .slice(0, 40);
}

export type AmapIntent =
  | { kind: 'route'; origin: string; destination: string }
  | { kind: 'poi'; keywords: string }
  | { kind: 'weather'; city: string }
  | null;

export function parseAmapIntent(text: string): AmapIntent {
  const s = String(text || '').trim();
  if (!s) return null;
  const mFromTo = s.match(/从\s*([^，。,;\n去到]{1,30}?)\s*(?:到|去|前往|出发去|出发到)\s*([^，。,;\n]{1,40})/);
  if (mFromTo) {
    const origin = cleanPlacePhrase(mFromTo[1]);
    const destination = cleanPlacePhrase(mFromTo[2]);
    if (destination) return { kind: 'route', origin, destination };
  }
  const mAB = s.match(/([^，。,;\n]{1,25}?)\s*(?:到|去)\s*([^，。,;\n]{1,30}?)\s*(?:怎么走|怎么去|路线|多久|多远|打车|地铁|公交|骑行|步行|驾车|导航)/);
  if (mAB) {
    const rawA = cleanPlacePhrase(mAB[1]);
    const destination = cleanPlacePhrase(mAB[2]);
    const isFillerA = !rawA || /^(帮我|请问|我想|我要|明天|今天|现在|待会|去|规划|查|看|算)$/.test(rawA);
    if (destination) return { kind: 'route', origin: isFillerA ? '' : rawA, destination };
  }
  const mPlan = s.match(/(?:帮我|请)?(?:规划|查|看|算|导航|怎么)?(?:去|到|前往)\s*([^，。,;\n]{1,35})/);
  if (mPlan && /(路线|怎么走|怎么去|导航|多久|多远|坐什么车|打车|地铁|公交|骑行|步行|驾车)/.test(s)) {
    const destination = cleanPlacePhrase(mPlan[1]);
    if (destination) return { kind: 'route', origin: '', destination };
  }
  const mPoi = s.match(/(?:附近|周边|离我最近)(?:有|有什么|有哪些|找|查|推荐|哪家|哪个)?(?:的)?\s*([^，。,;\n？?]{1,24})/);
  if (mPoi) {
    const kw = cleanPlacePhrase(mPoi[1]).replace(/^(好的|好吃的|不错的|便宜的)+/, '').trim() || '美食';
    return { kind: 'poi', keywords: kw };
  }
  if (/天气|下雨|气温|冷不冷|热不热/.test(s)) {
    const mCity = s.match(/([^\s，。,;\n]{2,8}?)(?:明天|今天|后天|这周|现在)?(?:的)?(?:天气|会不会下雨|下雨吗|气温)/);
    const cityGuess = mCity ? cleanPlacePhrase(mCity[1]).replace(/^(今天|明天|后天|现在|这周|查|看|问)$/, '') : '';
    return { kind: 'weather', city: cityGuess };
  }
  return null;
}

export async function autoResolveAmapDirect(
  apiKey: string,
  defaultCity: string,
  text: string,
  location?: PhoneLocation | null
): Promise<AmapAutoResult> {
  const key = String(apiKey || '').trim();
  const intent = parseAmapIntent(text);
  if (!key) {
    return {
      ok: false,
      configured: false,
      kind: 'fallback',
      destinationName: intent?.kind === 'route' ? intent.destination : undefined,
      error: '未配置高德 Web 服务 Key',
    };
  }
  if (!intent) return { ok: false, configured: true };

  let city = String(defaultCity || '').trim();
  const hasLoc = Boolean(location?.ok && Number.isFinite(location.lat) && Number.isFinite(location.lng));

  if (intent.kind === 'weather') {
    const targetCity = intent.city || city;
    if (!targetCity && !hasLoc) {
      return { ok: false, configured: true, kind: 'weather', error: '请告知城市或开启定位' };
    }
    try {
      const data = await amapGet('/v3/weather/weatherInfo', { city: targetCity || '110000', extensions: 'all' }, key);
      const fc = Array.isArray(data.forecasts) ? (data.forecasts[0] as { city?: string; casts?: Array<Record<string, string>> }) : undefined;
      if (!fc?.casts?.length) return { ok: false, configured: true, kind: 'weather', error: '暂无天气数据' };
      const lines = fc.casts.slice(0, 3).map((c) => `- ${c.date}：白天${c.dayweather}/夜间${c.nightweather}，${c.nighttemp}~${c.daytemp}°C`);
      const summary = `高德天气（${fc.city || targetCity}）：\n${lines.join('\n')}`;
      return { ok: true, configured: true, kind: 'weather', city: fc.city || targetCity, weatherSummary: summary, summaryText: summary };
    } catch (err) {
      return { ok: false, configured: true, kind: 'weather', error: err instanceof Error ? err.message : '天气查询失败' };
    }
  }

  if (intent.kind === 'poi') {
    if (!hasLoc && !city) return { ok: false, configured: true, kind: 'poi', needsLocation: true, error: '需要开启定位权限或设置默认城市' };
    try {
      const params: Record<string, string> = { keywords: intent.keywords, offset: '5', page: '1' };
      if (hasLoc) {
        params.location = `${location!.lng!.toFixed(6)},${location!.lat!.toFixed(6)}`;
        params.radius = '3000';
      } else {
        params.city = city;
      }
      const path = hasLoc ? '/v3/place/around' : '/v3/place/text';
      const data = await amapGet(path, params, key);
      const rawPois = Array.isArray(data.pois) ? (data.pois as Array<Record<string, unknown>>) : [];
      const pois: AmapPoiItem[] = rawPois.slice(0, 5).map((p) => {
        const [lng, lat] = String(p.location || '0,0').split(',').map(Number);
        const dl = buildDeepLinks({ destName: String(p.name || ''), destLng: lng, destLat: lat, mode: 'walking' });
        const biz = (p.biz_ext || {}) as Record<string, string>;
        return {
          name: String(p.name || ''),
          address: String(p.address || ''),
          distanceMeters: Number(p.distance) || undefined,
          rating: typeof biz.rating === 'string' ? biz.rating : undefined,
          cost: typeof biz.cost === 'string' ? biz.cost : undefined,
          lat,
          lng,
          ...dl,
        };
      });
      const summary = pois.length > 0
        ? `附近「${intent.keywords}」：\n` + pois.map((p) => `- ${p.name}${p.distanceMeters ? `（${formatMeters(p.distanceMeters)}）` : ''}${p.rating ? ` 评分${p.rating}` : ''} ${p.address}`).join('\n')
        : `附近暂未找到「${intent.keywords}」`;
      return { ok: true, configured: true, kind: 'poi', pois, summaryText: summary };
    } catch (err) {
      return { ok: false, configured: true, kind: 'poi', error: err instanceof Error ? err.message : '周边检索失败' };
    }
  }

  // Route planning
  try {
    let origCoords: { name: string; lng: number; lat: number } | null = null;
    if (intent.origin) {
      const r = await amapResolvePlace(intent.origin, city, key);
      if (r) {
        origCoords = { name: r.name, lng: r.lng, lat: r.lat };
        city = r.city || city;
      }
    } else if (hasLoc) {
      origCoords = { name: '当前位置', lng: location!.lng!, lat: location!.lat! };
    }
    if (!origCoords) {
      return { ok: false, configured: true, kind: 'route', needsLocation: true, destinationName: intent.destination, error: '缺少起点或定位权限' };
    }
    const dest = await amapResolvePlace(intent.destination, city, key);
    if (!dest) return { ok: false, configured: true, kind: 'route', destinationName: intent.destination, error: `未找到目的地「${intent.destination}」` };
    const originStr = `${origCoords.lng.toFixed(6)},${origCoords.lat.toFixed(6)}`;
    const destStr = `${dest.lng.toFixed(6)},${dest.lat.toFixed(6)}`;
    const routes: AmapRouteModeSummary[] = [];

    const [drv, trn] = await Promise.allSettled([
      amapGet('/v3/direction/driving', { origin: originStr, destination: destStr, strategy: '0' }, key),
      amapGet('/v3/direction/transit/integrated', { origin: originStr, destination: destStr, city: dest.city || city || '北京' }, key),
    ]);

    if (drv.status === 'fulfilled') {
      const path = ((drv.value.route as Record<string, unknown>)?.paths as Array<Record<string, string>>)?.[0];
      if (path) {
        const dist = Number(path.distance) || 0;
        const dur = Number(path.duration) || 0;
        const taxiCost = Number((drv.value.route as Record<string, unknown>)?.taxi_cost) || undefined;
        routes.push({
          mode: 'driving',
          label: '驾车/打车',
          distanceMeters: dist,
          durationSeconds: dur,
          taxiCostYuan: taxiCost,
          summary: `${formatMeters(dist)} · 约 ${formatMinutes(dur)}${taxiCost ? ` · 打车约 ${Math.round(taxiCost)} 元` : ''}`,
          ...buildDeepLinks({ originName: origCoords.name, originLng: origCoords.lng, originLat: origCoords.lat, destName: dest.name, destLng: dest.lng, destLat: dest.lat, mode: 'driving' }),
        });
      }
    }
    if (trn.status === 'fulfilled') {
      const tr = ((trn.value.route as Record<string, unknown>)?.transits as Array<Record<string, string>>)?.[0];
      if (tr) {
        const dist = Number(tr.distance) || 0;
        const dur = Number(tr.duration) || 0;
        const cost = Number(tr.cost) || undefined;
        routes.push({
          mode: 'transit',
          label: '公交/地铁',
          distanceMeters: dist,
          durationSeconds: dur,
          transitCostYuan: cost,
          summary: `约 ${formatMinutes(dur)}${cost ? ` · 票价约 ${Math.round(cost)} 元` : ''}`,
          ...buildDeepLinks({ originName: origCoords.name, originLng: origCoords.lng, originLat: origCoords.lat, destName: dest.name, destLng: dest.lng, destLat: dest.lat, mode: 'transit' }),
        });
      }
    }

    const summary = routes.length > 0
      ? `从「${origCoords.name}」到「${dest.name}」：\n` + routes.map((r) => `- ${r.label}：${r.summary}`).join('\n')
      : `已定位目的地「${dest.name}」(${dest.address})`;
    return {
      ok: true,
      configured: true,
      kind: 'route',
      originName: origCoords.name,
      originLat: origCoords.lat,
      originLng: origCoords.lng,
      destinationName: dest.name,
      destinationAddress: dest.address,
      destinationLat: dest.lat,
      destinationLng: dest.lng,
      city: dest.city || city,
      routes,
      summaryText: summary,
    };
  } catch (err) {
    return { ok: false, configured: true, kind: 'route', destinationName: intent.destination, error: err instanceof Error ? err.message : '路线规划失败' };
  }
}
