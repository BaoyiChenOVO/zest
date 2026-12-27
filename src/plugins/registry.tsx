import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Bell, Calendar, Copy, Package, Plus, RefreshCw, Trash2, Truck } from 'lucide-react';
import { ccaBridge } from '../bridge/ccaBridge';
import { prefersReducedMotion } from '../hooks/useAnimatedPresence';
import type {
  CalendarEventItem,
  CapturedEvent,
  CustomPluginItem,
  ShipmentItem,
} from '../types/cca';
import { extractPickupCodes, isWeChatEvent, type PickupInfo } from '../services/actions';

export interface CcaPluginContext {
  events: CapturedEvent[];
  calendarEvents: CalendarEventItem[];
  collectedPickups: string[];
  shipments?: ShipmentItem[];
  onRefreshShipments?: () => void;
  onAddShipment?: (payload: { trackingNo?: string; pickupCode?: string; label?: string }) => void;
  onMarkPickupCollected: (eventId: string, code?: string) => void;
  onSendPrompt: (text: string) => void;
  onJumpTab: (tab: 'home' | 'feed' | 'tasks' | 'approvals', section?: string) => void;
  onRefreshInbox: () => void;
  onToast: (msg: string) => void;
}

export interface CcaPluginDefinition {
  id: string;
  render: (ctx: CcaPluginContext) => React.ReactNode | null;
}

function formatShortTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatDayBucket(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

interface PendingPickupEntry extends PickupInfo {
  ev: CapturedEvent;
  label?: string;
  isFromChat?: boolean;
}

const LOCKER_EXPIRE_MS = 18 * 3600_000;
const PARCEL_EXPIRE_MS = 14 * 24 * 3600_000;
const SWIPE_ACTION_WIDTH = 78;

const SwipeToDeleteRow: React.FC<{
  rowKey: string;
  openRowKey: string | null;
  onOpenChange: (key: string | null) => void;
  onDelete: () => void;
  ariaLabel: string;
  children: React.ReactNode;
}> = ({ rowKey, openRowKey, onOpenChange, onDelete, ariaLabel, children }) => {
  const isOpen = openRowKey === rowKey;
  const rowRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const actionRef = useRef<HTMLButtonElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);

  const [removing, setRemoving] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [armed, setArmed] = useState(false);

  const hideActionTimerRef = useRef<number | null>(null);
  const collapseTimerRef = useRef<number | null>(null);
  const deleteTimerRef = useRef<number | null>(null);
  const suppressClickTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const deletingRef = useRef(false);
  const gestureRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    startTime: number;
    baseOffset: number;
    curOffset: number;
    axis: 'none' | 'h' | 'v';
    armed: boolean;
    width: number;
  }>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    baseOffset: 0,
    curOffset: 0,
    axis: 'none',
    armed: false,
    width: 320,
  });

  const clearHideTimer = () => {
    if (hideActionTimerRef.current !== null) {
      window.clearTimeout(hideActionTimerRef.current);
      hideActionTimerRef.current = null;
    }
  };

  const applyOffset = (x: number, immediate: boolean) => {
    const el = contentRef.current;
    if (!el) return;
    if (immediate) {
      el.setAttribute('data-dragging', 'true');
    } else {
      el.removeAttribute('data-dragging');
    }
    el.style.transform = `translate3d(${x}px, 0, 0)`;
  };

  const scheduleHideAction = () => {
    clearHideTimer();
    hideActionTimerRef.current = window.setTimeout(() => {
      hideActionTimerRef.current = null;
      if (!gestureRef.current.active && !deletingRef.current && gestureRef.current.curOffset === 0) {
        setRevealed(false);
        setArmed(false);
      }
    }, prefersReducedMotion() ? 0 : 250);
  };

  useEffect(() => {
    return () => {
      clearHideTimer();
      if (collapseTimerRef.current !== null) {
        window.clearTimeout(collapseTimerRef.current);
      }
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
      }
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (gestureRef.current.active || deletingRef.current) return;
    if (isOpen) {
      clearHideTimer();
      setRevealed(true);
      setArmed(false);
      gestureRef.current.curOffset = -SWIPE_ACTION_WIDTH;
      applyOffset(-SWIPE_ACTION_WIDTH, false);
    } else {
      gestureRef.current.curOffset = 0;
      applyOffset(0, false);
      scheduleHideAction();
    }
  }, [isOpen]);

  const triggerDelete = () => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    clearHideTimer();
    setRevealed(true);
    setArmed(true);
    if (labelRef.current) labelRef.current.textContent = '删去';
    onOpenChange(null);

    const width = rowRef.current?.offsetWidth || 340;
    const reduced = prefersReducedMotion();
    applyOffset(-width - 12, reduced);

    const collapseDelay = reduced ? 0 : 120;
    const finishDelay = reduced ? 0 : 300;
    if (reduced) {
      setRemoving(true);
      onDelete();
      return;
    }
    collapseTimerRef.current = window.setTimeout(() => {
      collapseTimerRef.current = null;
      setRemoving(true);
    }, collapseDelay);
    deleteTimerRef.current = window.setTimeout(() => {
      deleteTimerRef.current = null;
      onDelete();
    }, finishDelay);
  };

  const resetToRest = (nextOpen: boolean) => {
    const target = nextOpen ? -SWIPE_ACTION_WIDTH : 0;
    gestureRef.current.curOffset = target;
    gestureRef.current.armed = false;
    setArmed(false);
    if (labelRef.current) labelRef.current.textContent = '删去';
    applyOffset(target, false);
    if (nextOpen) {
      clearHideTimer();
      setRevealed(true);
      onOpenChange(rowKey);
    } else {
      if (isOpen) onOpenChange(null);
      scheduleHideAction();
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (deletingRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('.cca-swipe-action')) return;
    const baseOffset = isOpen ? -SWIPE_ACTION_WIDTH : 0;
    gestureRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      baseOffset,
      curOffset: baseOffset,
      axis: 'none',
      armed: false,
      width: rowRef.current?.offsetWidth || 320,
    };
    suppressClickRef.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = gestureRef.current;
    if (!st.active || st.pointerId !== e.pointerId || deletingRef.current) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;

    if (st.axis === 'none') {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        st.axis = 'v';
        st.active = false;
        return;
      }
      if (st.baseOffset === 0 && dx > 0) {
        st.axis = 'v';
        st.active = false;
        return;
      }
      if (Math.abs(dx) > Math.abs(dy) * 1.2) {
        st.axis = 'h';
        clearHideTimer();
        setRevealed(true);
        if (openRowKey && openRowKey !== rowKey) {
          onOpenChange(null);
        }
        try {
          contentRef.current?.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture is unavailable
        }
      } else {
        return;
      }
    }

    if (st.axis !== 'h') return;
    const raw = st.baseOffset + dx;
    const nextX = Math.max(-st.width, Math.min(0, raw));
    st.curOffset = nextX;
    applyOffset(nextX, true);

    const fullThreshold = Math.max(136, Math.round(st.width * 0.48));
    const nextArmed = -nextX >= fullThreshold;
    if (nextArmed !== st.armed) {
      st.armed = nextArmed;
      setArmed(nextArmed);
      if (labelRef.current) {
        labelRef.current.textContent = nextArmed ? '松手删去' : '删去';
      }
      if (nextArmed) {
        try {
          navigator.vibrate?.(10);
        } catch {
          // Optional haptics
        }
      }
    }
  };

  const finishGesture = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const st = gestureRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;
    const wasHorizontal = st.axis === 'h';
    const curX = st.curOffset;
    const dt = Math.max(1, performance.now() - st.startTime);
    const velocity = (curX - st.baseOffset) / dt;
    const fullThreshold = Math.max(136, Math.round(st.width * 0.48));
    const startWasOpen = st.baseOffset < 0;

    st.active = false;
    st.pointerId = null;
    st.axis = 'none';

    if (wasHorizontal) {
      try {
        contentRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      suppressClickRef.current = true;
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
      }
      suppressClickTimerRef.current = window.setTimeout(() => {
        suppressClickTimerRef.current = null;
        suppressClickRef.current = false;
      }, 80);
    }

    if (deletingRef.current) return;
    if (!wasHorizontal) return;

    if (cancelled) {
      resetToRest(startWasOpen);
      return;
    }

    if (-curX >= fullThreshold || (velocity < -0.75 && -curX > 88)) {
      triggerDelete();
      return;
    }

    if (startWasOpen) {
      const shouldStayOpen = -curX > SWIPE_ACTION_WIDTH * 0.6 && velocity < 0.35;
      resetToRest(shouldStayOpen);
    } else {
      const shouldOpen = -curX >= 42 || (velocity < -0.35 && -curX >= 24);
      resetToRest(shouldOpen);
    }
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (isOpen && !(e.target as HTMLElement | null)?.closest('.cca-swipe-action')) {
      e.preventDefault();
      e.stopPropagation();
      resetToRest(false);
    }
  };

  return (
    <div
      ref={rowRef}
      className="cca-swipe-row"
      data-removing={removing ? 'true' : undefined}
    >
      <div className="cca-swipe-row-inner">
        <button
          ref={actionRef}
          type="button"
          className="cca-swipe-action"
          data-revealed={revealed ? 'true' : undefined}
          data-interactive={isOpen ? 'true' : undefined}
          data-armed={armed ? 'true' : undefined}
          tabIndex={isOpen ? 0 : -1}
          aria-label={ariaLabel}
          onClick={(e) => {
            e.stopPropagation();
            triggerDelete();
          }}
        >
          <span className="cca-swipe-action-inner">
            <Trash2 size={15} />
            <span ref={labelRef} className="text-[11px] leading-none">
              删去
            </span>
          </span>
        </button>
        <div
          ref={contentRef}
          className="cca-swipe-content"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => finishGesture(e, false)}
          onPointerCancel={(e) => finishGesture(e, true)}
          onClickCapture={handleClickCapture}
        >
          {children}
        </div>
      </div>
    </div>
  );
};

