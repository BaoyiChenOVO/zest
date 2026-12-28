import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import type { CapturedEvent, CcaSettings } from '../types/cca';
import { isWeChatEvent } from './actions';
import { extractFoodPickupFromText, extractTrackingNumbers, extractTravelFromText } from './connectors/express';
import { addShipment, createReminder, fetchReminders, fetchShipments, markPickupCollectedHub } from './hub';
import { addLedgerEntry, parsePaymentEvent } from './ledger';

const ANALYZED_KEY = 'zest.sms.analyzed.v1';
const AUTO_LEDGER_KEY = 'zest.ledger.auto.v1';
const AUTO_LEDGER_NOTIFY_KEY = 'zest.ledger.notify.v1';
const OTP_RE = /验证码|动态密码|动态码|校验码|verification code|OTP/i;

function isAutoLedgerOn(): boolean {
  try { return localStorage.getItem(AUTO_LEDGER_KEY) !== 'false'; } catch { return true; }
}

function isAutoLedgerNotifyOn(): boolean {
  try { return localStorage.getItem(AUTO_LEDGER_NOTIFY_KEY) !== 'false'; } catch { return true; }
}

function loadAnalyzedIds(): Set<string> {
  try {
    const raw = localStorage.getItem(ANALYZED_KEY);
    const arr = raw ? (JSON.parse(raw) as string[]) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveAnalyzedIds(set: Set<string>) {
  try {
    localStorage.setItem(ANALYZED_KEY, JSON.stringify(Array.from(set).slice(-400)));
  } catch {}
}

export interface ParsedBillDue {
  title: string;
  dueAtMs: number;
  note: string;
}

export function extractBillDueFromText(text: string, refMs = Date.now()): ParsedBillDue | null {
  const s = String(text || '');
  if (!s.trim() || OTP_RE.test(s)) return null;
  if (/广告|推广|退订|额度提升|借款|分期优惠|邀请|领券/.test(s)) return null;
  if (!/信用卡|账单|还款|花呗|白条|房租|电费|水费|燃气费|物业费/.test(s)) return null;

  const dateMatch = s.match(/(?:最后还款日|还款日|到期还款日|应还款日|请于|截止)[^\d]{0,8}(?:(20\d{2})\s*[年/-]\s*)?(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*[日号]?/);
  if (!dateMatch) return null;

  const now = new Date(refMs);
  const year = dateMatch[1] ? Number(dateMatch[1]) : now.getFullYear();
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const pad = (n: number) => String(n).padStart(2, '0');
  let dueAtMs = Date.parse(`${year}-${pad(month)}-${pad(day)}T10:00:00+08:00`);
  if (!dateMatch[1] && dueAtMs < refMs - 7 * 24 * 3600_000) {
    dueAtMs = Date.parse(`${year + 1}-${pad(month)}-${pad(day)}T10:00:00+08:00`);
  }
  if (!Number.isFinite(dueAtMs)) return null;

  const amtMatch = s.match(/(?:应还|账单金额|金额|共|人民币|¥)\s*([0-9]+(?:\.[0-9]{1,2})?)\s*元?/);
  const amountText = amtMatch ? `应还约 ${amtMatch[1]} 元` : '';
  let label = '账单还款';
  if (/信用卡/.test(s)) label = '信用卡还款';
  else if (/花呗/.test(s)) label = '花呗还款';
  else if (/白条/.test(s)) label = '京东白条还款';
  else if (/房租/.test(s)) label = '交房租';
  else if (/电费/.test(s)) label = '交电费';
  else if (/水费/.test(s)) label = '交水费';
  else if (/燃气/.test(s)) label = '交燃气费';
  else if (/物业/.test(s)) label = '交物业费';

  return { title: label, dueAtMs, note: amountText || s.slice(0, 60) };
}

export async function analyzePhoneEventFast(
  event: CapturedEvent,
  settings: CcaSettings,
  opts: { backfill?: boolean } = {}
): Promise<{ handled: boolean; kind?: string; changedReminders?: boolean; changedShipments?: boolean; changedLedger?: boolean }> {
  if (!event || !event.id) return { handled: false };
  const text = `${event.title || ''} ${event.body || ''}`.trim();
  if (!text || OTP_RE.test(text)) return { handled: false };

  const seen = loadAnalyzedIds();
  if (seen.has(event.id)) return { handled: false };

  const now = Date.now();
  const evTs = Number(event.timestamp || now);
  const isRecent = !opts.backfill && now - evTs < 12 * 3600_000;

  // -1. Strictly local-only auto-ledger parsing (handles WeChat Pay / Alipay / Bank notifications & SMS; NEVER sent to any LLM)
  if (isAutoLedgerOn() && (event.isPayment || event.source === 'sms')) {
    const parsedPay = parsePaymentEvent(event.body || '', {
      app: event.app,
      title: event.title,
      packageName: event.packageName,
      source: event.source,
      timestamp: evTs,
    });
    if (parsedPay) {
      seen.add(event.id);
      saveAnalyzedIds(seen);
      const ledRes = await addLedgerEntry(
        {
          direction: parsedPay.direction,
          amount: parsedPay.amount,
          merchant: parsedPay.merchant,
          category: parsedPay.category,
          account: parsedPay.account,
          note: parsedPay.note,
          source: event.source,
          occurredAt: parsedPay.occurredAt,
          rawHash: parsedPay.rawHash,
        },
        true
      );
      if (ledRes.ok && !ledRes.deduplicated && ledRes.entry && isRecent && isNativeAndroid && isAutoLedgerNotifyOn()) {
        const sign = ledRes.entry.direction === 'income' ? '+' : '-';
        ccaBridge.showLedgerNotification?.({
          entryId: ledRes.entry.id,
          title: `已记一笔 · ${ledRes.entry.category} ${sign}¥${ledRes.entry.amount.toFixed(2)}`,
          body: `${ledRes.entry.merchant}${ledRes.entry.account ? ` · ${ledRes.entry.account}` : ''}（点进改分类）`,
        }).catch(() => {});
      }
      return { handled: true, kind: 'ledger', changedLedger: Boolean(ledRes.ok && !ledRes.deduplicated) };
    }
  }

  // Hard privacy gate: non-payment WeChat messages are never analyzed here or sent to any LLM
  if (isWeChatEvent(event) || event.isPayment) return { handled: false };

  seen.add(event.id);
  saveAnalyzedIds(seen);

  let changedReminders = false;
  let changedShipments = false;

  // 0. Auto-clear collected parcels/pickups
  if (/已取件|已签收|已取出|已领取|取件成功|签收成功/.test(text)) {
    const codeM = text.match(/(?:取件码|提货码|取货码|取件号|开箱码|开柜码)[:：\s为是「【]*([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+|[A-Za-z]?[0-9]{4,8})/)
      || text.match(/(?<![0-9-])(\d{1,4}-\d{1,4}(?:-\d{2,5})?)(?![0-9-])/);
    const trackingHits = extractTrackingNumbers(text);
    const code = codeM && !/^20\d{2}-/.test(codeM[1]) ? codeM[1].toUpperCase() : '';
    if (code || trackingHits.length > 0) {
      await markPickupCollectedHub(settings, { code, trackingNo: trackingHits[0]?.trackingNo || '' });
      return { handled: true, kind: 'pickup-collected', changedShipments: true };
    }
  }

  // 1. Auto-capture courier tracking numbers
  const trackingHits = extractTrackingNumbers(text);
  if (trackingHits.length > 0) {
    const existing = await fetchShipments(settings);
    const existingNos = new Set(existing.items.map((s) => s.trackingNo.toUpperCase()));
    for (const hit of trackingHits) {
      if (existingNos.has(hit.trackingNo)) continue;
      await addShipment(settings, {
        trackingNo: hit.trackingNo,
        carrierCode: hit.carrierCode,
        carrierName: hit.carrierName,
        source: event.source || 'sms',
        smsEventId: event.id,
        note: text.slice(0, 300),
        status: 'in_transit',
        kind: 'shipment',
      });
      existingNos.add(hit.trackingNo);
      changedShipments = true;
    }
  }

  // 2. Travel tickets (12306 / Flights)
  const travel = extractTravelFromText(text, evTs);
  if (travel) {
    const noteParts = [
      travel.station ? `出发：${travel.station}` : '',
      travel.seat ? `座位：${travel.seat}` : '',
      travel.gate ? `检票/登机口：${travel.gate}` : '',
    ].filter(Boolean);
    if (travel.dueAtMs && travel.dueAtMs > now + 10 * 60_000) {
      const remList = await fetchReminders(settings);
      if (!remList.items.some((r) => r.status === 'active' && r.title === travel.title)) {
        await createReminder(settings, {
          title: travel.title,
          dueAt: travel.dueAtMs,
          leadMinutes: [1440, 120, 45],
          source: 'sms',
          category: 'travel',
          note: noteParts.join(' · ') || '记得提前出发，带好证件',
          deepLinkUrl: travel.deepLinkUrl,
          deepLinkLabel: travel.deepLinkLabel,
        });
        changedReminders = true;
      }
    }
    if (isRecent && isNativeAndroid) {
      await ccaBridge.scheduleNotification({
        id: 4_200_000 + (Math.abs(travel.code.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7)) % 5000),
        title: `行程已记下：${travel.title}`,
        body: noteParts.join(' · ') || '临近出发前会结合天气和路况提醒你',
        delaySeconds: 1,
        urgent: false,
        deepLinkUrl: travel.deepLinkUrl,
        deepLinkLabel: travel.deepLinkLabel,
        category: 'travel',
        actionMode: 'scene',
        deliverToChat: true,
      }).catch(() => {});
    }
    return { handled: true, kind: 'travel', changedReminders, changedShipments };
  }

  // 3. Bill repayment SMS
  const bill = extractBillDueFromText(text, evTs);
  if (bill && bill.dueAtMs > now + 15 * 60_000) {
    const remList = await fetchReminders(settings);
    const sameDay = new Date(bill.dueAtMs).toDateString();
    const exists = remList.items.some(
      (r) => r.status === 'active' && r.title === bill.title && new Date(r.dueAt).toDateString() === sameDay
    );
    if (!exists) {
      await createReminder(settings, {
        title: bill.title,
        dueAt: bill.dueAtMs,
        leadMinutes: [1440, 180],
        source: 'sms',
        category: 'bill',
        note: bill.note,
      });
      changedReminders = true;
    }
    if (isRecent && isNativeAndroid) {
      const dateLabel = new Date(bill.dueAtMs).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
      await ccaBridge.scheduleNotification({
        id: 4_210_000 + (Math.abs(bill.title.length * 131 + bill.dueAtMs) % 5000),
        title: `${bill.title}提醒`,
        body: `还款日 ${dateLabel}${bill.note ? ` · ${bill.note}` : ''}，到点前会再提醒你`,
        delaySeconds: 1,
        urgent: false,
        category: 'bill',
        actionMode: 'scene',
        deliverToChat: true,
      }).catch(() => {});
    }
    return { handled: true, kind: 'bill', changedReminders, changedShipments };
  }

  // 4. Food & drink pickup codes
  const food = extractFoodPickupFromText(text);
  if (food) {
    const existing = await fetchShipments(settings);
    const dup = existing.items.some(
      (s) => s.status !== 'signed' && s.pickupCode?.toUpperCase() === food.code && now - s.createdAt < 12 * 3600_000
    );
    if (!dup) {
      await addShipment(settings, {
        kind: 'food',
        pickupCode: food.code,
        carrierName: food.brand,
        station: food.store || undefined,
        label: `${food.brand} 取餐码`,
        note: food.store || text.slice(0, 80),
        source: event.source || 'sms',
      });
      changedShipments = true;
    }
    if (isRecent && isNativeAndroid) {
      await ccaBridge.showBigCodeNotification({
        brand: food.brand,
        code: food.code,
        detail: food.store || '凭码取餐',
        deepLinkUrl: food.deepLinkUrl || undefined,
        deepLinkLabel: food.deepLinkLabel || undefined,
        label: '取餐码',
      }).catch(() => {});
    }
    return { handled: true, kind: 'food', changedReminders, changedShipments };
  }

  return { handled: changedShipments, changedReminders, changedShipments };
}
