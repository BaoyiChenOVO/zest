import { httpRequest, md5Hex } from './http';

const CARRIER_META = [
  { code: 'shunfeng', name: '顺丰速运', re: /顺丰|SF\d{12,13}/i, numRe: /\b(SF\d{12,13})\b/i },
  { code: 'yuantong', name: '圆通速递', re: /圆通|YT\d{13}/i, numRe: /\b(YT\d{13})\b/i },
  { code: 'zhongtong', name: '中通快递', re: /中通/i, numRe: null },
  { code: 'jtexpress', name: '极兔速递', re: /极兔|JT\d{13}/i, numRe: /\b(JT\d{13})\b/i },
  { code: 'yunda', name: '韵达快递', re: /韵达/i, numRe: null },
  { code: 'shentong', name: '申通快递', re: /申通/i, numRe: null },
  { code: 'jd', name: '京东物流', re: /京东物流|京东快递|\bJD[A-Z0-9]{11,14}\b/i, numRe: /\b(JD[A-Z0-9]{11,14})\b/i },
  { code: 'ems', name: 'EMS 邮政', re: /\bEMS\b|邮政速递/i, numRe: /\b([EL]\w\d{9}CN)\b/i },
  { code: 'debangkuaidi', name: '德邦快递', re: /德邦/i, numRe: /\b(DPK\d{12})\b/i },
  { code: 'cainiao', name: '菜鸟', re: /菜鸟/i, numRe: null },
];

export function inferCarrier(text: string, trackingNo = ''): { code: string; name: string } {
  const combined = `${text || ''} ${trackingNo || ''}`;
  for (const c of CARRIER_META) {
    if (c.numRe && trackingNo && c.numRe.test(trackingNo)) {
      return { code: c.code, name: c.name };
    }
  }
  for (const c of CARRIER_META) {
    if (c.re.test(combined)) {
      return { code: c.code, name: c.name };
    }
  }
  return { code: 'auto', name: '快递' };
}

export function extractTrackingNumbers(text: string): Array<{ trackingNo: string; carrierCode: string; carrierName: string }> {
  const s = String(text || '');
  if (!s.trim() || /验证码|动态密码|OTP/i.test(s)) return [];
  const results: Array<{ trackingNo: string; carrierCode: string; carrierName: string }> = [];
  const seen = new Set<string>();

  const add = (num: string) => {
    const clean = String(num || '').trim().toUpperCase();
    if (!clean || clean.length < 10 || clean.length > 20 || seen.has(clean)) return;
    if (/^1[3-9]\d{9}$/.test(clean) || /^20\d{10,}$/.test(clean)) return;
    seen.add(clean);
    const carrier = inferCarrier(s, clean);
    results.push({ trackingNo: clean, carrierCode: carrier.code, carrierName: carrier.name });
  };

  for (const c of CARRIER_META) {
    if (!c.numRe) continue;
    const m = s.match(c.numRe);
    if (m?.[1]) add(m[1]);
  }

  const explicitRe = /(?:运单号|快递单号|包裹单号|物流单号|单号)[:：\s为是「【]*([A-Za-z0-9]{10,20})/gi;
  let m: RegExpExecArray | null;
  while ((m = explicitRe.exec(s)) !== null) {
    add(m[1]);
  }
  return results;
}

