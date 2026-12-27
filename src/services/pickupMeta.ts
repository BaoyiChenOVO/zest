import type { CapturedEvent, ShipmentItem } from '../types/cca';
import { extractTrackingNumbers } from './connectors/express';

export const PICKUP_NOTES_STORAGE_KEY = 'zest.pickup.notes.v1';
const MAX_STORED_NOTES = 200;
const DAY_MS = 86_400_000;
const MATCH_WINDOW_MS = 14 * DAY_MS;

export interface RelativePickupDate {
  dayLabel: string;
  shortDayLabel: string;
  timeLabel: string;
  fullLabel: string;
  dateTimeLabel: string;
  bucket: 'today' | 'yesterday' | 'earlier';
  diffDays: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatRelativePickupDate(ts: number, nowMs = Date.now()): RelativePickupDate {
  const target = new Date(ts);
  const now = new Date(nowMs);
  const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const startOfNow = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diffDays = Math.round((startOfNow - startOfTarget) / DAY_MS);

  const y = target.getFullYear();
  const m = target.getMonth() + 1;
  const d = target.getDate();
  const timeLabel = `${pad2(target.getHours())}:${pad2(target.getMinutes())}`;

  let dayLabel: string;
  let shortDayLabel: string;
  let bucket: RelativePickupDate['bucket'];

  if (diffDays === 0) {
    dayLabel = '今天';
    shortDayLabel = '今天';
    bucket = 'today';
  } else if (diffDays === 1) {
    dayLabel = '昨天';
    shortDayLabel = '昨天';
    bucket = 'yesterday';
  } else if (diffDays === 2) {
    dayLabel = '前天';
    shortDayLabel = '前天';
    bucket = 'earlier';
  } else if (diffDays === -1) {
    dayLabel = '明天';
    shortDayLabel = '明天';
    bucket = 'today';
  } else if (y === now.getFullYear()) {
    dayLabel = `${m}月${d}日`;
    shortDayLabel = `${m}/${d}`;
    bucket = 'earlier';
  } else {
    dayLabel = `${y}/${m}/${d}`;
    shortDayLabel = `${y}/${m}/${d}`;
    bucket = 'earlier';
  }

  const fullLabel = `${dayLabel} ${timeLabel}`;
  let dateTimeLabel: string;
  if (diffDays === 0 || diffDays === 1 || diffDays === 2 || diffDays === -1) {
    dateTimeLabel = `${dayLabel} · ${m}月${d}日 ${timeLabel}`;
  } else if (y === now.getFullYear()) {
    dateTimeLabel = `${m}月${d}日 ${timeLabel}`;
  } else {
    dateTimeLabel = `${y}年${m}月${d}日 ${timeLabel}`;
  }

  return {
    dayLabel,
    shortDayLabel,
    timeLabel,
    fullLabel,
    dateTimeLabel,
    bucket,
    diffDays,
  };
}

export function stripLeadingSmsSender(text: string): string {
  const s = String(text || '').trim();
  if (!s) return '';
  return s.replace(/^\d{5,18}\s+(?=[【\[])/, '').replace(/^\d{8,18}\s+/, '').trim();
}

const PLATFORM_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: '淘宝', re: /淘宝/ },
  { name: '天猫', re: /天猫/ },
  { name: '京东', re: /京东/ },
  { name: '拼多多', re: /拼多多/ },
  { name: '抖音', re: /抖音/ },
  { name: '小红书', re: /小红书/ },
  { name: '唯品会', re: /唯品会/ },
  { name: '得物', re: /得物/ },
  { name: '美团', re: /美团/ },
  { name: '饿了么', re: /饿了么|淘宝闪购/ },
  { name: '盒马', re: /盒马/ },
  { name: '山姆', re: /山姆/ },
  { name: '小米有品', re: /小米有品/ },
  { name: '网易严选', re: /网易严选/ },
  { name: '叮咚买菜', re: /叮咚买菜/ },
];

const GENERIC_ITEM_RE = /^(?:包裹|快递|快件|快递包裹|订单|商品|外卖|取件码|取餐码|餐饮取餐|您的包裹|一个包裹|邮件|信件|货物|普通快件)$/;
const STATION_SUFFIX_RE = /(?:驿站|快递柜|外卖柜|货架|快递超市)$/;
const PURE_CODE_OR_PHONE_RE = /^[A-Za-z0-9\-_+#\s]+$/;
const URL_RE = /https?:\/\//i;

const GOODS_REGEXES: RegExp[] = [
  /(?:商品|货品|托寄物|快件内容|物品|餐品|内含|内装)[:：\s为是「『【“"]*([^，。,;；\n」』】”"（(]{2,28})/,
  /(?:您购买的|购买的|所购|订购的|您点的|下单的)[「『【“"]?([^，。,;；\n」』】”"（(]{2,28})/,
  /(?:包裹|快件|订单|取餐码[A-Za-z0-9-]*)[（(「『]([^）)」』\n]{2,26})[）)」』]/,
];

