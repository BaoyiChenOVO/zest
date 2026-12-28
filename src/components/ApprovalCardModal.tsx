import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Calendar,
  CalendarClock,
  Car,
  Check,
  Clock,
  ExternalLink,
  Music,
  Navigation,
  Package,
  Pencil,
  ShieldAlert,
  ShoppingBag,
  SlidersHorizontal,
  Target,
  Timer,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  buildApprovalCardFromTool,
  type ApprovalCardKind,
} from '../services/approvalCards';
import { LEDGER_CATEGORIES } from '../services/ledger';
import type {
  LedgerCategory,
  PendingMcpConfirm,
  PhoneOrderPlatform,
  ReminderRepeat,
} from '../types/cca';

interface ApprovalCardModalProps {
  pending: PendingMcpConfirm | null;
  onApprove: (editedArgs?: Record<string, unknown>, scope?: 'once' | 'session') => void;
  onReject: () => void;
}

const WEEKDAY_OPTIONS: Array<{ day: number; label: string }> = [
  { day: 2, label: '一' },
  { day: 3, label: '二' },
  { day: 4, label: '三' },
  { day: 5, label: '四' },
  { day: 6, label: '五' },
  { day: 7, label: '六' },
  { day: 1, label: '日' },
];

const REPEAT_OPTIONS: Array<{ value: ReminderRepeat; label: string }> = [
  { value: 'none', label: '仅一次' },
  { value: 'daily', label: '每天' },
  { value: 'weekdays', label: '工作日' },
  { value: 'weekends', label: '周末' },
  { value: 'weekly', label: '每周' },
  { value: 'monthly', label: '每月' },
];

const RIDE_PLATFORM_STORAGE_KEY = 'cca_ride_hail_platform_v1';
const ORDER_PLATFORM_STORAGE_KEY = 'cca_phone_order_platform_v1';

const RIDE_PLATFORMS: Array<{ id: PhoneOrderPlatform; label: string }> = [
  { id: 'didi', label: '滴滴出行' },
  { id: 'amap_taxi', label: '高德打车' },
  { id: 'meituan_taxi', label: '美团打车' },
  { id: 't3', label: 'T3出行' },
  { id: 'caocao', label: '曹操出行' },
  { id: 'wechat_didi', label: '微信滴滴' },
];
const VALID_RIDE_PLATFORMS = new Set<PhoneOrderPlatform>(RIDE_PLATFORMS.map((p) => p.id));

const ORDER_PLATFORMS: Array<{ id: PhoneOrderPlatform; label: string }> = [
  { id: 'taobao_flash', label: '淘宝闪购' },
  { id: 'meituan', label: '美团' },
  { id: 'meituan_waimai', label: '美团外卖' },
  { id: 'eleme', label: '饿了么' },
  { id: 'brand_app', label: '品牌App' },
  { id: 'wechat_miniprogram', label: '微信小程序' },
];
const VALID_ORDER_PLATFORMS = new Set<PhoneOrderPlatform>(ORDER_PLATFORMS.map((p) => p.id));

const TASK_PLATFORMS: Array<{ id: PhoneOrderPlatform; label: string }> = [
  { id: 'meituan', label: '美团' },
  { id: 'taobao', label: '淘宝' },
  { id: 'jd', label: '京东' },
  { id: 'ctrip', label: '携程' },
  { id: '12306', label: '12306' },
  { id: 'dianping', label: '大众点评' },
  { id: 'amap', label: '高德地图' },
  { id: 'wechat_miniprogram', label: '微信小程序' },
];
const VALID_TASK_PLATFORMS = new Set<PhoneOrderPlatform>(TASK_PLATFORMS.map((p) => p.id));

