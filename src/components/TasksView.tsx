import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  CornerDownLeft,
  Globe,
  Keyboard,
  Loader2,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Square,
  Trash2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import type { CcaSettings, CcaTask, VmFrame, VmStatus } from '../types/cca';
import {
  cancelTask,
  clickVm,
  deleteTask,
  fetchVmFrame,
  fetchVmStatus,
  navigateVm,
  pressVmKey,
  scrollVm,
  startVm,
  stopVm,
  typeVm,
  vmTabAction,
} from '../services/hub';
import { MarkdownContent } from './MarkdownContent';
import { SegmentedControl } from './SegmentedControl';

interface TasksViewProps {
  subTab: 'list' | 'vm';
  onSubTabChange: (t: 'list' | 'vm') => void;
  tasks: CcaTask[];
  onRefreshTasks: () => void;
  onCreateMission: (goal: string) => void;
  onHandoverToChat: (text: string) => void;
  settings: CcaSettings;
  onToast: (msg: string) => void;
}

const STATUS_META: Record<CcaTask['status'], { text: string; color: string }> = {
  running: { text: '进行中', color: 'var(--ok)' },
  waiting_approval: { text: '待确认', color: 'var(--amber)' },
  done: { text: '已完成', color: 'var(--accent)' },
  failed: { text: '未完成', color: 'var(--danger)' },
  cancelled: { text: '已取消', color: 'var(--text-muted)' },
};

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export const TasksView: React.FC<TasksViewProps> = ({
  subTab,
  onSubTabChange,
  tasks,
  onRefreshTasks,
  onCreateMission,
  onHandoverToChat,
  settings,
  onToast,
}) => {
  const [goalInput, setGoalInput] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [subDir, setSubDir] = useState<'forward' | 'backward' | 'fade'>('fade');

  const handleSubTabChange = (next: 'list' | 'vm') => {
    if (next === subTab) return;
    setSubDir(next === 'vm' ? 'forward' : 'backward');
    onSubTabChange(next);
  };
  const [vmStatus, setVmStatus] = useState<VmStatus>({
    running: false,
    tabs: [],
    activeTabId: null,
  });
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [frame, setFrame] = useState<VmFrame | null>(null);
  const [liveOn, setLiveOn] = useState(true);
  const [urlInput, setUrlInput] = useState('');
  const [vmBusy, setVmBusy] = useState(false);
  const [vmInput, setVmInput] = useState('');
  const [vmSending, setVmSending] = useState(false);
  const [tapRipple, setTapRipple] = useState<{ xPct: number; yPct: number; id: number } | null>(null);
  const [focusedHint, setFocusedHint] = useState(false);
  const rippleTimerRef = useRef<number | null>(null);
  const focusedHintTimerRef = useRef<number | null>(null);
  const vmInputRef = useRef<HTMLInputElement | null>(null);
  const vmTouchRef = useRef<{
    active: boolean;
    swiped: boolean;
    startX: number;
    startY: number;
    lastY: number;
  }>({ active: false, swiped: false, startX: 0, startY: 0, lastY: 0 });
  const lastTouchAtRef = useRef(0);

  useEffect(() => {
    return () => {
      if (rippleTimerRef.current !== null) window.clearTimeout(rippleTimerRef.current);
      if (focusedHintTimerRef.current !== null) window.clearTimeout(focusedHintTimerRef.current);
    };
  }, []);

  const loadVm = useCallback(async (touch = false) => {
    try {
      const st = await fetchVmStatus(settings);
      setVmStatus(st);
      if (st.running) {
        const nextTabId = activeTabId && st.tabs.some((t) => t.id === activeTabId)
          ? activeTabId
          : st.activeTabId;
        if (nextTabId !== activeTabId) setActiveTabId(nextTabId);
        const f = await fetchVmFrame(settings, nextTabId, touch);
        setFrame(f);
        if (f.url && f.url !== 'about:blank') {
          setUrlInput((prev) => (prev ? prev : f.url!));
        }
      } else {
        setFrame(null);
        setActiveTabId(null);
      }
    } catch {}
  }, [activeTabId, settings]);

  useEffect(() => {
    if (subTab !== 'vm') return;
    loadVm(false);
    if (!liveOn) return;
    const intervalMs = vmStatus.running ? 1500 : 5000;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadVm(false);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [subTab, liveOn, vmStatus.running, loadVm]);

  const handleStartVm = async () => {
    setVmBusy(true);
    try {
      const targetUrl = urlInput.trim() || undefined;
      const st = await startVm(settings, targetUrl);
      setVmStatus(st);
      setActiveTabId(st.activeTabId);
      setFrame(await fetchVmFrame(settings, st.activeTabId, true));
    } catch (err) {
      onToast(err instanceof Error ? err.message : '启动失败');
    } finally {
      setVmBusy(false);
    }
  };

  const handleStopVm = async () => {
    setVmBusy(true);
    try {
      const st = await stopVm(settings);
      setVmStatus(st);
      setActiveTabId(null);
      setFrame(null);
      onToast('虚拟机已停止');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '停止失败');
    } finally {
      setVmBusy(false);
    }
  };

  const handleNavigate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setVmBusy(true);
    try {
      const st = await navigateVm(settings, urlInput.trim());
      setVmStatus(st);
      setActiveTabId(st.activeTabId);
      setTimeout(() => loadVm(true), 800);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '跳转失败');
    } finally {
      setVmBusy(false);
    }
  };

  const showRipple = (xRatio: number, yRatio: number) => {
    const id = Date.now();
    setTapRipple({ xPct: xRatio * 100, yPct: yRatio * 100, id });
    if (rippleTimerRef.current !== null) window.clearTimeout(rippleTimerRef.current);
    rippleTimerRef.current = window.setTimeout(() => setTapRipple(null), 420);
  };

  const performVmClick = async (xRatio: number, yRatio: number) => {
    showRipple(xRatio, yRatio);
    try {
      const res = await clickVm(settings, activeTabId, xRatio, yRatio);
      if (res?.focusedInput) {
        setFocusedHint(true);
        if (focusedHintTimerRef.current !== null) window.clearTimeout(focusedHintTimerRef.current);
        focusedHintTimerRef.current = window.setTimeout(() => setFocusedHint(false), 3000);
      }
      setTimeout(() => loadVm(true), 320);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleFrameTap = async (e: React.MouseEvent<HTMLImageElement>) => {
    if (Date.now() - lastTouchAtRef.current < 600) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const xRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const yRatio = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    await performVmClick(xRatio, yRatio);
  };

  const handleFrameTouchStart = (e: React.TouchEvent<HTMLImageElement>) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    vmTouchRef.current = {
      active: true,
      swiped: false,
      startX: t.clientX,
      startY: t.clientY,
      lastY: t.clientY,
    };
  };

  const handleFrameTouchMove = (e: React.TouchEvent<HTMLImageElement>) => {
    const st = vmTouchRef.current;
    if (!st.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.startX;
    const dy = t.clientY - st.startY;
    st.lastY = t.clientY;
    if (!st.swiped && Math.abs(dy) > 22 && Math.abs(dy) > Math.abs(dx) * 1.2) {
      st.swiped = true;
    }
  };

  const handleFrameTouchEnd = async (e: React.TouchEvent<HTMLImageElement>) => {
    const st = vmTouchRef.current;
    if (!st.active) return;
    st.active = false;
    lastTouchAtRef.current = Date.now();
    const dy = st.lastY - st.startY;
    if (st.swiped && Math.abs(dy) > 24) {
      try {
        await scrollVm(settings, activeTabId, Math.round(-dy * 2.2));
        setTimeout(() => loadVm(true), 280);
      } catch (err) {
        onToast(err instanceof Error ? err.message : '滚动失败');
      }
      return;
    }
    if (e.changedTouches.length === 1) {
      const t = e.changedTouches[0];
      const rect = e.currentTarget.getBoundingClientRect();
      const xRatio = Math.max(0, Math.min(1, (t.clientX - rect.left) / rect.width));
      const yRatio = Math.max(0, Math.min(1, (t.clientY - rect.top) / rect.height));
      await performVmClick(xRatio, yRatio);
    }
  };

  const handleVmType = async (submit: boolean) => {
    if (!vmInput && !submit) return;
    setVmSending(true);
    try {
      await typeVm(settings, activeTabId, vmInput, { submit });
      setVmInput('');
      setTimeout(() => loadVm(true), 280);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '输入失败');
    } finally {
      setVmSending(false);
    }
  };

  const handleVmKey = async (
    key: 'Enter' | 'Backspace' | 'Tab' | 'Escape' | 'Clear'
  ) => {
    try {
      await pressVmKey(settings, activeTabId, key);
      setTimeout(() => loadVm(true), 240);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '按键失败');
    }
  };

  const handleVmScroll = async (deltaY: number) => {
    try {
      await scrollVm(settings, activeTabId, deltaY);
      setTimeout(() => loadVm(true), 240);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '滚动失败');
    }
  };

  const handleVmAction = async (
    action: 'back' | 'forward' | 'reload' | 'closeTab',
    tabOverride?: string
  ) => {
    try {
      const res = await vmTabAction(settings, tabOverride || activeTabId, action);
      setVmStatus(res.status);
      if (action === 'closeTab') {
        setActiveTabId(res.status.activeTabId);
      }
      setTimeout(() => loadVm(true), 320);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  return (
    <div className="cca-scroll px-4 pt-2 cca-pb-dock">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h1 className="text-[22px] font-bold tracking-[-0.03em] m-0">目标</h1>
        <SegmentedControl
          className="w-[176px]"
          ariaLabel="目标视图切换"
          options={[
            { value: 'list', label: '列表' },
            { value: 'vm', label: '实时画面' },
          ]}
          value={subTab}
          onChange={handleSubTabChange}
        />
      </div>

      <div key={subTab} className="cca-subview-enter" data-dir={subDir}>
      {subTab === 'list' ? (
        <div className="flex flex-col gap-3">
          <form
            className="cca-composer"
            onSubmit={(e) => {
              e.preventDefault();
              if (!goalInput.trim()) return;
              onCreateMission(goalInput.trim());
              setGoalInput('');
            }}
          >
            <input
              className="cca-composer-input pl-2"
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              placeholder="交代一个目标…"
            />
            <button
              type="submit"
              aria-label="派发"
              disabled={!goalInput.trim()}
              className="w-9 h-9 rounded-full bg-[var(--accent)] border-0 flex items-center justify-center shrink-0 text-[var(--accent-ink)] disabled:opacity-35"
            >
              <ArrowUp size={18} strokeWidth={2.4} />
            </button>
          </form>

          {tasks.length === 0 ? (
            <div className="py-16 text-center">
              <div className="text-[var(--text)] font-medium">还没有进行中的目标</div>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5 cca-stagger">
              {tasks.map((task) => {
                const st = STATUS_META[task.status];
                const lastStep = task.steps[task.steps.length - 1];
                const expanded = expandedId === task.id;
                return (
                  <div key={task.id} className="cca-card overflow-hidden">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      className="w-full px-4 py-3.5 bg-transparent border-0 text-left flex items-center justify-between gap-3 cca-card-press"
                      onClick={() => setExpandedId(expanded ? null : task.id)}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${task.status === 'running' ? 'cca-live-dot' : ''}`}
                            style={{ background: st.color }}
                          />
                          <span className="font-semibold text-[var(--text)] truncate">
                            {task.title}
                          </span>
                        </div>
                        <div className="t-meta truncate mt-1 tabular">
                          {st.text} · {formatTime(task.updatedAt)}
                          {lastStep ? ` · ${lastStep.label}` : ''}
                        </div>
                      </div>
                      <ChevronDown
                        size={17}
                        className={`text-[var(--text-faint)] shrink-0 transition-transform duration-200 ${
                          expanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    <div
                      className="cca-accordion"
                      data-open={expanded ? 'true' : 'false'}
                      aria-hidden={!expanded}
                    >
                      <div className="cca-accordion-inner">
                        <div className="px-4 pb-3.5 pt-1 border-t border-[var(--border)] flex flex-col gap-3">
                          <div className="flex flex-col gap-1.5 pl-1 pt-1">
                            {task.steps.map((step) => (
                              <div key={step.id} className="flex items-start gap-2">
                                {step.status === 'done' ? (
                                  <CheckCircle2 size={14} className="text-[var(--ok)] shrink-0 mt-0.5" />
                                ) : step.status === 'error' ? (
                                  <XCircle size={14} className="text-[var(--danger)] shrink-0 mt-0.5" />
                                ) : (
                                  <Loader2 size={14} className="text-[var(--accent)] shrink-0 mt-0.5 animate-spin" />
                                )}
                                <div className="min-w-0">
                                  <div className="text-[var(--text-meta)] text-[var(--text)]">{step.label}</div>
                                  {step.detail && <div className="t-meta">{step.detail}</div>}
                                </div>
                              </div>
                            ))}
                          </div>

                          {task.result && (
                            <div className="text-[var(--text)] bg-[var(--surface-elevated)] rounded-xl p-3">
                              <MarkdownContent content={task.result} compact />
                            </div>
                          )}
                          {task.error && (
                            <div className="text-[var(--text-meta)] text-[var(--danger)]">{task.error}</div>
                          )}

                          <div className="flex items-center gap-2">
                            {(task.status === 'running' || task.status === 'waiting_approval') && (
                              <>
                                <button
                                  type="button"
                                  className="cca-btn-ghost py-1.5"
                                  onClick={() => handleSubTabChange('vm')}
                                >
                                  <Monitor size={14} />
                                  实时画面
                                </button>
                                <button
                                  type="button"
                                  className="cca-btn-ghost py-1.5"
                                  onClick={async () => {
                                    await cancelTask(settings, task.id);
                                    onRefreshTasks();
                                  }}
                                >
                                  取消
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              aria-label="删除"
                              className="cca-icon-btn ml-auto"
                              onClick={async () => {
                                await deleteTask(settings, task.id);
                                onRefreshTasks();
                              }}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="flex items-center gap-2 t-meta min-w-0 truncate">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${vmStatus.running ? 'cca-live-dot' : ''}`}
                style={{ background: vmStatus.running ? 'var(--ok)' : 'var(--text-faint)' }}
              />
              {vmStatus.running ? (
                <>
                  <span className="truncate">
                    {vmStatus.idleInSeconds != null && vmStatus.idleInSeconds > 0
                      ? `运行中 · ${Math.ceil(vmStatus.idleInSeconds / 60)} 分钟后休眠`
                      : '运行中'}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] shrink-0">
                    <VolumeX size={12} />
                    已静音
                  </span>
                </>
              ) : (
                '按需休眠中'
              )}
            </span>
            <div className="flex items-center gap-0.5 shrink-0">
              {vmStatus.running && (
                <>
                  <button
                    type="button"
                    aria-label="后退"
                    className="cca-icon-btn w-8 h-8"
                    onClick={() => handleVmAction('back')}
                  >
                    <ArrowLeft size={15} />
                  </button>
                  <button
                    type="button"
                    aria-label="前进"
                    className="cca-icon-btn w-8 h-8"
                    onClick={() => handleVmAction('forward')}
                  >
                    <ArrowRight size={15} />
                  </button>
                  <button
                    type="button"
                    aria-label="重新加载"
                    className="cca-icon-btn w-8 h-8"
                    onClick={() => handleVmAction('reload')}
                  >
                    <RotateCw size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={liveOn ? '暂停' : '恢复'}
                    className="cca-icon-btn w-8 h-8"
                    onClick={() => setLiveOn((v) => !v)}
                  >
                    {liveOn ? <Pause size={15} /> : <Play size={15} />}
                  </button>
                  <button
                    type="button"
                    aria-label="停止虚拟机"
                    disabled={vmBusy}
                    className="cca-icon-btn w-8 h-8 text-[var(--danger)]"
                    onClick={handleStopVm}
                  >
                    <Square size={13} fill="currentColor" />
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="cca-card overflow-hidden">
            {frame?.ok && frame.imageBase64 ? (
              <>
                <div className="relative select-none touch-none bg-[var(--surface-elevated)]">
                  <img
                    src={`data:image/jpeg;base64,${frame.imageBase64}`}
                    alt="虚拟机实时画面"
                    draggable={false}
                    onClick={handleFrameTap}
                    onTouchStart={handleFrameTouchStart}
                    onTouchMove={handleFrameTouchMove}
                    onTouchEnd={handleFrameTouchEnd}
                    className="w-full h-auto block cursor-crosshair select-none"
                  />
                  {tapRipple && (
                    <span
                      key={tapRipple.id}
                      className="cca-vm-ripple"
                      style={{ left: `${tapRipple.xPct}%`, top: `${tapRipple.yPct}%` }}
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div className="px-3 py-1.5 text-[11.5px] text-[var(--text-faint)] border-t border-[var(--border)] flex items-center justify-between gap-2">
                  <span
                    className={`truncate transition-colors ${focusedHint ? 'text-[var(--accent)] font-medium' : ''}`}
                  >
                    {focusedHint ? '已聚焦输入框，可在下方输入文字' : '点击画面聚焦输入框 · 上下滑动可滚动'}
                  </span>
                  <button
                    type="button"
                    aria-label="刷新画面"
                    className="bg-transparent border-0 p-0 text-[var(--text-muted)] inline-flex items-center gap-1 shrink-0"
                    onClick={() => loadVm(true)}
                  >
                    <RefreshCw size={11} />
                    刷新
                  </button>
                </div>
              </>
            ) : (
              <div className="py-16 px-4 text-center flex flex-col items-center gap-2.5">
                <Monitor size={28} className="text-[var(--text-faint)]" />
                <div className="t-meta">静音运行 · 仅在需要或手动打开时启动，闲置 5 分钟自动停止</div>
                <button
                  type="button"
                  disabled={vmBusy}
                  className="cca-btn-primary mt-1"
                  onClick={handleStartVm}
                >
                  {vmBusy ? '启动中…' : '启动云端浏览器'}
                </button>
              </div>
            )}
          </div>

          {vmStatus.running && (
            <>
              <form
                className="cca-composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleVmType(true);
                }}
              >
                <Keyboard size={16} className="text-[var(--text-faint)] ml-1 shrink-0" />
                <input
                  ref={vmInputRef}
                  className="cca-composer-input"
                  value={vmInput}
                  onChange={(e) => setVmInput(e.target.value)}
                  placeholder="输入文字、手机号或验证码…"
                />
                <button
                  type="button"
                  disabled={vmSending || !vmInput}
                  className="cca-btn-ghost py-1.5 px-2.5 shrink-0"
                  onClick={() => handleVmType(false)}
                >
                  输入
                </button>
                <button
                  type="submit"
                  aria-label="输入并回车"
                  disabled={vmSending}
                  className="w-8 h-8 rounded-full bg-[var(--accent)] border-0 flex items-center justify-center shrink-0 text-[var(--accent-ink)] disabled:opacity-40"
                >
                  <CornerDownLeft size={15} />
                </button>
              </form>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <button type="button" className="cca-btn-ghost py-1 px-2.5 text-[12px] shrink-0" onClick={() => handleVmKey('Enter')}>回车</button>
                <button type="button" className="cca-btn-ghost py-1 px-2.5 text-[12px] shrink-0" onClick={() => handleVmKey('Backspace')}>退格</button>
                <button type="button" className="cca-btn-ghost py-1 px-2.5 text-[12px] shrink-0" onClick={() => handleVmKey('Clear')}>清空</button>
                <button type="button" className="cca-btn-ghost py-1 px-2.5 text-[12px] shrink-0" onClick={() => handleVmKey('Tab')}>Tab</button>
                <button type="button" className="cca-btn-ghost py-1 px-2.5 text-[12px] shrink-0" onClick={() => handleVmKey('Escape')}>Esc</button>
                <button type="button" className="cca-btn-ghost py-1 px-2.5 text-[12px] shrink-0" onClick={() => handleVmScroll(-380)}>上滚</button>
                <button type="button" className="cca-btn-ghost py-1 px-2.5 text-[12px] shrink-0" onClick={() => handleVmScroll(380)}>下滚</button>
              </div>

              <button
                type="button"
                className="cca-btn-ghost w-full py-2.5 justify-center font-medium text-[var(--accent)]"
                onClick={() =>
                  onHandoverToChat('我已经在云端浏览器里登录完成了，现在交给你继续处理当前页面。')
                }
              >
                <CheckCircle2 size={15} />
                我已登录，交回 Zest 继续
              </button>
            </>
          )}

          <form className="cca-composer" onSubmit={handleNavigate}>
            <Globe size={16} className="text-[var(--text-faint)] ml-1 shrink-0" />
            <input
              className="cca-composer-input"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="输入网址按需打开…"
            />
            <button type="submit" disabled={vmBusy || !urlInput.trim()} className="cca-btn-primary py-1.5 px-3.5">
              前往
            </button>
          </form>

          {vmStatus.tabs.length > 1 && (
            <div className="flex gap-2 overflow-x-auto no-scrollbar">
              {vmStatus.tabs.map((tab) => {
                const isActive = (activeTabId || vmStatus.activeTabId) === tab.id;
                return (
                  <div
                    key={tab.id}
                    className={
                      isActive
                        ? 'cca-btn-primary py-1 pl-3 pr-1.5 shrink-0 gap-1'
                        : 'cca-btn-ghost py-1 pl-3 pr-1.5 shrink-0 gap-1'
                    }
                  >
                    <button
                      type="button"
                      className="bg-transparent border-0 p-0 text-inherit max-w-[120px] truncate"
                      onClick={() => {
                        setActiveTabId(tab.id);
                        setTimeout(() => loadVm(true), 120);
                      }}
                    >
                      {tab.title || '标签页'}
                    </button>
                    <button
                      type="button"
                      aria-label="关闭标签页"
                      className="bg-transparent border-0 p-0.5 text-inherit opacity-75 hover:opacity-100 inline-flex items-center justify-center"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleVmAction('closeTab', tab.id);
                      }}
                    >
                      <X size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
};