const PickupCard: React.FC<{
  items: PendingPickupEntry[];
  shipments: ShipmentItem[];
  onMarkCollected: (id: string, code?: string) => void;
  onOpenInbox: () => void;
  onRefreshInbox: () => void;
  onRefreshShipments?: () => void;
  onAddShipment?: (payload: { trackingNo?: string; pickupCode?: string; label?: string }) => void;
  onToast: (msg: string) => void;
}> = ({
  items,
  shipments,
  onMarkCollected,
  onOpenInbox,
  onRefreshInbox,
  onRefreshShipments,
  onAddShipment,
  onToast,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [addingTracking, setAddingTracking] = useState(false);
  const [trackInput, setTrackInput] = useState('');
  const [trackLabel, setTrackLabel] = useState('');
  const [openRowKey, setOpenRowKey] = useState<string | null>(null);
  const visible = expanded ? items : items.slice(0, 4);
  const activeShipments = shipments
    .filter((s) => s.status !== 'signed' && !s.pickupCode && !s.trackingNo.startsWith('PICKUP-'))
    .slice(0, 6);
  const hasRows = visible.length > 0 || activeShipments.length > 0;

  const handleCopy = async (code: string) => {
    const ok = await copyText(code);
    onToast(ok ? `已复制 ${code}` : '复制失败');
  };

  return (
    <div className="cca-card px-4 py-3.5">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--border)]">
        <span className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
          <Package size={15} className="text-[var(--accent)]" />
          取件 / 取餐 / 快递（{items.length + activeShipments.length}）
        </span>
        <div className="flex items-center gap-1.5">
          {onAddShipment && (
            <button
              type="button"
              aria-label="追踪快递单号"
              className="cca-icon-btn w-7 h-7"
              onClick={() => {
                setOpenRowKey(null);
                setAddingTracking((v) => !v);
              }}
            >
              <Plus size={14} />
            </button>
          )}
          <button
            type="button"
            aria-label="刷新取件码与物流"
            className="cca-icon-btn w-7 h-7"
            onClick={() => {
              onRefreshInbox();
              onRefreshShipments?.();
              onToast('正在刷新取件码与物流');
            }}
          >
            <RefreshCw size={13} />
          </button>
          {items.length > 4 ? (
            <button
              type="button"
              className="text-[var(--text-meta)] text-[var(--accent)] bg-transparent border-0 p-0 font-medium"
              onClick={() => {
                setOpenRowKey(null);
                setExpanded((v) => !v);
              }}
            >
              {expanded ? '收起' : '展开全部'}
            </button>
          ) : (
            <button
              type="button"
              className="text-[var(--text-meta)] text-[var(--accent)] bg-transparent border-0 p-0 font-medium"
              onClick={onOpenInbox}
            >
              记录
            </button>
          )}
        </div>
      </div>

      {addingTracking && onAddShipment && (
        <form
          className="flex items-center gap-2 py-2.5 border-b border-[var(--border)]"
          onSubmit={(e) => {
            e.preventDefault();
            const val = trackInput.trim();
            if (!val) return;
            const lbl = trackLabel.trim() || undefined;
            if (/-/.test(val) || val.length <= 7) {
              onAddShipment({ pickupCode: val, label: lbl });
            } else {
              onAddShipment({ trackingNo: val, label: lbl });
            }
            setTrackInput('');
            setTrackLabel('');
            setAddingTracking(false);
          }}
        >
          <input
            className="cca-field py-1.5 px-2.5 text-[12.5px] min-w-0 flex-1"
            value={trackInput}
            onChange={(e) => setTrackInput(e.target.value)}
            placeholder="运单号或取件码（如 SF... / 6759）"
          />
          <input
            className="cca-field py-1.5 px-2.5 text-[12.5px] w-[86px] shrink-0"
            value={trackLabel}
            onChange={(e) => setTrackLabel(e.target.value)}
            placeholder="备注"
          />
          <button type="submit" className="cca-btn-primary py-1.5 px-2.5 text-[12px] shrink-0">
            添加
          </button>
        </form>
      )}

      <div className={`flex flex-col ${expanded ? 'cca-expand-enter' : ''}`}>
        {!hasRows && (
          <div className="t-meta py-3 text-center">暂时没有待取包裹，和 Zest 说或点 + 添加</div>
        )}
        {visible.map(({ ev, code, carrier, station, deadline, kind, label, isFromChat }) => {
          const metaParts = [label, carrier, station]
            .filter((part, idx, arr): part is string => Boolean(part) && arr.indexOf(part) === idx && (idx === 0 || !String(arr[0] || '').includes(part || '')));
          const sourceLabel = metaParts.join(' · ') || ev.app;
          const isFood = kind === 'food';
          const isWeChat = isWeChatEvent(ev);
          const bigCodeLabel = isFood ? '取餐码' : kind === 'locker' ? '外卖柜' : '取件码';
          const rowKey = `pickup-${ev.id}`;
          return (
            <SwipeToDeleteRow
              key={rowKey}
              rowKey={rowKey}
              openRowKey={openRowKey}
              onOpenChange={setOpenRowKey}
              onDelete={() => onMarkCollected(ev.id, code)}
              ariaLabel={`删去${bigCodeLabel} ${code}`}
            >
              <div className="flex items-center justify-between gap-2.5 py-2.5">
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left bg-transparent border-0 p-0 cca-card-press"
                  onClick={() => handleCopy(code)}
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`font-bold tracking-tight tabular ${
                        isFood ? 'text-[22px] text-[var(--accent)] leading-tight' : 'text-[17px] text-[var(--text)]'
                      }`}
                    >
                      {code}
                    </span>
                    <Copy size={12} className="text-[var(--text-faint)] shrink-0" />
                    {isFood && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium shrink-0">
                        取餐码
                      </span>
                    )}
                    {kind === 'locker' && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[var(--amber-soft)] text-[var(--amber)] text-[11px] font-medium shrink-0">
                        外卖柜
                      </span>
                    )}
                    {deadline && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium shrink-0">
                        {deadline}
                      </span>
                    )}
                    {isWeChat && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[var(--surface-elevated)] text-[var(--text-muted)] text-[11px] font-medium shrink-0">
                        微信 · 仅本地
                      </span>
                    )}
                    {isFromChat && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[var(--surface-elevated)] text-[var(--text-muted)] text-[11px] font-medium shrink-0">
                        聊过
                      </span>
                    )}
                  </div>
                  <div className="t-meta truncate mt-0.5">
                    {sourceLabel} · {formatShortTime(ev.timestamp)}
                  </div>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-label={`锁屏大字显示${bigCodeLabel}`}
                    className="cca-icon-btn w-8 h-8"
                    onClick={async () => {
                      await ccaBridge.showBigCodeNotification({
                        brand: carrier || ev.app || (isFood ? '餐饮取餐' : '快递取件'),
                        code,
                        detail: station || ev.body.slice(0, 60),
                        label: bigCodeLabel,
                      });
                      onToast(`已将${bigCodeLabel} ${code} 置顶到锁屏`);
                    }}
                  >
                    <Bell size={14} className="text-[var(--accent)]" />
                  </button>
                </div>
              </div>
            </SwipeToDeleteRow>
          );
        })}

        {activeShipments.map((shp) => {
          const rowKey = `shp-${shp.id}`;
          const displayTitle = shp.label || shp.carrierName;
          return (
            <SwipeToDeleteRow
              key={rowKey}
              rowKey={rowKey}
              openRowKey={openRowKey}
              onOpenChange={setOpenRowKey}
              onDelete={() => onMarkCollected(shp.smsEventId || shp.id, shp.pickupCode || shp.trackingNo)}
              ariaLabel={`删去快递 ${displayTitle}`}
            >
              <div className="py-2.5 flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Truck size={13} className="text-[var(--accent)] shrink-0" />
                    <span className="font-medium text-[var(--text)] text-[13.5px] truncate">
                      {displayTitle}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${
                        shp.status === 'out_for_delivery' || shp.status === 'arrived'
                          ? 'bg-[var(--amber-soft)] text-[var(--amber)]'
                          : 'bg-[var(--surface-elevated)] text-[var(--text-muted)]'
                      }`}
                    >
                      {shp.statusLabel}
                    </span>
                  </div>
                  <div className="t-meta text-[12px] line-clamp-1 mt-0.5">
                    {shp.latestTrace || shp.trackingNo}
                  </div>
                </div>
                {!shp.trackingNo.startsWith('MANUAL-') && !shp.trackingNo.startsWith('PICKUP-') && (
                  <button
                    type="button"
                    className="text-[11.5px] text-[var(--text-faint)] bg-transparent border-0 p-1 tabular shrink-0"
                    onClick={() => handleCopy(shp.trackingNo)}
                  >
                    {shp.trackingNo.slice(-6)}
                  </button>
                )}
              </div>
            </SwipeToDeleteRow>
          );
        })}
      </div>

      {hasRows && (
        <div className="pt-2 mt-0.5 border-t border-[var(--border)] flex items-center justify-center">
          <span className="text-[11.5px] text-[var(--text-faint)]">
            左滑条目删去（已取 / 已收）
          </span>
        </div>
      )}

      {expanded && (
        <div className={`pt-2 ${hasRows ? '' : 'mt-1 border-t border-[var(--border)]'} flex justify-center`}>
          <button
            type="button"
            className="text-[var(--text-meta)] text-[var(--accent)] bg-transparent border-0 p-0 font-medium"
            onClick={onOpenInbox}
          >
            查看全部短信与通知记录 →
          </button>
        </div>
      )}
    </div>
  );
};

export const BUILTIN_PLUGIN_RENDERERS: Record<string, CcaPluginDefinition> = {
  pickup: {
    id: 'pickup',
    render: (ctx) => {
      const now = Date.now();
      const sorted = [...ctx.events]
        .filter((ev) => !ctx.collectedPickups.includes(ev.id))
        .sort((a, b) => b.timestamp - a.timestamp);

      const pending: PendingPickupEntry[] = [];
      const seenKeys = new Set<string>();
      const seenCodes = new Set<string>();

      for (const ev of sorted) {
        const parsed = extractPickupCodes(`${ev.title} ${ev.body}`);
        if (!parsed) continue;
        const age = now - ev.timestamp;
        if ((parsed.kind === 'locker' || parsed.kind === 'food') && age > LOCKER_EXPIRE_MS) continue;
        if (parsed.kind === 'parcel' && age > PARCEL_EXPIRE_MS) continue;
        const dedupKey = `${parsed.kind}|${parsed.code.toLowerCase()}|${parsed.station.trim().toLowerCase()}|${formatDayBucket(ev.timestamp)}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);
        seenCodes.add(parsed.code.trim().toLowerCase());
        pending.push({ ev, ...parsed });
      }

      const activeShipments: ShipmentItem[] = [];
      for (const s of ctx.shipments || []) {
        if (s.status === 'signed') continue;
        if (ctx.collectedPickups.includes(s.id) || ctx.collectedPickups.includes(s.trackingNo)) continue;
        if (s.pickupCode) {
          const codeKey = s.pickupCode.trim().toLowerCase();
          if (seenCodes.has(codeKey)) continue;
          seenCodes.add(codeKey);
          pending.push({
            ev: {
              id: s.id,
              source: 'sms',
              app: s.carrierName || '快递',
              title: s.label || s.carrierName || '取件码',
              body: s.latestTrace || s.station || s.label || '',
              timestamp: s.updatedAt || s.createdAt,
            },
            code: s.pickupCode,
            carrier: s.carrierName || '',
            station: s.station || '',
            deadline: s.deadline || '',
            kind: s.kind === 'food' || s.kind === 'locker' ? s.kind : 'parcel',
            label: s.label,
            isFromChat: s.source === 'chat',
          });
        } else if (!s.trackingNo.startsWith('PICKUP-')) {
          activeShipments.push(s);
        }
      }

      return (
        <PickupCard
          items={pending}
          shipments={activeShipments}
          onMarkCollected={ctx.onMarkPickupCollected}
          onOpenInbox={() => ctx.onJumpTab('feed', 'inbox')}
          onRefreshInbox={ctx.onRefreshInbox}
          onRefreshShipments={ctx.onRefreshShipments}
          onAddShipment={ctx.onAddShipment}
          onToast={ctx.onToast}
        />
      );
    },
  },
  'day-brief': {
    id: 'day-brief',
    render: (ctx) => {
      if (ctx.calendarEvents.length === 0) return null;
      const upcoming = ctx.calendarEvents.slice(0, 2);
      return (
        <div className="cca-card px-4 py-3.5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
            <span className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
              <Calendar size={14} className="text-[var(--accent)]" />
              近期日程
            </span>
            <button
              type="button"
              className="text-[var(--text-meta)] text-[var(--accent)] bg-transparent border-0 p-0 font-medium"
              onClick={() => {
                const lines = upcoming
                  .map((e) => `- ${formatShortTime(e.startMs)} ${e.title}${e.location ? `（${e.location}）` : ''}`)
                  .join('\n');
                ctx.onSendPrompt(`这是我接下来的日程：\n${lines}\n请帮我简单安排时间并提醒注意事项。`);
              }}
            >
              让助手规划
            </button>
          </div>
          <div className="flex flex-col divide-y divide-[var(--border)]">
            {upcoming.map((ev) => (
              <div key={ev.id} className="flex items-center justify-between gap-3 py-2 last:pb-0.5">
                <span className="truncate text-[var(--text)]">{ev.title}</span>
                <span className="t-meta tabular shrink-0">{formatShortTime(ev.startMs)}</span>
              </div>
            ))}
          </div>
        </div>
      );
    },
  },
};

export function renderCustomPluginChip(
  plugin: CustomPluginItem,
  onSendPrompt: (text: string) => void,
  onOpenUrl: (url: string, label: string) => void
) {
  return (
    <button
      key={plugin.id}
      type="button"
      className="cca-btn-ghost py-1.5 px-2.5 shrink-0"
      onClick={() => {
        if (plugin.kind === 'prompt') {
          onSendPrompt(plugin.payload);
        } else {
          onOpenUrl(plugin.payload, plugin.name);
        }
      }}
    >
      <span>{plugin.name}</span>
      {plugin.kind === 'deeplink' && (
        <ArrowUpRight size={13} className="text-[var(--text-muted)]" />
      )}
    </button>
  );
}
