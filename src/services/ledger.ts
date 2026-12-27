import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import type { LedgerCategory, LedgerEntry, LedgerSummary } from '../types/cca';

export const LEDGER_STORAGE_KEY = 'zest.ledger.v1';

export const LEDGER_CATEGORIES: LedgerCategory[] = [
  '餐饮',
  '交通出行',
  '购物',
  '日用百货',
  '娱乐休闲',
  '住房水电',
  '医疗健康',
  '学习办公',
  '人情转账',
  '其他',
];

const CATEGORY_RULES: Array<{ category: LedgerCategory; keywords: RegExp }> = [
  {
    category: '餐饮',
    keywords: /美团外卖|饿了么|淘宝闪购|瑞幸|luckin|星巴克|喜茶|奈雪|霸王茶姬|蜜雪|古茗|茶百道|库迪|麦当劳|肯德基|kfc|汉堡王|必胜客|塔斯汀|海底捞|烧烤|火锅|麻辣烫|奶茶|咖啡|餐厅|饭店|小吃|早餐|午餐|晚餐|外卖|烘焙|面包|盒马|叮咚买菜|朴朴|小象超市/i,
  },
  {
    category: '交通出行',
    keywords: /滴滴|高德打车|t3出行|曹操出行|花小猪|网约车|出租车|地铁|公交|一卡通|12306|铁路|高铁|火车|航班|机票|携程|飞猪|去哪儿|同程|航旅|停车|加油|中石化|中石油|高速|etc|骑行|青桔|哈啰|美团单车/i,
  },
  {
    category: '购物',
    keywords: /淘宝|天猫|京东|拼多多|抖音商城|唯品会|得物|小红书商城|亚马逊|apple store|苹果|数码|服装|鞋|箱包|美妆|化妆品/i,
  },
  {
    category: '日用百货',
    keywords: /超市|便利店|7-11|全家|罗森|名创优品|屈臣氏|沃尔玛|山姆|大润发|永辉|物美|百货|日用|纸巾|洗衣/i,
  },
  {
    category: '娱乐休闲',
    keywords: /电影|淘票票|猫眼|网易云|qq音乐|spotify|bilibili|b站|爱奇艺|腾讯视频|优酷|芒果|steam|游戏|ktv|剧本杀|密室|游乐|酒吧|门票/i,
  },
  {
    category: '住房水电',
    keywords: /房租|物业|电费|水费|燃气|宽带|话费|中国移动|中国联通|中国电信|供暖|装修|宜家/i,
  },
  {
    category: '医疗健康',
    keywords: /医院|诊所|药店|药房|买药|挂号|体检|牙科|医保|美团买药|阿里健康|京东健康|健身/i,
  },
  {
    category: '学习办公',
    keywords: /书店|当当|得到|知乎|课程|培训|学费|考试|打印|文具|云服务|阿里云|腾讯云|openai|deepseek|api|会员|订阅|wps|notion/i,
  },
  {
    category: '人情转账',
    keywords: /红包|转账|aa|礼金|份子|还款|信用卡还款|花呗/i,
  },
];

export function inferLedgerCategory(text: string): LedgerCategory {
  const s = String(text || '');
  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.test(s)) return rule.category;
  }
  return '其他';
}

export interface ParsedPayment {
  direction: 'expense' | 'income';
  amountCents: number;
  amount: number;
  merchant: string;
  category: LedgerCategory;
  account: string;
  note: string;
  occurredAt: number;
  rawHash: string;
}

const OTP_RE = /验证码|动态密码|动态码|校验码|verification code|OTP/i;
const PROMO_RE = /立减金|满减券|领红包|领取红包|优惠券|体验金|额度提升|最高可借|借款|贷款|分期优惠|邀请好友|退订|广告|中奖/;

