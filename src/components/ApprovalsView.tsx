import React, { useState } from 'react';
import { RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import type {
  InstalledPlugin,
  CCAPermission,
  CcaSettings,
  SentinelApproval,
} from '../types/cca';
import { resolveApproval } from '../services/hub';

const PERM_LABEL: Record<CCAPermission, string> = {
  assistant: '对话',
  notify: '提醒',
  deeplink: '拉起应用',
  'calendar.read': '读取日历',
  'calendar.write': '写入日历',
  'inbox.read': '读取短信',
  alarm: '闹钟计时',
  reminders: '日程提醒',
  agenda: '今日安排',
  tasks: '后台任务',
  'plugins.bridge': '跨插件联动',
};

interface ApprovalsViewProps {
  pending: SentinelApproval[];
  history: SentinelApproval[];
  pendingPlugins: InstalledPlugin[];
  onRefresh: () => void;
  onApprovePlugin: (id: string) => void;
  onRejectPlugin: (id: string) => void;
  settings: CcaSettings;
  onToast: (msg: string) => void;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export const ApprovalsView: React.FC<ApprovalsViewProps> = ({
  pending,
  history,
  pendingPlugins,
  onRefresh,
  onApprovePlugin,
  onRejectPlugin,
  settings,
  onToast,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleResolve = async (
    id: string,
    decision: 'approved' | 'denied',
    scope: 'once' | 'session' = 'once'
  ) => {
    setBusyId(id);
    try {
      await resolveApproval(settings, id, decision, scope);
      onRefresh();
      onToast(decision === 'approved' ? '已批准' : '已拒绝');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusyId(null);
    }
  };

  const totalPending = pending.length + pendingPlugins.length;

  return (
    <div className="cca-scroll px-4 pt-2 cca-pb-dock">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-[22px] font-bold tracking-[-0.03em] m-0">审批</h1>
        <button type="button" aria-label="刷新" className="cca-icon-btn" onClick={onRefresh}>
          <RefreshCw size={17} />
        </button>
      </div>

      {totalPending === 0 ? (
        <div className="py-20 text-center flex flex-col items-center gap-2.5">
          <div className="w-12 h-12 rounded-full bg-[var(--ok-soft)] flex items-center justify-center cca-pop-in">
            <ShieldCheck size={24} className="text-[var(--ok)]" />
          </div>
          <div className="font-semibold text-[var(--text)]">一切就绪</div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 mb-6 cca-stagger">
          {pending.map((item) => (
            <div key={item.id} className="cca-card-amber cca-card-press p-4 flex flex-col gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert size={18} className="text-[var(--amber)] shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-[var(--text)]">{item.title}</div>
                  {item.target && <div className="t-meta mt-0.5">{item.target}</div>}
                  <div className="t-body mt-1.5 text-[var(--text)]">{item.summary}</div>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyId === item.id}
                  className="cca-btn-amber flex-1"
                  onClick={() => handleResolve(item.id, 'approved', 'once')}
                >
                  批准本次
                </button>
                <button
                  type="button"
                  disabled={busyId === item.id}
                  className="cca-btn-ghost flex-1"
                  onClick={() => handleResolve(item.id, 'approved', 'session')}
                >
                  本任务允许
                </button>
                <button
                  type="button"
                  disabled={busyId === item.id}
                  className="cca-btn-ghost text-[var(--danger)]"
                  onClick={() => handleResolve(item.id, 'denied')}
                >
                  拒绝
                </button>
              </div>
            </div>
          ))}

          {pendingPlugins.map((plugin) => (
            <div key={plugin.id} className="cca-card-amber cca-card-press p-4 flex flex-col gap-3">
              <div>
                <div className="font-semibold text-[var(--text)]">{plugin.name}</div>
                <div className="t-meta mt-1 text-[var(--amber)]">
                  需要权限：{plugin.permissions.map((p) => PERM_LABEL[p] || p).join('、')}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="cca-btn-amber flex-1"
                  onClick={() => onApprovePlugin(plugin.id)}
                >
                  批准
                </button>
                <button
                  type="button"
                  className="cca-btn-ghost flex-1"
                  onClick={() => onRejectPlugin(plugin.id)}
                >
                  拒绝
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {history.length > 0 && (
        <div>
          <div className="t-meta font-medium px-1 mb-2">历史</div>
          <div className="cca-group divide-y divide-[var(--border)]">
            {history.map((item) => (
              <div key={item.id} className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="text-[var(--text)] truncate">{item.title}</span>
                <span className="t-meta tabular shrink-0">
                  {item.status === 'approved' ? '已批准' : item.status === 'denied' ? '已拒绝' : '已过期'} ·{' '}
                  {formatTime(item.resolvedAt || item.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
