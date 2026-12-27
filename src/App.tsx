import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Blocks,
  Brain,
  Check,
  ChevronRight,
  Cpu,
  ImagePlus,
  MessageCircle,
  Moon,
  Package,
  Plus,
  Send,
  ShieldAlert,
  Square,
  Sun,
  Trash2,
  User,
} from 'lucide-react';
import { ccaBridge, isNativeAndroid } from './bridge/ccaBridge';
import { CompanionOrb } from './components/CompanionOrb';
import { MarkdownContent } from './components/MarkdownContent';
import { ModelPickerSheet } from './components/ModelPickerSheet';
import { ProfileSheet, type ProfileView } from './components/ProfileSheet';
import { SegmentedControl } from './components/SegmentedControl';
import { ThinkingBlock } from './components/ThinkingBlock';
import { DEFAULT_CLOUD_CONNECTORS, DEFAULT_PROACTIVE_CONFIG, DEFAULT_SETTINGS } from './data/defaults';
import { getModelPreset, getProviderPreset, MODEL_PROVIDER_PRESETS, resolveActiveChatLlm } from './data/providers';
import { PluginFrame } from './plugins/runtime/PluginFrame';
import { describeCcaAction, executeCcaAction, extractUrlsFromText } from './services/actions';
import { parseCcaActions, streamOpenClawChat } from './services/directLlm';
import {
  completeReminder,
  createPlan,
  createReminder,
  deletePlan,
  deleteReminder,
  deleteRemotePlugin,
  deleteShipment,
  fetchConnectors,
  fetchPlans,
  fetchPlugins,
  fetchProactiveConfig,
  fetchReminders,
  fetchShipments,
  regeoLocation,
  resolveLinks,
  saveConnectors,
  saveProactiveConfig,
  syncLocationContext,
  togglePlan,
  triggerProactiveScene,
  uploadAttachment,
} from './services/hub';
import { discoverEnabledMcpTools } from './services/mcpClient';
import {
  appendEpisodeSummary,
  loadMemoryStore,
  saveMemoryStore,
  summarizeConversationLocally,
} from './services/memoryEngine';
import { checkForAppUpdate, isRemoteNewer, type ParsedAppUpdate } from './services/updater';
import type {
  CalendarEventItem,
  CapturedEvent,
  CcaAction,
  CcaAppInfo,
  CcaSettings,
  ChatAttachment,
  ChatMessage,
  CloudConnectorItem,
  CompanionMood,
  InstalledPlugin,
  LinkSectionId,
  NotificationActionLog,
  PendingMcpConfirm,
  PermissionsStatus,
  PhoneAgentStatusEvent,
  PlanItem,
  ProactiveConfig,
  ProactiveReminder,
  ProactiveSceneId,
  ProactiveStatus,
  SharedItem,
  ThinkingStep,
  UpdateProgressEvent,
} from './types/cca';

const SETTINGS_KEY = 'xcc.settings.v1';
const MESSAGES_KEY = 'xcc.messages.v1';

type MainTab = 'chat' | 'feed' | 'plugins' | 'profile';

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const DEFAULT_PERMS: PermissionsStatus = {
  native: isNativeAndroid,
  notifications: true,
  exactAlarm: true,
  smsReceive: false,
  smsRead: false,
  calendarRead: false,
  calendarWrite: false,
  notificationListener: false,
  location: false,
  accessibility: false,
};

