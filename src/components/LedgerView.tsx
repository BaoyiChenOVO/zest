import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type { CcaSettings, LedgerCategory, LedgerEntry, LedgerSummary } from '../types/cca';
import {
  addLedgerEntry,
  deleteLedgerEntry,
  exportLedgerCsv,
  formatLedgerQueryForLlm,
  getLedgerSummary,
  getMonthRange,
  LEDGER_CATEGORIES,
  queryLedgerEntries,
  updateLedgerEntry,
} from '../services/ledger';
import { streamOpenClawChat } from '../services/openclaw';
import { MarkdownContent } from './MarkdownContent';

interface LedgerViewProps {
  refreshSignal?: number;
  settings: CcaSettings;
  onToast: (msg: string) => void;
}

const AUTO_LEDGER_KEY = 'zest.ledger.auto.v1';
const AUTO_LEDGER_NOTIFY_KEY = 'zest.ledger.notify.v1';

export function isAutoLedgerEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_LEDGER_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function isAutoLedgerNotifyEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_LEDGER_NOTIFY_KEY) !== 'false';
  } catch {
    return true;
  }
}

function shiftMonth(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function currentMonthYm(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function fmtMoney(cents: number): string {
  return (cents / 100).toFixed(2);
}

function fmtDayHeader(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return '今天';
  const y = new Date(now.getTime() - 86_400_000);
  if (d.toDateString() === y.toDateString()) return '昨天';
  return d.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
}

export const LedgerView: React.FC<LedgerViewProps> = ({ refreshSignal = 0, settings, onToast }) => {
  const [month, setMonth] = useState<string>(() => currentMonthYm());
  const [keyword, setKeyword] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [summary, setSummary] = useState<LedgerSummary>({
    expenseCents: 0,
    incomeCents: 0,
    balanceCents: 0,
    count: 0,
    categories: [],
  });
  const [loading, setLoading] = useState(true);
  const [autoEnabled, setAutoEnabled] = useState(() => isAutoLedgerEnabled());
  const [notifyEnabled, setNotifyEnabled] = useState(() => isAutoLedgerNotifyEnabled());

  // Inline AI analysis state (never jumps into or interjects main/side chat)
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisText, setAnalysisText] = useState('');
  const [analysisError, setAnalysisError] = useState('');
  const analysisAbortRef = useRef<{ abort: () => void } | null>(null);
  const analysisRunIdRef = useRef(0);

  const stopAnalysis = useCallback(() => {
    analysisRunIdRef.current += 1;
    analysisAbortRef.current?.abort();
    analysisAbortRef.current = null;
    setAnalysisLoading(false);
  }, []);

  useEffect(() => {
    stopAnalysis();
    setAnalysisOpen(false);
    setAnalysisText('');
    setAnalysisError('');
  }, [month, stopAnalysis]);

  useEffect(() => {
    return () => {
      analysisAbortRef.current?.abort();
      analysisAbortRef.current = null;
    };
  }, []);

  const handleRunAnalysis = useCallback(async () => {
    if (summary.count === 0) {
      onToast('当前月份还没有账单记录，记几笔后再来分析吧');
      return;
    }
    stopAnalysis();
    const runId = analysisRunIdRef.current;
    setAnalysisOpen(true);
    setAnalysisLoading(true);
    setAnalysisText('');
    setAnalysisError('');

    try {
      const ledgerText = await formatLedgerQueryForLlm({ month });
      if (analysisRunIdRef.current !== runId) return;
      const prompt = [
        `请基于以下 ${month} 的本地账本数据，直接在账本页给我一份简洁、实用的消费复盘（不超过 300 字）：`,
        '1. 消费结构与占比最高的分类亮点；',
        '2. 值得注意的花销模式；',
        '3. 2~3 条具体可执行的省钱建议。',
        '',
        ledgerText,
      ].join('\n');

      let acc = '';
      const handle = streamOpenClawChat(
        [
          {
            id: `ledger-u-${Date.now()}`,
            role: 'user',
            content: prompt,
            createdAt: Date.now(),
          },
        ],
        { ...settings, sessionKey: 'zest-ledger-review' },
        {
          onDelta: (chunk) => {
            if (analysisRunIdRef.current !== runId) return;
            acc += chunk;
            setAnalysisText(acc);
          },
          onDone: () => {
            if (analysisRunIdRef.current !== runId) return;
            analysisAbortRef.current = null;
            setAnalysisLoading(false);
          },
          onError: (msg) => {
            if (analysisRunIdRef.current !== runId) return;
            analysisAbortRef.current = null;
            setAnalysisLoading(false);
            setAnalysisError(msg || '分析失败，请稍后重试');
          },
        }
      );
      analysisAbortRef.current = handle;
    } catch (err) {
      if (analysisRunIdRef.current !== runId) return;
      setAnalysisLoading(false);
      setAnalysisError(err instanceof Error ? err.message : '读取账本失败');
    }
  }, [month, onToast, settings, stopAnalysis, summary.count]);

  // Add/Edit modal state
  const [editing, setEditing] = useState<LedgerEntry | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [formDir, setFormDir] = useState<'expense' | 'income'>('expense');
  const [formAmount, setFormAmount] = useState('');
  const [formMerchant, setFormMerchant] = useState('');
  const [formCategory, setFormCategory] = useState<LedgerCategory>('餐饮');
  const [formAccount, setFormAccount] = useState('');
  const [formNote, setFormNote] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const { startMs, endMs } = getMonthRange(month);
      const [sum, list] = await Promise.all([
        getLedgerSummary(startMs, endMs),
        queryLedgerEntries({
          startMs,
          endMs,
          category: categoryFilter || undefined,
          keyword: keyword.trim() || undefined,
          limit: 300,
        }),
      ]);
      setSummary(sum);
      setEntries(list);
    } finally {
      setLoading(false);
    }
  }, [month, categoryFilter, keyword]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshSignal]);

  const grouped = useMemo(() => {
    const map = new Map<string, { label: string; expenseCents: number; items: LedgerEntry[] }>();
    for (const it of entries) {
      const d = new Date(it.occurredAt);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      let g = map.get(key);
      if (!g) {
        g = { label: fmtDayHeader(it.occurredAt), expenseCents: 0, items: [] };
        map.set(key, g);
      }
      g.items.push(it);
      if (it.direction === 'expense') g.expenseCents += it.amountCents;
    }
    return Array.from(map.values());
  }, [entries]);

  const openAddForm = () => {
    setEditing(null);
    setFormDir('expense');
    setFormAmount('');
    setFormMerchant('');
    setFormCategory('餐饮');
    setFormAccount('');
    setFormNote('');
    setShowAdd(true);
  };

  const openEditForm = (entry: LedgerEntry) => {
    setEditing(entry);
    setFormDir(entry.direction);
    setFormAmount(entry.amount.toFixed(2));
    setFormMerchant(entry.merchant);
    setFormCategory(entry.category);
    setFormAccount(entry.account || '');
    setFormNote(entry.note || '');
    setShowAdd(true);
  };

  const handleSaveForm = async () => {
    const amt = Number(formAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onToast('请输入大于 0 的金额');
      return;
    }
    if (editing) {
      const ok = await updateLedgerEntry(editing.id, {
        direction: formDir,
        amount: amt,
        merchant: formMerchant.trim() || '未命名账单',
        category: formCategory,
        account: formAccount.trim(),
        note: formNote.trim(),
      });
      if (ok) {
        onToast('已更新账单');
        setShowAdd(false);
        loadData();
      }
    } else {
      const res = await addLedgerEntry(
        {
          direction: formDir,
          amount: amt,
          merchant: formMerchant.trim() || '手动记账',
          category: formCategory,
          account: formAccount.trim(),
          note: formNote.trim(),
          source: 'manual',
          occurredAt: Date.now(),
        },
        false
      );
      if (res.ok) {
        onToast('已记一笔');
        setShowAdd(false);
        loadData();
      }
    }
  };

  const handleDelete = async (id: string) => {
    const ok = await deleteLedgerEntry(id);
    if (ok) {
      onToast('已删除');
      setShowAdd(false);
      loadData();
    }
  };

  const handleExportCsv = () => {
    if (entries.length === 0) {
      onToast('当前月份暂无账单可导出');
      return;
    }
    const csv = exportLedgerCsv(entries);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zest-ledger-${month}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast(`已导出 ${month} CSV`);
  };

  const toggleAuto = () => {
    const next = !autoEnabled;
    setAutoEnabled(next);
    try { localStorage.setItem(AUTO_LEDGER_KEY, next ? 'true' : 'false'); } catch {}
    onToast(next ? '已开启支付通知/短信自动记账' : '已暂停自动记账');
  };

  const toggleNotify = () => {
    const next = !notifyEnabled;
    setNotifyEnabled(next);
    try { localStorage.setItem(AUTO_LEDGER_NOTIFY_KEY, next ? 'true' : 'false'); } catch {}
    onToast(next ? '自动记账后将弹静默撤销提示' : '已改为完全静默入账');
  };

  return (
    <div className="flex flex-col gap-3.5 px-4 pt-3 pb-24 max-w-[600px] mx-auto w-full">
      {/* Month Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="cca-icon-btn w-8 h-8"
            onClick={() => setMonth((m) => shiftMonth(m, -1))}
            aria-label="上个月"
          >
            <ChevronLeft size={16} />
          </button>
          <div className="text-[16px] font-semibold text-[var(--text)] min-w-[82px] text-center">
            {month}
          </div>
          <button
            type="button"
            className="cca-icon-btn w-8 h-8"
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
            aria-label="下个月"
          >
            <ChevronRight size={16} />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="cca-btn-ghost py-1.5 px-2.5 text-[12px]"
            onClick={handleExportCsv}
          >
            <Download size={13} />
            CSV
          </button>
          <button
            type="button"
            className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
            onClick={openAddForm}
          >
            <Plus size={14} />
            记一笔
          </button>
        </div>
      </div>

      {/* Monthly Summary Card */}
      <div className="cca-card p-4 flex flex-col gap-3">
        <div className="grid grid-cols-3 gap-2">
          <div>
            <div className="text-[11.5px] text-[var(--text-faint)]">本月支出</div>
            <div className="text-[20px] font-bold text-[var(--text)] mt-0.5 tabular-nums">
              ¥{fmtMoney(summary.expenseCents)}
            </div>
          </div>
          <div>
            <div className="text-[11.5px] text-[var(--text-faint)]">本月收入</div>
            <div className="text-[17px] font-semibold text-[var(--ok)] mt-1 tabular-nums">
              ¥{fmtMoney(summary.incomeCents)}
            </div>
          </div>
          <div>
            <div className="text-[11.5px] text-[var(--text-faint)]">结余 / 笔数</div>
            <div className="text-[15px] font-semibold text-[var(--text-muted)] mt-1 tabular-nums">
              ¥{fmtMoney(summary.balanceCents)}
              <span className="text-[11px] font-normal text-[var(--text-faint)] ml-1">({summary.count})</span>
            </div>
          </div>
        </div>

        {summary.categories.length > 0 && (
          <div className="flex flex-col gap-1.5 pt-2 border-t border-[var(--border)]">
            {summary.categories.slice(0, 5).map((cat) => (
              <button
                key={cat.category}
                type="button"
                className="flex items-center gap-2 bg-transparent border-0 p-0 text-left w-full"
                onClick={() => setCategoryFilter((cur) => (cur === cat.category ? '' : cat.category))}
              >
                <span className={`text-[12px] w-[58px] shrink-0 ${categoryFilter === cat.category ? 'font-semibold text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}>
                  {cat.category}
                </span>
                <div className="flex-1 h-2 rounded-full bg-[var(--surface-elevated)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--accent)]"
                    style={{ width: `${Math.max(4, Math.round(cat.ratio * 100))}%` }}
                  />
                </div>
                <span className="text-[11.5px] text-[var(--text-muted)] w-[66px] text-right tabular-nums shrink-0">
                  ¥{fmtMoney(cat.amountCents)}
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)] text-[11.5px]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={`px-2.5 py-1 rounded-full border text-[11.5px] ${
                autoEnabled
                  ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                  : 'bg-transparent border-[var(--border)] text-[var(--text-faint)]'
              }`}
              onClick={toggleAuto}
            >
              自动记账：{autoEnabled ? '开' : '关'}
            </button>
            <button
              type="button"
              className={`px-2.5 py-1 rounded-full border text-[11.5px] ${
                notifyEnabled
                  ? 'bg-[var(--surface-elevated)] border-[var(--border)] text-[var(--text)]'
                  : 'bg-transparent border-[var(--border)] text-[var(--text-faint)]'
              }`}
              onClick={toggleNotify}
            >
              入账提示：{notifyEnabled ? '静默可撤销' : '关闭'}
            </button>
          </div>
          <button
            type="button"
            className="inline-flex items-center gap-1 bg-transparent border-0 text-[var(--accent)] text-[11.5px] font-medium p-0"
            onClick={() => {
              void handleRunAnalysis();
            }}
          >
            <Sparkles size={12} />
            {analysisLoading ? '分析中…' : 'AI 消费分析'}
          </button>
        </div>
      </div>

      {/* Inline AI Analysis Card */}
      {analysisOpen && (
        <div className="cca-card p-4 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
            <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--text)]">
              <Sparkles size={14} className="text-[var(--accent)]" />
              {month} 消费分析
            </span>
            <div className="flex items-center gap-1.5">
              {analysisLoading ? (
                <button
                  type="button"
                  className="cca-btn-ghost py-1 px-2 text-[11.5px]"
                  onClick={stopAnalysis}
                >
                  <Square size={11} fill="currentColor" />
                  停止
                </button>
              ) : (
                <button
                  type="button"
                  className="cca-btn-ghost py-1 px-2 text-[11.5px]"
                  onClick={() => {
                    void handleRunAnalysis();
                  }}
                >
                  重新分析
                </button>
              )}
              <button
                type="button"
                aria-label="收起分析"
                className="cca-icon-btn w-7 h-7"
                onClick={() => {
                  stopAnalysis();
                  setAnalysisOpen(false);
                }}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {analysisError ? (
            <div className="text-[12.5px] text-[var(--danger)] leading-relaxed">{analysisError}</div>
          ) : analysisText ? (
            <div className="text-[13px] leading-relaxed text-[var(--text)]">
              <MarkdownContent content={analysisText} streaming={analysisLoading} />
            </div>
          ) : (
            <div className="text-[12.5px] text-[var(--text-faint)] py-1">
              正在根据本地 SQLite 账本生成 {month} 消费分析…
            </div>
          )}
        </div>
      )}

      {/* Privacy note */}
      <div className="text-[11.5px] text-[var(--text-faint)] px-1 leading-relaxed">
        微信支付、支付宝、云闪付及银行动账短信均只在手机本地正则解析并存入 SQLite，微信普通聊天内容绝不读取、不上传大模型。
      </div>

      {/* Search & Category Filter */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-faint)]" />
          <input
            type="text"
            className="cca-field text-[13px] pl-8 py-2"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索商户、备注或分类…"
          />
        </div>
        {categoryFilter && (
          <button
            type="button"
            className="cca-btn-ghost py-2 px-2.5 text-[12px] shrink-0"
            onClick={() => setCategoryFilter('')}
          >
            {categoryFilter} <X size={12} />
          </button>
        )}
      </div>

      {/* Grouped Entries List */}
      {loading ? (
        <div className="text-center py-10 text-[13px] text-[var(--text-faint)]">加载账本中…</div>
      ) : grouped.length === 0 ? (
        <div className="cca-card p-8 text-center flex flex-col items-center gap-2">
          <Wallet size={28} className="text-[var(--text-faint)]" />
          <div className="text-[14px] text-[var(--text)] font-medium">这个月还没有账单记录</div>
          <div className="text-[12px] text-[var(--text-faint)]">
            开启通知监听后会自动记录微信支付/支付宝/银行消费，也可以点「记一笔」或在对话里直接说「刚买咖啡花了 19.9」
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {grouped.map((group) => (
            <div key={group.label} className="cca-card overflow-hidden">
              <div className="px-3.5 py-2 flex items-center justify-between bg-[var(--surface-elevated)] text-[12px] text-[var(--text-muted)]">
                <span>{group.label}</span>
                {group.expenseCents > 0 && <span className="tabular-nums">支 ¥{fmtMoney(group.expenseCents)}</span>}
              </div>
              <div className="divide-y divide-[var(--border)]">
                {group.items.map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 bg-transparent border-0 text-left hover:bg-[var(--surface-elevated)]/60"
                    onClick={() => openEditForm(it)}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-medium text-[var(--text)] truncate">{it.merchant}</div>
                      <div className="text-[11.5px] text-[var(--text-faint)] flex items-center gap-1.5 mt-0.5 truncate">
                        <span className="px-1.5 py-0.2 rounded bg-[var(--surface-elevated)] text-[var(--text-muted)]">
                          {it.category}
                        </span>
                        {it.account && <span>{it.account}</span>}
                        <span>
                          {new Date(it.occurredAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
                        </span>
                      </div>
                    </div>
                    <div
                      className={`text-[14.5px] font-semibold tabular-nums shrink-0 ${
                        it.direction === 'income' ? 'text-[var(--ok)]' : 'text-[var(--text)]'
                      }`}
                    >
                      {it.direction === 'income' ? '+' : '-'}¥{it.amount.toFixed(2)}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add / Edit Modal */}
      {showAdd && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-3"
          onClick={() => setShowAdd(false)}
        >
          <div
            className="cca-card w-full max-w-[420px] p-4 flex flex-col gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="text-[15px] font-semibold text-[var(--text)]">
                {editing ? '编辑账单' : '记一笔'}
              </div>
              <button type="button" className="cca-icon-btn w-7 h-7" onClick={() => setShowAdd(false)}>
                <X size={15} />
              </button>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                className={`flex-1 py-1.5 rounded-xl text-[13px] border ${
                  formDir === 'expense'
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                    : 'bg-transparent border-[var(--border)] text-[var(--text-muted)]'
                }`}
                onClick={() => setFormDir('expense')}
              >
                支出
              </button>
              <button
                type="button"
                className={`flex-1 py-1.5 rounded-xl text-[13px] border ${
                  formDir === 'income'
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                    : 'bg-transparent border-[var(--border)] text-[var(--text-muted)]'
                }`}
                onClick={() => setFormDir('income')}
              >
                收入
              </button>
            </div>

            <input
              type="number"
              step="0.01"
              className="cca-field text-[16px] font-semibold tabular-nums"
              value={formAmount}
              onChange={(e) => setFormAmount(e.target.value)}
              placeholder="金额（元）"
            />
            <input
              type="text"
              className="cca-field text-[13px]"
              value={formMerchant}
              onChange={(e) => setFormMerchant(e.target.value)}
              placeholder="商户或项目（如 瑞幸咖啡）"
            />
            <div className="flex flex-wrap gap-1.5">
              {LEDGER_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`px-2.5 py-1 rounded-full text-[12px] border ${
                    formCategory === cat
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                      : 'bg-transparent border-[var(--border)] text-[var(--text-muted)]'
                  }`}
                  onClick={() => setFormCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
            <input
              type="text"
              className="cca-field text-[13px]"
              value={formAccount}
              onChange={(e) => setFormAccount(e.target.value)}
              placeholder="账户/渠道（可选，如 微信支付）"
            />
            <input
              type="text"
              className="cca-field text-[13px]"
              value={formNote}
              onChange={(e) => setFormNote(e.target.value)}
              placeholder="备注（可选）"
            />

            <div className="flex items-center justify-between gap-2 pt-1">
              {editing ? (
                <button
                  type="button"
                  className="cca-btn-ghost text-[var(--danger)] py-2 px-3 text-[12.5px]"
                  onClick={() => handleDelete(editing.id)}
                >
                  <Trash2 size={14} />
                  删除
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                className="cca-btn-primary py-2 px-5 text-[13px]"
                onClick={handleSaveForm}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
