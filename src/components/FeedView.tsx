import React, { useEffect, useRef, useState } from 'react';
import { Bell, Check, ChevronDown, ListChecks, MessageCircle, Plus, RefreshCw, RotateCcw, X } from 'lucide-react';
import type {
  BriefingItem,
  BuiltinPluginMeta,
  CalendarEventItem,
  CapturedEvent,
  CcaTask,
  PlanItem,
  ProactiveReminder,
  ShipmentItem,
  TabId,
} from '../types/cca';
import { BUILTIN_PLUGIN_RENDERERS } from '../plugins/registry';
import { MarkdownContent } from './MarkdownContent';

interface FeedViewProps {
  briefing: BriefingItem | null;
  briefingRunning: boolean;
  onRunBriefing: () => void;
  events: CapturedEvent[];
  calendarEvents: CalendarEventItem[];
  reminders: ProactiveReminder[];
  onCompleteReminder: (id: string, isRecurring?: boolean) => void;
  onDeleteReminder: (id: string) => void;
  completedCalendarKeys?: string[];
  onCompleteCalendarEvent?: (calKey: string) => void;
  plans: PlanItem[];
  onAddPlan: (payload: { title: string; timeframe?: string; note?: string }) => void;
  onTogglePlan: (id: string, nextStatus: 'active' | 'done') => void;
  onDeletePlan: (id: string) => void;
  builtinPlugins: BuiltinPluginMeta[];
  collectedPickups: string[];
  shipments?: ShipmentItem[];
  onRefreshShipments?: () => void;
  onAddShipment?: (payload: { trackingNo?: string; pickupCode?: string; label?: string }) => void;
  onMarkPickupCollected: (eventId: string, code?: string) => void;
  tasks: CcaTask[];
  onSendPrompt: (text: string) => void;
  onJumpTab: (tab: TabId, section?: string) => void;
  onRefreshInbox: () => void;
  onToast: (msg: string) => void;
}

const REPEAT_BADGE_LABELS: Record<string, string> = {
  daily: '每天',
  weekdays: '工作日',
  weekends: '周末',
  weekly: '每周',
  monthly: '每月',
};

const CATEGORY_BADGE_LABELS: Record<string, string> = {
  weather: '天气',
  sleep: '早睡',
  parcel: '快递',
  health: '健康',
  bill: '账单',
  travel: '行程',
  habit: '习惯',
};

function getCalendarCompletionKey(ev: CalendarEventItem): string {
  return `${ev.id}@${ev.startMs}`;
}

function formatExactTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatRelativeCountdown(ts: number): string {
  const diffMin = Math.round((ts - Date.now()) / 60_000);
  if (diffMin <= 0) return '就是现在';
  if (diffMin < 60) return `${diffMin} 分钟后`;
  const now = new Date();
  const target = new Date(ts);
  const hhmm = target.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const sameDay =
    now.getFullYear() === target.getFullYear() &&
    now.getMonth() === target.getMonth() &&
    now.getDate() === target.getDate();
  if (sameDay) return `今天 ${hhmm}`;
  const tomorrow = new Date(now.getTime() + 24 * 3600_000);
  if (
    tomorrow.getFullYear() === target.getFullYear() &&
    tomorrow.getMonth() === target.getMonth() &&
    tomorrow.getDate() === target.getDate()
  ) {
    return `明天 ${hhmm}`;
  }
  return target.toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export const FeedView: React.FC<FeedViewProps> = ({
  briefing,
  briefingRunning,
  onRunBriefing,
  events,
  calendarEvents,
  reminders,
  onCompleteReminder,
  onDeleteReminder,
  completedCalendarKeys = [],
  onCompleteCalendarEvent,
  plans,
  onAddPlan,
  onTogglePlan,
  onDeletePlan,
  builtinPlugins,
  collectedPickups,
  shipments,
  onRefreshShipments,
  onAddShipment,
  onMarkPickupCollected,
  tasks,
  onSendPrompt,
  onJumpTab,
  onRefreshInbox,
  onToast,
}) => {
  const [addingPlan, setAddingPlan] = useState(false);
  const [planTitle, setPlanTitle] = useState('');
  const [planTimeframe, setPlanTimeframe] = useState('');
  const [showAllPlans, setShowAllPlans] = useState(false);
  const [showDonePlans, setShowDonePlans] = useState(false);
  const [expandedUpcomingKey, setExpandedUpcomingKey] = useState<string | null>(null);
  const planFormRef = useRef<HTMLFormElement | null>(null);
  const planAddBtnRef = useRef<HTMLButtonElement | null>(null);

  // Collapse inline plan composer when tapping blank space outside
  useEffect(() => {
    if (!addingPlan) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        planFormRef.current?.contains(target) ||
        planAddBtnRef.current?.contains(target)
      ) {
        return;
      }
      setAddingPlan(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [addingPlan]);

  const nowMs = Date.now();
  const activeTasks = tasks.filter((t) => t.status === 'running' || t.status === 'waiting_approval');
  const activePlans = plans.filter((p) => p.status === 'active');
  const donePlans = plans.filter((p) => p.status === 'done');
  const visibleActivePlans = showAllPlans ? activePlans : activePlans.slice(0, 5);

  const completedCalSet = new Set(completedCalendarKeys);
  const activeCalendarEvents = calendarEvents.filter(
    (e) => !completedCalSet.has(getCalendarCompletionKey(e)) && !completedCalSet.has(e.id)
  );

  const upcomingItems = [
    ...reminders
      .filter((r) => r.status === 'active' && r.dueAt >= nowMs - 30 * 60_000 && r.dueAt <= nowMs + 14 * 24 * 3600_000)
      .map((r) => {
        const isRecurring = Boolean(r.repeat && r.repeat !== 'none');
        const repeatLabel = r.repeat ? REPEAT_BADGE_LABELS[r.repeat] || '' : '';
        const catLabel = r.category ? CATEGORY_BADGE_LABELS[r.category] || '' : '';
        const sourceLabel =
          catLabel || (r.source === 'auto' ? '自动' : r.source === 'chat' ? '聊过' : r.source === 'sms' ? '短信' : r.source === 'calendar' ? '日历' : '备忘');
        return {
          key: `rem-${r.id}`,
          id: r.id,
          calKey: '',
          isReminder: true,
          isRecurring,
          repeatLabel,
          title: r.title,
          at: r.dueAt,
          sourceLabel,
          detail: r.note || '',
        };
      }),
    ...activeCalendarEvents
      .filter((e) => e.startMs >= nowMs - 15 * 60_000 && e.startMs <= nowMs + 48 * 3600_000)
      .map((e) => ({
        key: `cal-${e.id}`,
        id: e.id,
        calKey: getCalendarCompletionKey(e),
        isReminder: false,
        isRecurring: false,
        repeatLabel: '',
        title: e.title,
        at: e.startMs,
        sourceLabel: '日历',
        detail: e.location || '',
      })),
  ]
    .sort((a, b) => a.at - b.at)
    .slice(0, 8);

  const pluginCtx = {
    events,
    calendarEvents: activeCalendarEvents,
    collectedPickups,
    shipments,
    onRefreshShipments,
    onAddShipment,
    onMarkPickupCollected,
    onSendPrompt,
    onJumpTab,
    onRefreshInbox,
    onToast,
  };

  const pickupEnabled = builtinPlugins.some((p) => p.id === 'pickup' && p.enabled);
  const dayBriefEnabled = builtinPlugins.some((p) => p.id === 'day-brief' && p.enabled);

  const hasCalendarInUpcoming = upcomingItems.some((it) => !it.isReminder);
  const pickupNode = pickupEnabled ? BUILTIN_PLUGIN_RENDERERS.pickup?.render(pluginCtx) : null;
  const dayBriefNode =
    dayBriefEnabled && !hasCalendarInUpcoming
      ? BUILTIN_PLUGIN_RENDERERS['day-brief']?.render(pluginCtx)
      : null;

  return (
    <div className="cca-scroll px-4 pt-2 cca-pb-dock">
      <div className="flex flex-col gap-3 cca-stagger">
        {/* Briefing Card */}
        <div className="cca-card px-4 py-3.5">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="font-semibold text-[var(--text)]">
              {briefing ? briefing.title : '今日简报'}
            </span>
            <button
              type="button"
              aria-label="刷新简报"
              disabled={briefingRunning}
              className="cca-icon-btn w-7 h-7"
              onClick={onRunBriefing}
            >
              <RefreshCw size={14} className={briefingRunning ? 'animate-spin' : ''} />
            </button>
          </div>
          <div className="t-body text-[var(--text)]/90">
            <MarkdownContent
              compact
              content={
                briefing
                  ? briefing.summary
                      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
                      .trim()
                      .replace(/^(?:早间|晚间|今日)简报\s*\n+/, '')
                      .trim()
                  : '这会儿挺安静的，没什么急事。有想交代的随时回主聊天说一声。'
              }
            />
          </div>
        </div>

        {/* Upcoming Reminders & Calendar */}
        <div className="cca-card px-4 py-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
            <span className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
              <Bell size={14} className="text-[var(--accent)]" />
              近期惦记
            </span>
          </div>

          {upcomingItems.length === 0 ? (
            <div className="t-meta py-3 text-center">暂时没有待办提醒</div>
          ) : (
            <div className="flex flex-col divide-y divide-[var(--border)]">
              {upcomingItems.map((it) => {
                const isExpanded = expandedUpcomingKey === it.key;
                const metaParts = [it.sourceLabel, it.repeatLabel].filter(Boolean).join(' · ');
                return (
                  <div key={it.key} className="flex flex-col">
                    <div className="py-2.5 last:pb-0.5 flex items-center justify-between gap-2.5">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        className="min-w-0 flex-1 text-left bg-transparent border-0 p-0 cca-card-press"
                        onClick={() =>
                          setExpandedUpcomingKey((prev) => (prev === it.key ? null : it.key))
                        }
                      >
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium text-[var(--text)] truncate">{it.title}</span>
                          <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium shrink-0">
                            {it.sourceLabel}
                          </span>
                          {it.repeatLabel && (
                            <span className="px-1.5 py-0.5 rounded-full bg-[var(--surface-elevated)] text-[var(--text-muted)] text-[10.5px] font-medium shrink-0">
                              {it.repeatLabel}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 mt-0.5">
                          <span className="t-meta tabular truncate min-w-0">
                            {formatRelativeCountdown(it.at)}
                            {it.detail ? ` · ${it.detail}` : ''}
                          </span>
                          <ChevronDown
                            size={13}
                            className="shrink-0 text-[var(--text-faint)] transition-transform duration-200"
                            style={{ transform: isExpanded ? 'rotate(180deg)' : undefined }}
                          />
                        </div>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          aria-label={it.isRecurring ? '本次完成' : '完成'}
                          className="cca-btn-ghost py-1 px-2 text-[12px]"
                          onClick={() => {
                            if (expandedUpcomingKey === it.key) {
                              setExpandedUpcomingKey(null);
                            }
                            if (it.isReminder) {
                              onCompleteReminder(it.id, it.isRecurring);
                            } else {
                              onCompleteCalendarEvent?.(it.calKey);
                            }
                          }}
                        >
                          <Check size={13} />
                          {it.isRecurring ? '本次完成' : '完成'}
                        </button>
                        {it.isReminder && it.isRecurring && (
                          <button
                            type="button"
                            aria-label="删除重复提醒"
                            className="cca-icon-btn w-7 h-7"
                            onClick={() => onDeleteReminder(it.id)}
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="rounded-[14px] bg-[var(--surface-elevated)]/85 border border-[var(--border)] px-3 py-2 mb-2 flex flex-col gap-1.5 text-[12px]">
                        <div className="text-[var(--text)] font-medium break-words">
                          {it.title}
                        </div>
                        <div className="flex flex-col gap-1 text-[var(--text-muted)]">
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-[var(--text-faint)] shrink-0">时间</span>
                            <span className="tabular text-[var(--text)]/90">
                              {formatExactTime(it.at)}
                            </span>
                          </div>
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-[var(--text-faint)] shrink-0">来源</span>
                            <span className="text-[var(--text)]/90">{metaParts}</span>
                          </div>
                          {it.detail && (
                            <div className="flex items-baseline gap-1.5">
                              <span className="text-[var(--text-faint)] shrink-0">
                                {it.isReminder ? '备注' : '地点'}
                              </span>
                              <span className="text-[var(--text)]/90 break-words min-w-0">
                                {it.detail}
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 pt-1.5 border-t border-[var(--border)]">
                          <button
                            type="button"
                            className="cca-btn-ghost py-1 px-2.5 text-[11.5px]"
                            onClick={() => {
                              setExpandedUpcomingKey(null);
                              onSendPrompt(
                                `关于「${it.title}」（${formatRelativeCountdown(it.at)}${it.detail ? `，${it.detail}` : ''}），帮我看看需要注意些什么？`
                              );
                            }}
                          >
                            <MessageCircle size={12} />
                            问 Zest
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent Plans (近期计划) */}
        <div className="cca-card px-4 py-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
            <span className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
              <ListChecks size={14} className="text-[var(--accent)]" />
              近期计划{activePlans.length > 0 ? `（${activePlans.length}）` : ''}
            </span>
            <div className="flex items-center gap-1.5">
              {donePlans.length > 0 && (
                <button
                  type="button"
                  className="text-[var(--text-meta)] text-[var(--text-muted)] bg-transparent border-0 p-0 font-medium"
                  onClick={() => setShowDonePlans((v) => !v)}
                >
                  {showDonePlans ? '隐藏已完成' : `已完成（${donePlans.length}）`}
                </button>
              )}
              <button
                ref={planAddBtnRef}
                type="button"
                aria-label="添加近期计划"
                className="cca-icon-btn w-7 h-7"
                onClick={() => setAddingPlan((v) => !v)}
              >
                <Plus size={14} />
              </button>
            </div>
          </div>

          {addingPlan && (
            <form
              ref={planFormRef}
              className="flex items-center gap-2 py-2.5 border-b border-[var(--border)]"
              onSubmit={(e) => {
                e.preventDefault();
                const t = planTitle.trim();
                if (!t) return;
                onAddPlan({ title: t, timeframe: planTimeframe.trim() || undefined });
                setPlanTitle('');
                setPlanTimeframe('');
                setAddingPlan(false);
              }}
            >
              <input
                className="cca-field py-1.5 px-2.5 text-[12.5px] min-w-0 flex-1"
                value={planTitle}
                onChange={(e) => setPlanTitle(e.target.value)}
                placeholder="想做什么计划？"
              />
              <input
                className="cca-field py-1.5 px-2.5 text-[12.5px] w-[96px] shrink-0"
                value={planTimeframe}
                onChange={(e) => setPlanTimeframe(e.target.value)}
                placeholder="时间（如本周）"
              />
              <button type="submit" className="cca-btn-primary py-1.5 px-2.5 text-[12px] shrink-0">
                添加
              </button>
            </form>
          )}

          {activePlans.length === 0 ? (
            <div className="t-meta py-3 text-center">暂时没有计划，直接和 Zest 说或点 + 记下来</div>
          ) : (
            <div className="flex flex-col divide-y divide-[var(--border)]">
              {visibleActivePlans.map((plan) => (
                <div key={plan.id} className="py-2.5 last:pb-0.5 flex items-center justify-between gap-2.5">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left bg-transparent border-0 p-0 cca-card-press"
                    onClick={() =>
                      onSendPrompt(
                        `关于我的近期计划「${plan.title}」${plan.timeframe ? `（${plan.timeframe}）` : ''}${plan.note ? `，备注：${plan.note}` : ''}，帮我拆解一下接下来怎么推进比较顺？`
                      )
                    }
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-medium text-[var(--text)] truncate">{plan.title}</span>
                      {plan.timeframe && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium shrink-0">
                          {plan.timeframe}
                        </span>
                      )}
                      {plan.priority === 'high' && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[var(--amber-soft)] text-[var(--amber)] text-[10.5px] font-medium shrink-0">
                          重要
                        </span>
                      )}
                      {plan.source === 'chat' && !plan.timeframe && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[var(--surface-elevated)] text-[var(--text-muted)] text-[10.5px] font-medium shrink-0">
                          聊过
                        </span>
                      )}
                    </div>
                    {plan.note && (
                      <div className="t-meta truncate mt-0.5">{plan.note}</div>
                    )}
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label="完成计划"
                      className="cca-btn-ghost py-1 px-2 text-[12px]"
                      onClick={() => onTogglePlan(plan.id, 'done')}
                    >
                      <Check size={13} />
                      完成
                    </button>
                    <button
                      type="button"
                      aria-label="删除计划"
                      className="cca-icon-btn w-7 h-7"
                      onClick={() => onDeletePlan(plan.id)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activePlans.length > 5 && (
            <div className="pt-2 mt-1 border-t border-[var(--border)] flex justify-center">
              <button
                type="button"
                className="text-[var(--text-meta)] text-[var(--accent)] bg-transparent border-0 p-0 font-medium"
                onClick={() => setShowAllPlans((v) => !v)}
              >
                {showAllPlans ? '收起' : `展开全部（${activePlans.length}）`}
              </button>
            </div>
          )}

          {showDonePlans && donePlans.length > 0 && (
            <div className="mt-2 pt-2 border-t border-[var(--border)] flex flex-col divide-y divide-[var(--border)]">
              {donePlans.slice(0, 8).map((plan) => (
                <div key={plan.id} className="py-2 last:pb-0.5 flex items-center justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] line-through text-[var(--text-muted)] truncate">
                      {plan.title}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label="恢复计划"
                      className="cca-icon-btn w-7 h-7"
                      onClick={() => onTogglePlan(plan.id, 'active')}
                    >
                      <RotateCcw size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label="删除已完成计划"
                      className="cca-icon-btn w-7 h-7"
                      onClick={() => onDeletePlan(plan.id)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Active Tasks Strip */}
        {activeTasks.length > 0 && (
          <div className="cca-card px-4 py-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
              <span className="flex items-center gap-2 font-semibold text-[var(--text)]">
                <span className="w-2 h-2 rounded-full bg-[var(--ok)] cca-live-dot" />
                进行中（{activeTasks.length}）
              </span>
              <button
                type="button"
                className="text-[var(--text-meta)] text-[var(--accent)] bg-transparent border-0 p-0 flex items-center gap-1"
                onClick={() => onJumpTab('tasks')}
              >
                <ListChecks size={13} />
                查看目标
              </button>
            </div>
            <div className="flex flex-col divide-y divide-[var(--border)]">
              {activeTasks.slice(0, 3).map((task) => {
                const lastStep = task.steps[task.steps.length - 1];
                return (
                  <button
                    key={task.id}
                    type="button"
                    className="py-2.5 text-left bg-transparent border-0 flex flex-col gap-0.5 cca-card-press"
                    onClick={() => onJumpTab('tasks', 'list')}
                  >
                    <span className="font-medium text-[var(--text)] truncate">{task.title}</span>
                    <span className="t-meta truncate">{lastStep?.label || '处理中'}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {pickupNode}
        {dayBriefNode}
      </div>
    </div>
  );
};
