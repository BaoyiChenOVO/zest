import React, { useState } from 'react';
import {
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  Loader2,
  MessageCircle,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { CcaSettings, CcaTask } from '../types/cca';
import { cancelTask, deleteTask } from '../services/hub';
import { MarkdownContent } from './MarkdownContent';

interface TasksViewProps {
  tasks: CcaTask[];
  onRefreshTasks: () => void;
  onCreateMission: (goal: string) => void;
  onSendResultToChat?: (text: string) => void;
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
  tasks,
  onRefreshTasks,
  onCreateMission,
  onSendResultToChat,
  settings,
  onToast,
}) => {
  const [goalInput, setGoalInput] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <div className="cca-scroll px-4 pt-2 cca-pb-dock">
      <div className="flex items-center justify-between mb-3">
        <h1 className="text-[22px] font-bold tracking-[-0.03em] m-0">目标</h1>
        <button
          type="button"
          aria-label="刷新"
          className="cca-icon-btn"
          onClick={onRefreshTasks}
        >
          <RefreshCw size={17} />
        </button>
      </div>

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
            placeholder="交代一个目标，Zest 会直接拆解并执行…"
          />
          <button
            type="submit"
            aria-label="执行目标"
            disabled={!goalInput.trim()}
            className="w-9 h-9 rounded-full bg-[var(--accent)] border-0 flex items-center justify-center shrink-0 text-[var(--accent-ink)] disabled:opacity-35"
          >
            <ArrowUp size={18} strokeWidth={2.4} />
          </button>
        </form>

        {tasks.length === 0 ? (
          <div className="py-16 text-center">
            <div className="text-[var(--text)] font-medium">还没有进行中的目标</div>
            <div className="t-meta mt-1">比如：帮我规划周末两天杭州行程，或查一下明天北京飞上海最低价</div>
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
                        {task.steps.length > 0 && (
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
                        )}

                        {task.result && (
                          <div className="text-[var(--text)] bg-[var(--surface-elevated)] rounded-xl p-3">
                            <MarkdownContent content={task.result} compact />
                          </div>
                        )}
                        {task.error && (
                          <div className="text-[var(--text-meta)] text-[var(--danger)]">{task.error}</div>
                        )}

                        <div className="flex items-center gap-2 flex-wrap">
                          {(task.status === 'running' || task.status === 'waiting_approval') && (
                            <button
                              type="button"
                              className="cca-btn-ghost py-1.5"
                              onClick={async () => {
                                await cancelTask(settings, task.id);
                                onRefreshTasks();
                                onToast('已取消目标');
                              }}
                            >
                              取消
                            </button>
                          )}
                          {task.result && onSendResultToChat && (
                            <button
                              type="button"
                              className="cca-btn-ghost py-1.5"
                              onClick={() => onSendResultToChat(`继续聊聊刚才的目标「${task.title}」`)}
                            >
                              <MessageCircle size={14} />
                              继续追问
                            </button>
                          )}
                          <button
                            type="button"
                            className="cca-btn-ghost py-1.5 text-[var(--danger)] ml-auto"
                            onClick={async () => {
                              await deleteTask(settings, task.id);
                              onRefreshTasks();
                              onToast('已删除');
                            }}
                          >
                            <Trash2 size={14} />
                            删除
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
    </div>
  );
};
