import React, { useEffect, useState } from 'react';
import {
  AlarmClock,
  Bell,
  Database,
  RefreshCw,
  ScanText,
  Send,
  ShieldCheck,
  Timer,
} from 'lucide-react';
import { isNativeAndroid, ccaBridge } from '../bridge/ccaBridge';
import type {
  CalendarEventItem,
  CapturedEvent,
  LinkSectionId,
  CcaSettings,
  NotificationActionLog,
  PermissionsStatus,
  SharedItem,
} from '../types/cca';
import { extractPickupCodes, isWeChatEvent, matchesKeywords } from '../services/actions';
import { SegmentedControl } from './SegmentedControl';

const LINK_SECTION_ORDER: LinkSectionId[] = ['notify', 'inbox', 'share', 'calendar'];

interface AndroidLinkViewProps {
  section: LinkSectionId;
  onSectionChange: (s: LinkSectionId) => void;
  settings: CcaSettings;
  onUpdateSettings: (patch: Partial<CcaSettings>) => void;
  permissions: PermissionsStatus;
  onRefreshPermissions: () => void;
  events: CapturedEvent[];
  onRefreshInbox: () => void;
  onClearInbox: () => void;
  actionLogs: NotificationActionLog[];
  shareHistory: SharedItem[];
  onClearShareHistory: () => void;
  calendarEvents: CalendarEventItem[];
  onRefreshCalendar: () => void;
  onSendToAssistant: (text: string) => void;
  onToast: (msg: string) => void;
}

const SwitchRow: React.FC<{
  label: string;
  desc?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, desc, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4 py-2.5">
    <div className="min-w-0">
      <div className="text-[var(--text)]">{label}</div>
      {desc && <div className="t-meta">{desc}</div>}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="cca-switch"
      onClick={() => onChange(!checked)}
    >
      <span className="cca-switch-thumb" />
    </button>
  </div>
);