function sanitizeItemCandidate(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^[「『【“"'（(\s:：]+/, '')
    .replace(/[」』】”"'）)\s,.。，、!！;；:：]+$/, '')
    .replace(/(?:已发出|已发货|已揽收|已到达|已派送|已签收|已出库|已寄出|已打包|已制作完成|正在派送|正在配送|即将送达)$/, '')
    .replace(/[」』】”"'）)\s,.。，、!！;；:：]+$/, '')
    .replace(/\s+/g, ' ');
  if (!cleaned || cleaned.length < 2) return '';
  if (cleaned.length > 28) return cleaned.slice(0, 28);
  if (GENERIC_ITEM_RE.test(cleaned)) return '';
  if (STATION_SUFFIX_RE.test(cleaned)) return '';
  if (URL_RE.test(cleaned)) return '';
  if (PURE_CODE_OR_PHONE_RE.test(cleaned) && /\d{4,}/.test(cleaned)) return '';
  if (/^(?:请|凭|已|在|到|前往|联系|如有|拒收|退订|尾号|取件|取餐)/.test(cleaned)) return '';
  return cleaned;
}

export interface ExtractedGoodsInfo {
  itemName: string;
  platform: string;
  trackingNo: string;
  trackingTail: string;
}

export function extractGoodsFromText(text: string): ExtractedGoodsInfo {
  const s = stripLeadingSmsSender(text);
  if (!s) return { itemName: '', platform: '', trackingNo: '', trackingTail: '' };

  const platformHit = PLATFORM_PATTERNS.find((p) => p.re.test(s));
  const platform = platformHit ? platformHit.name : '';

  const trackingHits = extractTrackingNumbers(s);
  const trackingNo = trackingHits[0]?.trackingNo || '';

  let trackingTail = '';
  if (trackingNo.length >= 4) {
    trackingTail = trackingNo.slice(-4).toUpperCase();
  } else {
    const tailMatch = s.match(/(?:运单|快递|包裹|单号)?尾号[:：\s为是]*([A-Za-z0-9]{4})\b/i);
    if (tailMatch?.[1]) {
      trackingTail = tailMatch[1].toUpperCase();
    }
  }

  let itemName = '';
  for (const re of GOODS_REGEXES) {
    const m = s.match(re);
    if (m?.[1]) {
      const candidate = sanitizeItemCandidate(m[1]);
      if (candidate) {
        itemName = candidate;
        break;
      }
    }
  }

  return { itemName, platform, trackingNo, trackingTail };
}

function isRealTrackingNo(trackingNo?: string): boolean {
  const t = String(trackingNo || '').trim().toUpperCase();
  return Boolean(t && !t.startsWith('PICKUP-') && !t.startsWith('MANUAL-'));
}

export function getPickupNoteKey(opts: { id: string; code?: string; trackingNo?: string }): string {
  if (isRealTrackingNo(opts.trackingNo)) {
    return `track:${String(opts.trackingNo).trim().toUpperCase()}`;
  }
  const code = String(opts.code || '').trim().toUpperCase();
  if (code) {
    return `code:${code}`;
  }
  return `id:${opts.id}`;
}

export function loadPickupNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(PICKUP_NOTES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        out[k] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function savePickupNote(key: string, note: string): Record<string, string> {
  const next = loadPickupNotes();
  const trimmed = String(note || '').trim();
  if (!trimmed) {
    delete next[key];
  } else {
    delete next[key];
    next[key] = trimmed;
  }
  const keys = Object.keys(next);
  if (keys.length > MAX_STORED_NOTES) {
    for (const oldKey of keys.slice(0, keys.length - MAX_STORED_NOTES)) {
      delete next[oldKey];
    }
  }
  try {
    localStorage.setItem(PICKUP_NOTES_STORAGE_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

function isNonGenericLabel(label?: string, carrier?: string): string {
  const l = String(label || '').trim();
  if (!l) return '';
  if (GENERIC_ITEM_RE.test(l)) return '';
  if (carrier && l === carrier.trim()) return '';
  if (/(?:取餐码|取件码)$/.test(l)) return '';
  return l;
}

function isPrivateWeChatEvent(ev: CapturedEvent): boolean {
  if (ev.noLlm) return true;
  if (ev.packageName === 'com.tencent.mm') return true;
  if (ev.app === '微信') return true;
  return false;
}

export interface ResolvePickupDetailOptions {
  id: string;
  code?: string;
  trackingNo?: string;
  smsEventId?: string;
  label?: string;
  carrier?: string;
  title?: string;
  body?: string;
  timestamp: number;
  events: CapturedEvent[];
  shipments: ShipmentItem[];
  customNotes: Record<string, string>;
}

export interface PickupResolvedDetail {
  noteKey: string;
  itemName: string;
  itemSource: 'custom' | 'label' | 'parsed' | 'matched' | 'none';
  platform: string;
  trackingNo: string;
  trackingTail: string;
  fullBody: string;
  matchedSummary: string;
}

export function resolvePickupDetail(opts: ResolvePickupDetailOptions): PickupResolvedDetail {
  const explicitTrackingNo = isRealTrackingNo(opts.trackingNo)
    ? String(opts.trackingNo).trim().toUpperCase()
    : '';
  const codeUpper = String(opts.code || '').trim().toUpperCase();
  const rawBody = stripLeadingSmsSender(opts.body || '');
  const rawTitle = stripLeadingSmsSender(opts.title || '');
  const combinedText = [rawTitle, rawBody].filter(Boolean).join(' ');

  const extracted = extractGoodsFromText(combinedText);
  let trackingNo = explicitTrackingNo || extracted.trackingNo;
  let trackingTail = (trackingNo.length >= 4 ? trackingNo.slice(-4).toUpperCase() : '') || extracted.trackingTail;
  let platform = extracted.platform;

  const noteKey = getPickupNoteKey({ id: opts.id, code: opts.code, trackingNo });

  // Resolve full untruncated body if linked to a captured SMS/notification event
  let fullBody = rawBody;
  if (opts.events.length > 0) {
    let linkedEv: CapturedEvent | undefined;
    if (opts.smsEventId) {
      linkedEv = opts.events.find((ev) => ev.id === opts.smsEventId && !isPrivateWeChatEvent(ev));
    }
    if (!linkedEv && trackingNo) {
      linkedEv = opts.events.find(
        (ev) => !isPrivateWeChatEvent(ev) && String(ev.body || '').toUpperCase().includes(trackingNo)
      );
    }
    if (linkedEv) {
      const cleanedEvBody = stripLeadingSmsSender(linkedEv.body || '');
      if (cleanedEvBody.length > fullBody.length) {
        fullBody = cleanedEvBody;
      }
      if (!platform) {
        platform = extractGoodsFromText(`${linkedEv.title || ''} ${cleanedEvBody}`).platform;
      }
    }
  }

  let itemName = '';
  let itemSource: PickupResolvedDetail['itemSource'] = 'none';
  let matchedSummary = '';

  const customNote = opts.customNotes[noteKey]?.trim() || '';
  const labelClean = isNonGenericLabel(opts.label, opts.carrier);

  if (customNote) {
    itemName = customNote;
    itemSource = 'custom';
  } else if (labelClean) {
    itemName = labelClean;
    itemSource = 'label';
  } else if (extracted.itemName) {
    itemName = extracted.itemName;
    itemSource = 'parsed';
  } else {
    // Try cross-matching shipments first
    for (const s of opts.shipments) {
      if (s.id === opts.id) continue;
      const sTrack = isRealTrackingNo(s.trackingNo) ? s.trackingNo.trim().toUpperCase() : '';
      const sCode = String(s.pickupCode || '').trim().toUpperCase();
      const sameCode = Boolean(codeUpper && sCode && codeUpper === sCode);
      const sameTrack = Boolean(trackingNo && sTrack && trackingNo === sTrack);
      const sameTail = Boolean(!trackingNo && trackingTail && sTrack && sTrack.endsWith(trackingTail));
      if (!sameCode && !sameTrack && !sameTail) continue;

      if (!trackingNo && sTrack) {
        trackingNo = sTrack;
        trackingTail = sTrack.slice(-4).toUpperCase();
      }
      const sLabel = isNonGenericLabel(s.label, s.carrierName);
      if (sLabel) {
        itemName = sLabel;
        itemSource = 'matched';
        matchedSummary = stripLeadingSmsSender(s.latestTrace || s.label || '');
        break;
      }
      const sTraceGoods = extractGoodsFromText(s.latestTrace || '');
      if (sTraceGoods.itemName) {
        itemName = sTraceGoods.itemName;
        itemSource = 'matched';
        matchedSummary = stripLeadingSmsSender(s.latestTrace || '');
        if (!platform && sTraceGoods.platform) platform = sTraceGoods.platform;
        break;
      }
    }

    // Try cross-matching non-WeChat captured events within ±14 days
    if (!itemName && (trackingNo || trackingTail)) {
      for (const ev of opts.events) {
        if (ev.id === opts.id || ev.id === opts.smsEventId) continue;
        if (isPrivateWeChatEvent(ev)) continue;
        if (Math.abs((ev.timestamp || 0) - opts.timestamp) > MATCH_WINDOW_MS) continue;

        const evCleaned = stripLeadingSmsSender(`${ev.title || ''} ${ev.body || ''}`);
        const evUpper = evCleaned.toUpperCase();
        const hit = (trackingNo && evUpper.includes(trackingNo))
          || (trackingTail && evUpper.includes(trackingTail));
        if (!hit) continue;

        const evGoods = extractGoodsFromText(evCleaned);
        if (!platform && evGoods.platform) platform = evGoods.platform;
        if (!trackingNo && evGoods.trackingNo) {
          trackingNo = evGoods.trackingNo;
          trackingTail = evGoods.trackingTail;
        }
        if (evGoods.itemName) {
          itemName = evGoods.itemName;
          itemSource = 'matched';
          matchedSummary = stripLeadingSmsSender(ev.body || '');
          break;
        }
        if (!matchedSummary && ev.body) {
          matchedSummary = stripLeadingSmsSender(ev.body);
        }
      }
    }
  }

  return {
    noteKey,
    itemName,
    itemSource,
    platform,
    trackingNo,
    trackingTail,
    fullBody,
    matchedSummary,
  };
}