const ROUTE_MODES: Array<{ id: 'driving' | 'transit' | 'walking' | 'bicycling'; label: string }> = [
  { id: 'driving', label: '驾车' },
  { id: 'transit', label: '公交地铁' },
  { id: 'walking', label: '步行' },
  { id: 'bicycling', label: '骑行' },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toDatetimeLocalValue(isoRaw: unknown): string {
  const s = String(isoRaw || '').trim();
  const d = s ? new Date(s) : new Date(Date.now() + 3600_000);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fromDatetimeLocalToOffsetIso(localVal: string): string | null {
  const s = localVal.trim();
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const oh = pad2(Math.floor(abs / 60));
  const om = pad2(abs % 60);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:00${sign}${oh}:${om}`;
}

function renderKindIcon(kind: ApprovalCardKind) {
  switch (kind) {
    case 'alarm':
      return <Clock size={19} />;
    case 'timer':
      return <Timer size={19} />;
    case 'reminder':
      return <Bell size={19} />;
    case 'agenda':
      return <CalendarClock size={19} />;
    case 'calendar':
      return <Calendar size={19} />;
    case 'plan':
      return <Target size={19} />;
    case 'notify':
      return <Bell size={19} />;
    case 'ride':
      return <Car size={19} />;
    case 'order':
      return <ShoppingBag size={19} />;
    case 'phone_task':
      return <Zap size={19} />;
    case 'route':
      return <Navigation size={19} />;
    case 'deeplink':
      return <ExternalLink size={19} />;
    case 'media':
      return <Music size={19} />;
    case 'pickup':
      return <Package size={19} />;
    case 'ledger':
      return <Wallet size={19} />;
    case 'proactive':
      return <SlidersHorizontal size={19} />;
    case 'mcp':
    default:
      return <ShieldAlert size={19} />;
  }
}

export const ApprovalCardModal: React.FC<ApprovalCardModalProps> = ({
  pending,
  onApprove,
  onReject,
}) => {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const actionTakenRef = useRef(false);
  const onRejectRef = useRef(onReject);
  onRejectRef.current = onReject;

  const [editing, setEditing] = useState(false);

  // Alarm edit fields
  const [alarmTime, setAlarmTime] = useState('08:00');
  const [alarmMsg, setAlarmMsg] = useState('');
  const [alarmDays, setAlarmDays] = useState<number[]>([]);

  // Timer edit fields
  const [timerMins, setTimerMins] = useState('10');
  const [timerSecs, setTimerSecs] = useState('0');
  const [timerMsg, setTimerMsg] = useState('');

  // Reminder edit fields
  const [remTitle, setRemTitle] = useState('');
  const [remDue, setRemDue] = useState('');
  const [remRepeat, setRemRepeat] = useState<ReminderRepeat>('none');
  const [remNote, setRemNote] = useState('');

  // Calendar edit fields
  const [calTitle, setCalTitle] = useState('');
  const [calStart, setCalStart] = useState('');
  const [calEnd, setCalEnd] = useState('');
  const [calLocation, setCalLocation] = useState('');

  // Plan edit fields
  const [planTitle, setPlanTitle] = useState('');
  const [planTimeframe, setPlanTimeframe] = useState('');
  const [planPriority, setPlanPriority] = useState<'normal' | 'high'>('normal');
  const [planNote, setPlanNote] = useState('');

  // Notify edit fields
  const [notifyTitle, setNotifyTitle] = useState('');
  const [notifyDelay, setNotifyDelay] = useState('0');
  const [notifyBody, setNotifyBody] = useState('');

  // Ride direct pickers & edit fields
  const [ridePlatform, setRidePlatform] = useState<PhoneOrderPlatform>('didi');
  const [rideMode, setRideMode] = useState<'agent' | 'deeplink'>('agent');
  const [rideDest, setRideDest] = useState('');
  const [rideOrigin, setRideOrigin] = useState('');
  const [rideType, setRideType] = useState('');

  // Order direct picker & edit fields
  const [orderPlatform, setOrderPlatform] = useState<PhoneOrderPlatform>('meituan');
  const [orderBrand, setOrderBrand] = useState('');
  const [orderStore, setOrderStore] = useState('');
  const [orderItem, setOrderItem] = useState('');
  const [orderSpecs, setOrderSpecs] = useState('');

  // Phone task direct picker & edit fields
  const [taskPlatform, setTaskPlatform] = useState<PhoneOrderPlatform>('meituan');
  const [taskAppName, setTaskAppName] = useState('');
  const [taskGoal, setTaskGoal] = useState('');

  // Route direct mode & edit fields
  const [routeMode, setRouteMode] = useState<'driving' | 'transit' | 'walking' | 'bicycling'>('driving');
  const [routeDest, setRouteDest] = useState('');
  const [routeOrigin, setRouteOrigin] = useState('');

  // Media edit fields
  const [mediaQuery, setMediaQuery] = useState('');

  // Pickup edit fields
  const [pickupCode, setPickupCode] = useState('');
  const [pickupStation, setPickupStation] = useState('');
  const [pickupLabel, setPickupLabel] = useState('');

  // Ledger edit fields
  const [ledgerDirection, setLedgerDirection] = useState<'expense' | 'income'>('expense');
  const [ledgerAmount, setLedgerAmount] = useState('');
  const [ledgerMerchant, setLedgerMerchant] = useState('');
  const [ledgerCategory, setLedgerCategory] = useState<LedgerCategory>('其他');
  const [ledgerNote, setLedgerNote] = useState('');

  const card = useMemo(() => {
    if (!pending) return null;
    return buildApprovalCardFromTool(
      pending.toolName,
      pending.serverName,
      pending.args,
      pending.reason
    );
  }, [pending]);

  // Seed editable form fields whenever a new pending approval arrives
  useEffect(() => {
    setEditing(false);
    if (!pending) return;
    const a = pending.args || {};

    if (pending.toolName === 'zest_alarm_set') {
      const h = Math.min(23, Math.max(0, Math.floor(Number(a.hour) || 0)));
      const m = Math.min(59, Math.max(0, Math.floor(Number(a.minute) || 0)));
      setAlarmTime(`${pad2(h)}:${pad2(m)}`);
      setAlarmMsg(String(a.message || '').trim());
      setAlarmDays(
        Array.isArray(a.days)
          ? Array.from(new Set(a.days.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)))
          : []
      );
    } else if (pending.toolName === 'zest_timer_set') {
      const total = Math.max(1, Math.round(Number(a.seconds) || 60));
      setTimerMins(String(Math.floor(total / 60)));
      setTimerSecs(String(total % 60));
      setTimerMsg(String(a.message || '').trim());
    } else if (pending.toolName === 'zest_reminder_upsert') {
      setRemTitle(String(a.title || '').trim());
      setRemDue(toDatetimeLocalValue(a.dueAtIso ?? a.dueAt));
      const rep = String(a.repeat || 'none').toLowerCase() as ReminderRepeat;
      setRemRepeat(REPEAT_OPTIONS.some((o) => o.value === rep) ? rep : 'none');
      setRemNote(String(a.note || '').trim());
    } else if (pending.toolName === 'zest_calendar_create') {
      setCalTitle(String(a.title || '').trim());
      setCalStart(toDatetimeLocalValue(a.startIso));
      setCalEnd(a.endIso ? toDatetimeLocalValue(a.endIso) : '');
      setCalLocation(String(a.location || '').trim());
    } else if (pending.toolName === 'zest_plan_upsert') {
      setPlanTitle(String(a.title || '').trim());
      setPlanTimeframe(String(a.timeframe || '').trim());
      setPlanPriority(a.priority === 'high' ? 'high' : 'normal');
      setPlanNote(String(a.note || '').trim());
    } else if (pending.toolName === 'zest_notify_schedule') {
      setNotifyTitle(String(a.title || '').trim());
      setNotifyDelay(String(Math.max(0, Number(a.delayMinutes) || 0)));
      setNotifyBody(String(a.body || '').trim());
    } else if (pending.toolName === 'zest_ride_hail') {
      let savedRide: PhoneOrderPlatform | null = null;
      try {
        const s = window.localStorage.getItem(RIDE_PLATFORM_STORAGE_KEY) as PhoneOrderPlatform | null;
        if (s && VALID_RIDE_PLATFORMS.has(s)) savedRide = s;
      } catch {}
      const rawPlat = String(a.platform || '') as PhoneOrderPlatform;
      setRidePlatform(
        VALID_RIDE_PLATFORMS.has(rawPlat)
          ? rawPlat
          : a.provider === 'amap'
            ? 'amap_taxi'
            : savedRide || 'didi'
      );
      setRideMode(String(a.mode || '').toLowerCase() === 'deeplink' ? 'deeplink' : 'agent');
      setRideDest(String(a.destination || '').trim());
      setRideOrigin(String(a.origin || '').trim());
      setRideType(String(a.rideType || '').trim());
    } else if (pending.toolName === 'zest_phone_order') {
      let savedOrder: PhoneOrderPlatform | null = null;
      try {
        const s = window.localStorage.getItem(ORDER_PLATFORM_STORAGE_KEY) as PhoneOrderPlatform | null;
        if (s && VALID_ORDER_PLATFORMS.has(s)) savedOrder = s;
      } catch {}
      const rawPlat = String(a.platform || '') as PhoneOrderPlatform;
      setOrderPlatform(
        VALID_ORDER_PLATFORMS.has(rawPlat)
          ? rawPlat
          : a.channel === 'wechat_miniprogram'
            ? 'wechat_miniprogram'
            : a.channel === 'taobao_flash'
              ? 'taobao_flash'
              : savedOrder || 'meituan'
      );
      setOrderBrand(String(a.brand || '').trim());
      setOrderStore(String(a.store || '').trim());
      setOrderItem(String(a.item || '').trim());
      setOrderSpecs(String(a.specs || '').trim());
    } else if (pending.toolName === 'zest_phone_task') {
      const rawPlat = String(a.platform || '') as PhoneOrderPlatform;
      setTaskPlatform(VALID_TASK_PLATFORMS.has(rawPlat) ? rawPlat : 'meituan');
      setTaskAppName(String(a.appName || '').trim());
      setTaskGoal(String(a.goal || '').trim());
    } else if (pending.toolName === 'zest_amap_route') {
      const m = String(a.mode || 'driving').toLowerCase();
      setRouteMode(
        m === 'transit' || m === 'walking' || m === 'bicycling' ? m : 'driving'
      );
      setRouteDest(String(a.destination || '').trim());
      setRouteOrigin(String(a.origin || '').trim());
    } else if (pending.toolName === 'zest_media_control') {
      setMediaQuery(String(a.query || '').trim());
    } else if (pending.toolName === 'zest_pickup_add') {
      setPickupCode(String(a.pickupCode || '').trim());
      setPickupStation(String(a.station || '').trim());
      setPickupLabel(String(a.label || '').trim());
    } else if (pending.toolName === 'zest_ledger_add') {
      setLedgerDirection(a.direction === 'income' ? 'income' : 'expense');
      setLedgerAmount(a.amount !== undefined ? String(a.amount) : '');
      setLedgerMerchant(String(a.merchant || '').trim());
      const cat = String(a.category || '其他') as LedgerCategory;
      setLedgerCategory(LEDGER_CATEGORIES.includes(cat) ? cat : '其他');
      setLedgerNote(String(a.note || '').trim());
    }
  }, [pending?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Manage native <dialog> showModal()/close() lifecycle
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (pending) {
      actionTakenRef.current = false;
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {
          // Ignore if already open
        }
      }
    } else if (dialog.open) {
      actionTakenRef.current = true;
      dialog.close();
      dialog.returnValue = '';
    }
  }, [pending]);

  // Progressive fallback for browsers lacking <dialog closedby="any">
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !pending) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [pending]);

  const handleNativeClose = () => {
    const dialog = dialogRef.current;
    if (dialog) dialog.returnValue = '';
    if (actionTakenRef.current) return;
    actionTakenRef.current = true;
    onRejectRef.current();
  };

  const buildEditedArgs = (): Record<string, unknown> | undefined => {
    if (!pending) return undefined;
    const base = { ...pending.args };

    // Always include direct platform / mode selector choices even when not in full edit mode
    if (pending.toolName === 'zest_ride_hail') {
      const out: Record<string, unknown> = {
        ...base,
        platform: ridePlatform,
        provider: ridePlatform === 'amap_taxi' ? 'amap' : 'didi',
        mode: rideMode,
      };
      if (editing) {
        out.destination = rideDest.trim() || String(base.destination || '');
        out.origin = rideOrigin.trim() || undefined;
        out.rideType = rideType.trim() || undefined;
      }
      return out;
    }
    if (pending.toolName === 'zest_phone_order') {
      const out: Record<string, unknown> = {
        ...base,
        platform: orderPlatform,
      };
      if (editing) {
        out.brand = orderBrand.trim() || String(base.brand || '');
        out.store = orderStore.trim() || undefined;
        out.item = orderItem.trim() || String(base.item || '');
        out.specs = orderSpecs.trim() || undefined;
      }
      return out;
    }
    if (pending.toolName === 'zest_phone_task') {
      const out: Record<string, unknown> = {
        ...base,
        platform: taskPlatform,
      };
      if (editing) {
        out.appName = taskAppName.trim() || undefined;
        out.goal = taskGoal.trim() || String(base.goal || '');
      }
      return out;
    }
    if (pending.toolName === 'zest_amap_route') {
      const out: Record<string, unknown> = {
        ...base,
        mode: routeMode,
      };
      if (editing) {
        out.destination = routeDest.trim() || String(base.destination || '');
        out.origin = routeOrigin.trim() || undefined;
      }
      return out;
    }

    if (!editing) return undefined;
    if (pending.toolName === 'zest_alarm_set') {
      const [hStr, mStr] = alarmTime.split(':');
      const hour = Math.min(23, Math.max(0, Math.floor(Number(hStr) || 0)));
      const minute = Math.min(59, Math.max(0, Math.floor(Number(mStr) || 0)));
      const out: Record<string, unknown> = {
        ...base,
        hour,
        minute,
        message: alarmMsg.trim() || String(base.message || 'Zest 闹钟'),
      };
      if (alarmDays.length > 0) {
        out.days = [...alarmDays].sort((a, b) => a - b);
      } else {
        out.days = undefined;
      }
      return out;
    }
    if (pending.toolName === 'zest_timer_set') {
      const mins = Math.max(0, Math.floor(Number(timerMins) || 0));
      const secs = Math.max(0, Math.floor(Number(timerSecs) || 0));
      return {
        ...base,
        seconds: Math.max(1, mins * 60 + secs),
        message: timerMsg.trim() || String(base.message || '倒计时'),
      };
    }
    if (pending.toolName === 'zest_reminder_upsert') {
      const dueIso = fromDatetimeLocalToOffsetIso(remDue);
      return {
        ...base,
        title: remTitle.trim() || String(base.title || '日常提醒'),
        ...(dueIso ? { dueAtIso: dueIso } : {}),
        repeat: remRepeat,
        note: remNote.trim() || undefined,
      };
    }
    if (pending.toolName === 'zest_calendar_create') {
      const startIso = fromDatetimeLocalToOffsetIso(calStart);
      const endIso = calEnd ? fromDatetimeLocalToOffsetIso(calEnd) : null;
      return {
        ...base,
        title: calTitle.trim() || String(base.title || '日程'),
        ...(startIso ? { startIso } : {}),
        ...(endIso ? { endIso } : {}),
        location: calLocation.trim() || undefined,
      };
    }
    if (pending.toolName === 'zest_plan_upsert') {
      return {
        ...base,
        title: planTitle.trim() || String(base.title || '近期计划'),
        timeframe: planTimeframe.trim() || undefined,
        priority: planPriority,
        note: planNote.trim() || undefined,
      };
    }
    if (pending.toolName === 'zest_notify_schedule') {
      return {
        ...base,
        title: notifyTitle.trim() || String(base.title || '锁屏提醒'),
        delayMinutes: Math.max(0, Number(notifyDelay) || 0),
        body: notifyBody.trim(),
      };
    }
    if (pending.toolName === 'zest_media_control') {
      return {
        ...base,
        query: mediaQuery.trim() || undefined,
      };
    }
    if (pending.toolName === 'zest_pickup_add') {
      return {
        ...base,
        pickupCode: pickupCode.trim() || undefined,
        station: pickupStation.trim() || undefined,
        label: pickupLabel.trim() || undefined,
      };
    }
    if (pending.toolName === 'zest_ledger_add') {
      const amt = Number(ledgerAmount);
      return {
        ...base,
        direction: ledgerDirection,
        amount: Number.isFinite(amt) && amt > 0 ? amt : Number(base.amount) || 0,
        merchant: ledgerMerchant.trim() || undefined,
        category: ledgerCategory,
        note: ledgerNote.trim() || undefined,
      };
    }
    return undefined;
  };

  const handleConfirmClick = (scope: 'once' | 'session' = 'once') => {
    if (actionTakenRef.current) return;
    actionTakenRef.current = true;
    const editedArgs = buildEditedArgs();
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close('approve');
      dialog.returnValue = '';
    }
    onApprove(editedArgs, scope);
  };

  const handleRejectClick = () => {
    if (actionTakenRef.current) return;
    actionTakenRef.current = true;
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close('reject');
      dialog.returnValue = '';
    }
    onReject();
  };

  const toggleDay = (day: number) => {
    setAlarmDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b)
    );
  };

  const isMcp = card?.kind === 'mcp';
  const showHeroClock =
    card?.kind === 'alarm' ||
    card?.kind === 'timer' ||
    card?.kind === 'pickup' ||
    card?.kind === 'ledger';
  const isLedgerIncome =
    card?.kind === 'ledger' && pending?.args?.direction === 'income';
  const dynamicConfirmLabel =
    card?.kind === 'ride'
      ? rideMode === 'deeplink'
        ? '同意直接打开'
        : '同意 AI 代叫车'
      : card?.confirmLabel || '同意创建';
  const hasRawArgs = Boolean(pending && Object.keys(pending.args || {}).length > 0);

  return (
    <dialog
      ref={dialogRef}
      className="cca-approval-dialog"
      aria-labelledby={titleId}
      onClose={handleNativeClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {pending && card && (
        <div className="cca-approval-card">
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"
                style={{
                  background: isMcp ? 'var(--amber-soft)' : 'var(--accent-soft)',
                  color: isMcp ? 'var(--amber)' : 'var(--accent)',
                }}
              >
                {renderKindIcon(card.kind)}
              </div>
              <div className="min-w-0">
                <h1
                  id={titleId}
                  className="text-[16.5px] font-bold tracking-[-0.02em] text-[var(--text)] m-0 leading-tight truncate"
                >
                  {card.categoryLabel}
                </h1>
                <div className="text-[12px] text-[var(--text-muted)] mt-0.5 truncate">
                  {card.subtitle}
                </div>
              </div>
            </div>
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0"
              style={{
                background: 'var(--amber-soft)',
                color: 'var(--amber)',
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ background: 'var(--amber)' }}
                aria-hidden="true"
              />
              {card.badge}
            </span>
          </div>

          {/* Hero Preview / Edit Panel */}
          <div className="rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] p-4 flex flex-col gap-3">
            {card.editable !== 'none' && (
              <div className="flex items-center justify-between gap-2 -mt-0.5 -mb-1">
                <span className="text-[11px] font-medium text-[var(--text-faint)]">
                  {editing ? '调整参数后点击同意' : '预览'}
                </span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] font-medium border-0 bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)] cca-card-press"
                  onClick={() => setEditing((v) => !v)}
                >
                  {editing ? <X size={11.5} /> : <Pencil size={11.5} />}
                  <span>{editing ? '收起' : '调整'}</span>
                </button>
              </div>
            )}

            {!editing ? (
              <>
                {showHeroClock && (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-baseline gap-2.5 flex-wrap">
                      {card.heroTime && (
                        <span
                          className="text-[32px] font-bold tracking-[-0.03em] tabular leading-none"
                          style={{ color: isLedgerIncome ? 'var(--ok)' : 'var(--text)' }}
                        >
                          {card.heroTime}
                        </span>
                      )}
                      {card.repeatLabel && (
                        <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11.5px] font-medium">
                          {card.repeatLabel}
                        </span>
                      )}
                    </div>
                    <div className="text-[14.5px] font-medium text-[var(--text)] mt-1 leading-snug break-words">
                      {card.headline}
                    </div>
                    {card.fields.length > 0 && (card.kind === 'pickup' || card.kind === 'ledger') && (
                      <div className="flex flex-col gap-1.5 pt-2 mt-1 border-t border-[var(--border)]">
                        {card.fields.map((f, idx) => (
                          <div key={`${f.label}-${idx}`} className="flex items-start gap-2.5 text-[12.5px]">
                            <span className="text-[var(--text-faint)] shrink-0 min-w-[54px]">
                              {f.label}
                            </span>
                            <span className="text-[var(--text)] break-words min-w-0 flex-1">
                              {f.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {card.kind === 'agenda' && card.agendaItems && (
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[14.5px] font-semibold text-[var(--text)]">
                        {card.headline}
                      </span>
                      {card.repeatLabel && (
                        <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium shrink-0">
                          {card.repeatLabel}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-col gap-2 max-h-[210px] overflow-y-auto pr-0.5">
                      {card.agendaItems.map((it, idx) => (
                        <div
                          key={`${it.time}-${it.title}-${idx}`}
                          className="flex items-start gap-2.5 pl-2.5 py-1.5 border-l-2 border-[var(--accent)] bg-[var(--surface)] rounded-r-xl pr-3"
                        >
                          <span className="text-[12px] font-semibold text-[var(--accent)] tabular shrink-0 mt-0.5">
                            {it.time}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-[13.5px] font-medium text-[var(--text)] leading-snug break-words">
                              {it.title}
                            </div>
                            {it.meta && (
                              <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5 leading-snug break-words">
                                {it.meta}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {!showHeroClock && card.kind !== 'agenda' && (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[15px] font-semibold text-[var(--text)] leading-snug break-words">
                        {card.headline}
                      </span>
                      {card.urgent && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[var(--danger-soft)] text-[var(--danger)] text-[10.5px] font-semibold shrink-0">
                          {card.kind === 'plan' ? '高优' : '紧急'}
                        </span>
                      )}
                    </div>
                    {(card.heroTime || card.repeatLabel) && card.kind !== 'route' && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {card.heroTime && (
                          <span className="px-2.5 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[12.5px] font-semibold text-[var(--accent)] tabular">
                            {card.heroTime}
                          </span>
                        )}
                        {card.repeatLabel && (
                          <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11.5px] font-medium">
                            {card.repeatLabel}
                          </span>
                        )}
                      </div>
                    )}
                    {card.fields.length > 0 && (
                      <div className="flex flex-col gap-1.5 pt-1.5 border-t border-[var(--border)]">
                        {card.fields.map((f, idx) => (
                          <div key={`${f.label}-${idx}`} className="flex items-start gap-2.5 text-[12.5px]">
                            <span className="text-[var(--text-faint)] shrink-0 min-w-[54px]">
                              {f.label}
                            </span>
                            <span className="text-[var(--text)] break-words min-w-0 flex-1">
                              {f.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Direct interactive platform & mode selectors (no need to toggle Edit) */}
                {card.kind === 'ride' && (
                  <div className="flex flex-col gap-2 pt-2 border-t border-[var(--border)]">
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { id: 'agent', label: 'AI 代叫车' },
                          { id: 'deeplink', label: '直接拉起 App' },
                        ] as const
                      ).map((m) => {
                        const active = rideMode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            className="flex-1 py-1.5 rounded-xl text-[12px] font-semibold border transition-colors"
                            style={{
                              background: active ? 'var(--accent-soft)' : 'var(--surface)',
                              color: active ? 'var(--accent)' : 'var(--text-muted)',
                              borderColor: active ? 'var(--accent)' : 'var(--border)',
                            }}
                            onClick={() => setRideMode(m.id)}
                          >
                            {m.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {RIDE_PLATFORMS.map((p) => {
                        const active = ridePlatform === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className="px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-colors"
                            style={{
                              background: active ? 'var(--ink-primary)' : 'var(--surface)',
                              color: active ? '#fff' : 'var(--text-muted)',
                              borderColor: active ? 'var(--ink-primary)' : 'var(--border)',
                            }}
                            onClick={() => {
                              setRidePlatform(p.id);
                              try {
                                window.localStorage.setItem(RIDE_PLATFORM_STORAGE_KEY, p.id);
                              } catch {}
                            }}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {card.kind === 'order' && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border)]">
                    {ORDER_PLATFORMS.map((p) => {
                      const active = orderPlatform === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className="px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-colors"
                          style={{
                            background: active ? 'var(--ink-primary)' : 'var(--surface)',
                            color: active ? '#fff' : 'var(--text-muted)',
                            borderColor: active ? 'var(--ink-primary)' : 'var(--border)',
                          }}
                          onClick={() => {
                            setOrderPlatform(p.id);
                            try {
                              window.localStorage.setItem(ORDER_PLATFORM_STORAGE_KEY, p.id);
                            } catch {}
                          }}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {card.kind === 'phone_task' && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border)]">
                    {TASK_PLATFORMS.map((p) => {
                      const active = taskPlatform === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className="px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-colors"
                          style={{
                            background: active ? 'var(--ink-primary)' : 'var(--surface)',
                            color: active ? '#fff' : 'var(--text-muted)',
                            borderColor: active ? 'var(--ink-primary)' : 'var(--border)',
                          }}
                          onClick={() => setTaskPlatform(p.id)}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {card.kind === 'route' && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border)]">
                    {ROUTE_MODES.map((m) => {
                      const active = routeMode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          className="px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-colors"
                          style={{
                            background: active ? 'var(--ink-primary)' : 'var(--surface)',
                            color: active ? '#fff' : 'var(--text-muted)',
                            borderColor: active ? 'var(--ink-primary)' : 'var(--border)',
                          }}
                          onClick={() => setRouteMode(m.id)}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {isMcp && hasRawArgs && (
                  <details className="pt-1 border-t border-[var(--border)]">
                    <summary className="text-[11.5px] text-[var(--text-faint)] cursor-pointer select-none">
                      查看原始参数
                    </summary>
                    <pre className="text-[11px] bg-[var(--surface)] text-[var(--text-muted)] rounded-xl p-2.5 overflow-x-auto max-h-[120px] mt-1.5 mb-0">
                      {JSON.stringify(pending.args, null, 2)}
                    </pre>
                  </details>
                )}
              </>
            ) : (
              /* Inline quick-edit forms */
              <div className="flex flex-col gap-2.5">
                {card.editable === 'alarm' && (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">时间</span>
                      <input
                        type="time"
                        className="cca-field py-2 text-[15px] tabular"
                        value={alarmTime}
                        onChange={(e) => setAlarmTime(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">标签</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[14px]"
                        placeholder="闹钟标签"
                        value={alarmMsg}
                        onChange={(e) => setAlarmMsg(e.target.value)}
                      />
                    </label>
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[11.5px] text-[var(--text-muted)]">
                        重复（不选则仅今天）
                      </span>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {WEEKDAY_OPTIONS.map((w) => {
                          const active = alarmDays.includes(w.day);
                          return (
                            <button
                              key={w.day}
                              type="button"
                              aria-pressed={active}
                              className="w-8 h-8 rounded-full text-[12px] font-semibold border transition-colors"
                              style={{
                                background: active ? 'var(--accent)' : 'var(--surface)',
                                color: active ? '#ffffff' : 'var(--text-muted)',
                                borderColor: active ? 'var(--accent)' : 'var(--border)',
                              }}
                              onClick={() => toggleDay(w.day)}
                            >
                              {w.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}

                {card.editable === 'timer' && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">分钟</span>
                        <input
                          type="number"
                          min={0}
                          max={999}
                          className="cca-field py-2 text-[14px] tabular"
                          value={timerMins}
                          onChange={(e) => setTimerMins(e.target.value)}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">秒</span>
                        <input
                          type="number"
                          min={0}
                          max={59}
                          className="cca-field py-2 text-[14px] tabular"
                          value={timerSecs}
                          onChange={(e) => setTimerSecs(e.target.value)}
                        />
                      </label>
                    </div>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">标签</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[14px]"
                        placeholder="倒计时名称"
                        value={timerMsg}
                        onChange={(e) => setTimerMsg(e.target.value)}
                      />
                    </label>
                  </>
                )}

                {card.editable === 'reminder' && (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">标题</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[14px]"
                        value={remTitle}
                        onChange={(e) => setRemTitle(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">提醒时间</span>
                      <input
                        type="datetime-local"
                        className="cca-field py-2 text-[13.5px] tabular"
                        value={remDue}
                        onChange={(e) => setRemDue(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">重复</span>
                      <select
                        className="cca-field py-2 text-[13.5px]"
                        value={remRepeat}
                        onChange={(e) => setRemRepeat(e.target.value as ReminderRepeat)}
                      >
                        {REPEAT_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">备注</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[13.5px]"
                        placeholder="可选备注"
                        value={remNote}
                        onChange={(e) => setRemNote(e.target.value)}
                      />
                    </label>
                  </>
                )}

                {card.editable === 'calendar' && (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">日程标题</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[14px]"
                        value={calTitle}
                        onChange={(e) => setCalTitle(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">开始时间</span>
                      <input
                        type="datetime-local"
                        className="cca-field py-2 text-[13.5px] tabular"
                        value={calStart}
                        onChange={(e) => setCalStart(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">结束时间（可选）</span>
                      <input
                        type="datetime-local"
                        className="cca-field py-2 text-[13.5px] tabular"
                        value={calEnd}
                        onChange={(e) => setCalEnd(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">地点（可选）</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[13.5px]"
                        value={calLocation}
                        onChange={(e) => setCalLocation(e.target.value)}
                      />
                    </label>
                  </>
                )}

                {card.editable === 'plan' && (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">计划标题</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[14px]"
                        value={planTitle}
                        onChange={(e) => setPlanTitle(e.target.value)}
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">时间范围</span>
                        <input
                          type="text"
                          className="cca-field py-2 text-[13.5px]"
                          placeholder="如 本周"
                          value={planTimeframe}
                          onChange={(e) => setPlanTimeframe(e.target.value)}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">优先级</span>
                        <select
                          className="cca-field py-2 text-[13.5px]"
                          value={planPriority}
                          onChange={(e) =>
                            setPlanPriority(e.target.value === 'high' ? 'high' : 'normal')
                          }
                        >
                          <option value="normal">普通</option>
                          <option value="high">高优先级</option>
                        </select>
                      </label>
                    </div>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">备注</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[13.5px]"
                        placeholder="可选备注"
                        value={planNote}
                        onChange={(e) => setPlanNote(e.target.value)}
                      />
                    </label>
                  </>
                )}

                {card.editable === 'notify' && (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">标题</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[14px]"
                        value={notifyTitle}
                        onChange={(e) => setNotifyTitle(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">延迟分钟（0 为立即）</span>
                      <input
                        type="number"
                        min={0}
                        max={10080}
                        className="cca-field py-2 text-[14px] tabular"
                        value={notifyDelay}
                        onChange={(e) => setNotifyDelay(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">内容</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[13.5px]"
                        value={notifyBody}
                        onChange={(e) => setNotifyBody(e.target.value)}
                      />
                    </label>
                  </>
                )}

                {card.editable === 'ride' && (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">目的地</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[14px]"
                        value={rideDest}
                        onChange={(e) => setRideDest(e.target.value)}
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">出发地（可选）</span>
                        <input
                          type="text"
                          className="cca-field py-2 text-[13.5px]"
                          value={rideOrigin}
                          onChange={(e) => setRideOrigin(e.target.value)}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">车型（可选）</span>
                        <input
                          type="text"
                          className="cca-field py-2 text-[13.5px]"
                          placeholder="快车"
                          value={rideType}
                          onChange={(e) => setRideType(e.target.value)}
                        />
                      </label>
                    </div>
                  </>
                )}

                {card.editable === 'order' && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">品牌</span>
                        <input
                          type="text"
                          className="cca-field py-2 text-[13.5px]"
                          value={orderBrand}
                          onChange={(e) => setOrderBrand(e.target.value)}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">门店（可选）</span>
                        <input
                          type="text"
                          className="cca-field py-2 text-[13.5px]"
                          value={orderStore}
                          onChange={(e) => setOrderStore(e.target.value)}
                        />
                      </label>
                    </div>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">商品</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[14px]"
                        value={orderItem}
                        onChange={(e) => setOrderItem(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">规格（可选）</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[13.5px]"
                        placeholder="如 热、少甜"
                        value={orderSpecs}
                        onChange={(e) => setOrderSpecs(e.target.value)}
                      />
                    </label>
                  </>
                )}

                {card.editable === 'phone_task' && (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">目标应用（可选）</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[13.5px]"
                        value={taskAppName}
                        onChange={(e) => setTaskAppName(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">任务目标</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[14px]"
                        value={taskGoal}
                        onChange={(e) => setTaskGoal(e.target.value)}
                      />
                    </label>
                  </>
                )}

                {card.editable === 'route' && (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">目的地</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[14px]"
                        value={routeDest}
                        onChange={(e) => setRouteDest(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">出发地（可选）</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[13.5px]"
                        value={routeOrigin}
                        onChange={(e) => setRouteOrigin(e.target.value)}
                      />
                    </label>
                  </>
                )}

                {card.editable === 'media' && (
                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] text-[var(--text-muted)]">歌曲 / 歌手搜索词</span>
                    <input
                      type="text"
                      className="cca-field py-2 text-[14px]"
                      value={mediaQuery}
                      onChange={(e) => setMediaQuery(e.target.value)}
                    />
                  </label>
                )}

                {card.editable === 'pickup' && (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">取件码 / 取餐码</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[14px] tabular"
                        value={pickupCode}
                        onChange={(e) => setPickupCode(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">驿站 / 地点</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[13.5px]"
                        value={pickupStation}
                        onChange={(e) => setPickupStation(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">名称 / 备注</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[13.5px]"
                        value={pickupLabel}
                        onChange={(e) => setPickupLabel(e.target.value)}
                      />
                    </label>
                  </>
                )}

                {card.editable === 'ledger' && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">收支</span>
                        <select
                          className="cca-field py-2 text-[13.5px]"
                          value={ledgerDirection}
                          onChange={(e) =>
                            setLedgerDirection(e.target.value === 'income' ? 'income' : 'expense')
                          }
                        >
                          <option value="expense">支出</option>
                          <option value="income">收入</option>
                        </select>
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">金额（元）</span>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          className="cca-field py-2 text-[14px] tabular"
                          value={ledgerAmount}
                          onChange={(e) => setLedgerAmount(e.target.value)}
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">商户</span>
                        <input
                          type="text"
                          className="cca-field py-2 text-[13.5px]"
                          value={ledgerMerchant}
                          onChange={(e) => setLedgerMerchant(e.target.value)}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11.5px] text-[var(--text-muted)]">分类</span>
                        <select
                          className="cca-field py-2 text-[13.5px]"
                          value={ledgerCategory}
                          onChange={(e) => setLedgerCategory(e.target.value as LedgerCategory)}
                        >
                          {LEDGER_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">备注（可选）</span>
                      <input
                        type="text"
                        className="cca-field py-2 text-[13.5px]"
                        value={ledgerNote}
                        onChange={(e) => setLedgerNote(e.target.value)}
                      />
                    </label>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Footer Action Buttons */}
          {card.allowSession ? (
            <div className="flex gap-2 pt-0.5">
              <button
                type="button"
                autoFocus
                className="cca-btn-ghost flex-1 py-2.5 text-[13px] text-[var(--danger)]"
                onClick={handleRejectClick}
              >
                {card.rejectLabel}
              </button>
              <button
                type="button"
                className="cca-btn-ghost flex-1 py-2.5 text-[13px]"
                onClick={() => handleConfirmClick('session')}
              >
                本会话允许
              </button>
              <button
                type="button"
                className="cca-btn-primary flex-1 py-2.5 text-[13px]"
                onClick={() => handleConfirmClick('once')}
              >
                {card.confirmLabel}
              </button>
            </div>
          ) : (
            <div className="flex gap-2.5 pt-0.5">
              <button
                type="button"
                className="cca-btn-ghost flex-1 py-2.5 text-[13.5px] text-[var(--danger)]"
                onClick={handleRejectClick}
              >
                {card.rejectLabel}
              </button>
              <button
                type="button"
                autoFocus
                className="cca-btn-primary flex-[1.5] py-2.5 text-[13.5px]"
                onClick={() => handleConfirmClick('once')}
              >
                <Check size={15} />
                <span>{dynamicConfirmLabel}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </dialog>
  );
};