function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export const AndroidLinkView: React.FC<AndroidLinkViewProps> = ({
  section,
  onSectionChange,
  settings,
  onUpdateSettings,
  permissions,
  onRefreshPermissions,
  events,
  onRefreshInbox,
  onClearInbox,
  actionLogs,
  shareHistory,
  onClearShareHistory,
  calendarEvents,
  onRefreshCalendar,
  onSendToAssistant,
  onToast,
}) => {
  const [secDir, setSecDir] = useState<'forward' | 'backward' | 'fade'>('fade');
  const [dbStats, setDbStats] = useState<{ ftsMode: string; factsCount: number; episodesCount: number; ledgerCount: number } | null>(null);

  useEffect(() => {
    ccaBridge.dbGetStats().then(setDbStats).catch(() => {});
  }, [section]);

  const handleSectionChange = (next: LinkSectionId) => {
    if (next === section) return;
    const prevIdx = LINK_SECTION_ORDER.indexOf(section);
    const nextIdx = LINK_SECTION_ORDER.indexOf(next);
    setSecDir(nextIdx > prevIdx ? 'forward' : 'backward');
    onSectionChange(next);
  };

  // Section 1: Reminder composer
  const [remTitle, setRemTitle] = useState('取快递提醒');
  const [remBody, setRemBody] = useState('东门 3 号驿站取包裹');
  const [remDelayMin, setRemDelayMin] = useState('0');
  const [remUrgent, setRemUrgent] = useState(false);

  // Section 2: Keywords input
  const [kwInput, setKwInput] = useState(settings.keywords.join(', '));

  // Section 4: Alarm & Timer
  const [alarmTime, setAlarmTime] = useState('08:30');
  const [alarmMsg, setAlarmMsg] = useState('起床');
  const [timerMin, setTimerMin] = useState('10');
  const [timerMsg, setTimerMsg] = useState('休息一下');

  const handleScheduleReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remTitle.trim()) return;
    const delaySec = Math.max(0, Math.round(Number(remDelayMin || 0) * 60));
    try {
      await ccaBridge.scheduleNotification({
        id: Math.floor(Date.now() % 1_000_000),
        title: remTitle.trim(),
        body: remBody.trim() || '点击处理提醒',
        delaySeconds: delaySec,
        urgent: remUrgent,
      });
      onToast(delaySec > 0 ? `已预约 ${remDelayMin} 分钟后锁屏提醒` : '已发送锁屏提醒');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发送提醒失败');
    }
  };

  const handleSaveKeywords = () => {
    const parsed = kwInput
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    onUpdateSettings({ keywords: parsed });
    onToast(`已保存 ${parsed.length} 个关键词`);
  };

  const handleSetAlarm = async () => {
    const [hh, mm] = alarmTime.split(':').map((n) => parseInt(n, 10));
    if (Number.isNaN(hh) || Number.isNaN(mm)) return;
    try {
      await ccaBridge.setAlarm({ hour: hh, minute: mm, message: alarmMsg.trim() || 'Zest 闹钟' });
      onToast(`已拉起 ${alarmTime} 系统闹钟`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '拉起闹钟失败');
    }
  };

  const handleSetTimer = async () => {
    const mins = Number(timerMin);
    if (Number.isNaN(mins) || mins <= 0) return;
    try {
      await ccaBridge.setTimer({
        seconds: Math.round(mins * 60),
        message: timerMsg.trim() || 'Zest 倒计时',
      });
      onToast(`已启动 ${mins} 分钟倒计时`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '启动倒计时失败');
    }
  };

  return (
    <div className="flex flex-col pb-4">
      <div className="cca-card px-4 py-3 mb-3 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="t-heading m-0 truncate">真机代点单（无障碍）</h2>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 ${
                permissions.accessibility
                  ? 'bg-[var(--ok-soft)] text-[var(--ok)]'
                  : 'bg-[var(--surface-elevated)] text-[var(--text-muted)]'
              }`}
            >
              {permissions.accessibility ? '已开启' : '未开启'}
            </span>
          </div>
          <button
            type="button"
            className={permissions.accessibility ? 'cca-btn-ghost py-1.5 px-2.5 shrink-0' : 'cca-btn-primary py-1.5 px-3 shrink-0'}
            onClick={() => ccaBridge.openAccessibilitySettings()}
          >
            <ShieldCheck size={14} />
            {permissions.accessibility ? '去管理' : '开启无障碍服务'}
          </button>
        </div>
        <div className="t-meta leading-relaxed">
          仅在你点击卡片「开始代点单」后短暂运行，顶部可随时停止，到达结算/付款页原生硬熔断绝不自动付款；小米/OPPO 侧载安装需先在应用信息里允许受限设置。
        </div>
      </div>

      <div className="sticky top-0 z-10 bg-[var(--bg)] pt-1 pb-3">
        <SegmentedControl
          ariaLabel="手机联动分类"
          buttonClassName="px-1.5"
          options={[
            { value: 'notify', label: '锁屏提醒' },
            { value: 'inbox', label: '短信通知' },
            { value: 'share', label: '系统分享' },
            { value: 'calendar', label: '日历闹钟' },
          ]}
          value={section}
          onChange={handleSectionChange}
        />
      </div>

      <div key={section} className="cca-subview-enter" data-dir={secDir}>

      {!isNativeAndroid && (
        <div className="cca-card px-3.5 py-3 mb-3 text-[12.5px] text-[var(--text-muted)] leading-relaxed flex flex-col gap-2">
          <div>
            当前运行在 <strong>iOS Safari / 网页版</strong>：对话、30+ 内置工具、沙箱微插件、近期惦记/计划、手动记账、视觉模型看图均可完整使用；日历支持导出 <code className="text-[11px]">.ics</code> 一键添加到 Apple 日历。
          </div>
          <div>
            受系统权限限制，短信/通知自动抓取、无障碍代操作、离线中文 OCR、快捷磁贴和网易云控歌仅支持 Android 版。
          </div>
          <a
            href="https://github.com/BaoyiChenOVO/zest/releases/latest/download/Zest-debug.apk"
            target="_blank"
            rel="noopener noreferrer"
            className="cca-btn-primary self-start py-1.5 px-3 text-[12px] no-underline"
          >
            下载 Android APK
          </a>
        </div>
      )}

      {/* 1. 锁屏提醒 */}
      {section === 'notify' && (
        <div className="flex flex-col">
          {/* 下拉快捷磁贴 + 本地底座状态 */}
          <div className="cca-section pt-1 pb-4 mb-3 border-b border-[var(--border)] flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[var(--text)] flex items-center gap-1.5">
                  <ScanText size={15} className="text-[var(--accent)]" />
                  下拉快捷磁贴 · 星柚看屏幕
                </div>
                <div className="t-meta mt-0.5 leading-relaxed">
                  任意 App 内下拉点一下即可静默截屏识文字，带去问星柚回复/翻译/记日程/记账。
                </div>
              </div>
              <button
                type="button"
                className="cca-btn-primary py-1.5 px-3 text-[12px] shrink-0"
                onClick={async () => {
                  const res = await ccaBridge.requestAddQuickTile?.();
                  onToast(res?.message || (res?.ok ? '已添加到下拉控制中心' : '请在控制中心编辑中手动添加'));
                }}
              >
                一键添加
              </button>
            </div>
            {dbStats && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11.5px] text-[var(--text-faint)]">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--surface-elevated)] text-[var(--text-muted)]">
                  <Database size={11} />
                  SQLite · {dbStats.ftsMode.toUpperCase()}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[var(--surface-elevated)]">
                  记忆 {dbStats.factsCount} 条 / 摘要 {dbStats.episodesCount}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[var(--surface-elevated)]">
                  账单 {dbStats.ledgerCount} 笔
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[var(--surface-elevated)]">
                  {isNativeAndroid ? '中文 OCR 已内置' : '中文 OCR（安卓端）'}
                </span>
              </div>
            )}
          </div>

          <div className="cca-section pt-1">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="t-heading m-0">锁屏可交互提醒</h2>
              <button
                type="button"
                className="cca-btn-ghost py-1.5 px-2.5"
                onClick={async () => {
                  const res = await ccaBridge.requestNotificationPermission();
                  onRefreshPermissions();
                  onToast(res.granted ? '通知权限已开启' : '请在系统设置中允许通知');
                }}
              >
                <ShieldCheck size={14} />
                {permissions.notifications ? '通知已授权' : '开启通知权限'}
              </button>
            </div>

            <form className="flex flex-col gap-2.5" onSubmit={handleScheduleReminder}>
              <input
                className="cca-field"
                value={remTitle}
                onChange={(e) => setRemTitle(e.target.value)}
                placeholder="提醒标题"
              />
              <textarea
                rows={2}
                className="cca-field resize-none"
                value={remBody}
                onChange={(e) => setRemBody(e.target.value)}
                placeholder="锁屏内容（支持显示取件码、账单或待办）"
              />
              <label className="flex flex-col gap-1">
                <span className="t-meta">延迟分钟（0 为立即）</span>
                <input
                  type="number"
                  min="0"
                  className="cca-field tabular"
                  value={remDelayMin}
                  onChange={(e) => setRemDelayMin(e.target.value)}
                />
              </label>
              <SwitchRow
                label="紧急高亮通道"
                desc="高优先级弹出锁屏并震动"
                checked={remUrgent}
                onChange={setRemUrgent}
              />
              <button type="submit" className="cca-btn-primary w-full py-2.5">
                <Bell size={15} />
                发送锁屏提醒
              </button>
            </form>
          </div>

          {actionLogs.length > 0 && (
            <div className="pt-4">
              <h2 className="t-heading m-0 mb-2">锁屏按钮回执</h2>
              <div className="flex flex-col divide-y divide-[var(--border)]">
                {actionLogs.slice(0, 8).map((log) => (
                  <div key={log.id} className="flex items-center justify-between py-2 gap-3">
                    <span className="text-[var(--text)] truncate">
                      {log.action === 'done' ? '已完成' : log.action === 'snooze' ? '推迟 10 分钟' : '已打开'} · {log.title}
                    </span>
                    <span className="t-meta tabular shrink-0">{formatDateTime(log.timestamp)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. 短信与取餐/取件通知截取（自动过滤验证码，微信消息仅本地不送大模型） */}
      {section === 'inbox' && (() => {
        const otpRe = /验证码|动态密码|动态码|校验码|verification code|OTP/i;
        const inboxEvents = events.filter((ev) => {
          if (ev.source !== 'sms' && ev.source !== 'notification') return false;
          if (settings.filterOtp && otpRe.test(`${ev.title} ${ev.body}`)) return false;
          return true;
        });
        return (
        <div className="flex flex-col">
          <div className="cca-section pt-1">
            <h2 className="t-heading m-0 mb-1">短信与取餐通知权限</h2>
            <p className="t-meta mt-0 mb-3">
              支持系统短信、5G 消息，以及微信小程序服务通知和外卖/餐饮/快递通知中的取餐码与取件码（需开启「通知访问」及微信「通知显示消息详情」）。自动过滤验证码；微信消息仅在本地识别与锁屏大字置顶，绝不送入大模型。
            </p>
            <div className="flex flex-wrap gap-2 mb-3">
              <button
                type="button"
                className="cca-btn-ghost"
                onClick={async () => {
                  const res = await ccaBridge.requestSmsPermissions();
                  onRefreshPermissions();
                  onToast(res.granted ? '短信权限已开启' : '请在系统设置允许短信权限');
                }}
              >
                <ShieldCheck size={14} />
                {permissions.smsRead ? '短信读取已授权' : '授权读取短信'}
              </button>
              <button
                type="button"
                className="cca-btn-ghost"
                onClick={() => ccaBridge.openNotificationListenerSettings()}
              >
                <ShieldCheck size={14} />
                {permissions.notificationListener ? '通知访问已开启（支持微信/5G）' : '开启通知访问（支持微信/5G）'}
              </button>
            </div>

            <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
              <SwitchRow
                label="监听短信"
                desc="仅读取短信，自动捕获取件码、账单、航班列车"
                checked={settings.smsListenerEnabled}
                onChange={(v) => onUpdateSettings({ smsListenerEnabled: v })}
              />
              <SwitchRow
                label="自动过滤验证码"
                desc="忽略含「验证码 / OTP」的敏感短信"
                checked={settings.filterOtp}
                onChange={(v) => onUpdateSettings({ filterOtp: v })}
              />
              <SwitchRow
                label="命中关键词自动发给助手"
                desc="无需手点，直接交给 OpenClaw 分析提醒"
                checked={settings.autoSendCaptured}
                onChange={(v) => onUpdateSettings({ autoSendCaptured: v })}
              />
              <SwitchRow
                label="命中关键词交给 Claw 后台处理"
                desc="仅上报命中关键词的短信到你的电脑，自主决定推送或建插件"
                checked={settings.backgroundAgent}
                onChange={(v) => onUpdateSettings({ backgroundAgent: v })}
              />
            </div>

            <div className="mt-3">
              <div className="t-meta mb-1.5">触发关键词（逗号或空格分隔）</div>
              <div className="flex gap-2">
                <input
                  className="cca-field min-w-0 flex-1"
                  value={kwInput}
                  onChange={(e) => setKwInput(e.target.value)}
                />
                <button type="button" className="cca-btn-ghost shrink-0" onClick={handleSaveKeywords}>
                  保存
                </button>
              </div>
            </div>
          </div>

          <div className="pt-4">
            <div className="flex items-center justify-between mb-2">
              <h2 className="t-heading m-0">短信与通知记录（{inboxEvents.length}）</h2>
              <div className="flex items-center gap-1.5">
                <button type="button" className="cca-btn-ghost py-1.5 px-2.5" onClick={onRefreshInbox}>
                  <RefreshCw size={13} />
                  刷新
                </button>
                {inboxEvents.length > 0 && (
                  <button type="button" className="cca-btn-ghost py-1.5 px-2.5" onClick={onClearInbox}>
                    清空
                  </button>
                )}
              </div>
            </div>

            {inboxEvents.length === 0 ? (
              <div className="t-meta py-6 text-center">
                暂无记录，授权后会自动同步短信及含取餐/取件码的通知（已自动过滤验证码；微信消息仅本地展示）。
              </div>
            ) : (
              <div className="flex flex-col divide-y divide-[var(--border)] border-t border-b border-[var(--border)]">
                {inboxEvents.map((ev) => {
                  const isWeChat = isWeChatEvent(ev);
                  const pickup = extractPickupCodes(`${ev.title} ${ev.body}`);
                  const matched = isWeChat
                    ? []
                    : matchesKeywords(
                        `${ev.title} ${ev.body}`,
                        settings.keywords,
                        settings.filterOtp
                      );
                  return (
                    <div key={ev.id} className="py-3 flex flex-col gap-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-medium text-[var(--text)] truncate flex items-center gap-1.5">
                          <span className="truncate">{ev.app || (ev.source === 'sms' ? '短信' : '通知')} · {ev.title}</span>
                          {isWeChat && (
                            <span className="px-1.5 py-0.5 rounded-full bg-[var(--surface-elevated)] text-[var(--text-muted)] text-[10.5px] font-medium shrink-0">
                              微信 · 不送大模型
                            </span>
                          )}
                        </span>
                        <span className="t-meta tabular shrink-0">
                          {formatDateTime(ev.timestamp)}
                        </span>
                      </div>
                      <div className="t-body text-[var(--text)] break-words">{ev.body}</div>
                      {matched.length > 0 && (
                        <div className="t-meta text-[var(--accent)]">
                          命中：{matched.join('、')}
                        </div>
                      )}
                      <div className="flex items-center gap-2 flex-wrap">
                        {!isWeChat && (
                          <button
                            type="button"
                            className="cca-btn-ghost py-1.5 px-2.5"
                            onClick={() =>
                              onSendToAssistant(
                                `请帮我处理这条${ev.source === 'sms' ? '短信' : '通知'}：\n${ev.title}\n${ev.body}`
                              )
                            }
                          >
                            <Send size={13} />
                            发给助手
                          </button>
                        )}
                        {pickup && (
                          <button
                            type="button"
                            className="cca-btn-ghost py-1.5 px-2.5"
                            onClick={async () => {
                              const label = pickup.kind === 'food' ? '取餐码' : pickup.kind === 'locker' ? '外卖柜' : '取件码';
                              await ccaBridge.showBigCodeNotification({
                                brand: pickup.carrier || ev.app || (pickup.kind === 'food' ? '餐饮取餐' : '快递取件'),
                                code: pickup.code,
                                detail: pickup.station || ev.body.slice(0, 60),
                                label,
                              });
                              onToast(`已将${label} ${pickup.code} 置顶到锁屏`);
                            }}
                          >
                            <Bell size={13} />
                            锁屏大字
                          </button>
                        )}
                        <button
                          type="button"
                          className="cca-btn-ghost py-1.5 px-2.5"
                          onClick={async () => {
                            await ccaBridge.scheduleNotification({
                              id: Math.floor(Date.now() % 1_000_000),
                              title: ev.title || '提醒',
                              body: ev.body.slice(0, 120),
                              delaySeconds: 0,
                              urgent: false,
                            });
                            onToast('已转成锁屏提醒');
                          }}
                        >
                          <Bell size={13} />
                          设提醒
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        );
      })()}

      {/* 3. 系统分享 */}
      {section === 'share' && (
        <div className="flex flex-col">
          <div className="cca-section pt-1">
            <h2 className="t-heading m-0 mb-1.5">系统「分享」菜单接入</h2>
            <p className="t-meta mt-0 mb-3">
              在小红书、淘宝、微信、浏览器里点击「分享 → Zest 」，内容会直接进入你的助手。
            </p>
            <SwitchRow
              label="收到分享后自动发给助手"
              desc="关闭时会先弹出确认条，你可以决定总结还是填入输入框"
              checked={settings.autoSendShare}
              onChange={(v) => onUpdateSettings({ autoSendShare: v })}
            />
          </div>

          <div className="pt-4">
            <div className="flex items-center justify-between mb-2">
              <h2 className="t-heading m-0">分享历史（{shareHistory.length}）</h2>
              {shareHistory.length > 0 && (
                <button
                  type="button"
                  className="cca-btn-ghost py-1.5 px-2.5"
                  onClick={onClearShareHistory}
                >
                  清空
                </button>
              )}
            </div>
            {shareHistory.length === 0 ? (
              <div className="t-meta py-6 text-center">
                还没有收到其他 App 分享的内容。
              </div>
            ) : (
              <div className="flex flex-col divide-y divide-[var(--border)] border-t border-b border-[var(--border)]">
                {shareHistory.map((item) => (
                  <div key={item.id} className="py-3 flex flex-col gap-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium text-[var(--text)] truncate">
                        {item.subject || '文本分享'}
                      </span>
                      <span className="t-meta tabular shrink-0">
                        {formatDateTime(item.timestamp)}
                      </span>
                    </div>
                    <div className="t-body break-words">{item.text}</div>
                    <div>
                      <button
                        type="button"
                        className="cca-btn-ghost py-1.5 px-2.5"
                        onClick={() =>
                          onSendToAssistant(
                            `请帮我处理这段分享内容：\n${[item.subject, item.text].filter(Boolean).join('\n')}`
                          )
                        }
                      >
                        <Send size={13} />
                        重新发给助手
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. 日历与闹钟 */}
      {section === 'calendar' && (
        <div className="flex flex-col">
          <div className="cca-section pt-1">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="t-heading m-0">系统闹钟与倒计时</h2>
            </div>
            <div className="flex flex-col gap-3">
              <div className="flex gap-2 items-center">
                <input
                  type="time"
                  className="cca-field w-[120px] tabular shrink-0"
                  value={alarmTime}
                  onChange={(e) => setAlarmTime(e.target.value)}
                />
                <input
                  className="cca-field min-w-0 flex-1"
                  value={alarmMsg}
                  onChange={(e) => setAlarmMsg(e.target.value)}
                  placeholder="闹钟标签"
                />
                <button type="button" className="cca-btn-primary py-2.5 px-3 shrink-0" onClick={handleSetAlarm}>
                  <AlarmClock size={15} />
                  闹钟
                </button>
              </div>
              <div className="flex gap-2 items-center">
                <input
                  type="number"
                  min="1"
                  className="cca-field w-[120px] tabular shrink-0"
                  value={timerMin}
                  onChange={(e) => setTimerMin(e.target.value)}
                  placeholder="分钟"
                />
                <input
                  className="cca-field min-w-0 flex-1"
                  value={timerMsg}
                  onChange={(e) => setTimerMsg(e.target.value)}
                  placeholder="倒计时标签"
                />
                <button type="button" className="cca-btn-ghost py-2.5 px-3 shrink-0" onClick={handleSetTimer}>
                  <Timer size={15} />
                  计时
                </button>
              </div>
            </div>
          </div>

          <div className="cca-section">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="t-heading m-0">系统日历授权</h2>
                <div className="t-meta mt-1">
                  授权后自动读取未来日程，用于临近提醒与对话上下文
                </div>
              </div>
              <button
                type="button"
                className={permissions.calendarRead ? 'cca-btn-ghost py-1.5 px-2.5 shrink-0' : 'cca-btn-primary py-1.5 px-3 shrink-0'}
                onClick={async () => {
                  const res = await ccaBridge.requestCalendarPermissions();
                  onRefreshPermissions();
                  if (res.granted) {
                    onRefreshCalendar();
                    onToast('日历权限已开启');
                  } else {
                    onToast('请在系统设置中允许日历权限');
                  }
                }}
              >
                <ShieldCheck size={14} />
                {permissions.calendarRead ? '已授权' : '授权日历'}
              </button>
            </div>
          </div>

          <div className="pt-4">
            <div className="flex items-center justify-between mb-2">
              <h2 className="t-heading m-0">未来 7 天日程（{calendarEvents.length}）</h2>
              <button type="button" className="cca-btn-ghost py-1.5 px-2.5" onClick={onRefreshCalendar}>
                <RefreshCw size={13} />
                刷新
              </button>
            </div>
            {calendarEvents.length === 0 ? (
              <div className="t-meta py-6 text-center">未来 7 天暂无日程。</div>
            ) : (
              <div className="flex flex-col divide-y divide-[var(--border)] border-t border-b border-[var(--border)]">
                {calendarEvents.map((ev) => (
                  <div key={ev.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--text)] truncate">{ev.title}</div>
                      {ev.location && <div className="t-meta truncate">{ev.location}</div>}
                    </div>
                    <span className="t-meta tabular shrink-0">{formatDateTime(ev.startMs)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      </div>
    </div>
  );
};
