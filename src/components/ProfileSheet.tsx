import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Brain,
  ChevronRight,
  Cpu,
  Download,
  Link2,
  Pin,
  Plus,
  Save,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { CONNECTOR_CATEGORY_META, CONNECTOR_CATEGORY_ORDER } from '../data/defaults';
import { getProviderPreset, MODEL_PROVIDER_PRESETS } from '../data/providers';
import {
  exportMemoryBackup,
  forgetMemoryFact,
  importMemoryBackup,
  loadMemoryStore,
  MEMORY_CATEGORY_LABELS,
  saveMemoryStore,
  togglePinMemoryFact,
  upsertMemoryFact,
} from '../services/memoryEngine';
import type {
  BriefingConfig,
  CalendarEventItem,
  CapturedEvent,
  CcaAppInfo,
  CCAModelOption,
  CcaSettings,
  CloudConnectorItem,
  LinkSectionId,
  LocalMemoryStore,
  MemoryCategory,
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
import { AndroidLinkView } from './AndroidLinkView';
import { BottomSheet } from './BottomSheet';
import { CompanionOrb, ORB_SKINS } from './CompanionOrb';
import {
  ConnectorConfigPanel,
  getConnectorStatusBadge,
  isConnectorConfigurable,
  isMcpConnector,
} from './ConnectorConfigPanel';
import { ProactiveSettingsView } from './ProactiveSettingsView';
import { SegmentedControl } from './SegmentedControl';

export type ProfileView = 'root' | 'memory' | 'proactive' | 'connectors' | 'phoneAgent' | 'update';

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
  const importInputRef = useRef<HTMLInputElement>(null);

  const navigateView = (next: ProfileView) => {
    if (next === view) return;
    setViewDir(view === 'root' ? 'forward' : next === 'root' ? 'backward' : 'fade');
    setView(next);
    props.onViewChange?.(next);
  };

  // Local long-term memory state
  const [memTab, setMemTab] = useState<'facts' | 'profile' | 'episodes' | 'soul'>('facts');
  const [memory, setMemory] = useState<LocalMemoryStore>(() => loadMemoryStore());
  const [newFact, setNewFact] = useState('');
  const [newFactCat, setNewFactCat] = useState<MemoryCategory>('preference');

  // Phone-agent advanced model state
  const [paEnabled, setPaEnabled] = useState(Boolean(settings.phoneAgentAdvancedEnabled));
  const [paSource, setPaSource] = useState<'preset' | 'custom'>(() =>
    settings.phoneAgentApiBaseUrl && settings.phoneAgentCustomModel ? 'custom' : 'preset'
  );
  const [paProviderId, setPaProviderId] = useState(settings.phoneAgentProviderId || 'zhipu');
  const [paModelId, setPaModelId] = useState(settings.phoneAgentModelRef || 'autoglm-phone');
  const [paBaseUrl, setPaBaseUrl] = useState(settings.phoneAgentApiBaseUrl || '');
  const [paApiKey, setPaApiKey] = useState(settings.phoneAgentApiKey || '');
  const [paCustomModel, setPaCustomModel] = useState(settings.phoneAgentCustomModel || '');
  const [paProtocol, setPaProtocol] = useState<PhoneAgentProtocol>(settings.phoneAgentProtocol || 'auto');

  // Update source state
  const [updUrl, setUpdUrl] = useState(settings.updateUrl || '');
  const [updToken, setUpdToken] = useState(settings.updateToken || '');

  // Connectors state
  const [expandedConnId, setExpandedConnId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('全部');

  useEffect(() => {
    if (!open) return;
    setView(props.initialView || 'root');
    setViewDir('fade');
    setMemory(loadMemoryStore());
    setPaEnabled(Boolean(settings.phoneAgentAdvancedEnabled));
    setPaSource(settings.phoneAgentApiBaseUrl && settings.phoneAgentCustomModel ? 'custom' : 'preset');
    setPaProviderId(settings.phoneAgentProviderId || 'zhipu');
    setPaModelId(settings.phoneAgentModelRef || 'autoglm-phone');
    setPaBaseUrl(settings.phoneAgentApiBaseUrl || '');
    setPaApiKey(settings.phoneAgentApiKey || '');
    setPaCustomModel(settings.phoneAgentCustomModel || '');
    setPaProtocol(settings.phoneAgentProtocol || 'auto');
    setUpdUrl(settings.updateUrl || '');
    setUpdToken(settings.updateToken || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, props.initialView]);

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [view]);

  const commitMemory = (next: LocalMemoryStore, toast?: string) => {
    const saved = saveMemoryStore(next);
    setMemory(saved);
    if (toast) onToast(toast);
  };

  const titleMap: Record<ProfileView, string> = {
    root: '我',
    memory: '长期记忆与人设',
    proactive: '主动提醒与关怀',
    connectors: '连接器与 7 大 MCP',
    phoneAgent: '代操作视觉模型',
    update: '应用内更新设置',
  };

  const phoneAgentSummary = (() => {
    if (!settings.phoneAgentAdvancedEnabled) return '普通视觉(SoM)';
    if (settings.phoneAgentApiBaseUrl && settings.phoneAgentCustomModel) {
      return settings.phoneAgentCustomModel;
    }
    if (settings.phoneAgentModelRef) return settings.phoneAgentModelRef;
    return '自动退化';
  })();

  const proactiveSummary = props.proactiveConfig.enabled
    ? [
        props.proactiveConfig.morningWeatherEnabled ? '带伞' : '',
        props.proactiveConfig.rainAlertEnabled ? '降雨' : '',
        props.proactiveConfig.bedtimeEnabled ? '早睡' : '',
        props.proactiveConfig.parcelFollowupEnabled ? '取件' : '',
      ].filter(Boolean).join(' · ') || '已开启'
    : '已关闭';

  const paPreset = getProviderPreset(paProviderId);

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
              <button type="button" aria-label="返回" className="cca-icon-btn w-8 h-8 -ml-1" onClick={() => navigateView('root')}>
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
            <div className="cca-card p-4 flex items-center gap-3.5">
              <CompanionOrb size="md" skin={settings.orbSkin} mood="happy" showFace={settings.companionFace} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-[var(--text)] text-[16px]">Zest · 小脆橙</div>
                <div className="t-meta text-[12px] mt-0.5">
                  免服务器 · {memory.facts.length} 条本地记忆 · {memory.episodes.length} 段过往回忆
                </div>
              </div>
            </div>

            <div className="cca-group divide-y divide-[var(--border)]">
              <button
                type="button"
                className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left cca-card-press"
                onClick={props.onOpenModelPicker}
              >
                <span className="flex items-center gap-3 font-medium text-[var(--text)]">
                  <Cpu size={18} className="text-[var(--accent)]" />
                  模型与 API Key
                </span>
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="t-meta truncate max-w-[140px]">{props.activeModelLabel}</span>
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
                  代操作视觉模型
                </span>
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="t-meta truncate max-w-[140px]">{phoneAgentSummary}</span>
                  <ChevronRight size={16} className="text-[var(--text-faint)] shrink-0" />
                </span>
              </button>
              <button
                type="button"
                className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left cca-card-press"
                onClick={() => navigateView('memory')}
              >
                <span className="flex items-center gap-3 font-medium text-[var(--text)]">
                  <Brain size={18} className="text-[var(--accent)]" />
                  长期记忆与人设
                </span>
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="t-meta">{memory.facts.length} 条</span>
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
                  连接器与 7 大 MCP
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
                        ? '校验安装包…'
                        : props.updateProgress?.status === 'installing'
                          ? '正在打开安装器…'
                          : props.hasUpdate
                            ? `下载并更新 v${props.remoteUpdate?.versionName || ''}`
                            : props.updateChecking
                              ? '检查更新中…'
                              : '检查更新'}
                  </span>
                </span>
                <span className="t-meta text-[12px]">
                  {props.hasUpdate ? '有新版本' : `v${props.appInfo?.versionName || '1.0.0'}`}
                </span>
              </button>
              <button
                type="button"
                className="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between text-left cca-card-press"
                onClick={() => navigateView('update')}
              >
                <span className="flex items-center gap-3 font-medium text-[var(--text)]">
                  <Save size={18} className="text-[var(--text-muted)]" />
                  更新源设置
                </span>
                <ChevronRight size={16} className="text-[var(--text-faint)]" />
              </button>
            </div>

            {/* Citrus Mascot Skin Picker */}
            <div className="cca-card p-3.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[var(--text)] text-[14px]">橙子形象皮肤</span>
                <label className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                  表情
                  <input
                    type="checkbox"
                    className="accent-[var(--accent)]"
                    checked={settings.companionFace}
                    onChange={(e) => onUpdateSettings({ companionFace: e.target.checked })}
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {ORB_SKINS.map((sk) => {
                  const active = settings.orbSkin === sk.id;
                  return (
                    <button
                      key={sk.id}
                      type="button"
                      onClick={() => onUpdateSettings({ orbSkin: sk.id })}
                      className={`p-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-colors ${
                        active
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                          : 'bg-[var(--surface)] border-[var(--border)]'
                      }`}
                    >
                      <span className="w-7 h-7 rounded-full shrink-0" style={{ background: sk.dot }} />
                      <span className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--text)] truncate">{sk.label}</div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">{sk.desc}</div>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="text-center text-[11px] text-[var(--text-faint)] pt-1">
              Zest（小脆橙）v{props.appInfo?.versionName || '1.0.0'} · 数据与 API Key 均仅保存在你的手机本地
            </div>
          </div>
        )}

        {/* LOCAL LONG-TERM MEMORY CENTER */}
        {view === 'memory' && (
          <div className="flex flex-col gap-3">
            <div className="cca-card p-3 flex items-center justify-between gap-2">
              <div className="text-[12px] text-[var(--text-muted)]">
                聊天时自动悄悄记住你的口味、地址、习惯和重要日期
              </div>
              <input
                type="checkbox"
                className="w-5 h-5 accent-[var(--accent)] shrink-0"
                checked={settings.memoryAutoSave}
                onChange={(e) => onUpdateSettings({ memoryAutoSave: e.target.checked })}
              />
            </div>

            <SegmentedControl
              value={memTab}
              onChange={setMemTab}
              options={[
                { value: 'facts', label: `记忆(${memory.facts.length})` },
                { value: 'profile', label: '档案' },
                { value: 'episodes', label: `回忆(${memory.episodes.length})` },
                { value: 'soul', label: '人设' },
              ]}
            />

            {memTab === 'facts' && (
              <div className="flex flex-col gap-2.5">
                <form
                  className="flex gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newFact.trim()) return;
                    const res = upsertMemoryFact(memory, {
                      content: newFact,
                      category: newFactCat,
                      source: 'manual',
                    });
                    commitMemory(res.store, res.updated ? '已更新记忆' : '已记下新记忆');
                    setNewFact('');
                  }}
                >
                  <select
                    className="cca-field w-[92px] text-[12px] px-2 shrink-0"
                    value={newFactCat}
                    onChange={(e) => setNewFactCat(e.target.value as MemoryCategory)}
                  >
                    {(Object.keys(MEMORY_CATEGORY_LABELS) as MemoryCategory[]).map((c) => (
                      <option key={c} value={c}>{MEMORY_CATEGORY_LABELS[c]}</option>
                    ))}
                  </select>
                  <input
                    className="cca-field flex-1 text-[13px]"
                    placeholder="比如：我喝咖啡只喝热美式"
                    value={newFact}
                    onChange={(e) => setNewFact(e.target.value)}
                  />
                  <button type="submit" className="cca-btn-primary px-3 shrink-0" aria-label="添加记忆">
                    <Plus size={16} />
                  </button>
                </form>

                {memory.facts.length === 0 ? (
                  <div className="cca-card p-5 text-center t-meta text-[13px]">
                    还没有记住事实条。你可以在聊天里随口说「我住望京」「不喜欢香菜」，小脆橙会自动帮你记下～
                  </div>
                ) : (
                  <div className="cca-group divide-y divide-[var(--border)]">
                    {memory.facts.map((f) => (
                      <div key={f.id} className="px-3.5 py-2.5 flex items-start gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                            <span className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)]">
                              {MEMORY_CATEGORY_LABELS[f.category] || '记忆'}
                            </span>
                            {f.source === 'chat' && <span>对话自动记</span>}
                          </div>
                          <div className="text-[13.5px] text-[var(--text)] mt-1 break-words">{f.content}</div>
                        </div>
                        <button
                          type="button"
                          aria-label="置顶"
                          className={`cca-icon-btn w-7 h-7 ${f.pinned ? 'text-[var(--accent)]' : 'text-[var(--text-faint)]'}`}
                          onClick={() => commitMemory(togglePinMemoryFact(memory, f.id))}
                        >
                          <Pin size={14} />
                        </button>
                        <button
                          type="button"
                          aria-label="删除"
                          className="cca-icon-btn w-7 h-7 text-[var(--text-faint)]"
                          onClick={() => commitMemory(forgetMemoryFact(memory, '', f.id).store, '已移除')}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {memTab === 'profile' && (
              <div className="flex flex-col gap-2">
                <textarea
                  className="cca-field min-h-[160px] text-[13.5px] leading-relaxed"
                  placeholder="在这里写关于你自己的长期背景：称呼、城市、职业、饮食禁忌、常去地点等…"
                  value={memory.userProfile}
                  onChange={(e) => setMemory({ ...memory, userProfile: e.target.value })}
                />
                <button
                  type="button"
                  className="cca-btn-primary py-2 flex items-center justify-center gap-1.5"
                  onClick={() => commitMemory(memory, '已保存个人档案')}
                >
                  <Save size={15} /> 保存档案
                </button>
              </div>
            )}

            {memTab === 'episodes' && (
              memory.episodes.length === 0 ? (
                <div className="cca-card p-5 text-center t-meta text-[13px]">
                  长对话或切换新对话时，小脆橙会自动压缩保存过往摘要，以后聊到旧事能自动回忆。
                </div>
              ) : (
                <div className="cca-group divide-y divide-[var(--border)]">
                  {memory.episodes.map((ep) => (
                    <div key={ep.id} className="px-3.5 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[13.5px] text-[var(--text)] truncate">{ep.title}</span>
                        <span className="text-[11px] text-[var(--text-faint)] shrink-0">
                          {new Date(ep.createdAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}
                        </span>
                      </div>
                      <div className="t-meta text-[12px] mt-1">{ep.summary}</div>
                    </div>
                  ))}
                </div>
              )
            )}

            {memTab === 'soul' && (
              <div className="flex flex-col gap-2">
                <textarea
                  className="cca-field min-h-[160px] text-[13.5px] leading-relaxed"
                  placeholder="自定义小脆橙的说话语气与性格…"
                  value={memory.soulPersona}
                  onChange={(e) => setMemory({ ...memory, soulPersona: e.target.value })}
                />
                <button
                  type="button"
                  className="cca-btn-primary py-2 flex items-center justify-center gap-1.5"
                  onClick={() => commitMemory(memory, '已保存性格人设')}
                >
                  <Save size={15} /> 保存人设
                </button>
              </div>
            )}

            {/* Backup & Restore */}
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                className="cca-btn-ghost flex-1 py-2 text-[13px] flex items-center justify-center gap-1.5"
                onClick={() => {
                  const blob = new Blob([exportMemoryBackup(memory)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `xiaocuicheng-memory-${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                  onToast('已导出记忆备份 JSON');
                }}
              >
                <Download size={14} /> 导出备份
              </button>
              <button
                type="button"
                className="cca-btn-ghost flex-1 py-2 text-[13px] flex items-center justify-center gap-1.5"
                onClick={() => importInputRef.current?.click()}
              >
                <Upload size={14} /> 导入恢复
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
                    const imported = importMemoryBackup(await file.text());
                    commitMemory(imported, `已恢复 ${imported.facts.length} 条记忆`);
                  } catch (err) {
                    onToast(err instanceof Error ? err.message : '导入失败');
                  }
                }}
              />
            </div>
          </div>
        )}

        {/* PROACTIVE */}
        {view === 'proactive' && (
          <ProactiveSettingsView
            config={props.proactiveConfig}
            status={props.proactiveStatus}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onSaveConfig={props.onSaveProactiveConfig}
            onTriggerScene={props.onTriggerProactiveScene}
          />
        )}

        {/* CONNECTORS & 7 DIRECT MCPS */}
        {view === 'connectors' && (
          <div className="flex flex-col gap-4">
            <div>
              <div className="t-meta font-medium px-1 mb-2">生活服务直连（纯手机直连 7 大远程 MCP）</div>
              <div className="flex flex-wrap gap-1.5 mb-2.5 px-0.5">
                {['全部', ...CONNECTOR_CATEGORY_ORDER].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`px-2.5 py-1 rounded-full text-[12px] border transition-colors ${
                      selectedCategory === cat
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]'
                        : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)]'
                    }`}
                    onClick={() => setSelectedCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="flex flex-col gap-3">
                {CONNECTOR_CATEGORY_ORDER.filter((cat) => selectedCategory === '全部' || selectedCategory === cat).map((cat) => {
                  const list = props.cloudConnectors.filter((c) => c.category === cat);
                  if (list.length === 0) return null;
                  const meta = CONNECTOR_CATEGORY_META[cat];
                  return (
                    <div key={cat}>
                      <div className="text-[12px] font-medium text-[var(--text-muted)] px-1 mb-1.5">
                        {cat}{meta?.subtitle ? ` · ${meta.subtitle}` : ''}
                      </div>
                      <div className="cca-group divide-y divide-[var(--border)]">
                        {list.map((conn) => {
                          const configurable = isConnectorConfigurable(conn.id);
                          const isOpen = expandedConnId === conn.id;
                          const badge = getConnectorStatusBadge(conn, props.permissions, props.cloudConnectors);
                          return (
                            <div key={conn.id} className="px-3.5 py-3 flex flex-col gap-2">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-medium text-[var(--text)] text-[14px]">{conn.name}</span>
                                    {isMcpConnector(conn.id) && (
                                      <span className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] font-medium">MCP</span>
                                    )}
                                    {badge && (
                                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${badge.ok ? 'bg-[var(--ok-soft)] text-[var(--ok)]' : 'bg-[var(--surface-elevated)] text-[var(--text-muted)]'}`}>
                                        {badge.text}
                                      </span>
                                    )}
                                  </div>
                                  {conn.note && <div className="t-meta text-[12px] line-clamp-2 mt-0.5">{conn.note}</div>}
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
                                    className="cca-field w-[78px] py-1.5 px-1.5 text-[12px]"
                                    value={conn.access}
                                    onChange={(e) => {
                                      const next = props.cloudConnectors.map((it) =>
                                        it.id === conn.id ? { ...it, access: e.target.value as CloudConnectorItem['access'] } : it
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
                                        ? { ...it, ...(nextAccess ? { access: nextAccess } : {}), ...(account !== undefined ? { account } : {}), config: { ...(it.config || {}), ...config } }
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
            </div>

            <div>
              <div className="t-meta font-medium px-1 mb-2">手机联动权限</div>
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

        {/* PHONE AGENT ADVANCED MODEL */}
        {view === 'phoneAgent' && (
          <form
            className="flex flex-col gap-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              const isCustom = paSource === 'custom';
              onUpdateSettings({
                phoneAgentAdvancedEnabled: paEnabled,
                phoneAgentProviderId: isCustom ? '' : paProviderId,
                phoneAgentModelRef: isCustom ? '' : paModelId,
                phoneAgentApiBaseUrl: isCustom ? paBaseUrl.trim().replace(/\/+$/, '') : '',
                phoneAgentApiKey: isCustom ? paApiKey.trim() : '',
                phoneAgentCustomModel: isCustom ? paCustomModel.trim() : '',
                phoneAgentProtocol: paProtocol,
              });
              onToast(paEnabled ? '已保存代操作高级模型配置' : '已切换为普通视觉模型(SoM)');
              navigateView('root');
            }}
          >
            <div className="cca-card p-3.5">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text)]">启用专用代操作高级模型</div>
                  <div className="t-meta text-[12px] mt-0.5">
                    推荐使用 AutoGLM-Phone 或 UI-TARS；未配置或调用失败时会自动退化到普通视觉模型（720p SoM 编号增强）。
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
                    { value: 'preset', label: '预置厂商模型' },
                    { value: 'custom', label: '自定义 API' },
                  ]}
                />

                {paSource === 'preset' ? (
                  <div className="flex flex-col gap-2.5">
                    <label className="flex flex-col gap-1">
                      <span className="t-meta">选择厂商（自动复用已填 API Key）</span>
                      <select
                        className="cca-field"
                        value={paProviderId}
                        onChange={(e) => {
                          const pid = e.target.value;
                          setPaProviderId(pid);
                          const p = getProviderPreset(pid);
                          const best = p.models.find((m) => m.isGuiSpecialist) || p.models.find((m) => m.supportsVision) || p.models[0];
                          setPaModelId(best?.id || '');
                        }}
                      >
                        {MODEL_PROVIDER_PRESETS.filter((p) => p.id !== 'custom').map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}{settings.providerKeys?.[p.id]?.trim() ? '（已填 Key）' : '（未填 Key）'}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="t-meta">选择视觉 / 操控模型</span>
                      <select
                        className="cca-field"
                        value={paModelId}
                        onChange={(e) => setPaModelId(e.target.value)}
                      >
                        {paPreset.models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}{m.isGuiSpecialist ? '（操控专用）' : m.supportsVision ? '（视觉）' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    <label className="flex flex-col gap-1">
                      <span className="t-meta">OpenAI 兼容 Base URL</span>
                      <input
                        className="cca-field"
                        placeholder="https://open.bigmodel.cn/api/paas/v4"
                        value={paBaseUrl}
                        onChange={(e) => setPaBaseUrl(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="t-meta">模型 ID</span>
                      <input
                        className="cca-field"
                        placeholder="autoglm-phone / qwen2.5-vl-72b-instruct"
                        value={paCustomModel}
                        onChange={(e) => setPaCustomModel(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="t-meta">API Key（本地 vLLM 可留空）</span>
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
              代操作引擎 100% 运行在手机端后台线程，内置 720p 清晰截图、SoM 编号、多窗口纯图标识别、防死循环画面反馈与支付/叫车硬熔断。
            </div>

            <button type="submit" className="cca-btn-primary w-full py-2.5">
              保存设置
            </button>
          </form>
        )}

        {/* IN-APP UPDATE SOURCE */}
        {view === 'update' && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              onUpdateSettings({
                updateUrl: updUrl.trim(),
                updateToken: updToken.trim(),
              });
              onToast('已保存更新源设置');
              navigateView('root');
            }}
          >
            <div className="cca-card p-3.5 text-[12.5px] text-[var(--text-muted)] leading-relaxed">
              同时支持两种更新通道：<br />
              1. <b>私有 Tailscale 通道</b>（专属包默认预填）：<code>https://.../api/app/latest?app=zest</code><br />
              2. <b>GitHub Releases 通道</b>：<code>https://api.github.com/repos/用户名/仓库名/releases/latest</code>
            </div>
            <label className="flex flex-col gap-1">
              <span className="t-meta">更新源 URL</span>
              <input
                className="cca-field text-[13px]"
                placeholder="https://.../api/app/latest?app=zest"
                value={updUrl}
                onChange={(e) => setUpdUrl(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="t-meta">鉴权 Token（公开 GitHub 仓库可留空）</span>
              <input
                type="password"
                className="cca-field text-[13px]"
                placeholder="私有更新源 Bearer Token"
                value={updToken}
                onChange={(e) => setUpdToken(e.target.value)}
              />
            </label>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                className="cca-btn-ghost flex-1 py-2.5"
                onClick={() => {
                  onUpdateSettings({ updateUrl: updUrl.trim(), updateToken: updToken.trim() });
                  props.onCheckUpdate();
                }}
              >
                立即检查更新
              </button>
              <button type="submit" className="cca-btn-primary flex-1 py-2.5">
                保存
              </button>
            </div>
          </form>
        )}
      </div>
    </BottomSheet>
  );
};