function simpleHash(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

/**
 * Pure local parser for WeChat Pay, Alipay, UnionPay, and Chinese bank SMS/notifications.
 * Never sends data to any LLM.
 */
export function parsePaymentEvent(
  text: string,
  opts: { app?: string; title?: string; packageName?: string; source?: 'notification' | 'sms'; timestamp?: number } = {}
): ParsedPayment | null {
  const raw = `${opts.title || ''} ${text || ''}`.replace(/\s+/g, ' ').trim();
  if (!raw || raw.length < 6) return null;
  if (OTP_RE.test(raw) || PROMO_RE.test(raw)) return null;

  // Reject bank statement due notices (handled by bill reminder, not a completed transaction)
  if (/最后还款日|到期还款日|账单已出|应还人民币/.test(raw) && !/消费|支付成功|支出|扣款|已付|已收|入账/.test(raw)) {
    return null;
  }

  // Must look like a real money transaction
  const isWeChatPay = /微信支付|微信收款|收款到账|支付成功/.test(raw) || (opts.packageName === 'com.tencent.mm' && /微信支付|微信收款|付款金额|支付成功|收款到账/.test(raw));
  const isAlipay = /支付宝|alipays|余额宝|花呗/.test(raw) || opts.packageName === 'com.eg.android.AlipayGphone';
  const isBankTx = /银行|尾号\s*\d{4}|云闪付|信用卡|储蓄卡/.test(raw);
  const hasTxVerb = /消费|支出|扣款|付款|已付|支付成功|交易金额|付款金额|收款|到账|入账|转入|退款|工资/.test(raw);
  if (!hasTxVerb || (!isWeChatPay && !isAlipay && !isBankTx)) return null;

  // Extract amount
  const amtPatterns = [
    /(?:付款金额|支付金额|消费金额|交易金额|收款金额|支出|扣款|付款|消费|实付|金额|入账|到账|转入|退款|人民币|RMB|CNY|[¥￥])\s*[:：]?\s*(?:人民币|RMB|CNY|[¥￥])?\s*([0-9]{1,8}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)\s*元?/i,
    /([0-9]{1,8}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)\s*元/,
  ];
  let amountNum = 0;
  for (const re of amtPatterns) {
    const m = raw.match(re);
    if (m) {
      const parsed = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(parsed) && parsed > 0 && parsed < 1_000_000) {
        amountNum = parsed;
        break;
      }
    }
  }
  if (amountNum <= 0) return null;
  const amountCents = Math.round(amountNum * 100);

  // Direction
  const isIncome = /收款|到账|入账|转入|退款|退回|发工资|薪资|收入/.test(raw) && !/消费|支出|扣款|付款|已付/.test(raw);
  const direction: 'expense' | 'income' = isIncome ? 'income' : 'expense';

  // Account / Channel
  let account = opts.app || '';
  const tailM = raw.match(/尾号\s*(\d{4})/);
  if (isWeChatPay) {
    account = '微信支付';
  } else if (isAlipay) {
    account = /花呗/.test(raw) ? '支付宝·花呗' : '支付宝';
  } else if (tailM) {
    const bankM = raw.match(/(招商|工商|建设|农业|中国|交通|平安|中信|浦发|兴业|光大|广发|民生|邮储|北京|上海)银行/);
    account = `${bankM ? bankM[1] + '银行' : (opts.app || '银行卡')}(${tailM[1]})`;
  } else if (/云闪付/.test(raw)) {
    account = '云闪付';
  }

  // Merchant extraction
  let merchant = '';
  const merchantPatterns = [
    /(?:收款方|商户|商家|对方|向)\s*[:：]?\s*([^\s，。；;、()（）【】]{2,24})/,
    /[（(]([^（）()]{2,24})[）)]\s*[。，,\s]*$/,
    /(?:在|于)\s*([^\s，。；;、]{2,22}?)\s*(?:消费|支付|付款|下单|完成)/,
  ];
  for (const re of merchantPatterns) {
    const m = raw.match(re);
    if (m && m[1]) {
      const cand = m[1].replace(/^(?:账户|您尾号\d{4}|尾号\d{4})/, '').trim();
      if (cand.length >= 2 && !/^\d+$/.test(cand) && !/人民币|元|金额|成功|余额/.test(cand)) {
        merchant = cand;
        break;
      }
    }
  }
  if (!merchant) {
    merchant = isIncome
      ? (isWeChatPay ? '微信收款' : isAlipay ? '支付宝收款' : '账户入账')
      : (isWeChatPay ? '微信支付' : isAlipay ? '支付宝消费' : '消费支出');
  }

  const category = inferLedgerCategory(`${merchant} ${raw}`);
  const occurredAt = opts.timestamp && Number.isFinite(opts.timestamp) ? opts.timestamp : Date.now();

  return {
    direction,
    amountCents,
    amount: amountCents / 100,
    merchant,
    category,
    account,
    note: raw.slice(0, 90),
    occurredAt,
    rawHash: simpleHash(`${direction}|${amountCents}|${Math.floor(occurredAt / 180_000)}|${merchant}`),
  };
}

// ------------------------------------------------------------------
// Web localStorage Fallback + Native SQLite Unified Repository
// ------------------------------------------------------------------

