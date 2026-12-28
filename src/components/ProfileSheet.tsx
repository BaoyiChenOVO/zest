import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Bell,
  Brain,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  Link2,
  Plus,
  RefreshCw,
  Save,
  Server,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { isIosSafari, isNativeAndroid } from '../bridge/ccaBridge';
import {
  clearAgentTraces,
  formatTraceForCopy,
  loadAgentTraces,
  type AgentTraceRecord,
} from '../agent/traceStore';
import { copyToClipboard } from './MarkdownContent';
import type {
  BriefingConfig,
  CalendarEventItem,
  CapturedEvent,
  CCAModelOption,
  CloudConnectorItem,
  LinkSectionId,
  MemoryFiles,
  CcaAppInfo,
  CcaSettings,
  NotificationActionLog,
  PermissionsStatus,
  PhoneAgentProtocol,
  ProactiveConfig,
  ProactiveSceneId,
  ProactiveStatus,
  RemoteAppUpdate,
  SharedItem,
  UpdateProgressEvent,
} from '../types/cca';
import { fetchMemory, saveMemoryFile } from '../services/hub';
import { exportMemoryBackup, importMemoryBackup, loadMemoryStore, saveMemoryStore } from '../services/memoryEngine';
import { checkForAppUpdate } from '../services/updater';
import { MODEL_PROVIDER_PRESETS } from '../data/providers';
import { CONNECTOR_CATEGORY_META, CONNECTOR_CATEGORY_ORDER } from '../data/defaults';
import {
  ConnectorConfigPanel,
  getConnectorStatusBadge,
  isConnectorConfigurable,
  isMcpConnector,
} from './ConnectorConfigPanel';
import { ProactiveSettingsView } from './ProactiveSettingsView';
import { AndroidLinkView } from './AndroidLinkView';
import { BottomSheet } from './BottomSheet';
import { CompanionOrb, ORB_SKINS } from './CompanionOrb';
import { SegmentedControl } from './SegmentedControl';

type ProfileView = 'root' | 'memory' | 'proactive' | 'connectors' | 'gateway' | 'phoneAgent' | 'traces';

interface ProfileSheetProps {
  open: boolean;
  initialView?: ProfileView;
  onViewChange?: (view: ProfileView) => void;
  settings: CcaSettings;
  onUpdateSettings: (patch: Partial<CcaSettings>) => void;
  proactiveConfig: ProactiveConfig;
  proactiveStatus: ProactiveStatus | null;
  onSaveProactiveConfig: (patch: Partial<ProactiveConfig>) => Promise<void> | void;
  onTriggerProactiveScene: (scene: ProactiveSceneId) => Promise<void> | void;
  briefingConfig: BriefingConfig;
  onSaveBriefingConfig: (patch: Partial<BriefingConfig>) => void;
  briefingRunning: boolean;
  onRunBriefing: () => void;
  cloudConnectors: CloudConnectorItem[];
  onRefreshConnectors?: () => void;
  onSaveCloudConnectors: (items: CloudConnectorItem[]) => void;
  linkSection: LinkSectionId;
  onLinkSectionChange: (s: LinkSectionId) => void;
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
  onRefreshShipments?: () => void;
  onSendPrompt: (text: string) => void;
  models?: CCAModelOption[];
  activeModelLabel: string;
  onOpenModelPicker: () => void;
  appInfo: CcaAppInfo | null;
  remoteUpdate: RemoteAppUpdate | null;
  hasUpdate: boolean;
  updateChecking: boolean;
  updateProgress: UpdateProgressEvent | null;
  onCheckUpdate: () => void;
  onInstallUpdate: () => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const ProfileSheet: React.FC<ProfileSheetProps> = (props) => {
  const { open, settings, onUpdateSettings, onClose, onToast } = props;
  const [view, setView] = useState<ProfileView>(props.initialView || 'root');
  const [viewDir, setViewDir] = useState<'forward' | 'backward' | 'fade'>('fade');
  const bodyRef = useRef<HTMLDivElement>(null);

  const navigateView = (next: ProfileView) => {
    if (next === view) return;
    if (view === 'root' && next !== 'root') {
      setViewDir('forward');
    } else if (next === 'root' && view !== 'root') {
      setViewDir('backward');
    } else {
      setViewDir('fade');
    }
    setView(next);
    props.onViewChange?.(next);
  };

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [view]);

  // Memory state
  const [memTab, setMemTab] = useState<'user' | 'memory' | 'soul'>('user');
  const [files, setFiles] = useState<MemoryFiles>({ user: '', memory: '', soul: '', identity: '' });
  const [memLoading, setMemLoading] = useState(false);
  const [memSaving, setMemSaving] = useState(false);
  const [dirPrefix, setDirPrefix] = useState<'Prefer' | 'Always' | 'Never'>('Prefer');
  const [dirText, setDirText] = useState('');