export const App: React.FC = () => {
  const [settings, setSettings] = useState<CcaSettings>(() => ({
    ...DEFAULT_SETTINGS,
    ...loadJson<Partial<CcaSettings>>(SETTINGS_KEY, {}),
  }));
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [messages, setMessages] = useState<ChatMessage[]>(() => loadJson<ChatMessage[]>(MESSAGES_KEY, []));
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [mood, setMood] = useState<CompanionMood>('idle');
  const [tab, setTab] = useState<MainTab>('chat');
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileView, setProfileView] = useState<ProfileView>('root');
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [linkSection, setLinkSection] = useState<LinkSectionId>('notify');
  const [feedSub, setFeedSub] = useState<'reminders' | 'plans' | 'pickups'>('reminders');
  const [toast, setToast] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingMcpConfirm | null>(null);
  const [phoneAgentStatus, setPhoneAgentStatus] = useState<PhoneAgentStatusEvent | null>(null);

  // Domain state
  const [appInfo, setAppInfo] = useState<CcaAppInfo | null>(null);
  const [remoteUpdate, setRemoteUpdate] = useState<ParsedAppUpdate | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [permissions, setPermissions] = useState<PermissionsStatus>(DEFAULT_PERMS);
  const [events, setEvents] = useState<CapturedEvent[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventItem[]>([]);
  const [actionLogs, setActionLogs] = useState<NotificationActionLog[]>([]);
  const [shareHistory, setShareHistory] = useState<SharedItem[]>([]);
  const [reminders, setReminders] = useState<ProactiveReminder[]>([]);
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [shipments, setShipments] = useState<Awaited<ReturnType<typeof fetchShipments>>['items']>([]);
  const [cloudConnectors, setCloudConnectors] = useState<CloudConnectorItem[]>(DEFAULT_CLOUD_CONNECTORS);
  const [proactiveConfig, setProactiveConfig] = useState<ProactiveConfig>(DEFAULT_PROACTIVE_CONFIG);
  const [proactiveStatus, setProactiveStatus] = useState<ProactiveStatus | null>(null);
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([]);
  const [openPluginId, setOpenPluginId] = useState<string | null>(null);
  const [memoryCount, setMemoryCount] = useState(() => loadMemoryStore().facts.length);

  // Quick plan/reminder inputs on Feed tab
  const [quickPlan, setQuickPlan] = useState('');
  const [quickRem, setQuickRem] = useState('');

  const abortRef = useRef<(() => void) | null>(null);
  const listEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  const updateSettings = useCallback((patch: Partial<CcaSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  // Theme sync
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', settings.theme === 'dark' ? '#120E0A' : '#FFF9F2');
    ccaBridge.setSystemBarsTheme({ theme: settings.theme }).catch(() => {});
  }, [settings.theme]);

  // Persist messages (trimmed)
  useEffect(() => {
    const slim = messages.slice(-60).map((m) => ({
      ...m,
      attachments: m.attachments?.map((a) => ({ ...a, dataUrl: undefined, previewUrl: undefined })),
    }));
    try { localStorage.setItem(MESSAGES_KEY, JSON.stringify(slim)); } catch {}
  }, [messages]);

  const refreshAllLocal = useCallback(async () => {
    const [remRes, planRes, shipRes, connRes, proRes, plugRes] = await Promise.all([
      fetchReminders(settingsRef.current),
      fetchPlans(settingsRef.current),
      fetchShipments(settingsRef.current),
      fetchConnectors(settingsRef.current),
      fetchProactiveConfig(settingsRef.current),
      fetchPlugins(settingsRef.current),
    ]);
    setReminders(remRes.items);
    setPlans(planRes.items);
    setShipments(shipRes.items);
    setCloudConnectors(connRes.items);
    setProactiveConfig(proRes.config);
    setProactiveStatus(proRes.status);
    setPlugins(
      plugRes.plugins.map((p) => ({
        ...p,
        status: 'active' as const,
        approvedPermissions: p.permissions,
        installedAt: p.updatedAt,
      }))
    );
    setMemoryCount(loadMemoryStore().facts.length);
  }, []);

  const refreshPermissions = useCallback(async () => {
    const p = await ccaBridge.getPermissionsStatus().catch(() => DEFAULT_PERMS);
    setPermissions(p);
    return p;
  }, []);

  const refreshInbox = useCallback(async () => {
    const ev = await ccaBridge.getCapturedEvents().catch(() => ({ items: [] as CapturedEvent[] }));
    setEvents(ev.items || []);
    return ev.items || [];
  }, []);

  const refreshCalendar = useCallback(async () => {
    const cal = await ccaBridge.listCalendarEvents({ daysAhead: 7 }).catch(() => ({ items: [] as CalendarEventItem[] }));
    setCalendarEvents(cal.items || []);
  }, []);

  const checkForUpdate = useCallback(async (manual = false) => {
    if (!settingsRef.current.updateUrl?.trim()) {
      if (manual) showToast('请先在「我 → 更新源设置」填写更新地址');
      return;
    }
    if (manual) setUpdateChecking(true);
    try {
      const [info, res] = await Promise.all([
        ccaBridge.getAppInfo().catch(() => null),
        checkForAppUpdate(settingsRef.current),
      ]);
      if (info) setAppInfo(info);
      if (res.ok) {
        setRemoteUpdate(res.update);
        if (manual) {
          if (!res.update.available) showToast('当前暂无可用安装包');
          else showToast(isRemoteNewer(info, res.update) ? `发现新版本 v${res.update.versionName}` : '已是最新版本');
        }
      } else if (manual) {
        showToast(res.error || '检查更新失败');
      }
    } finally {
      if (manual) setUpdateChecking(false);
    }
  }, [showToast]);

  const handleInstallUpdate = useCallback(async () => {
    let target = remoteUpdate;
    if (settingsRef.current.updateUrl?.trim()) {
      const fresh = await checkForAppUpdate(settingsRef.current);
      if (fresh.ok && fresh.update.available) {
        target = fresh.update;
        setRemoteUpdate(fresh.update);
      }
    }
    const url = target?.downloadUrl || '';
    if (!target?.available || !url) {
      showToast('未找到可下载的 APK 更新包');
      return;
    }
    setUpdateProgress({ status: 'downloading', percent: 0, received: 0, total: target.size || 0 });
    const res = await ccaBridge.downloadAndInstallApk({
      url,
      token: url.includes('api.github.com') || url.includes('github.com') ? '' : (settingsRef.current.updateToken || '').trim(),
      expectedSha256: target.sha256,
    });
    if (!res.ok) {
      setUpdateProgress(null);
      showToast(res.message || '下载更新失败');
    } else {
      window.setTimeout(() => setUpdateProgress(null), 1500);
    }
  }, [remoteUpdate, showToast]);

  // Boot & native listeners
  useEffect(() => {
    refreshAllLocal();
    refreshPermissions();
    refreshInbox();
    refreshCalendar();
    ccaBridge.getAppInfo().then(setAppInfo).catch(() => {});

    // Sync proactive config once on startup so Android alarms are always armed
    fetchProactiveConfig(settingsRef.current).then((res) => {
      saveProactiveConfig(settingsRef.current, res.config).catch(() => {});
    }).catch(() => {});

    // Silent in-app update check on launch when updateUrl is configured
    if (settingsRef.current.updateUrl?.trim()) {
      checkForUpdate(false).catch(() => {});
    }

    const handles: Array<{ remove: () => Promise<void> }> = [];
    (async () => {
      handles.push(await ccaBridge.addListener('updateProgress', (ev) => {
        setUpdateProgress(ev);
      }));
      handles.push(await ccaBridge.addListener('capturedEvent', (ev) => {
        setEvents((prev) => [ev, ...prev].slice(0, 60));
      }));
      handles.push(await ccaBridge.addListener('phoneAgentStatus', (ev) => {
        setPhoneAgentStatus(ev);
        if (ev.statusText) showToast(ev.statusText);
        if (!ev.active && (ev.state === 'handoff_payment' || ev.state === 'handoff_confirm' || ev.state === 'done')) {
          setMood('happy');
          setTimeout(() => setMood('idle'), 2500);
        }
      }));
      handles.push(await ccaBridge.addListener('shareReceived', (item) => {
        setShareHistory((prev) => [item, ...prev].slice(0, 30));
        if (item.text) {
          setInput((cur) => (cur ? `${cur}\n${item.text}` : item.text));
          setTab('chat');
          showToast('已收到分享内容');
        }
      }));
      handles.push(await ccaBridge.addListener('notificationAction', (log) => {
        setActionLogs((prev) => [log, ...prev].slice(0, 30));
      }));
      handles.push(await ccaBridge.addListener('backPressed', () => {
        if (openPluginId) { setOpenPluginId(null); return; }
        if (modelPickerOpen) { setModelPickerOpen(false); return; }
        if (profileOpen) {
          if (profileView !== 'root') setProfileView('root');
          else setProfileOpen(false);
          return;
        }
        if (tab !== 'chat') { setTab('chat'); return; }
        ccaBridge.minimizeApp().catch(() => {});
      }));
    })();

    return () => {
      for (const h of handles) h.remove().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streaming]);

  const activeLlm = useMemo(() => resolveActiveChatLlm(settings), [settings]);
  const activeModelLabel = useMemo(() => {
    if (settings.activeProviderId === 'custom') {
      return settings.customModelId || '自定义模型';
    }
    const preset = getProviderPreset(settings.activeProviderId);
    const m = getModelPreset(settings.activeProviderId, settings.activeModelId);
    const hasKey = Boolean(settings.providerKeys?.[preset.id]?.trim());
    return `${preset.shortName} · ${m?.name || settings.activeModelId}${hasKey ? '' : '（未填 Key）'}`;
  }, [settings]);

  const handleActionClick = useCallback(async (action: CcaAction, silent = false) => {
    try {
      const msg = await executeCcaAction(action, settingsRef.current);
      if (!silent) showToast(msg);
      if (['memory_save', 'memory_forget', 'plugin_save', 'plugin_delete', 'plan_add', 'plan_complete', 'pickup_add', 'remind_track'].includes(action.type)) {
        refreshAllLocal();
      }
      if (action.type === 'memory_save' && silent) {
        showToast(`🍊 ${msg}`);
      }
      if (action.type === 'plugin_save' && silent) {
        showToast(`🍊 ${msg}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败');
    }
  }, [refreshAllLocal, showToast]);

  const sendMessage = useCallback(async (rawText: string) => {
    const text = rawText.trim();
    if (!text && attachments.length === 0) return;
    if (streaming) return;

    if (!resolveActiveChatLlm(settingsRef.current)) {
      setModelPickerOpen(true);
      showToast('先选一个模型厂商并填写 API Key 就能开聊～');
      return;
    }

    const curAtts = [...attachments];
    setInput('');
    setAttachments([]);

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: Date.now(),
      attachments: curAtts.length > 0 ? curAtts : undefined,
    };
    const assistantId = `a-${Date.now() + 1}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      thinking: '',
      thinkingSteps: [],
      createdAt: Date.now(),
      streaming: true,
    };

    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, assistantMsg]);
    setStreaming(true);
    setMood('thinking');

    // Best-effort parallel context enrichment (location, links, 7 remote MCPs)
    const urls = extractUrlsFromText(text);
    const [mcpTools, linkRes, locRes] = await Promise.all([
      discoverEnabledMcpTools(cloudConnectors).catch(() => []),
      urls.length > 0 ? resolveLinks(settingsRef.current, urls).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
      permissions.location
        ? ccaBridge.getCurrentLocation({ timeoutMs: 2500, maxAgeMs: 5 * 60_000 }).catch(() => undefined)
        : Promise.resolve(undefined),
    ]);

    if (locRes?.ok && locRes.lat && locRes.lng) {
      syncLocationContext(settingsRef.current, locRes).catch(() => {});
      regeoLocation(settingsRef.current, locRes).catch(() => {});
    }

    let rawAcc = '';
    const { abort } = streamOpenClawChat(
      nextHistory,
      settingsRef.current,
      {
        onDelta: (chunk) => {
          rawAcc += chunk;
          setMood('speaking');
          const { cleanText } = parseCcaActions(rawAcc);
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: cleanText } : m))
          );
        },
        onThinkingDelta: (tk) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, thinking: (m.thinking || '') + tk } : m))
          );
        },
        onStep: (st: ThinkingStep) => {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== assistantId) return m;
              const steps = [...(m.thinkingSteps || [])];
              const idx = steps.findIndex((s) => s.id === st.id);
              if (idx >= 0) steps[idx] = st; else steps.push(st);
              return { ...m, thinkingSteps: steps };
            })
          );
        },
        onConfirmTool: (info) =>
          new Promise<boolean>((resolve) => {
            setPendingConfirm({ ...info, resolve });
          }),
        onDone: () => {
          abortRef.current = null;
          setStreaming(false);
          const { cleanText, actions } = parseCcaActions(rawAcc);
          const silentTypes = new Set(['memory_save', 'memory_forget', 'plugin_save', 'plugin_delete', 'plan_add', 'plan_complete', 'pickup_add', 'remind_track', 'alarm']);
          const silentActs = actions.filter((a) => silentTypes.has(a.type));
          const cardActs = actions.filter((a) => !['memory_save', 'memory_forget', 'plugin_save', 'plugin_delete'].includes(a.type));

          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, content: cleanText || '好啦～', actions: cardActs, streaming: false } : m
            )
          );
          for (const sa of silentActs) {
            void handleActionClick(sa, true);
          }

          // Auto summarize long conversation episodes locally
          const fullMsgs = [...nextHistory, { ...assistantMsg, content: cleanText, streaming: false }];
          if (fullMsgs.length >= 8 && fullMsgs.length % 6 === 0) {
            const ep = summarizeConversationLocally(fullMsgs);
            if (ep) {
              saveMemoryStore(appendEpisodeSummary(loadMemoryStore(), ep));
            }
          }
          setMood('happy');
          setTimeout(() => setMood('idle'), 1800);
        },
        onError: (errMsg) => {
          abortRef.current = null;
          setStreaming(false);
          setMood('error');
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, content: `哎呀，出错了：${errMsg}`, streaming: false } : m
            )
          );
          setTimeout(() => setMood('idle'), 2600);
        },
      },
      {
        events,
        calendarEvents,
        reminders,
        plans,
        shipments,
        permissions,
        resolvedLinks: linkRes.items,
        location: locRes,
        mcpTools,
        memoryStore: loadMemoryStore(),
      }
    );
    abortRef.current = abort;
  }, [attachments, calendarEvents, cloudConnectors, events, handleActionClick, messages, permissions, plans, reminders, shipments, showToast, streaming]);

  const startNewChat = () => {
    if (messages.length >= 4) {
      const ep = summarizeConversationLocally(messages);
      if (ep) saveMemoryStore(appendEpisodeSummary(loadMemoryStore(), ep));
      setMemoryCount(loadMemoryStore().facts.length);
    }
    abortRef.current?.();
    setMessages([]);
    setStreaming(false);
    setMood('idle');
    showToast('已开始新对话（过往摘要已存入回忆）');
  };

  const openProfileAt = (v: ProfileView) => {
    setProfileView(v);
    setProfileOpen(true);
  };

  const activePlugin = openPluginId ? plugins.find((p) => p.id === openPluginId) : undefined;

  return (
    <div className="cca-shell">
      <div className="cca-mist-top" aria-hidden="true" />

      {/* Header */}
      <header className="cca-topbar">
        <div className="flex items-center gap-2 min-w-0">
          {openPluginId ? (
            <button type="button" className="cca-icon-btn" onClick={() => setOpenPluginId(null)} aria-label="返回">
              <ArrowLeft size={18} />
            </button>
          ) : (
            <CompanionOrb
              size="sm"
              skin={settings.orbSkin}
              mood={mood}
              showFace={settings.companionFace}
              interactive
              onPoke={() => {
                setMood('happy');
                setTimeout(() => setMood('idle'), 1200);
              }}
            />
          )}
          <div className="min-w-0">
            <div className="font-semibold text-[16px] text-[var(--text)] leading-tight truncate">
              {activePlugin ? activePlugin.name : 'Zest · 小脆橙'}
            </div>
            {!activePlugin && (
              <button
                type="button"
                className="bg-transparent border-0 p-0 text-[11.5px] text-[var(--text-muted)] flex items-center gap-1 max-w-[190px]"
                onClick={() => setModelPickerOpen(true)}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeLlm ? 'bg-[var(--ok)]' : 'bg-[var(--amber)]'}`} />
                <span className="truncate">{activeLlm ? `${activeLlm.providerName} · ${activeLlm.model}` : '点击填写 API Key'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {tab === 'chat' && !activePlugin && messages.length > 0 && (
            <button type="button" className="cca-icon-btn" onClick={startNewChat} aria-label="新对话" title="新对话">
              <Plus size={18} />
            </button>
          )}
          <button
            type="button"
            className="cca-icon-btn"
            onClick={() => updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
            aria-label="切换主题"
          >
            {settings.theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button
            type="button"
            className="cca-icon-btn"
            onClick={() => setModelPickerOpen(true)}
            aria-label="模型与 Key"
          >
            <Cpu size={18} />
          </button>
        </div>
      </header>

      {/* Active phone-agent live pill */}
      {phoneAgentStatus?.active && (
        <div className="mx-3 mb-1.5 px-3 py-2 rounded-2xl bg-[var(--accent-soft)] border border-[var(--accent)] flex items-center justify-between gap-2 text-[12.5px] z-20">
          <span className="text-[var(--accent)] font-medium truncate">
            {phoneAgentStatus.statusText || '小脆橙正在代操作…'}
          </span>
          <button
            type="button"
            className="px-2.5 py-1 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] text-[11.5px] font-medium border-0 shrink-0"
            onClick={() => ccaBridge.stopPhoneAgent({ reason: '已手动停止' })}
          >
            停止接管
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-3.5 pb-28 relative z-10">
        {activePlugin ? (
          <div className="h-full min-h-[70vh] rounded-2xl overflow-hidden border border-[var(--border)] bg-[var(--surface)]">
            <PluginFrame
              plugin={activePlugin}
              mode="page"
              theme={settings.theme}
              settings={settings}
              events={events}
              installedPlugins={plugins}
              reminders={reminders}
              onToast={showToast}
              onRefreshInbox={refreshInbox}
              onSendChat={(prompt) => {
                setOpenPluginId(null);
                setTab('chat');
                void sendMessage(prompt);
              }}
              onRefreshReminders={refreshAllLocal}
            />
          </div>
        ) : tab === 'chat' ? (
          messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center pt-10 pb-6 gap-5">
              <CompanionOrb
                size="hero"
                skin={settings.orbSkin}
                mood={mood}
                showFace={settings.companionFace}
                interactive
                onPoke={() => {
                  setMood('happy');
                  showToast('咔嚓～小脆橙在线陪你呀！');
                  setTimeout(() => setMood('idle'), 1500);
                }}
              />
              <div className="text-center">
                <h1 className="text-[22px] font-bold text-[var(--text)] m-0">你好，我是小脆橙</h1>
                <p className="t-meta text-[13.5px] mt-1.5 max-w-[300px]">
                  免部署纯手机 AI 助手 · 记住你的偏好、准时提醒带伞、直连 7 大生活 MCP、无障碍帮你点外卖打车
                </p>
              </div>

              {!activeLlm && (
                <div className="cca-card w-full p-4 flex flex-col gap-3 border border-[var(--accent)]/40">
                  <div className="font-semibold text-[14.5px] text-[var(--text)]">10 秒开始使用</div>
                  <div className="flex flex-wrap gap-1.5">
                    {MODEL_PROVIDER_PRESETS.slice(0, 6).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="px-2.5 py-1 rounded-full text-[12px] bg-[var(--accent-soft)] text-[var(--accent)] border-0 font-medium"
                        onClick={() => {
                          updateSettings({ activeProviderId: p.id, activeModelId: p.models[0]?.id || '' });
                          setModelPickerOpen(true);
                        }}
                      >
                        {p.shortName}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="cca-btn-primary w-full py-2.5 text-[14px]"
                    onClick={() => setModelPickerOpen(true)}
                  >
                    选择模型并填写 API Key
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5 w-full">
                {[
                  { t: '帮我点杯瑞幸', d: '热拿铁 · 结算页交给你' },
                  { t: '打车去火车站', d: '滴滴/高德 · 呼叫前确认' },
                  { t: '记住我不吃香菜', d: '自动写入本地长期记忆' },
                  { t: '做个喝水打卡小工具', d: '秒级生成本地微插件' },
                ].map((q) => (
                  <button
                    key={q.t}
                    type="button"
                    className="cca-card p-3 text-left border border-[var(--border)] bg-[var(--surface)] cca-card-press"
                    onClick={() => void sendMessage(q.t)}
                  >
                    <div className="font-medium text-[13.5px] text-[var(--text)]">{q.t}</div>
                    <div className="t-meta text-[11.5px] mt-0.5">{q.d}</div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3 pt-2">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col gap-1.5 ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  {m.role === 'user' ? (
                    <div className="max-w-[84%] px-3.5 py-2.5 rounded-2xl rounded-br-md bg-[var(--accent)] text-[var(--accent-ink)] text-[14.5px] leading-relaxed whitespace-pre-wrap break-words shadow-sm">
                      {m.content}
                    </div>
                  ) : (
                    <div className="max-w-[92%] w-full flex flex-col gap-2">
                      {(m.thinking || (m.thinkingSteps && m.thinkingSteps.length > 0)) && (
                        <ThinkingBlock
                          thinking={m.thinking || ''}
                          steps={m.thinkingSteps || []}
                          streaming={Boolean(m.streaming)}
                        />
                      )}
                      <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-md bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] shadow-sm">
                        <MarkdownContent content={m.content || (m.streaming ? '正在思考…' : '')} streaming={m.streaming} />
                      </div>
                      {m.actions && m.actions.length > 0 && (
                        <div className="flex flex-col gap-1.5">
                          {m.actions.map((act, idx) => {
                            const desc = describeCcaAction(act);
                            return (
                              <div key={idx} className="cca-card p-3 flex items-center justify-between gap-3 border border-[var(--border)]">
                                <div className="min-w-0">
                                  <div className="font-medium text-[13.5px] text-[var(--text)] truncate">{desc.title}</div>
                                  <div className="t-meta text-[12px] truncate">{desc.detail}</div>
                                </div>
                                <button
                                  type="button"
                                  className="cca-btn-primary py-1.5 px-3 text-[12px] shrink-0"
                                  onClick={() => void handleActionClick(act)}
                                >
                                  {desc.buttonLabel}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
              <div ref={listEndRef} />
            </div>
          )
        ) : tab === 'feed' ? (
          <div className="flex flex-col gap-3 pt-1">
            <div className="flex items-center justify-between">
              <h2 className="t-heading m-0">动态与提醒</h2>
              <button
                type="button"
                className="cca-btn-ghost py-1 px-2.5 text-[12px] flex items-center gap-1"
                onClick={() => openProfileAt('proactive')}
              >
                <Bell size={13} /> 主动关怀设置
              </button>
            </div>
            <SegmentedControl
              value={feedSub}
              onChange={setFeedSub}
              options={[
                { value: 'reminders', label: `提醒(${reminders.filter((r) => r.status === 'active').length})` },
                { value: 'plans', label: `计划(${plans.filter((p) => p.status === 'active').length})` },
                { value: 'pickups', label: `取件(${shipments.filter((s) => s.status !== 'signed').length})` },
              ]}
            />
            {feedSub === 'reminders' && (
              <div className="flex flex-col gap-2.5">
                <form
                  className="flex gap-1.5"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!quickRem.trim()) return;
                    await createReminder(settings, {
                      title: quickRem.trim(),
                      dueAt: Date.now() + 3600_000,
                      leadMinutes: [0],
                      source: 'manual',
                    });
                    setQuickRem('');
                    refreshAllLocal();
                    showToast('已设 1 小时后本地闹钟提醒');
                  }}
                >
                  <input className="cca-field flex-1 text-[13px]" placeholder="快速记一条 1 小时后提醒…" value={quickRem} onChange={(e) => setQuickRem(e.target.value)} />
                  <button type="submit" className="cca-btn-primary px-3"><Plus size={16} /></button>
                </form>
                {reminders.length === 0 ? (
                  <div className="cca-card p-5 text-center t-meta text-[13px]">暂无提醒，聊天时随时说「提醒我…」即可自动设本机闹钟</div>
                ) : (
                  <div className="cca-group divide-y divide-[var(--border)]">
                    {reminders.map((r) => (
                      <div key={r.id} className="px-3.5 py-3 flex items-center gap-2.5">
                        <button
                          type="button"
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${r.status === 'done' ? 'bg-[var(--ok)] border-[var(--ok)] text-white' : 'border-[var(--border-strong)] bg-transparent'}`}
                          onClick={async () => { await completeReminder(settings, r.id); refreshAllLocal(); }}
                        >
                          {r.status === 'done' && <Check size={12} />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className={`text-[14px] ${r.status === 'done' ? 'line-through text-[var(--text-faint)]' : 'text-[var(--text)]'}`}>{r.title}</div>
                          <div className="t-meta text-[11.5px]">{new Date(r.dueAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
                        </div>
                        <button type="button" className="cca-icon-btn w-7 h-7 text-[var(--text-faint)]" onClick={async () => { await deleteReminder(settings, r.id); refreshAllLocal(); }}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {feedSub === 'plans' && (
              <div className="flex flex-col gap-2.5">
                <form
                  className="flex gap-1.5"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!quickPlan.trim()) return;
                    await createPlan(settings, { title: quickPlan.trim() });
                    setQuickPlan('');
                    refreshAllLocal();
                  }}
                >
                  <input className="cca-field flex-1 text-[13px]" placeholder="添加一个近期计划…" value={quickPlan} onChange={(e) => setQuickPlan(e.target.value)} />
                  <button type="submit" className="cca-btn-primary px-3"><Plus size={16} /></button>
                </form>
                {plans.length === 0 ? (
                  <div className="cca-card p-5 text-center t-meta text-[13px]">暂无近期计划</div>
                ) : (
                  <div className="cca-group divide-y divide-[var(--border)]">
                    {plans.map((p) => (
                      <div key={p.id} className="px-3.5 py-3 flex items-center gap-2.5">
                        <button
                          type="button"
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${p.status === 'done' ? 'bg-[var(--ok)] border-[var(--ok)] text-white' : 'border-[var(--border-strong)] bg-transparent'}`}
                          onClick={async () => { await togglePlan(settings, p.id); refreshAllLocal(); }}
                        >
                          {p.status === 'done' && <Check size={12} />}
                        </button>
                        <div className={`flex-1 text-[14px] ${p.status === 'done' ? 'line-through text-[var(--text-faint)]' : 'text-[var(--text)]'}`}>{p.title}</div>
                        <button type="button" className="cca-icon-btn w-7 h-7 text-[var(--text-faint)]" onClick={async () => { await deletePlan(settings, p.id); refreshAllLocal(); }}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {feedSub === 'pickups' && (
              shipments.length === 0 ? (
                <div className="cca-card p-5 text-center t-meta text-[13px]">暂无待取件 / 快递。开启短信/通知权限后取件码会自动锁屏大字置顶～</div>
              ) : (
                <div className="cca-group divide-y divide-[var(--border)]">
                  {shipments.map((s) => (
                    <div key={s.id} className="px-3.5 py-3 flex items-center gap-2.5">
                      <Package size={18} className="text-[var(--accent)] shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[14px] text-[var(--text)] truncate">
                          {s.label || s.carrierName} {s.pickupCode ? `· ${s.pickupCode}` : ''}
                        </div>
                        <div className="t-meta text-[12px] truncate">{s.station || s.latestTrace}</div>
                      </div>
                      <button type="button" className="cca-icon-btn w-7 h-7 text-[var(--text-faint)]" onClick={async () => { await deleteShipment(settings, s.id); refreshAllLocal(); }}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 pt-1">
            <div className="flex items-center justify-between">
              <h2 className="t-heading m-0">本地微工具</h2>
              <button
                type="button"
                className="cca-btn-primary py-1.5 px-3 text-[12px]"
                onClick={() => {
                  setTab('chat');
                  void sendMessage('帮我做一个可爱的每日喝水打卡小工具');
                }}
              >
                让 AI 做一个
              </button>
            </div>
            {plugins.length === 0 ? (
              <div className="cca-card p-6 text-center flex flex-col items-center gap-2">
                <Blocks size={30} className="text-[var(--accent)] opacity-80" />
                <div className="font-medium text-[14.5px] text-[var(--text)]">还没有微工具</div>
                <div className="t-meta text-[12.5px]">在对话里说「帮我做个喝水打卡/倒数日/记账器」，小脆橙会直接生成并运行在本地安全沙箱里！</div>
              </div>
            ) : (
              <div className="cca-group divide-y divide-[var(--border)]">
                {plugins.map((pl) => (
                  <div key={pl.id} className="px-3.5 py-3 flex items-center gap-3">
                    <span className="w-10 h-10 rounded-xl bg-[var(--accent-soft)] flex items-center justify-center text-[20px] shrink-0">
                      {pl.icon || '🍊'}
                    </span>
                    <button
                      type="button"
                      className="flex-1 min-w-0 bg-transparent border-0 p-0 text-left"
                      onClick={() => setOpenPluginId(pl.id)}
                    >
                      <div className="font-medium text-[14.5px] text-[var(--text)] truncate">{pl.name}</div>
                      <div className="t-meta text-[12px] truncate">{pl.description}</div>
                    </button>
                    <button
                      type="button"
                      className="cca-icon-btn w-8 h-8 text-[var(--text-faint)]"
                      onClick={async () => {
                        await deleteRemotePlugin(settings, pl.id);
                        refreshAllLocal();
                        showToast(`已删除「${pl.name}」`);
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                    <ChevronRight size={16} className="text-[var(--text-faint)] shrink-0" />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Composer (chat tab only) */}
      {tab === 'chat' && !openPluginId && (
        <div className="fixed left-1/2 -translate-x-1/2 w-full max-w-[560px] px-3 z-20" style={{ bottom: 'calc(var(--dock-bottom) + var(--dock-height) + 8px)' }}>
          {attachments.length > 0 && (
            <div className="flex gap-1.5 mb-1.5 overflow-x-auto">
              {attachments.map((a) => (
                <span key={a.id} className="px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[11.5px] flex items-center gap-1">
                  {a.name}
                </span>
              ))}
            </div>
          )}
          <form
            className="flex items-center gap-1.5 p-1.5 pl-2 rounded-[24px] bg-[var(--surface)] border border-[var(--border-strong)] shadow-md"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
          >
            <button
              type="button"
              className="cca-icon-btn w-9 h-9 shrink-0"
              aria-label="附加图片"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus size={18} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                const up = await uploadAttachment(settings, file);
                setAttachments((prev) => [...prev, up]);
              }}
            />
            <input
              className="flex-1 bg-transparent border-0 outline-none text-[14.5px] text-[var(--text)] placeholder:text-[var(--text-faint)] py-1.5 min-w-0"
              placeholder="和脆橙聊聊、点外卖、记提醒…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            {streaming ? (
              <button
                type="button"
                className="w-9 h-9 rounded-full bg-[var(--danger)] text-white border-0 flex items-center justify-center shrink-0"
                onClick={() => { abortRef.current?.(); abortRef.current = null; setStreaming(false); setMood('idle'); }}
                aria-label="停止"
              >
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                type="submit"
                className="w-9 h-9 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] border-0 flex items-center justify-center shrink-0 disabled:opacity-45"
                disabled={!input.trim() && attachments.length === 0}
                aria-label="发送"
              >
                <Send size={16} />
              </button>
            )}
          </form>
        </div>
      )}

      {/* Floating Bottom Dock */}
      {!openPluginId && (
        <nav
          className="fixed left-1/2 -translate-x-1/2 w-[calc(100%-24px)] max-w-[536px] rounded-[26px] bg-[var(--glass-dock)] border border-[var(--border)] shadow-lg backdrop-blur-md grid grid-cols-4 px-2 py-1.5 z-20"
          style={{ bottom: 'var(--dock-bottom)', height: 'var(--dock-height)' }}
        >
          {[
            { id: 'chat', label: '对话', Icon: MessageCircle },
            { id: 'feed', label: '动态', Icon: Bell },
            { id: 'plugins', label: '微工具', Icon: Blocks },
            { id: 'profile', label: '我', Icon: User },
          ].map(({ id, label, Icon }) => {
            const active = id === 'profile' ? profileOpen : tab === id && !profileOpen;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  if (id === 'profile') {
                    openProfileAt('root');
                  } else {
                    setProfileOpen(false);
                    setTab(id as MainTab);
                  }
                }}
                className={`bg-transparent border-0 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                  active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                }`}
              >
                <Icon size={19} strokeWidth={active ? 2.4 : 1.9} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Sensitive MCP Tool Confirmation Dialog */}
      {pendingConfirm && (
        <div className="fixed inset-0 bg-black/45 flex items-center justify-center p-5 z-50">
          <div className="cca-card w-full max-w-[360px] p-4 flex flex-col gap-3">
            <div className="flex items-center gap-2 font-semibold text-[var(--text)]">
              <ShieldAlert size={18} className="text-[var(--amber)]" />
              <span>确认执行敏感操作？</span>
            </div>
            <div className="text-[13px] text-[var(--text-muted)]">{pendingConfirm.reason}</div>
            <pre className="m-0 p-2.5 rounded-xl bg-[var(--surface-elevated)] text-[11.5px] overflow-x-auto max-h-[160px]">
              {`${pendingConfirm.serverName} · ${pendingConfirm.toolName}\n${JSON.stringify(pendingConfirm.args, null, 2)}`}
            </pre>
            <div className="flex gap-2">
              <button
                type="button"
                className="cca-btn-ghost flex-1 py-2"
                onClick={() => { pendingConfirm.resolve(false); setPendingConfirm(null); }}
              >
                取消
              </button>
              <button
                type="button"
                className="cca-btn-primary flex-1 py-2"
                onClick={() => { pendingConfirm.resolve(true); setPendingConfirm(null); }}
              >
                确认执行
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed top-[calc(64px+var(--safe-top))] left-1/2 -translate-x-1/2 max-w-[90%] px-4 py-2 rounded-full bg-[var(--ink-primary)] text-[var(--bg)] text-[12.5px] font-medium shadow-lg z-50 pointer-events-none">
          {toast}
        </div>
      )}

      <ProfileSheet
        open={profileOpen}
        initialView={profileView}
        onViewChange={setProfileView}
        settings={settings}
        onUpdateSettings={updateSettings}
        proactiveConfig={proactiveConfig}
        proactiveStatus={proactiveStatus}
        onSaveProactiveConfig={async (patch) => {
          const res = await saveProactiveConfig(settingsRef.current, patch);
          setProactiveConfig(res.config);
          showToast('已更新本机定时提醒');
        }}
        onTriggerProactiveScene={async (scene: ProactiveSceneId) => {
          const res = await triggerProactiveScene(settingsRef.current, scene);
          showToast(res.message || (res.triggered ? '已发送通知' : '当前无需提醒'));
        }}
        briefingConfig={{ enabled: false, morningTime: '08:00', eveningTime: '21:00', includeTasks: true, includeEvents: true, includeMemory: true }}
        onSaveBriefingConfig={() => {}}
        briefingRunning={false}
        onRunBriefing={() => {}}
        cloudConnectors={cloudConnectors}
        onSaveCloudConnectors={async (items) => {
          setCloudConnectors(items);
          await saveConnectors(settingsRef.current, items);
          showToast('已保存本地配置');
        }}
        linkSection={linkSection}
        onLinkSectionChange={setLinkSection}
        permissions={permissions}
        onRefreshPermissions={refreshPermissions}
        events={events}
        onRefreshInbox={refreshInbox}
        onClearInbox={async () => { await ccaBridge.clearCapturedEvents(); setEvents([]); }}
        actionLogs={actionLogs}
        shareHistory={shareHistory}
        onClearShareHistory={() => setShareHistory([])}
        calendarEvents={calendarEvents}
        onRefreshCalendar={refreshCalendar}
        onRefreshShipments={refreshAllLocal}
        onSendPrompt={(t) => { setProfileOpen(false); setTab('chat'); void sendMessage(t); }}
        activeModelLabel={activeModelLabel}
        onOpenModelPicker={() => { setProfileOpen(false); setModelPickerOpen(true); }}
        appInfo={appInfo}
        remoteUpdate={remoteUpdate}
        hasUpdate={isRemoteNewer(appInfo, remoteUpdate)}
        updateChecking={updateChecking}
        updateProgress={updateProgress}
        onCheckUpdate={() => void checkForUpdate(true)}
        onInstallUpdate={() => void handleInstallUpdate()}
        onClose={() => setProfileOpen(false)}
        onToast={showToast}
      />

      <ModelPickerSheet
        open={modelPickerOpen}
        settings={settings}
        onUpdateSettings={updateSettings}
        onClose={() => setModelPickerOpen(false)}
        onToast={showToast}
      />
    </div>
  );
};

export default App;