const FOOD_BRANDS = [
  { name: '瑞幸咖啡', re: /瑞幸|luckin/i, link: '', label: '查看订单' },
  { name: '霸王茶姬', re: /霸王茶姬|CHAGEE/i, link: '', label: '查看订单' },
  { name: '星巴克', re: /星巴克|Starbucks/i, link: '', label: '查看订单' },
  { name: '肯德基', re: /肯德基|KFC/i, link: '', label: '查看订单' },
  { name: '麦当劳', re: /麦当劳|McDonald/i, link: '', label: '查看订单' },
  { name: '喜茶', re: /喜茶|HEYTEA/i, link: '', label: '查看订单' },
  { name: '奈雪的茶', re: /奈雪/i, link: '', label: '查看订单' },
  { name: '茶百道', re: /茶百道/i, link: '', label: '查看订单' },
  { name: '古茗', re: /古茗/i, link: '', label: '查看订单' },
  { name: '沪上阿姨', re: /沪上阿姨/i, link: '', label: '查看订单' },
  { name: '库迪咖啡', re: /库迪|COTTI/i, link: '', label: '查看订单' },
  { name: '蜜雪冰城', re: /蜜雪冰城/i, link: '', label: '查看订单' },
  { name: '汉堡王', re: /汉堡王/i, link: '', label: '查看订单' },
  { name: '必胜客', re: /必胜客/i, link: '', label: '查看订单' },
  { name: '塔斯汀', re: /塔斯汀/i, link: '', label: '查看订单' },
  { name: '一点点', re: /一点点|1点点|ALittle/i, link: '', label: '查看订单' },
  { name: '书亦烧仙草', re: /书亦烧仙草|书亦/i, link: '', label: '查看订单' },
  { name: 'CoCo都可', re: /CoCo/i, link: '', label: '查看订单' },
  { name: '茶颜悦色', re: /茶颜悦色/i, link: '', label: '查看订单' },
  { name: 'Manner', re: /Manner/i, link: '', label: '查看订单' },
  { name: 'M Stand', re: /M\s*Stand/i, link: '', label: '查看订单' },
  { name: '皮爷咖啡', re: /皮爷|Peet/i, link: '', label: '查看订单' },
  { name: '挪瓦咖啡', re: /挪瓦|NOWWA/i, link: '', label: '查看订单' },
  { name: '华莱士', re: /华莱士/i, link: '', label: '查看订单' },
  { name: '德克士', re: /德克士/i, link: '', label: '查看订单' },
  { name: '饿了么', re: /饿了么|淘宝闪购/i, link: 'eleme://', label: '打开饿了么' },
  { name: '美团外卖', re: /美团外卖|外卖柜/i, link: 'imeituan://www.meituan.com/home', label: '打开美团' },
];

export interface ParsedFoodPickup {
  brand: string;
  code: string;
  store: string;
  deepLinkUrl: string;
  deepLinkLabel: string;
}