  // Update source state (replaces legacy gateway view)
  const [updateUrl, setUpdateUrl] = useState(settings.updateUrl || '');
  const [updateToken, setUpdateToken] = useState(settings.updateToken || '');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    msg: string;
  } | null>(null);
  const [traces, setTraces] = useState<AgentTraceRecord[]>([]);
  const [expandedTraceId, setExpandedTraceId] = useState<string | null>(null);

  useEffect(() => {
    if (open && (view === 'traces' || view === 'root')) {
      setTraces(loadAgentTraces());
    }
  }, [open, view]);
  const importInputRef = useRef<HTMLInputElement>(null);

  // Phone-agent advanced model state
  const [paEnabled, setPaEnabled] = useState(Boolean(settings.phoneAgentAdvancedEnabled));
  const [paSource, setPaSource] = useState<'gateway' | 'custom'>(() =>
    settings.phoneAgentApiBaseUrl && settings.phoneAgentCustomModel ? 'custom' : 'gateway'
  );
  const [paProviderId, setPaProviderId] = useState(settings.phoneAgentProviderId || '');
  const [paModelRef, setPaModelRef] = useState(settings.phoneAgentModelRef || '');
  const [paApiBaseUrl, setPaApiBaseUrl] = useState(settings.phoneAgentApiBaseUrl || '');
  const [paApiKey, setPaApiKey] = useState(settings.phoneAgentApiKey || '');
  const [paCustomModel, setPaCustomModel] = useState(settings.phoneAgentCustomModel || '');
  const [paProtocol, setPaProtocol] = useState<PhoneAgentProtocol>(settings.phoneAgentProtocol || 'auto');

  // Single-open accordion state for connector configuration panels
  const [expandedConnId, setExpandedConnId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('全部');

  useEffect(() => {
    if (!open) return;
    setView(props.initialView || 'root');
    setViewDir('fade');
    setUpdateUrl(settings.updateUrl || '');
    setUpdateToken(settings.updateToken || '');
    setPaEnabled(Boolean(settings.phoneAgentAdvancedEnabled));
    setPaSource(settings.phoneAgentApiBaseUrl && settings.phoneAgentCustomModel ? 'custom' : 'gateway');
    setPaProviderId(settings.phoneAgentProviderId || '');
    setPaModelRef(settings.phoneAgentModelRef || '');
    setPaApiBaseUrl(settings.phoneAgentApiBaseUrl || '');
    setPaApiKey(settings.phoneAgentApiKey || '');
    setPaCustomModel(settings.phoneAgentCustomModel || '');
    setPaProtocol(settings.phoneAgentProtocol || 'auto');
    setTestResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, props.initialView]);

  useEffect(() => {
    if (!open || view !== 'memory') return;
    setMemLoading(true);
    fetchMemory(settings)
      .then((res) => setFiles(res.files))
      .catch(() => onToast('读取失败'))
      .finally(() => setMemLoading(false));
  }, [open, view, settings, onToast]);

  const handleSaveMemory = async (key: keyof MemoryFiles, content?: string) => {
    setMemSaving(true);
    try {
      await saveMemoryFile(settings, key, content ?? files[key]);
      onToast('已保存');
    } catch {
      onToast('保存失败');
    } finally {
      setMemSaving(false);
    }
  };

  const titleMap: Record<ProfileView, string> = {
    root: '我',
    memory: '记忆与人设',
    proactive: '主动提醒与关怀',
    connectors: '连接器',
    gateway: '更新源设置',
    phoneAgent: '代操作高级模型',
    traces: 'Agent 运行日志',
  };

  const phoneAgentSummary = (() => {
    if (!settings.phoneAgentAdvancedEnabled) return '普通视觉(SoM)';
    if (settings.phoneAgentApiBaseUrl && settings.phoneAgentCustomModel) {
      return settings.phoneAgentCustomModel;
    }
    if (settings.phoneAgentModelRef) {
      return settings.phoneAgentModelRef.split('/').pop() || '已启用';
    }
    return '未填·自动退化';
  })();

  const proactiveSummary = props.proactiveConfig.enabled
    ? [
        props.proactiveConfig.morningWeatherEnabled ? '天气' : '',
        props.proactiveConfig.bedtimeEnabled ? '早睡' : '',
        props.proactiveConfig.parcelInstantEnabled || props.proactiveConfig.parcelFollowupEnabled ? '取件' : '',
        props.proactiveConfig.hydrationEnabled ? '喝水' : '',
      ]
        .filter(Boolean)
        .join(' · ') || '已开启'
    : '已关闭';

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      ariaLabel={titleMap[view]}
      bodyRef={bodyRef}
      header={
        <>
          <div className="flex items-center gap-2">
            {view !== 'root' && (
              <button
                type="button"
                aria-label="返回"
                className="cca-icon-btn w-8 h-8 -ml-1"
                onClick={() => navigateView('root')}
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <h2 className="t-heading m-0">{titleMap[view]}</h2>
          </div>
          <button type="button" aria-label="关闭" className="cca-icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </>
      }
    >
      <div key={view} className="cca-subview-enter" data-dir={viewDir}>

        {/* ROOT */}
        {view === 'root' && (
          <div className="flex flex-col gap-4">
            <div className="cca-group divide-y divide-[var(--border)]">
              <button
                type="button"
                className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left cca-card-press"
                onClick={() => navigateView('memory')}
              >
                <span className="flex items-center gap-3 font-medium text-[var(--text)]">
                  <Brain size={18} className="text-[var(--accent)]" />
                  记忆与人设
                </span>
                <ChevronRight size={16} className="text-[var(--text-faint)]" />
              </button>
              <button
                type="button"
                className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left cca-card-press"
                onClick={props.onOpenModelPicker}
              >
                <span className="flex items-center gap-3 font-medium text-[var(--text)]">
                  <Cpu size={18} className="text-[var(--accent)]" />
                  模型
                </span>
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="t-meta truncate max-w-[140px]">
                    {props.activeModelLabel}
                  </span>
                  <ChevronRight size={16} className="text-[var(--text-faint)] shrink-0" />
                </span>
              </button>
              <button
                type="button"
                className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left cca-card-press"
                onClick={() => navigateView('phoneAgent')}
              >
                <span className="flex items-center gap-3 font-medium text-[var(--text)]">
                  <Smartphone size={18} className="text-[var(--accent)]" />
                  代操作模型
                </span>
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="t-meta truncate max-w-[140px]">
                    {phoneAgentSummary}
                  </span>
                  <ChevronRight size={16} className="text-[var(--text-faint)] shrink-0" />
                </span>
              </button>
              <button
                type="button"
                className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left cca-card-press"
                onClick={() => navigateView('proactive')}
              >
                <span className="flex items-center gap-3 font-medium text-[var(--text)]">
                  <Bell size={18} className="text-[var(--amber)]" />
                  主动提醒与关怀
                </span>
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="t-meta truncate max-w-[140px]">{proactiveSummary}</span>
                  <ChevronRight size={16} className="text-[var(--text-faint)] shrink-0" />
                </span>
              </button>
              <button
                type="button"
                className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left cca-card-press"
                onClick={() => navigateView('connectors')}
              >
                <span className="flex items-center gap-3 font-medium text-[var(--text)]">
                  <Link2 size={18} className="text-[var(--ok)]" />
                  连接器与简报
                </span>
                <ChevronRight size={16} className="text-[var(--text-faint)]" />
              </button>
              <button
                type="button"
                className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left cca-card-press"
                onClick={() => navigateView('traces')}
              >
                <span className="flex items-center gap-3 font-medium text-[var(--text)]">
                  <Activity size={18} className="text-[var(--accent)]" />
                  Agent 运行日志
                </span>
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="t-meta tabular">{traces.length} 条</span>
                  <ChevronRight size={16} className="text-[var(--text-faint)] shrink-0" />
                </span>
              </button>
              <button
                type="button"
                className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left cca-card-press"
                onClick={() => navigateView('gateway')}
              >
                <span className="flex items-center gap-3 font-medium text-[var(--text)]">
                  <Server size={18} className="text-[var(--text-muted)]" />
                  更新源设置
                </span>
                <ChevronRight size={16} className="text-[var(--text-faint)]" />
              </button>
              <button
                type="button"
                className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left cca-card-press"
                onClick={() => {
                  if (props.hasUpdate && props.remoteUpdate?.available) {
                    props.onInstallUpdate();
                  } else {
                    props.onCheckUpdate();
                  }
                }}
              >
                <span className="flex items-center gap-3 font-medium text-[var(--text)]">
                  <Download size={18} className={props.hasUpdate ? 'text-[var(--amber)]' : 'text-[var(--text-muted)]'} />
                  <span>
                    {props.updateProgress?.status === 'downloading'
                      ? `下载中 ${props.updateProgress.percent}%`
                      : props.updateProgress?.status === 'verifying'
                        ? '校验中…'
                        : props.updateProgress?.status === 'installing'
                          ? '正在打开安装器…'
                          : props.hasUpdate
                            ? '下载并更新'
                            : props.updateChecking
                              ? '检查更新中…'
                              : '检查更新'}
                  </span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span className={`t-meta tabular ${props.hasUpdate ? 'text-[var(--amber)] font-medium' : ''}`}>
                    {props.hasUpdate && props.remoteUpdate?.versionName
                      ? `v${props.remoteUpdate.versionName}`
                      : `v${props.appInfo?.versionName || '1.2.2'}`}
                  </span>
                  {props.hasUpdate && (
                    <span className="w-2 h-2 rounded-full bg-[var(--amber)]" />
                  )}
                </span>
              </button>
              {!isNativeAndroid && (
                <a
                  href="https://github.com/BaoyiChenOVO/zest/releases/latest/download/Zest-debug.apk"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left no-underline cca-card-press"
                >
                  <span className="flex items-center gap-3 font-medium text-[var(--accent)]">
                    <Smartphone size={18} />
                    <span>下载 Android APK（完整功能）</span>
                  </span>
                  <ChevronRight size={16} className="text-[var(--text-faint)]" />
                </a>
              )}
            </div>

            {isIosSafari && !(window.navigator as Navigator & { standalone?: boolean }).standalone && (
              <div className="cca-card px-4 py-3 text-[12.5px] text-[var(--text-muted)] leading-relaxed">
                iOS 提示：点击 Safari 底部分享按钮 → <strong>「添加到主屏幕」</strong>，即可获得全屏 App 体验（独立窗口、不显示地址栏）。
              </div>
            )}

            <div className="cca-group divide-y divide-[var(--border)]">
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="font-medium text-[var(--text)]">低风险空间自动上架</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.autoInstallPlugins}
                  className="cca-switch"
                  onClick={() => onUpdateSettings({ autoInstallPlugins: !settings.autoInstallPlugins })}
                >
                  <span className="cca-switch-thumb" />
                </button>
              </div>
            </div>

            <div className="cca-group px-4 py-3 flex items-center justify-between gap-3">
              <span className="font-medium text-[var(--text)]">外观</span>
              <SegmentedControl
                className="w-[132px]"
                buttonClassName="py-1"
                ariaLabel="外观主题"
                options={[
                  { value: 'light', label: '浅色' },
                  { value: 'dark', label: '深色' },
                ]}
                value={settings.theme}
                onChange={(next) => onUpdateSettings({ theme: next })}
              />
            </div>

            <div className="cca-group overflow-hidden">
              <div className="px-4 py-3 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--text)]">陪伴外观</span>
                  <span className="t-meta">
                    {ORB_SKINS.find((s) => s.id === (settings.orbSkin || 'azure'))?.label}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {ORB_SKINS.map((s) => {
                    const active = (settings.orbSkin || 'azure') === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onUpdateSettings({ orbSkin: s.id })}
                        className={`flex items-center gap-2.5 px-3 py-2.5 rounded-2xl border text-left transition-all cca-card-press ${
                          active
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text)]'
                            : 'bg-[var(--surface-elevated)] border-transparent text-[var(--text-muted)]'
                        }`}
                      >
                        <CompanionOrb
                          size="xs"
                          mood={active ? 'happy' : 'idle'}
                          skin={s.id}
                          showFace={settings.companionFace ?? true}
                          calm={!active}
                        />
                        <span className="text-[13px] font-medium truncate">{s.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-3 border-t border-[var(--border)]">
                <span className="text-[14px] text-[var(--text)]">灵动表情与陪伴互动</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.companionFace ?? true}
                  className="cca-switch"
                  onClick={() => onUpdateSettings({ companionFace: !(settings.companionFace ?? true) })}
                >
                  <span className="cca-switch-thumb" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MEMORY & SOUL */}
        {view === 'memory' && (
          <div className="flex flex-col gap-3">
            <SegmentedControl
              ariaLabel="记忆与人设分页"
              options={[
                { value: 'user', label: '关于我' },
                { value: 'memory', label: '记忆' },
                { value: 'soul', label: '人设' },
              ]}
              value={memTab}
              onChange={setMemTab}
            />

            {memLoading ? (
              <div className="t-meta py-10 text-center">加载中…</div>
            ) : memTab === 'user' ? (
              <>
                <div className="flex gap-2">
                  <select
                    className="cca-field w-[100px] shrink-0"
                    value={dirPrefix}
                    onChange={(e) => setDirPrefix(e.target.value as 'Prefer' | 'Always' | 'Never')}
                  >
                    <option value="Prefer">Prefer</option>
                    <option value="Always">Always</option>
                    <option value="Never">Never</option>
                  </select>
                  <input
                    className="cca-field"
                    value={dirText}
                    onChange={(e) => setDirText(e.target.value)}
                    placeholder="添加一条偏好…"
                  />
                  <button
                    type="button"
                    className="cca-btn-ghost px-3"
                    onClick={async () => {
                      if (!dirText.trim()) return;
                      const next = `${files.user.trimEnd()}\n- ${dirPrefix} ${dirText.trim()}\n`;
                      setFiles((p) => ({ ...p, user: next }));
                      setDirText('');
                      await handleSaveMemory('user', next);
                    }}
                  >
                    <Plus size={15} />
                  </button>
                </div>
                <textarea
                  rows={9}
                  className="cca-field resize-y"
                  value={files.user}
                  onChange={(e) => setFiles((p) => ({ ...p, user: e.target.value }))}
                />
                <button
                  type="button"
                  disabled={memSaving}
                  className="cca-btn-primary w-full py-2.5"
                  onClick={() => handleSaveMemory('user')}
                >
                  <Save size={15} />
                  保存
                </button>
              </>
            ) : memTab === 'memory' ? (
              <>
                <textarea
                  rows={11}
                  className="cca-field resize-y"
                  value={files.memory}
                  onChange={(e) => setFiles((p) => ({ ...p, memory: e.target.value }))}
                  placeholder="长期记忆"
                />
                <button
                  type="button"
                  disabled={memSaving}
                  className="cca-btn-primary w-full py-2.5"
                  onClick={() => handleSaveMemory('memory')}
                >
                  <Save size={15} />
                  保存
                </button>
              </>
            ) : (
              <>
                <textarea
                  rows={3}
                  className="cca-field resize-y"
                  value={files.identity}
                  onChange={(e) => setFiles((p) => ({ ...p, identity: e.target.value }))}
                  placeholder="IDENTITY.md"
                />
                <textarea
                  rows={7}
                  className="cca-field resize-y"
                  value={files.soul}
                  onChange={(e) => setFiles((p) => ({ ...p, soul: e.target.value }))}
                  placeholder="SOUL.md"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={memSaving}
                    className="cca-btn-ghost py-2.5"
                    onClick={() => handleSaveMemory('identity')}
                  >
                    保存身份
                  </button>
                  <button
                    type="button"
                    disabled={memSaving}
                    className="cca-btn-primary py-2.5"
                    onClick={() => handleSaveMemory('soul')}
                  >
                    保存人设
                  </button>
                </div>
              </>
            )}

            <div className="pt-2 border-t border-[var(--border)] flex gap-2">
              <button
                type="button"
                className="cca-btn-ghost flex-1 py-2 text-[12.5px]"
                onClick={() => {
                  try {
                    const data = exportMemoryBackup(loadMemoryStore());
                    const blob = new Blob([data], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `zest-memory-${new Date().toISOString().slice(0, 10)}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                    onToast('已导出记忆备份 JSON');
                  } catch {
                    onToast('导出失败');
                  }
                }}
              >
                导出备份
              </button>
              <button
                type="button"
                className="cca-btn-ghost flex-1 py-2 text-[12.5px]"
                onClick={() => importInputRef.current?.click()}
              >
                导入恢复
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    const text = await file.text();
                    const restored = importMemoryBackup(text);
                    saveMemoryStore(restored);
                    const res = await fetchMemory(settings);
                    setFiles(res.files);
                    onToast(`已恢复 ${restored.facts.length} 条记忆`);
                  } catch (err) {
                    onToast(err instanceof Error ? err.message : '导入失败');
                  }
                }}
              />
            </div>
          </div>
        )}

        {/* PROACTIVE REMINDERS (Zero Switches — Pure Conversational Control) */}
        {view === 'proactive' && (
          <ProactiveSettingsView
            config={props.proactiveConfig}
            briefingConfig={props.briefingConfig}
            status={props.proactiveStatus}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onSaveConfig={props.onSaveProactiveConfig}
            onSendPrompt={(text) => {
              onClose();
              props.onSendPrompt(text);
            }}
          />
        )}

        {/* CONNECTORS */}
        {view === 'connectors' && (
          <div className="flex flex-col gap-4">
            <div className="cca-card p-4">
              <div className="flex items-center justify-between mb-2">
                <span className="font-semibold">早晚简报</span>
                <button
                  type="button"
                  disabled={props.briefingRunning}
                  className="cca-btn-ghost py-1 px-2.5"
                  onClick={props.onRunBriefing}
                >
                  <RefreshCw size={13} className={props.briefingRunning ? 'animate-spin' : ''} />
                  生成
                </button>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <span className="text-[var(--text)]">每日推送</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={props.briefingConfig.enabled}
                  className="cca-switch"
                  onClick={() => props.onSaveBriefingConfig({ enabled: !props.briefingConfig.enabled })}
                >
                  <span className="cca-switch-thumb" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <input
                  type="time"
                  className="cca-field tabular"
                  value={props.briefingConfig.morningTime}
                  onChange={(e) => props.onSaveBriefingConfig({ morningTime: e.target.value })}
                />
                <input
                  type="time"
                  className="cca-field tabular"
                  value={props.briefingConfig.eveningTime}
                  onChange={(e) => props.onSaveBriefingConfig({ eveningTime: e.target.value })}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between px-1">
                <div className="t-meta font-medium">云端连接器与 MCP</div>
                {props.onRefreshConnectors && (
                  <button
                    type="button"
                    aria-label="刷新连接器"
                    className="cca-icon-btn w-7 h-7"
                    onClick={() => {
                      props.onRefreshConnectors?.();
                      onToast('已刷新连接器');
                    }}
                  >
                    <RefreshCw size={13} />
                  </button>
                )}
              </div>
              <div className="text-[12px] text-[var(--text-faint)] px-1 mt-0.5 mb-2.5">
                按类别配置个人授权 Key / Token，开启后直接和 Zest 对话即可调用
              </div>

              {(() => {
                const groupsMap = new Map<string, CloudConnectorItem[]>();
                for (const c of props.cloudConnectors) {
                  const cat = c.category || '其他';
                  const list = groupsMap.get(cat) || [];
                  list.push(c);
                  groupsMap.set(cat, list);
                }
                const orderedCats: string[] = [];
                for (const cat of CONNECTOR_CATEGORY_ORDER) {
                  if (groupsMap.has(cat)) orderedCats.push(cat);
                }
                for (const cat of groupsMap.keys()) {
                  if (!orderedCats.includes(cat)) orderedCats.push(cat);
                }
                const visibleCats =
                  selectedCategory === '全部'
                    ? orderedCats
                    : orderedCats.filter((c) => c === selectedCategory);

                return (
                  <div className="flex flex-col gap-3.5">
                    {/* Scrollable category filter pills */}
                    <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1" style={{ scrollbarWidth: 'none' }}>
                      {['全部', ...orderedCats].map((cat) => {
                        const active = selectedCategory === cat;
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setSelectedCategory(cat)}
                            className={`shrink-0 px-3 py-1.5 rounded-full text-[12px] font-medium border transition-colors ${
                              active
                                ? 'bg-[var(--ink-primary)] text-[var(--bg)] border-transparent'
                                : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)]'
                            }`}
                          >
                            {cat}
                          </button>
                        );
                      })}
                    </div>

                    {/* Grouped category sections */}
                    {visibleCats.map((cat) => {
                      const items = groupsMap.get(cat) || [];
                      const meta = CONNECTOR_CATEGORY_META[cat];
                      const activeCount = items.filter((it) => {
                        if (it.access === 'off') return false;
                        const b = getConnectorStatusBadge(it, props.permissions, props.cloudConnectors);
                        return b ? b.ok : true;
                      }).length;

                      return (
                        <div key={cat} className="flex flex-col gap-1.5">
                          <div className="flex items-baseline justify-between gap-2 px-1">
                            <div className="min-w-0">
                              <span className="text-[13px] font-semibold text-[var(--text)]">{cat}</span>
                              {meta?.subtitle && (
                                <span className="text-[11.5px] text-[var(--text-faint)] ml-2">
                                  {meta.subtitle}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-[var(--text-faint)] tabular shrink-0">
                              {activeCount}/{items.length} 就绪
                            </span>
                          </div>
                          <div className="cca-group divide-y divide-[var(--border)]">
                            {items.map((conn) => {
                              const badge = getConnectorStatusBadge(conn, props.permissions, props.cloudConnectors);
                              const configurable = isConnectorConfigurable(conn.id);
                              const isMcp = isMcpConnector(conn.id);
                              const isOpen = expandedConnId === conn.id;
                              return (
                                <div key={conn.id} className="px-4 py-3 flex flex-col gap-2">
                                  <div className="flex items-start justify-between gap-2.5">
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="font-medium text-[var(--text)] text-[14px] leading-snug">
                                          {conn.name}
                                        </span>
                                        {isMcp && (
                                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                                            MCP
                                          </span>
                                        )}
                                        {badge && (
                                          <span
                                            className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 ${
                                              badge.ok
                                                ? 'bg-[var(--ok-soft)] text-[var(--ok)]'
                                                : 'bg-[var(--surface-elevated)] text-[var(--text-muted)]'
                                            }`}
                                          >
                                            {badge.text}
                                          </span>
                                        )}
                                      </div>
                                      {conn.note && (
                                        <div className="t-meta text-[12px] line-clamp-2 mt-0.5">{conn.note}</div>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {configurable && (
                                        <button
                                          type="button"
                                          className={`cca-btn-ghost py-1.5 px-2.5 text-[12px] ${isOpen ? 'border-[var(--accent)] text-[var(--accent)]' : ''}`}
                                          onClick={() => setExpandedConnId(isOpen ? null : conn.id)}
                                        >
                                          {isOpen ? '收起' : '配置'}
                                        </button>
                                      )}
                                      <select
                                        className="cca-field w-[78px] py-1.5 px-1.5 text-[12px] shrink-0"
                                        value={conn.access}
                                        onChange={(e) => {
                                          const next = props.cloudConnectors.map((it) =>
                                            it.id === conn.id
                                              ? { ...it, access: e.target.value as CloudConnectorItem['access'] }
                                              : it
                                          );
                                          props.onSaveCloudConnectors(next);
                                        }}
                                      >
                                        <option value="off">关闭</option>
                                        <option value="read">仅读</option>
                                        <option value="approve">需审批</option>
                                        <option value="auto">自动</option>
                                      </select>
                                    </div>
                                  </div>

                                  {configurable && isOpen && (
                                    <ConnectorConfigPanel
                                      conn={conn}
                                      allConnectors={props.cloudConnectors}
                                      settings={settings}
                                      permissions={props.permissions}
                                      onRefreshPermissions={props.onRefreshPermissions}
                                      onRefreshShipments={props.onRefreshShipments}
                                      onSaveConfig={(connId, config, account, nextAccess) => {
                                        const next = props.cloudConnectors.map((it) =>
                                          it.id === connId
                                            ? {
                                                ...it,
                                                ...(nextAccess ? { access: nextAccess } : {}),
                                                ...(account !== undefined ? { account } : {}),
                                                config: { ...(it.config || {}), ...config },
                                              }
                                            : it
                                        );
                                        props.onSaveCloudConnectors(next);
                                      }}
                                      onToast={onToast}
                                    />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            <div>
              <div className="t-meta font-medium px-1 mb-2">手机联动</div>
              <AndroidLinkView
                section={props.linkSection}
                onSectionChange={props.onLinkSectionChange}
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                permissions={props.permissions}
                onRefreshPermissions={props.onRefreshPermissions}
                events={props.events}
                onRefreshInbox={props.onRefreshInbox}
                onClearInbox={props.onClearInbox}
                actionLogs={props.actionLogs}
                shareHistory={props.shareHistory}
                onClearShareHistory={props.onClearShareHistory}
                calendarEvents={props.calendarEvents}
                onRefreshCalendar={props.onRefreshCalendar}
                onSendToAssistant={(txt) => {
                  props.onSendPrompt(txt);
                  onClose();
                }}
                onToast={onToast}
              />
            </div>
          </div>
        )}

        {/* UPDATE SOURCE (replaces legacy gateway) */}
        {view === 'gateway' && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              onUpdateSettings({
                updateUrl: updateUrl.trim(),
                updateToken: updateToken.trim(),
              });
              onToast('已保存更新源');
              navigateView('root');
            }}
          >
            <div className="cca-card px-3.5 py-2.5 text-[12px] text-[var(--text-muted)] leading-relaxed">
              支持两种应用内更新源：Tailscale 自建地址（例如 <code className="text-[11px]">/api/app/latest?app=zest</code>）或 GitHub Releases API（例如 <code className="text-[11px]">https://api.github.com/repos/你/仓库/releases/latest</code>）。
            </div>
            <label className="flex flex-col gap-1">
              <span className="t-meta">更新检查地址（JSON / GitHub Releases API）</span>
              <input
                className="cca-field"
                placeholder="https://.../api/app/latest?app=zest"
                value={updateUrl}
                onChange={(e) => setUpdateUrl(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="t-meta">访问令牌（Token，公开仓库可留空）</span>
              <input
                type="password"
                className="cca-field"
                placeholder="Bearer Token"
                value={updateToken}
                onChange={(e) => setUpdateToken(e.target.value)}
              />
            </label>

            {testResult && (
              <div className="cca-card px-3.5 py-2.5 flex flex-col gap-1 text-[var(--text-meta)]">
                <div className={testResult.ok ? 'text-[var(--ok)]' : 'text-[var(--danger)]'}>
                  {testResult.msg}
                </div>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={testing}
                className="cca-btn-ghost flex-1 py-2.5"
                onClick={async () => {
                  setTesting(true);
                  const res = await checkForAppUpdate({
                    updateUrl: updateUrl.trim(),
                    updateToken: updateToken.trim(),
                  });
                  if (res.ok && res.update.available) {
                    setTestResult({
                      ok: true,
                      msg: `连接成功：检测到版本 v${res.update.versionName || '未知'}${res.update.versionCode ? ` (code ${res.update.versionCode})` : ''}`,
                    });
                  } else if (res.ok) {
                    setTestResult({ ok: true, msg: '连接成功，当前更新源暂无可用 APK' });
                  } else {
                    setTestResult({ ok: false, msg: res.error || '检查更新失败' });
                  }
                  setTesting(false);
                }}
              >
                {testing ? '检测中…' : '测试更新源'}
              </button>
              <button type="submit" className="cca-btn-primary flex-1 py-2.5">
                保存
              </button>
            </div>
          </form>
        )}

        {/* PHONE AGENT ADVANCED MODEL */}
        {view === 'phoneAgent' && (
          <form
            className="flex flex-col gap-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              const isCustom = paSource === 'custom';
              onUpdateSettings({
                phoneAgentAdvancedEnabled: paEnabled,
                phoneAgentProviderId: isCustom ? '' : paProviderId.trim(),
                phoneAgentModelRef: isCustom ? '' : paModelRef.trim(),
                phoneAgentApiBaseUrl: isCustom ? paApiBaseUrl.trim().replace(/\/+$/, '') : '',
                phoneAgentApiKey: isCustom ? paApiKey.trim() : '',
                phoneAgentCustomModel: isCustom ? paCustomModel.trim() : '',
                phoneAgentProtocol: paProtocol,
              });
              onToast(paEnabled ? '已保存代操作高级模型配置' : '已切换为普通视觉模型(SoM)');
              navigateView('root');
            }}
          >
            <div className="cca-card p-3.5 flex flex-col gap-2">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text)]">启用专用代操作高级模型</div>
                  <div className="t-meta text-[12px] mt-0.5">
                    可单独指定 AutoGLM-Phone-9B、UI-TARS 或更强的视觉模型；未配置或调用失败时自动退化到当前普通视觉模型（SoM 编号增强）。
                  </div>
                </div>
                <input
                  type="checkbox"
                  className="w-5 h-5 accent-[var(--accent)] shrink-0"
                  checked={paEnabled}
                  onChange={(e) => setPaEnabled(e.target.checked)}
                />
              </label>
            </div>

            {paEnabled && (
              <>
                <SegmentedControl
                  value={paSource}
                  onChange={setPaSource}
                  options={[
                    { value: 'gateway', label: '预置厂商模型' },
                    { value: 'custom', label: '自定义 API 接口' },
                  ]}
                />

                {paSource === 'gateway' ? (
                  <label className="flex flex-col gap-1">
                    <span className="t-meta">从预置厂商已支持视觉/GUI 的模型中选择（复用该厂商 Key）</span>
                    <select
                      className="cca-field"
                      value={paProviderId && paModelRef ? `${paProviderId}::${paModelRef}` : ''}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (!raw) {
                          setPaProviderId('');
                          setPaModelRef('');
                          return;
                        }
                        const [pid, mid] = raw.split('::');
                        setPaProviderId(pid || '');
                        setPaModelRef(mid || '');
                      }}
                    >
                      <option value="">不指定（自动退化到当前普通视觉模型）</option>
                      {MODEL_PROVIDER_PRESETS.filter((p) => p.id !== 'custom').flatMap((p) =>
                        p.models
                          .filter((m) => m.supportsVision || m.isGuiSpecialist)
                          .map((m) => {
                            const hasKey = Boolean(settings.providerKeys?.[p.id]?.trim());
                            return (
                              <option key={`${p.id}::${m.id}`} value={`${p.id}::${m.id}`}>
                                {p.shortName} · {m.name}{m.isGuiSpecialist ? ' [GUI专用]' : ''}{hasKey ? ' ✓已填Key' : ' (未填Key)'}
                              </option>
                            );
                          })
                      )}
                    </select>
                  </label>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    <label className="flex flex-col gap-1">
                      <span className="t-meta">OpenAI 兼容 Base URL</span>
                      <input
                        className="cca-field"
                        placeholder="例如 https://open.bigmodel.cn/api/paas/v4"
                        value={paApiBaseUrl}
                        onChange={(e) => setPaApiBaseUrl(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="t-meta">模型名称（Model ID）</span>
                      <input
                        className="cca-field"
                        placeholder="例如 autoglm-phone / qwen2.5-vl-72b-instruct"
                        value={paCustomModel}
                        onChange={(e) => setPaCustomModel(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="t-meta">API Key（本地自建 vLLM 可留空）</span>
                      <input
                        type="password"
                        className="cca-field"
                        placeholder="sk-..."
                        value={paApiKey}
                        onChange={(e) => setPaApiKey(e.target.value)}
                      />
                    </label>
                  </div>
                )}

                <label className="flex flex-col gap-1">
                  <span className="t-meta">视觉交互协议</span>
                  <select
                    className="cca-field"
                    value={paProtocol}
                    onChange={(e) => setPaProtocol(e.target.value as PhoneAgentProtocol)}
                  >
                    <option value="auto">自动识别（AutoGLM/UI-TARS 用原生协议，其余用 SoM）</option>
                    <option value="som">SoM 视觉编号增强（推荐用于通用视觉模型）</option>
                    <option value="autoglm">AutoGLM 专用协议（洁净 720p 截图）</option>
                  </select>
                </label>
              </>
            )}

            <div className="cca-card px-3.5 py-2.5 text-[12px] text-[var(--text-muted)] leading-relaxed">
              当前无障碍引擎已默认开启：720px 清晰截图、多窗口与纯图标控件识别、SoM 编号定位及画面无变化防死循环。即使关闭高级选项，普通视觉模型也能直接受益。
            </div>

            <button type="submit" className="cca-btn-primary w-full py-2.5">
              保存设置
            </button>
          </form>
        )}

        {/* AGENT TRACES */}
        {view === 'traces' && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="cca-btn-ghost py-1.5 px-2.5 text-[12px] flex items-center gap-1"
                  onClick={() => setTraces(loadAgentTraces())}
                >
                  <RefreshCw size={12} /> 刷新
                </button>
                {traces.length > 0 && (
                  <button
                    type="button"
                    className="cca-btn-ghost py-1.5 px-2.5 text-[12px] flex items-center gap-1"
                    onClick={async () => {
                      const ok = await copyToClipboard(formatTraceForCopy(traces[0]));
                      onToast(ok ? '已复制最新运行日志' : '复制失败');
                    }}
                  >
                    <Copy size={12} /> 复制最新
                  </button>
                )}
              </div>
              {traces.length > 0 && (
                <button
                  type="button"
                  className="cca-btn-ghost py-1.5 px-2.5 text-[12px] text-[var(--danger)] flex items-center gap-1"
                  onClick={() => {
                    clearAgentTraces();
                    setTraces([]);
                    setExpandedTraceId(null);
                    onToast('已清空运行日志');
                  }}
                >
                  <Trash2 size={12} /> 清空
                </button>
              )}
            </div>

            {traces.length === 0 ? (
              <div className="cca-card p-6 text-center t-meta">
                暂无 Agent 运行日志。发起一次对话或生成微插件后，这里会记录模式路由、工具调用、沙箱自检与自动修复过程。
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {traces.map((tr) => {
                  const isOpen = expandedTraceId === tr.id;
                  const modeLabel =
                    tr.mode === 'plugin_builder'
                      ? '微插件工程'
                      : tr.mode === 'data_ops'
                        ? '本地数据'
                        : '对话';
                  return (
                    <div key={tr.id} className="cca-card overflow-hidden">
                      <button
                        type="button"
                        className="w-full px-3.5 py-2.5 bg-transparent border-0 text-left flex flex-col gap-1 cca-card-press"
                        onClick={() => setExpandedTraceId(isOpen ? null : tr.id)}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 ${
                                tr.mode === 'plugin_builder'
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                  : 'bg-[var(--surface-elevated)] text-[var(--text-muted)]'
                              }`}
                            >
                              {modeLabel}
                            </span>
                            <span className="text-[12.5px] font-medium text-[var(--text)] truncate">
                              {tr.userPromptPreview || '(无文字)'}
                            </span>
                          </div>
                          <span
                            className={`text-[11px] font-medium shrink-0 ${
                              tr.ok ? 'text-[var(--ok)]' : 'text-[var(--danger)]'
                            }`}
                          >
                            {tr.ok ? '成功' : '失败'}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-faint)] tabular flex flex-wrap gap-x-2">
                          <span>{tr.model}</span>
                          {tr.reasoningEffort && <span>effort={tr.reasoningEffort}</span>}
                          <span>{(tr.durationMs / 1000).toFixed(1)}s</span>
                          <span>{tr.rounds} 轮</span>
                          <span>{tr.routedToolsCount} 工具</span>
                          {tr.autoRepairs > 0 && (
                            <span className="text-[var(--amber)]">自修 {tr.autoRepairs}</span>
                          )}
                          {tr.compactedChars ? <span>折叠 {tr.compactedChars}字</span> : null}
                        </div>
                      </button>
                      {isOpen && (
                        <div className="px-3.5 pb-3 pt-1 border-t border-[var(--border)] flex flex-col gap-1.5 text-[11.5px]">
                          {tr.events.map((ev, i) => (
                            <div key={i} className="flex items-start gap-2 text-[var(--text-muted)]">
                              <span className="tabular text-[var(--text-faint)] shrink-0">
                                +{((ev.at - tr.startedAt) / 1000).toFixed(1)}s
                              </span>
                              <span className="min-w-0 break-words">
                                <strong className="text-[var(--text)]/90 font-medium">{ev.label}</strong>
                                {ev.detail ? ` — ${ev.detail}` : ''}
                              </span>
                            </div>
                          ))}
                          <button
                            type="button"
                            className="cca-btn-ghost self-start mt-1 py-1 px-2.5 text-[11px] flex items-center gap-1"
                            onClick={async () => {
                              const ok = await copyToClipboard(formatTraceForCopy(tr));
                              onToast(ok ? '已复制该条日志' : '复制失败');
                            }}
                          >
                            <Copy size={11} /> 复制这条 Trace
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