function loadWebLedger(): LedgerEntry[] {
  try {
    const raw = localStorage.getItem(LEDGER_STORAGE_KEY);
    const arr = raw ? (JSON.parse(raw) as LedgerEntry[]) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveWebLedger(items: LedgerEntry[]) {
  try {
    localStorage.setItem(LEDGER_STORAGE_KEY, JSON.stringify(items.slice(0, 1000)));
  } catch {}
}

export function getMonthRange(ym?: string): { startMs: number; endMs: number; label: string } {
  const now = new Date();
  let y = now.getFullYear();
  let m = now.getMonth() + 1;
  if (ym && /^\d{4}-\d{1,2}$/.test(ym.trim())) {
    const parts = ym.trim().split('-');
    y = Number(parts[0]);
    m = Number(parts[1]);
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const startMs = new Date(`${y}-${pad(m)}-01T00:00:00`).getTime();
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const endMs = new Date(`${nextY}-${pad(nextM)}-01T00:00:00`).getTime() - 1;
  return { startMs, endMs, label: `${y}-${pad(m)}` };
}

export async function addLedgerEntry(
  input: {
    direction?: 'expense' | 'income';
    amount: number;
    merchant?: string;
    category?: LedgerCategory;
    account?: string;
    note?: string;
    source?: LedgerEntry['source'];
    occurredAt?: number;
    rawHash?: string;
  },
  dedup = true
): Promise<{ ok: boolean; deduplicated?: boolean; entry?: LedgerEntry }> {
  const direction = input.direction === 'income' ? 'income' : 'expense';
  const amountCents = Math.round(Math.max(0, Number(input.amount) || 0) * 100);
  if (amountCents <= 0) return { ok: false };
  const now = Date.now();
  const occurredAt = input.occurredAt || now;
  const merchant = (input.merchant || '未命名账单').trim().slice(0, 40);
  const category = input.category && LEDGER_CATEGORIES.includes(input.category)
    ? input.category
    : inferLedgerCategory(`${merchant} ${input.note || ''}`);
  const entry: LedgerEntry = {
    id: `led-${now}-${Math.random().toString(36).slice(2, 6)}`,
    direction,
    amountCents,
    amount: amountCents / 100,
    merchant,
    category,
    account: (input.account || '').trim(),
    note: (input.note || '').trim().slice(0, 120),
    source: input.source || 'manual',
    rawHash: input.rawHash,
    occurredAt,
    createdAt: now,
  };

  if (isNativeAndroid) {
    const res = await ccaBridge.dbAddLedgerEntry({ entry, dedup });
    return { ok: Boolean(res.ok), deduplicated: res.deduplicated, entry: res.entry || entry };
  }

  const list = loadWebLedger();
  if (dedup) {
    const hit = list.find(
      (it) =>
        it.direction === entry.direction &&
        it.amountCents === entry.amountCents &&
        Math.abs(it.occurredAt - entry.occurredAt) <= 3 * 60_000
    );
    if (hit) {
      return { ok: true, deduplicated: true, entry: hit };
    }
  }
  saveWebLedger([entry, ...list]);
  return { ok: true, deduplicated: false, entry };
}

export async function updateLedgerEntry(id: string, patch: Partial<LedgerEntry>): Promise<boolean> {
  if (isNativeAndroid) {
    const res = await ccaBridge.dbUpdateLedgerEntry({ id, patch });
    return Boolean(res.ok);
  }
  const list = loadWebLedger();
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) return false;
  const cur = list[idx];
  const amountCents = patch.amountCents ?? (patch.amount !== undefined ? Math.round(patch.amount * 100) : cur.amountCents);
  list[idx] = { ...cur, ...patch, amountCents, amount: amountCents / 100 };
  saveWebLedger(list);
  return true;
}

export async function deleteLedgerEntry(id: string): Promise<boolean> {
  if (isNativeAndroid) {
    const res = await ccaBridge.dbDeleteLedgerEntry({ id });
    return Boolean(res.ok);
  }
  const list = loadWebLedger();
  const next = list.filter((x) => x.id !== id);
  if (next.length === list.length) return false;
  saveWebLedger(next);
  return true;
}

export async function queryLedgerEntries(opts: {
  startMs?: number;
  endMs?: number;
  category?: string;
  direction?: 'expense' | 'income';
  keyword?: string;
  limit?: number;
} = {}): Promise<LedgerEntry[]> {
  if (isNativeAndroid) {
    const res = await ccaBridge.dbQueryLedger(opts);
    return res.items || [];
  }
  const kw = (opts.keyword || '').trim().toLowerCase();
  return loadWebLedger()
    .filter((it) => {
      if (opts.startMs && it.occurredAt < opts.startMs) return false;
      if (opts.endMs && it.occurredAt > opts.endMs) return false;
      if (opts.category && it.category !== opts.category) return false;
      if (opts.direction && it.direction !== opts.direction) return false;
      if (kw && !`${it.merchant} ${it.category} ${it.note || ''} ${it.account || ''}`.toLowerCase().includes(kw)) return false;
      return true;
    })
    .sort((a, b) => b.occurredAt - a.occurredAt)
    .slice(0, opts.limit || 200);
}

export async function getLedgerSummary(startMs?: number, endMs?: number): Promise<LedgerSummary> {
  if (isNativeAndroid) {
    return ccaBridge.dbGetLedgerSummary({ startMs, endMs });
  }
  const items = await queryLedgerEntries({ startMs, endMs, limit: 500 });
  let expenseCents = 0;
  let incomeCents = 0;
  const catMap = new Map<LedgerCategory, number>();
  for (const it of items) {
    if (it.direction === 'income') incomeCents += it.amountCents;
    else {
      expenseCents += it.amountCents;
      catMap.set(it.category, (catMap.get(it.category) || 0) + it.amountCents);
    }
  }
  const categories = Array.from(catMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([category, amountCents]) => ({
      category,
      amountCents,
      ratio: expenseCents > 0 ? amountCents / expenseCents : 0,
    }));
  return { expenseCents, incomeCents, balanceCents: incomeCents - expenseCents, count: items.length, categories };
}

export async function formatLedgerQueryForLlm(params: {
  month?: string;
  startDate?: string;
  endDate?: string;
  category?: string;
  keyword?: string;
  direction?: 'expense' | 'income';
}): Promise<string> {
  let startMs: number | undefined;
  let endMs: number | undefined;
  let rangeLabel = '';
  if (params.startDate || params.endDate) {
    startMs = params.startDate ? new Date(`${params.startDate}T00:00:00`).getTime() : undefined;
    endMs = params.endDate ? new Date(`${params.endDate}T23:59:59`).getTime() : undefined;
    rangeLabel = `${params.startDate || '最早'} ~ ${params.endDate || '今天'}`;
  } else {
    const r = getMonthRange(params.month);
    startMs = r.startMs;
    endMs = r.endMs;
    rangeLabel = r.label;
  }
  const [summary, items] = await Promise.all([
    getLedgerSummary(startMs, endMs),
    queryLedgerEntries({
      startMs,
      endMs,
      category: params.category,
      keyword: params.keyword,
      direction: params.direction,
      limit: 20,
    }),
  ]);
  const lines = [
    `本地账本统计（${rangeLabel}）：`,
    `总支出：¥${(summary.expenseCents / 100).toFixed(2)} ｜ 总收入：¥${(summary.incomeCents / 100).toFixed(2)} ｜ 结余：¥${(summary.balanceCents / 100).toFixed(2)}（共 ${summary.count} 笔）`,
  ];
  if (summary.categories.length > 0) {
    lines.push(
      '分类支出：' +
        summary.categories
          .slice(0, 8)
          .map((c) => `${c.category} ¥${(c.amountCents / 100).toFixed(2)}(${Math.round(c.ratio * 100)}%)`)
          .join('、')
    );
  }
  if (items.length > 0) {
    lines.push('明细（最新 20 笔内）：');
    for (const it of items.slice(0, 15)) {
      const d = new Date(it.occurredAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
      const sign = it.direction === 'income' ? '+' : '-';
      lines.push(`- [${d}] ${it.merchant} · ${it.category} ${sign}¥${it.amount.toFixed(2)}${it.account ? `（${it.account}）` : ''}`);
    }
  } else {
    lines.push('该筛选条件下暂无账单记录。');
  }
  return lines.join('\n');
}

export function exportLedgerCsv(entries: LedgerEntry[]): string {
  const esc = (v: string | number | undefined) => {
    const s = String(v ?? '').replace(/"/g, '""');
    return /[",\n]/.test(s) ? `"${s}"` : s;
  };
  const header = ['时间', '收支', '金额(元)', '商户', '分类', '账户', '来源', '备注'].join(',');
  const rows = entries.map((e) =>
    [
      new Date(e.occurredAt).toLocaleString('zh-CN', { hour12: false }),
      e.direction === 'income' ? '收入' : '支出',
      e.amount.toFixed(2),
      e.merchant,
      e.category,
      e.account || '',
      e.source,
      e.note || '',
    ]
      .map(esc)
      .join(',')
  );
  return `\uFEFF${header}\n${rows.join('\n')}`;
}