export function extractFoodPickupFromText(text: string): ParsedFoodPickup | null {
  const s = String(text || '');
  if (!s.trim() || /验证码|动态密码|校验码|OTP|已取餐|已取茶|已核销|订单已完成|已送达评价/i.test(s)) return null;

  const brandHit = FOOD_BRANDS.find((b) => b.re.test(s));
  const codeMatch = s.match(/(?:取餐码|取茶码|取茶号|取杯码|取杯号|出品号|排号|取单号|取餐号|取饮码|凭码取餐|餐号)[:：\s为是「【“”"『#]*([A-Za-z]{1,2}-?\d{1,6}|\d{2,6})/);
  if (!codeMatch) return null;
  if (!brandHit && !/(?:取餐码|取茶码|取茶号|取杯码|取杯号|出品号|取单号|取餐号|取饮码|凭码取餐)/.test(s)) return null;

  const code = codeMatch[1].toUpperCase();
  const storeMatch = s.match(/(?:门店|店铺|地址|前往|在|至)[:：\s]*([^，。,;\n（(]{2,22}(?:店|门店|外卖柜|柜))/);
  return {
    brand: brandHit?.name || '餐饮取餐',
    code,
    store: storeMatch?.[1]?.trim() || '',
    deepLinkUrl: brandHit?.link || '',
    deepLinkLabel: brandHit?.label || '',
  };
}

function parseChineseDepartureMs(text: string, refMs = Date.now()): number | null {
  const s = String(text || '');
  const now = new Date(refMs);
  const m = s.match(/(?:(20\d{2})\s*[年/-]\s*)?(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*[日号]?\s*(?:开车|起飞|出发|发车)?\s*(\d{1,2})[:：点时](\d{2})?/);
  if (!m) return null;
  const year = m[1] ? Number(m[1]) : now.getFullYear();
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = m[5] ? Number(m[5]) : 0;
  if (month < 0 || month > 11 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  let ts = Date.parse(`${year}-${pad(month + 1)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00+08:00`);
  if (!m[1] && ts < refMs - 7 * 24 * 3600_000) {
    ts = Date.parse(`${year + 1}-${pad(month + 1)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00+08:00`);
  }
  return Number.isFinite(ts) ? ts : null;
}

export interface ParsedTravelItem {
  kind: 'train' | 'flight';
  code: string;
  title: string;
  dueAtMs: number | null;
  station: string;
  seat: string;
  gate: string;
  deepLinkUrl: string;
  deepLinkLabel: string;
}

export function extractTravelFromText(text: string, refMs = Date.now()): ParsedTravelItem | null {
  const s = String(text || '');
  if (!s.trim() || /验证码|动态密码|OTP|退票成功|已取消/i.test(s)) return null;

  const trainMatch = s.match(/(?:车次|乘坐|购票|检票口|12306|铁路)[\s\S]{0,30}\b([GDCZTK]\d{1,4})\s*次?|\b([GDCZTK]\d{2,4})\s*次/);
  if (trainMatch && /12306|铁路|列车|高铁|动车|车次|检票口|车厢|二等座|一等座|站/.test(s)) {
    const trainNo = (trainMatch[1] || trainMatch[2] || '').toUpperCase();
    const dueAtMs = parseChineseDepartureMs(s, refMs);
    const gateMatch = s.match(/检票口[:：\s]*([A-Za-z0-9]+)/);
    const seatMatch = s.match(/(\d+车\d+[A-Za-z0-9号座]+)/);
    const routeMatch = s.match(/([\u4e00-\u9fa5]{2,8}站?)\s*(?:-|—|至|到|→)\s*([\u4e00-\u9fa5]{2,8}站)/);
    return {
      kind: 'train',
      code: trainNo,
      title: routeMatch ? `高铁 ${trainNo}（${routeMatch[1]}→${routeMatch[2]}）` : `列车 ${trainNo}`,
      dueAtMs,
      station: routeMatch?.[1] || '',
      seat: seatMatch?.[1] || '',
      gate: gateMatch?.[1] || '',
      deepLinkUrl: 'railway12306://',
      deepLinkLabel: '打开 12306',
    };
  }

  const flightMatch = s.match(/\b((?:CA|MU|CZ|HU|3U|FM|HO|ZH|MF|9C|GS|KN|SC|EU|JD|GJ|TV|OQ)\d{3,4})\b/);
  if (flightMatch && /航班|起飞|登机|值机|航旅|航站楼|机场|T[123]/i.test(s)) {
    const flightNo = flightMatch[1].toUpperCase();
    const dueAtMs = parseChineseDepartureMs(s, refMs);
    const gateMatch = s.match(/登机口[:：\s]*([A-Za-z0-9]+)/);
    const termMatch = s.match(/([\u4e00-\u9fa5]{2,8}机场?\s*T[123])/i);
    return {
      kind: 'flight',
      code: flightNo,
      title: `航班 ${flightNo}`,
      dueAtMs,
      station: termMatch?.[1] || '',
      seat: '',
      gate: gateMatch?.[1] || '',
      deepLinkUrl: 'umetrip://',
      deepLinkLabel: '打开航旅纵横',
    };
  }
  return null;
}

function mapKuaidiState(state: string, latestContext: string): { status: string; label: string } {
  const s = String(state || '');
  const ctx = String(latestContext || '');
  if (s === '3') return { status: 'signed', label: '已签收' };
  if (/驿站|代收点|快递柜|丰巢|菜鸟|自提柜|货架|取件码|已暂存/.test(ctx)) {
    return { status: 'arrived', label: '待取件' };
  }
  if (s === '5' || /派送中|正在派送|快递员/.test(ctx)) {
    return { status: 'out_for_delivery', label: '派送中' };
  }
  if (s === '1') return { status: 'shipped', label: '已揽收' };
  if (s === '2' || s === '4' || s === '6') return { status: 'exception', label: '异常/退回' };
  return { status: 'in_transit', label: '运输中' };
}

export interface KuaidiQueryResult {
  ok: boolean;
  configured: boolean;
  status?: string;
  statusLabel?: string;
  latestTrace?: string;
  latestTime?: string;
  traces?: Array<{ time: string; context: string }>;
  error?: string;
}

export async function queryKuaidi100Direct(opts: {
  key: string;
  customer: string;
  trackingNo: string;
  carrier?: string;
  phone?: string;
}): Promise<KuaidiQueryResult> {
  const k = String(opts.key || '').trim();
  const c = String(opts.customer || '').trim();
  const num = String(opts.trackingNo || '').trim().toUpperCase();
  if (!k || !c) return { ok: false, configured: false, error: '未配置快递100 Key / Customer' };
  if (!num) return { ok: false, configured: true, error: '缺少快递单号' };

  const paramObj: Record<string, string> = {
    com: opts.carrier && opts.carrier !== 'auto' ? opts.carrier : '',
    num,
  };
  if (opts.phone && /\d{4,}$/.test(opts.phone.trim())) {
    paramObj.phone = opts.phone.trim();
  }
  const param = JSON.stringify(paramObj);
  const sign = md5Hex(`${param}${k}${c}`, true);
  const formBody = new URLSearchParams({ customer: c, sign, param }).toString();

  const res = await httpRequest({
    url: 'https://poll.kuaidi100.com/poll/query.do',
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody,
    timeoutMs: 10_000,
  });
  if (!res.ok) return { ok: false, configured: true, error: res.error || `HTTP ${res.status}` };

  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(res.text || '{}') as Record<string, unknown>;
  } catch {
    return { ok: false, configured: true, error: '快递100响应解析失败' };
  }

  if (data.result === false && data.returnCode && String(data.returnCode) !== '200') {
    return { ok: false, configured: true, error: String(data.message || `错误码 ${data.returnCode}`) };
  }

  const rawTraces = Array.isArray(data.data) ? (data.data as Array<Record<string, unknown>>) : [];
  const traces = rawTraces.slice(0, 12).map((t) => ({
    time: String(t.ftime || t.time || ''),
    context: String(t.context || ''),
  }));
  const latestTrace = traces[0]?.context || '';
  const latestTime = traces[0]?.time || '';
  const mapped = mapKuaidiState(String(data.state || ''), latestTrace);
  return {
    ok: true,
    configured: true,
    status: mapped.status,
    statusLabel: mapped.label,
    latestTrace,
    latestTime,
    traces,
  };
}

export async function testExpressDirect(opts: { key?: string; customer?: string }): Promise<{ ok: boolean; message: string }> {
  const k = String(opts.key || '').trim();
  const c = String(opts.customer || '').trim();
  if (!k || !c) {
    return { ok: true, message: '本地取件码与单号自动解析已启用；填写快递 100 Key/Customer 可实时刷新全链路物流' };
  }
  const param = JSON.stringify({ com: 'shunfeng', num: 'SF0000000000000' });
  const sign = md5Hex(`${param}${k}${c}`, true);
  const res = await httpRequest({
    url: 'https://poll.kuaidi100.com/poll/query.do',
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ customer: c, sign, param }).toString(),
    timeoutMs: 9000,
  });
  if (!res.ok) return { ok: false, message: res.error || `HTTP ${res.status}` };
  try {
    const j = JSON.parse(res.text || '{}') as Record<string, unknown>;
    const code = String(j.returnCode || '');
    if (code === '400' || code === '500' || /查无结果|单号不存在/.test(String(j.message || ''))) {
      return { ok: true, message: '快递 100 凭证验证成功（签名通过）' };
    }
    if (j.result === false && /key|customer|签名|参数/i.test(String(j.message || ''))) {
      return { ok: false, message: String(j.message || '凭证无效') };
    }
    return { ok: true, message: '快递 100 连接正常' };
  } catch {
    return { ok: false, message: '响应解析失败' };
  }
}
