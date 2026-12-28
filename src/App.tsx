import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  ArrowLeft,
  History,
  LayoutGrid,
  MessageCircle,
  MoreHorizontal,
  Newspaper,
  RefreshCw,
  SquareCheck,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import { isNativeAndroid, ccaBridge } from './bridge/ccaBridge';
import { prefersReducedMotion, useAnimatedPresence } from './hooks/useAnimatedPresence';
import {
  DEFAULT_BUILTIN_PLUGINS,
  DEFAULT_CLOUD_CONNECTORS,
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
  mergeCloudConnectors,
} from './data/defaults';
import { parseCcaActions, streamOpenClawChat, stripIncompleteActionFence } from './services/openclaw';
import {
  computeEditResendSlice,
  computeRecalledMessages,
  computeRegenerateSlice,
} from './services/messageActions';
import { getEnabledBuiltinTools } from './services/builtinTools';
import { formatLedgerQueryForLlm } from './services/ledger';
import { discoverEnabledMcpTools } from './services/mcpClient';
import {
  appendEpisodeSummary,
  hydrateMemoryFromNative,
  loadMemoryStore,
  saveMemoryStore,
  summarizeConversationLocally,
  syncEpisodeToNative,
} from './services/memoryEngine';
import {
  checkForAppUpdate,
  isRemoteNewer,
  type ParsedAppUpdate,
} from './services/updater';
import { getModelPreset, getProviderPreset, resolveActiveChatLlm } from './data/providers';
import {
  ackInbox,
  addShipment,
  autoResolveAmap,
  batchPostPhoneEvents,
  buildUploadPreviewUrl,
  clearSessionApprovals,
  completeReminder,
  connectHubStream,
  createPlan,
  createTask,
  deletePlan,
  deleteReminder,
  extractChatReminders,
  fetchApprovals,
  fetchBriefings,
  fetchConnectorContext,
  createApproval,
  fetchConnectors,
  fetchInbox,
  fetchLatestApp,
  fetchModels,
  fetchPlans,
  fetchProactiveConfig,
  fetchReminders,
  fetchShipments,
  fetchTasks,
  hubBase,
  isSessionApproved,
  listPluginSnapshotsSync,
  markPickupCollectedHub,
  postPhoneEvent,
  refreshShipments,
  resolveApproval,
  resolveLinks,
  rollbackLocalPluginSync,
  runBriefingNow,
  saveBriefingConfig,
  saveConnectors,
  saveLatestBriefingLocal,
  saveProactiveConfig,
  setDefaultModel,
  syncCalendarContext,
  syncLocationContext,
  syncProactiveToNative,
  togglePlan,
  triggerProactiveScene,
  updateLocalTask,
  uploadAttachment,
} from './services/hub';
import { analyzePhoneEventFast } from './services/smsAnalyzer';
import { AGENDA_CHANGED_EVENT } from './services/agenda';
import { applyPhaseShift, normalizeTopic, recordBehaviorEvent } from './services/behaviorLog';
import { confirmHabitRule, markHabitsAskedChat, rejectHabitRule, repeatLabelZh, runHabitMiningIfDue } from './services/habitMiner';
import { loadAutoRemindConfig, saveAutoRemindConfig } from './services/proactivePlanner';
import { buildProactiveChatMessage, collectDueWebReminders } from './services/proactiveDelivery';
import { runProactivePlanner } from './services/proactiveRunner';
import { runWeeklyReportIfDue } from './services/weeklyReport';
import { executeCcaAction, extractUrlsFromText, isWeChatEvent, matchesKeywords } from './services/actions';
import {
  actionToToolLikeArgs,
  applyEditedArgsToAction,
  isCreationApprovalAction,
  toolCallToCcaAction,
} from './services/approvalCards';
import { useClawPlugins } from './plugins/useClawPlugins';
import { subscribeBusEvent } from './plugins/runtime/capabilityBus';
import { PluginFrame, type HostPushEvent } from './plugins/runtime/PluginFrame';
import {
  syncLocalPluginStoreFromRemote,
  type PluginChatOptions,
} from './plugins/runtime/host';
import type {
  AmapAutoResult,
  BriefingConfig,
  BriefingItem,
  BuiltinPluginMeta,
  CalendarEventItem,
  CapturedEvent,
  ChatAttachment,
  ChatMessage,
  ChatReplyQuote,
  CloudConnectorItem,
  CompanionMood,
  ConnectorContextSection,
  HubFeedItem,
  InstalledPlugin,
  LinkSectionId,
  CcaAction,
  CcaAppInfo,
  CCAModelOption,
  CcaSettings,
  CcaTask,
  NotificationActionLog,
  NowPlayingInfo,
  PendingMcpConfirm,
  PermissionsStatus,
  PhoneLocation,
  PlanItem,
  ProactiveConfig,
  ProactiveReminder,
  ProactiveResolvedAction,
  ProactiveSceneId,
  ProactiveStatus,
  ResolvedLinkPreview,
  SentinelApproval,
  SharedItem,
  ShipmentItem,
  SideChatThread,
  TabId,
  ThinkingStep,
  ToolConfirmDecision,
  UpdateProgressEvent,
} from './types/cca';
import { HomeView, type SendMessageOptions } from './components/HomeView';
import { FeedView } from './components/FeedView';
import { TasksView } from './components/TasksView';
import { LedgerView } from './components/LedgerView';
import { ApprovalsView } from './components/ApprovalsView';
import { SidebarDrawer } from './components/SidebarDrawer';
import { ProfileSheet } from './components/ProfileSheet';
import { getActiveMcpServices } from './components/ConnectorConfigPanel';
import { ModelPickerSheet } from './components/ModelPickerSheet';
import { CompanionOrb } from './components/CompanionOrb';
import { FloatingCompanion } from './components/FloatingCompanion';
import { SideChatWindow } from './components/SideChatWindow';
import { ApprovalCardModal } from './components/ApprovalCardModal';

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const DEFAULT_PROACTIVE_CONFIG: ProactiveConfig = {
  enabled: true,
  quietHoursEnabled: true,
  quietStart: '23:00',
  quietEnd: '07:30',
  morningWeatherEnabled: true,
  morningWeatherTime: '07:50',
  weatherCity: '',
  rainAlertEnabled: true,
  bedtimeEnabled: true,
  bedtimeTime: '22:45',
  parcelInstantEnabled: true,
  parcelFollowupEnabled: true,
  parcelFollowupTime: '18:15',
  hydrationEnabled: false,
  hydrationIntervalMinutes: 120,
  hydrationStart: '09:30',
  hydrationEnd: '18:30',
  scheduleEnabled: true,
  travelAndBillEnabled: true,
};

function readInitialRoute(): {
  tab: TabId;
  profileOpen: boolean;
  profileView: 'root' | 'memory' | 'proactive' | 'connectors' | 'gateway' | 'phoneAgent' | 'traces';
  modelPickerOpen: boolean;
  sidebarOpen: boolean;
  openPluginId: string | null;
} {
  const hash = (window.location.hash || '').replace(/^#/, '');
  const lower = hash.toLowerCase();
  if (lower.startsWith('plugin/')) {
    return { tab: 'home', profileOpen: false, profileView: 'root', modelPickerOpen: false, sidebarOpen: false, openPluginId: hash.slice('plugin/'.length) };
  }
  if (lower === 'drawer') return { tab: 'home', profileOpen: false, profileView: 'root', modelPickerOpen: false, sidebarOpen: true, openPluginId: null };
  if (lower === 'feed') return { tab: 'feed', profileOpen: false, profileView: 'root', modelPickerOpen: false, sidebarOpen: false, openPluginId: null };
  if (lower === 'tasks') return { tab: 'tasks', profileOpen: false, profileView: 'root', modelPickerOpen: false, sidebarOpen: false, openPluginId: null };
  if (lower === 'approvals') return { tab: 'approvals', profileOpen: false, profileView: 'root', modelPickerOpen: false, sidebarOpen: false, openPluginId: null };
  if (lower === 'spaces' || lower === 'plugins') return { tab: 'home', profileOpen: false, profileView: 'root', modelPickerOpen: false, sidebarOpen: true, openPluginId: null };
  if (lower === 'profile') return { tab: 'home', profileOpen: true, profileView: 'root', modelPickerOpen: false, sidebarOpen: false, openPluginId: null };
  if (lower === 'proactive') return { tab: 'home', profileOpen: true, profileView: 'proactive', modelPickerOpen: false, sidebarOpen: false, openPluginId: null };
  if (lower === 'connectors') return { tab: 'home', profileOpen: true, profileView: 'connectors', modelPickerOpen: false, sidebarOpen: false, openPluginId: null };
  if (lower === 'models') return { tab: 'home', profileOpen: false, profileView: 'root', modelPickerOpen: true, sidebarOpen: false, openPluginId: null };
  return { tab: 'home', profileOpen: false, profileView: 'root', modelPickerOpen: false, sidebarOpen: false, openPluginId: null };
}

const TAB_ORDER: TabId[] = ['home', 'feed', 'tasks', 'approvals'];

function sanitizeMessagesForStorage(msgs: ChatMessage[]): ChatMessage[] {
  return msgs.slice(-60).map((m) => {
    const cleanAtts = m.attachments?.map((a) => ({
      id: a.id,
      name: a.name,
      mimeType: a.mimeType,
      size: a.size,
      kind: a.kind,
      workspacePath: a.workspacePath,
      // Keep only compact Hub/HTTP preview URLs, never raw base64 data URLs
      previewUrl: a.previewUrl && !a.previewUrl.startsWith('data:') ? a.previewUrl : undefined,
    }));
    const { streaming: _s, ...rest } = m;
    return {
      ...rest,
      ...(m.streaming ? { thinkingDone: true } : {}),
      ...(cleanAtts && cleanAtts.length > 0 ? { attachments: cleanAtts } : {}),
    };
  });
}

function finalizeInterruptedInList(
  list: ChatMessage[],
  assistantId: string,
  removeIfEmpty: boolean
): ChatMessage[] {
  const now = Date.now();
  const out: ChatMessage[] = [];
  for (const m of list) {
    if (m.id !== assistantId) {
      out.push(m);
      continue;
    }
    const hasContent = Boolean((m.content || '').trim());
    const hasThinking = Boolean((m.thinking || '').trim());
    const hasSteps = Boolean(m.thinkingSteps && m.thinkingSteps.length > 0);
    if (removeIfEmpty && !hasContent && !hasThinking && !hasSteps) {
      continue;
    }
    const durationMs =
      m.thinkingDurationMs ??
      (m.thinkingStartedAt ? Math.max(0, now - m.thinkingStartedAt) : undefined);
    out.push({
      ...m,
      streaming: false,
      thinkingDone: true,
      interrupted: true,
      statusHint: undefined,
      ...(durationMs !== undefined ? { thinkingDurationMs: durationMs } : {}),
      ...(hasSteps
        ? {
            thinkingSteps: m.thinkingSteps!.map((s) =>
              s.status === 'running' ? { ...s, status: 'interrupted', endedAt: now } : s
            ),
          }
        : {}),
    });
  }
  return out;
}

export function App() {
  const init = readInitialRoute();

  const [settings, setSettings] = useState<CcaSettings>(() => {
    const saved = loadJson<Partial<CcaSettings>>(STORAGE_KEYS.settings, {});
    const merged: CcaSettings = {
      ...DEFAULT_SETTINGS,
      ...saved,
      providerKeys: {
        ...(DEFAULT_SETTINGS.providerKeys || {}),
        ...(saved.providerKeys || {}),
      },
    };
    if (!merged.customBaseUrl?.trim() && DEFAULT_SETTINGS.customBaseUrl) {
      merged.customBaseUrl = DEFAULT_SETTINGS.customBaseUrl;
    }
    if (!merged.customModelId?.trim() && DEFAULT_SETTINGS.customModelId) {
      merged.customModelId = DEFAULT_SETTINGS.customModelId;
    }
    if (!merged.updateUrl?.trim() && DEFAULT_SETTINGS.updateUrl) {
      merged.updateUrl = DEFAULT_SETTINGS.updateUrl;
    }
    if (!merged.updateToken?.trim() && DEFAULT_SETTINGS.updateToken) {
      merged.updateToken = DEFAULT_SETTINGS.updateToken;
    }
    if (!merged.baseUrl?.trim() && DEFAULT_SETTINGS.baseUrl) merged.baseUrl = DEFAULT_SETTINGS.baseUrl;
    if (!merged.hubUrl?.trim() && DEFAULT_SETTINGS.hubUrl) merged.hubUrl = DEFAULT_SETTINGS.hubUrl;
    if (!merged.token?.trim() && DEFAULT_SETTINGS.token) merged.token = DEFAULT_SETTINGS.token;
    if (!saved.systemPrompt || /^你是用户的随身生活 AI 搭档「(?:小脆橙|星柚)/.test(saved.systemPrompt)) {
      merged.systemPrompt = DEFAULT_SETTINGS.systemPrompt;
    }
    if (saved.proactiveCalendarReminders === undefined) merged.proactiveCalendarReminders = true;
    if (saved.proactiveChatReminders === undefined) merged.proactiveChatReminders = true;
    merged.notifListenerEnabled = false;
    if (saved.filterOtp === undefined) merged.filterOtp = true;
    if (!saved.orbSkin) merged.orbSkin = DEFAULT_SETTINGS.orbSkin;
    if (saved.companionFace === undefined) merged.companionFace = DEFAULT_SETTINGS.companionFace;
    return merged;
  });
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    loadJson<ChatMessage[]>(STORAGE_KEYS.messages, [])
  );
  const [mainDraft, setMainDraft] = useState('');
  const [mainTaskMode, setMainTaskMode] = useState(false);
  const [mainPendingAttachments, setMainPendingAttachments] = useState<ChatAttachment[]>([]);
  const [mainQuickChips, setMainQuickChips] = useState<string[]>([]);
  const [ledgerRefreshSignal, setLedgerRefreshSignal] = useState(0);
  const [builtinPlugins] = useState<BuiltinPluginMeta[]>(() =>
    loadJson<BuiltinPluginMeta[]>(STORAGE_KEYS.builtinPlugins, DEFAULT_BUILTIN_PLUGINS)
  );
  const [sideChats, setSideChats] = useState<SideChatThread[]>(() =>
    loadJson<SideChatThread[]>(STORAGE_KEYS.sideChats, [])
  );
  const [activeSideChatId, setActiveSideChatId] = useState<string | null>(null);
  const [collectedPickups, setCollectedPickups] = useState<string[]>(() =>
    loadJson<string[]>(STORAGE_KEYS.collectedPickups, [])
  );
  const [completedCalendarKeys, setCompletedCalendarKeys] = useState<string[]>(() =>
    loadJson<string[]>(STORAGE_KEYS.completedCalendarEvents, [])
  );
  const [shareHistory, setShareHistory] = useState<SharedItem[]>(() =>
    loadJson<SharedItem[]>(STORAGE_KEYS.shareHistory, [])
  );
  const [actionLogs, setActionLogs] = useState<NotificationActionLog[]>(() =>
    loadJson<NotificationActionLog[]>(STORAGE_KEYS.actionLogs, [])
  );
  const deliveredProactiveIdsRef = useRef<Set<string>>(
    new Set(loadJson<string[]>(STORAGE_KEYS.deliveredProactiveIds, []))
  );
  const resolvedReminderActionsRef = useRef<Map<string, ProactiveResolvedAction>>(new Map());
  const [unreadProactiveCount, setUnreadProactiveCount] = useState(0);
  const viewingMainChatRef = useRef(true);

  const [tab, setTab] = useState<TabId>(init.tab);
  const [tabDir, setTabDir] = useState<'forward' | 'backward' | 'fade'>('fade');
  const [linkSection, setLinkSection] = useState<LinkSectionId>('notify');
  const [profileOpen, setProfileOpen] = useState(init.profileOpen);
  const [profileView, setProfileView] = useState<'root' | 'memory' | 'proactive' | 'connectors' | 'gateway' | 'phoneAgent' | 'traces'>(init.profileView);
  const [modelPickerOpen, setModelPickerOpen] = useState(init.modelPickerOpen);
  const [models, setModels] = useState<CCAModelOption[]>([]);
  const [primaryModel, setPrimaryModel] = useState('');
  const [modelsLoading, setModelsLoading] = useState(false);
  const [appInfo, setAppInfo] = useState<CcaAppInfo | null>(null);
  const [remoteUpdate, setRemoteUpdate] = useState<ParsedAppUpdate | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [pendingMcpConfirm, setPendingMcpConfirm] = useState<PendingMcpConfirm | null>(null);
  const pendingMcpConfirmRef = useRef<PendingMcpConfirm | null>(null);
  pendingMcpConfirmRef.current = pendingMcpConfirm;
  const pendingActionQueueRef = useRef<
    Array<{
      sideId: string | null;
      messageId: string;
      actionIndex: number;
      action: CcaAction;
    }>
  >([]);
  const openNextQueuedActionApprovalRef = useRef<() => void>(() => {});
  const [pendingInterject, setPendingInterject] = useState<{
    text: string;
    attachments?: ChatAttachment[];
    sideChatId: string | null;
    replyTo?: ChatReplyQuote;
    onConfirmClear?: () => void;
  } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(init.sidebarOpen);
  const [pluginMenuOpen, setPluginMenuOpen] = useState(false);
  const [composerMenuOpen, setComposerMenuOpen] = useState(false);
  const [messageMenuOpen, setMessageMenuOpen] = useState(false);
  const [closeMessageMenuSignal, setCloseMessageMenuSignal] = useState(0);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; alt?: string } | null>(null);
  const [pluginReloadNonce, setPluginReloadNonce] = useState(0);
  const [openPluginId, setOpenPluginId] = useState<string | null>(init.openPluginId);
  const openPluginIdRef = useRef<string | null>(openPluginId);
  openPluginIdRef.current = openPluginId;
  const isViewingMainChat = tab === 'home' && !activeSideChatId && !openPluginId && !profileOpen;
  viewingMainChatRef.current = isViewingMainChat;

  useEffect(() => {
    if (isViewingMainChat) {
      setUnreadProactiveCount(0);
    }
  }, [isViewingMainChat]);

  useEffect(() => {
    return subscribeBusEvent('plugin.data.changed', (ev) => {
      if (ev.source !== 'llm') return;
      const payload = (ev.payload && typeof ev.payload === 'object' ? ev.payload : {}) as { pluginId?: string };
      if (payload.pluginId && payload.pluginId === openPluginIdRef.current) {
        setPluginReloadNonce((n) => n + 1);
      }
    });
  }, []);
  const [toast, setToast] = useState<{
    text: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const [renderedToast, setRenderedToast] = useState<{
    text: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const [streamingThreadIds, setStreamingThreadIds] = useState<string[]>([]);

  const tabRef = useRef(tab);
  tabRef.current = tab;

  const navigateTab = useCallback((nextTab: TabId) => {
    const prevIdx = TAB_ORDER.indexOf(tabRef.current);
    const nextIdx = TAB_ORDER.indexOf(nextTab);
    if (nextIdx === prevIdx) {
      setTabDir('fade');
    } else {
      setTabDir(nextIdx > prevIdx ? 'forward' : 'backward');
    }
    setTab(nextTab);
  }, []);

  const { mounted: pluginMenuMounted, active: pluginMenuActive } = useAnimatedPresence(pluginMenuOpen, 170);
  const { mounted: toastMounted, active: toastActive } = useAnimatedPresence(Boolean(toast), 180);

  useEffect(() => {
    if (toast) setRenderedToast(toast);
  }, [toast]);

  const [events, setEvents] = useState<CapturedEvent[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventItem[]>([]);
  const [reminders, setReminders] = useState<ProactiveReminder[]>([]);
  const [plans, setPlans] = useState<PlanItem[]>(() =>
    loadJson<PlanItem[]>(STORAGE_KEYS.plans, [])
  );
  const [proactiveConfig, setProactiveConfig] = useState<ProactiveConfig>(DEFAULT_PROACTIVE_CONFIG);
  const [proactiveStatus, setProactiveStatus] = useState<ProactiveStatus | null>(null);
  const [pendingShare, setPendingShare] = useState<SharedItem | null>(null);
  const [tasks, setTasks] = useState<CcaTask[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<SentinelApproval[]>([]);
  const [approvalHistory, setApprovalHistory] = useState<SentinelApproval[]>([]);
  const [briefing, setBriefing] = useState<BriefingItem | null>(null);
  const [briefingRunning, setBriefingRunning] = useState(false);
  const [briefingConfig, setBriefingConfig] = useState<BriefingConfig>({
    enabled: true,
    morningTime: '08:00',
    eveningTime: '21:00',
    includeTasks: true,
    includeEvents: true,
    includeMemory: true,
  });
  const [cloudConnectors, setCloudConnectors] = useState<CloudConnectorItem[]>(() =>
    mergeCloudConnectors(
      loadJson<CloudConnectorItem[]>(STORAGE_KEYS.cloudConnectors, []),
      DEFAULT_CLOUD_CONNECTORS
    )
  );
  const [shipments, setShipments] = useState<ShipmentItem[]>([]);
  const [permissions, setPermissions] = useState<PermissionsStatus>({
    native: isNativeAndroid,
    notifications: false,
    smsRead: false,
    smsReceive: false,
    notificationListener: false,
    calendarRead: false,
    calendarWrite: false,
    exactAlarm: false,
    location: false,
    accessibility: false,
  });

  const activeStreamsRef = useRef<
    Map<
      string,
      {
        assistantId: string;
        sideId: string | null;
        abort: () => void;
        startedAt: number;
      }
    >
  >(new Map());
  const syncStreamingThreads = useCallback(() => {
    setStreamingThreadIds(Array.from(activeStreamsRef.current.keys()));
  }, []);
  const lastBackAtRef = useRef(0);
  const backStateRef = useRef({
    lightboxOpen: false,
    approvalModalOpen: false,
    messageMenuOpen: false,
    pluginMenuOpen: false,
    composerMenuOpen: false,
    modelPickerOpen: false,
    profileOpen: false,
    profileView: 'root' as 'root' | 'memory' | 'proactive' | 'connectors' | 'gateway' | 'phoneAgent' | 'traces',
    sidebarOpen: false,
    openPluginId: null as string | null,
    tab: 'home' as TabId,
    activeSideChatId: null as string | null,
  });
  backStateRef.current = {
    lightboxOpen: Boolean(lightboxImage),
    approvalModalOpen: Boolean(pendingMcpConfirm),
    messageMenuOpen,
    pluginMenuOpen,
    composerMenuOpen,
    modelPickerOpen,
    profileOpen,
    profileView,
    sidebarOpen,
    openPluginId,
    tab,
    activeSideChatId,
  };
  const toastTimerRef = useRef<number | null>(null);
  const lastClearedMessagesRef = useRef<ChatMessage[]>([]);
  const lastRecalledRef = useRef<{ sideId: string | null; messages: ChatMessage[] } | null>(null);
  const syncedEventIdsRef = useRef<Set<string>>(new Set());
  const syncedCalendarSigRef = useRef<string>('');
  const lastLocationSyncAtRef = useRef<number>(0);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const sideChatsRef = useRef(sideChats);
  sideChatsRef.current = sideChats;
  const activeSideChatIdRef = useRef(activeSideChatId);
  activeSideChatIdRef.current = activeSideChatId;
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const calendarRef = useRef(calendarEvents);
  calendarRef.current = calendarEvents;
  const remindersRef = useRef(reminders);
  remindersRef.current = reminders;
  const plansRef = useRef(plans);
  plansRef.current = plans;
  const shipmentsRef = useRef(shipments);
  shipmentsRef.current = shipments;
  const collectedPickupsRef = useRef(collectedPickups);
  collectedPickupsRef.current = collectedPickups;
  const permissionsRef = useRef(permissions);
  permissionsRef.current = permissions;
  const cloudConnectorsRef = useRef(cloudConnectors);
  cloudConnectorsRef.current = cloudConnectors;
  const pluginEventListenersRef = useRef<Set<(ev: HostPushEvent) => void>>(new Set());

  const emitHostPluginEvent = useCallback((ev: HostPushEvent) => {
    for (const listener of pluginEventListenersRef.current) {
      try {
        listener(ev);
      } catch {
        // Ignore plugin listener errors
      }
    }
  }, []);

  const subscribeHostPluginEvents = useCallback(
    (listener: (ev: HostPushEvent) => void) => {
      pluginEventListenersRef.current.add(listener);
      return () => {
        pluginEventListenersRef.current.delete(listener);
      };
    },
    []
  );

  const showToast = useCallback(
    (msg: string, action?: { label: string; onAction: () => void }, durationMs = 2400) => {
      setToast({ text: msg, actionLabel: action?.label, onAction: action?.onAction });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setToast(null), durationMs);
    },
    []
  );

  const clawPluginsState = useClawPlugins(settings, showToast);
  const syncPluginsNow = clawPluginsState.syncNow;

  // Sync theme token & Android system bars
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', settings.theme === 'dark' ? '#0b0d12' : '#f3f5f6');
    const appleBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (appleBar) appleBar.setAttribute('content', settings.theme === 'dark' ? 'black-translucent' : 'default');
    ccaBridge.setSystemBarsTheme({ theme: settings.theme }).catch(() => {});
  }, [settings.theme]);

  // Persist local state (strip transient streaming flags and raw base64 attachment payloads)
  useEffect(() => { localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings)); }, [settings]);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.messages, JSON.stringify(sanitizeMessagesForStorage(messages)));
    } catch {}
  }, [messages]);
  useEffect(() => {
    try {
      const clean = sideChats.slice(0, 30).map((c) => ({
        ...c,
        messages: sanitizeMessagesForStorage(c.messages),
      }));
      localStorage.setItem(STORAGE_KEYS.sideChats, JSON.stringify(clean));
    } catch {}
  }, [sideChats]);
  useEffect(() => { localStorage.setItem(STORAGE_KEYS.builtinPlugins, JSON.stringify(builtinPlugins)); }, [builtinPlugins]);
  useEffect(() => { localStorage.setItem(STORAGE_KEYS.collectedPickups, JSON.stringify(collectedPickups)); }, [collectedPickups]);
  useEffect(() => { localStorage.setItem(STORAGE_KEYS.completedCalendarEvents, JSON.stringify(completedCalendarKeys.slice(0, 200))); }, [completedCalendarKeys]);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.plans, JSON.stringify(plans.slice(0, 100)));
    } catch {}
  }, [plans]);
  useEffect(() => { localStorage.setItem(STORAGE_KEYS.shareHistory, JSON.stringify(shareHistory.slice(0, 40))); }, [shareHistory]);
  useEffect(() => { localStorage.setItem(STORAGE_KEYS.actionLogs, JSON.stringify(actionLogs.slice(0, 40))); }, [actionLogs]);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.cloudConnectors, JSON.stringify(cloudConnectors));
    } catch {}
  }, [cloudConnectors]);

  // Configure Android background hub poller
  useEffect(() => {
    ccaBridge
      .configureHub({
        baseUrl: settings.hubUrl,
        token: settings.token,
        enabled: true,
        proactiveSms: settings.smsListenerEnabled && settings.backgroundAgent,
        proactiveCalendar: settings.proactiveCalendarReminders,
        filterOtp: settings.filterOtp,
        keywords: settings.keywords,
      })
      .catch(() => {});
  }, [
    settings.hubUrl,
    settings.token,
    settings.smsListenerEnabled,
    settings.backgroundAgent,
    settings.proactiveCalendarReminders,
    settings.filterOtp,
    settings.keywords,
  ]);

  const refreshPermissions = useCallback(async () => {
    try { setPermissions(await ccaBridge.getPermissionsStatus()); } catch {}
  }, []);

  const refreshReminders = useCallback(async () => {
    try {
      const res = await fetchReminders(settingsRef.current);
      setReminders(res.reminders);
    } catch {}
  }, []);

  const proactiveReplanTimerRef = useRef<number | null>(null);
  const deliverProactiveRef = useRef<((items: HubFeedItem[]) => void) | null>(null);
  const scheduleProactiveReplan = useCallback(
    (reason: string, force = false) => {
      if (proactiveReplanTimerRef.current !== null) {
        window.clearTimeout(proactiveReplanTimerRef.current);
      }
      proactiveReplanTimerRef.current = window.setTimeout(() => {
        proactiveReplanTimerRef.current = null;
        runProactivePlanner(settingsRef.current, {
          calendarEvents: calendarRef.current,
          reason,
          force,
        })
          .then((res) => {
            if (res.ok && !res.skipped) void refreshReminders();
            if (res.cooldownNotices && res.cooldownNotices.length > 0) {
              deliverProactiveRef.current?.([
                {
                  id: `cooldown-${Date.now()}`,
                  category: 'general',
                  title: '已自动帮你想清静一点',
                  body: `最近「${res.cooldownNotices.join('、')}」被连续忽略了 3 次，我先自动降频不再单独弹它了。想恢复随时和我说。`,
                  receivedAt: Date.now(),
                },
              ]);
            }
          })
          .catch(() => {});
      }, 1200);
    },
    [refreshReminders]
  );

  const runBackgroundProactiveTasks = useCallback(() => {
    runHabitMiningIfDue(settingsRef.current)
      .then((res) => {
        if (res.unaskedForChat.length > 0) {
          const items: HubFeedItem[] = res.unaskedForChat.map((h) => ({
            id: `habit-ask-${h.id}`,
            category: 'habit',
            title: `我记住了一个你的习惯：${h.title}`,
            body: `看你最近经常在${repeatLabelZh(h.repeat)} ${h.time} 左右「${h.title}」，要不要以后自动提前 ${h.leadMinutes} 分钟提醒你？直接回复「好，记住」或「不用」就行。`,
            receivedAt: Date.now(),
            reminderId: h.id,
            actionMode: 'habit',
          }));
          deliverProactiveRef.current?.(items);
          markHabitsAskedChat(res.unaskedForChat.map((h) => h.id));
        }
      })
      .catch(() => {});
    runWeeklyReportIfDue(settingsRef.current)
      .then((rep) => {
        if (rep.generated) {
          const bItem: BriefingItem = {
            id: `weekly-${rep.stats.weekKey}`,
            kind: 'evening',
            title: rep.title,
            summary: rep.body,
            generatedAt: Date.now(),
          };
          setBriefing(bItem);
          deliverProactiveRef.current?.([
            {
              id: bItem.id,
              category: 'briefing',
              title: rep.title,
              body: rep.body,
              receivedAt: Date.now(),
            },
          ]);
        }
      })
      .catch(() => {});
  }, []);

  const handleNotificationFeedback = useCallback(
    (log: NotificationActionLog) => {
      if (!log) return;
      const now = log.timestamp || Date.now();
      const targetId = log.reminderId || '';
      const resolvedKind: ProactiveResolvedAction | null =
        log.action === 'done' ||
        log.action === 'snooze' ||
        log.action === 'mute' ||
        log.action === 'habit_accept' ||
        log.action === 'habit_reject' ||
        log.action === 'phase_done' ||
        log.action === 'phase_delay'
          ? log.action
          : null;
      if (resolvedKind && targetId) {
        resolvedReminderActionsRef.current.set(targetId, resolvedKind);
        setMessages((prev) => {
          let changed = false;
          const next = prev.map((m) => {
            if (m.proactive && m.proactiveReminderId === targetId && !m.proactiveResolvedAction) {
              changed = true;
              return { ...m, proactiveResolvedAction: resolvedKind };
            }
            return m;
          });
          return changed ? next : prev;
        });
      }
      if (log.action === 'done') {
        recordBehaviorEvent({ type: 'reminder_done', at: now, title: log.title, reminderId: targetId });
        if (targetId) {
          completeReminder(settingsRef.current, targetId).then(() => void refreshReminders()).catch(() => {});
        }
      } else if (log.action === 'snooze') {
        recordBehaviorEvent({ type: 'reminder_snooze', at: now, title: log.title, reminderId: targetId });
      } else if (log.action === 'dismiss') {
        recordBehaviorEvent({ type: 'reminder_dismiss', at: now, title: log.title, reminderId: targetId });
      } else if (log.action === 'mute') {
        recordBehaviorEvent({ type: 'reminder_mute', at: now, title: log.title, reminderId: targetId });
        const topic = normalizeTopic(log.title);
        if (topic && topic.length >= 2) {
          const cur = loadAutoRemindConfig();
          saveAutoRemindConfig({ mutedKeywords: [...cur.mutedKeywords, topic] });
          scheduleProactiveReplan('mute_btn', true);
          showToast(`以后不再提醒「${topic}」`);
        }
      } else if (log.action === 'habit_accept') {
        const res = confirmHabitRule(targetId || log.title);
        if (res.ok && res.habit) {
          scheduleProactiveReplan('habit_accept', true);
          showToast(`已记住习惯：${res.habit.title}`);
          deliverProactiveRef.current?.([
            {
              id: `habit-ok-${res.habit.id}`,
              category: 'habit',
              title: `已固定习惯：${res.habit.title}`,
              body: `以后会在${repeatLabelZh(res.habit.repeat)} ${res.habit.time} 自动提前提醒你。`,
              receivedAt: Date.now(),
            },
          ]);
        }
      } else if (log.action === 'habit_reject') {
        const res = rejectHabitRule(targetId || log.title);
        if (res.ok && res.habit) showToast(`好的，不再问「${res.habit.title}」`);
      } else if (log.action === 'phase_done') {
        recordBehaviorEvent({ type: 'phase_done', at: now, title: log.title, reminderId: targetId });
        if (targetId) {
          completeReminder(settingsRef.current, targetId).then(() => void refreshReminders()).catch(() => {});
        }
      } else if (log.action === 'phase_delay') {
        recordBehaviorEvent({ type: 'phase_delay', at: now, title: log.title, reminderId: targetId });
        const shift = applyPhaseShift(now, 15, log.title, now);
        scheduleProactiveReplan('phase_delay', true);
        showToast(`后续提醒已顺延 +${shift.shiftMinutes} 分钟`);
        deliverProactiveRef.current?.([
          {
            id: `phase-shift-${now}`,
            category: 'schedule',
            title: `已顺延后续提醒（+${shift.shiftMinutes} 分钟）`,
            body: `没关系，先把手头的收尾，后面的安排提醒已经帮你往后挪了。`,
            receivedAt: Date.now(),
          },
        ]);
      }
    },
    [refreshReminders, scheduleProactiveReplan, showToast]
  );

  const handleProactiveMessageAction = useCallback(
    (msgId: string, action: ProactiveResolvedAction) => {
      const msg = messagesRef.current.find((m) => m.id === msgId);
      if (!msg) return;
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, proactiveResolvedAction: action } : m))
      );
      const title = (msg.proactiveTitle || msg.content.replace(/^\*\*|\*\*$/g, '').slice(0, 40)).trim() || 'Zest 提醒';
      const log: NotificationActionLog = {
        id: `chat-act-${Date.now()}`,
        notificationId: 0,
        action,
        title,
        reminderId: msg.proactiveReminderId || '',
        actionMode: msg.proactiveActionMode || 'reminder',
        timestamp: Date.now(),
      };
      if (action === 'snooze') {
        const cleanBody = msg.content.replace(/^\*\*[^*]+\*\*\s*/, '').slice(0, 160) || '推迟的提醒到点啦～';
        ccaBridge.scheduleNotification({
          id: 5_500_000 + Math.floor(Math.random() * 400_000),
          title,
          body: cleanBody,
          delaySeconds: 600,
          urgent: false,
          reminderId: log.reminderId,
          actionMode: msg.proactiveActionMode || 'reminder',
          category: msg.proactiveCategory || 'schedule',
          deliverToChat: true,
        }).catch(() => {});
        showToast('已推迟 10 分钟，到点再叫你');
      } else if (action === 'done' || action === 'phase_done') {
        showToast('好啦，已记为完成');
      }
      handleNotificationFeedback(log);
    },
    [handleNotificationFeedback, showToast]
  );

  const refreshPlans = useCallback(async () => {
    try {
      const res = await fetchPlans(settingsRef.current);
      if (Array.isArray(res.plans)) setPlans(res.plans);
    } catch {}
  }, []);

  const refreshProactiveConfig = useCallback(async () => {
    try {
      const res = await fetchProactiveConfig(settingsRef.current);
      if (res.config) setProactiveConfig((prev) => ({ ...prev, ...res.config }));
      if (res.status) setProactiveStatus(res.status);
    } catch {}
  }, []);

  const syncLocationPassively = useCallback(async () => {
    if (!permissionsRef.current.location) return;
    const now = Date.now();
    if (now - lastLocationSyncAtRef.current < 30 * 60_000) return;
    const cur = settingsRef.current;
    if (!cur.token.trim() || (isNativeAndroid && !cur.hubUrl.trim())) return;
    try {
      const loc = await ccaBridge.getCurrentLocation({ timeoutMs: 4000, maxAgeMs: 600_000 });
      if (loc?.ok) {
        lastLocationSyncAtRef.current = now;
        await syncLocationContext(cur, loc).catch(() => {});
      }
    } catch {}
  }, []);

  const refreshInbox = useCallback(async (): Promise<CapturedEvent[]> => {
    try {
      const [captured, sms] = await Promise.all([
        ccaBridge.getCapturedEvents(),
        ccaBridge.getRecentSms({ limit: 120 }),
      ]);
      const cur = settingsRef.current;
      const otpRe = /验证码|动态密码|动态码|校验码|verification code|OTP/i;
      const map = new Map<string, CapturedEvent>();
      const sigSet = new Set<string>();
      for (const item of [...sms.items, ...captured.items]) {
        if (item.source !== 'sms' && item.source !== 'notification') continue;
        if (cur.filterOtp && otpRe.test(`${item.title} ${item.body}`)) continue;
        if (map.has(item.id)) continue;
        const sig = `${item.source}|${(item.body || '').trim().slice(0, 60)}|${Math.floor((item.timestamp || 0) / 60_000)}`;
        if (sigSet.has(sig)) continue;
        sigSet.add(sig);
        map.set(item.id, item);
      }
      const sorted = Array.from(map.values()).sort((a, b) => b.timestamp - a.timestamp);
      setEvents(sorted);
      // Fast local semantic analysis on recent SMS/notifications (bills, travel, tracking, food pickup, collected)
      const recentForParse = sorted.slice(0, 30);
      let needRemRefresh = false;
      let needShipRefresh = false;
      for (const ev of recentForParse) {
        if (isWeChatEvent(ev) || otpRe.test(`${ev.title} ${ev.body}`)) continue;
        const parsed = await analyzePhoneEventFast(ev, cur, { backfill: true }).catch(() => null);
        if (parsed?.changedReminders) needRemRefresh = true;
        if (parsed?.changedShipments) needShipRefresh = true;
      }
      if (needRemRefresh) refreshReminders();
      if (needShipRefresh) loadShipments();
      return sorted;
    } catch {
      return eventsRef.current;
    }
  }, []);

  const refreshCalendar = useCallback(async () => {
    try {
      const items = (await ccaBridge.listCalendarEvents({ daysAhead: 7 })).items;
      setCalendarEvents(items);
      syncProactiveToNative(undefined, { settings: settingsRef.current, calendarEvents: items });
      scheduleProactiveReplan('calendar');
    } catch {}
  }, [scheduleProactiveReplan]);

  const refreshTasks = useCallback(async () => {
    try { setTasks((await fetchTasks(settingsRef.current)).tasks); } catch {}
  }, []);

  const refreshApprovals = useCallback(async () => {
    try {
      const res = await fetchApprovals(settingsRef.current);
      setPendingApprovals(res.pending);
      setApprovalHistory(res.history);
    } catch {}
  }, []);

  const refreshBriefings = useCallback(async () => {
    try {
      const res = await fetchBriefings(settingsRef.current);
      setBriefingConfig(res.config);
      setBriefing(res.latest);
      setBriefingRunning(res.running);
    } catch {}
  }, []);

  const refreshConnectors = useCallback(async () => {
    try {
      const res = await fetchConnectors(settingsRef.current);
      if (Array.isArray(res.items) && res.items.length > 0) {
        const merged = mergeCloudConnectors(res.items, DEFAULT_CLOUD_CONNECTORS);
        setCloudConnectors(merged);
        // If private build defaults filled in missing remote API keys, push them to Hub once
        const remoteMap = new Map(res.items.map((it) => [it.id, it]));
        const hasPrefillUpgrade = merged.some((it) => {
          const remote = remoteMap.get(it.id);
          if (!remote) return true;
          return Object.entries(it.config || {}).some(
            ([k, v]) => Boolean(v.trim()) && !String(remote.config?.[k] || '').trim()
          );
        });
        if (hasPrefillUpgrade) {
          saveConnectors(settingsRef.current, merged).catch(() => {});
        }
      }
    } catch {}
  }, []);

  const loadShipments = useCallback(async () => {
    try {
      const res = await fetchShipments(settingsRef.current);
      if (Array.isArray(res.items)) setShipments(res.items);
    } catch {}
  }, []);

  const refreshModels = useCallback(async () => {
    setModelsLoading(true);
    try {
      const res = await fetchModels(settingsRef.current);
      setModels(res.models);
      setPrimaryModel(res.primary);
    } catch {} finally {
      setModelsLoading(false);
    }
  }, []);

  const checkForUpdate = useCallback(async (manual = false) => {
    if (manual) setUpdateChecking(true);
    try {
      const [info, checkRes] = await Promise.all([
        ccaBridge.getAppInfo(),
        checkForAppUpdate(settingsRef.current),
      ]);
      setAppInfo(info);
      if (checkRes.ok) {
        setRemoteUpdate(checkRes.update);
      }
      if (manual) {
        if (!checkRes.ok) {
          showToast(checkRes.error || '检查更新失败');
        } else if (!checkRes.update.available) {
          showToast('更新源暂无安装包');
        } else {
          showToast(
            isRemoteNewer(info, checkRes.update)
              ? `发现新版本 v${checkRes.update.versionName}`
              : '已是最新版本'
          );
        }
      }
    } catch {
      if (manual) showToast('检查更新失败');
    } finally {
      if (manual) setUpdateChecking(false);
    }
  }, [showToast]);

  const handleInstallUpdate = useCallback(async () => {
    let target = remoteUpdate;
    try {
      const fresh = await checkForAppUpdate(settingsRef.current);
      if (fresh.ok && fresh.update.available) {
        target = fresh.update;
        setRemoteUpdate(fresh.update);
      }
    } catch {}
    if (!target?.available) {
      showToast('更新源暂无安装包');
      return;
    }
    const url = target.downloadUrl || `${hubBase(settingsRef.current)}${target.downloadPath || '/api/app/apk'}`;
    if (!url || !/^https?:\/\//i.test(url)) {
      showToast('下载地址无效，请检查更新源设置');
      return;
    }
    const isGitHub = url.includes('github.com') || url.includes('githubusercontent.com');
    setUpdateProgress({ status: 'downloading', percent: 0, received: 0, total: target.size || 0 });
    const res = await ccaBridge.downloadAndInstallApk({
      url,
      token: isGitHub ? '' : (settingsRef.current.updateToken || '').trim(),
      expectedSha256: target.sha256,
    });
    if (!res.ok) {
      setUpdateProgress(null);
      showToast(res.message || '更新失败');
    } else {
      window.setTimeout(() => setUpdateProgress(null), 1500);
    }
  }, [remoteUpdate, showToast]);

  const deliverProactiveItemsToChat = useCallback((items: HubFeedItem[]) => {
    if (!items || items.length === 0) return;
    const delivered = deliveredProactiveIdsRef.current;
    const wasEmpty = delivered.size === 0;
    const unseen = items.filter((item) => item && item.id && !delivered.has(item.id));
    if (unseen.length === 0) return;

    // On first migration/seed, avoid flooding chat with dozens of historical reminders.
    const toDeliver = wasEmpty && unseen.length > 10 ? unseen.slice(0, 10) : unseen;
    for (const item of unseen) {
      delivered.add(item.id);
    }
    try {
      const ids = Array.from(delivered).slice(-300);
      deliveredProactiveIdsRef.current = new Set(ids);
      localStorage.setItem(STORAGE_KEYS.deliveredProactiveIds, JSON.stringify(ids));
    } catch {}

    const incomingBriefing = [...toDeliver].reverse().find((it) => it.category === 'briefing');
    if (incomingBriefing) {
      const bItem: BriefingItem = {
        id: incomingBriefing.id,
        kind: incomingBriefing.title.includes('早') ? 'morning' : incomingBriefing.title.includes('晚') ? 'evening' : 'manual',
        title: incomingBriefing.title || '今日简报',
        summary: incomingBriefing.body || '',
        generatedAt: incomingBriefing.receivedAt || Date.now(),
      };
      setBriefing(bItem);
      saveLatestBriefingLocal(bItem);
    }

    const incomingMsgs: ChatMessage[] = [...toDeliver]
      .sort((a, b) => (a.receivedAt || 0) - (b.receivedAt || 0))
      .map((item) =>
        buildProactiveChatMessage(
          item,
          item.reminderId ? resolvedReminderActionsRef.current.get(item.reminderId) : undefined
        )
      );

    const existingNow = new Set(messagesRef.current.map((m) => m.id));
    const freshNow = incomingMsgs.filter((m) => !existingNow.has(m.id));

    setMessages((prev) => {
      const existing = new Set(prev.map((m) => m.id));
      const fresh = incomingMsgs.filter((m) => !existing.has(m.id));
      if (fresh.length === 0) return prev;
      return [...prev, ...fresh].slice(-80);
    });

    if (freshNow.length > 0 && !viewingMainChatRef.current) {
      setUnreadProactiveCount((c) => c + freshNow.length);
      const newest = freshNow[freshNow.length - 1];
      if (Date.now() - newest.createdAt < 120_000) {
        const preview = (newest.proactiveTitle || newest.content).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 26);
        showToast(
          `Zest 发来新提醒：${preview}`,
          {
            label: '去查看',
            onAction: () => {
              setProfileOpen(false);
              setOpenPluginId(null);
              setActiveSideChatId(null);
              navigateTab('home');
              setToast(null);
            },
          },
          5000
        );
      }
    }
  }, [navigateTab, showToast]);
  deliverProactiveRef.current = deliverProactiveItemsToChat;

  const pollInbox = useCallback(async () => {
    if (isNativeAndroid) {
      try {
        await ccaBridge.pollHubNow();
        const feed = await ccaBridge.getHubFeed();
        if (feed.items.length > 0) deliverProactiveItemsToChat(feed.items.slice(0, 20));
      } catch {}
      return;
    }
    try {
      const remRes = await fetchReminders(settingsRef.current);
      const dueItems = collectDueWebReminders(remRes.items || [], Date.now(), deliveredProactiveIdsRef.current);
      if (dueItems.length > 0) {
        for (const item of dueItems) {
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            try {
              new Notification(item.title, { body: item.body });
            } catch {}
          }
        }
        deliverProactiveItemsToChat(dueItems);
      }
    } catch {}
    try {
      const res = await fetchInbox(settingsRef.current);
      if (res.items.length === 0) return;
      for (const item of res.items) {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification(item.title, { body: item.body });
          } catch {}
        }
        await ackInbox(settingsRef.current, item.id).catch(() => {});
      }
      deliverProactiveItemsToChat(
        res.items.map((i) => ({ ...i, receivedAt: Date.now() }))
      );
    } catch {}
  }, [deliverProactiveItemsToChat]);

  useEffect(() => {
    refreshTasks();
    refreshApprovals();
    refreshBriefings();
    refreshConnectors();
    loadShipments();
    refreshModels();
    refreshReminders();
    refreshPlans();
    refreshProactiveConfig();
    syncProactiveToNative();
    syncLocationPassively();
    checkForUpdate(false);
    pollInbox();
    recordBehaviorEvent({ type: 'app_open' });
    scheduleProactiveReplan('mount');
    runBackgroundProactiveTasks();

    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshTasks();
        refreshApprovals();
        refreshBriefings();
        refreshReminders();
        refreshPlans();
        pollInbox();
      }
    }, 15_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        refreshPermissions();
        refreshTasks();
        refreshApprovals();
        refreshConnectors();
        refreshReminders();
        refreshPlans();
        loadShipments();
        refreshProactiveConfig();
        syncLocationPassively();
        refreshInbox();
        refreshCalendar();
        checkForUpdate(false);
        pollInbox();
        if (isNativeAndroid) {
          ccaBridge.consumeNotificationActions()
            .then((logs) => {
              if (logs.items.length > 0) {
                setActionLogs((prev) => {
                  const seen = new Set(prev.map((p) => p.id));
                  const fresh = logs.items.filter((x) => !seen.has(x.id));
                  return fresh.length > 0 ? [...fresh, ...prev].slice(0, 40) : prev;
                });
                for (const item of logs.items) handleNotificationFeedback(item);
              }
            })
            .catch(() => {});
        }
        recordBehaviorEvent({ type: 'app_open' });
        scheduleProactiveReplan('visible');
        runBackgroundProactiveTasks();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [
    checkForUpdate,
    loadShipments,
    pollInbox,
    refreshApprovals,
    refreshBriefings,
    refreshCalendar,
    refreshConnectors,
    refreshInbox,
    refreshModels,
    refreshPermissions,
    refreshPlans,
    refreshProactiveConfig,
    refreshReminders,
    refreshTasks,
    runBackgroundProactiveTasks,
    scheduleProactiveReplan,
    syncLocationPassively,
  ]);

  // Reactive auto-replanning whenever agenda, plugins, plans, pickups, or manual reminders change
  useEffect(() => {
    const onAgendaDom = () => scheduleProactiveReplan('agenda_dom');
    window.addEventListener(AGENDA_CHANGED_EVENT, onAgendaDom);
    const unsubs = [
      subscribeBusEvent('agenda.changed', () => scheduleProactiveReplan('agenda')),
      subscribeBusEvent('plugin.data.changed', () => scheduleProactiveReplan('plugin_data')),
      subscribeBusEvent('plans.changed', () => scheduleProactiveReplan('plans')),
      subscribeBusEvent('pickups.changed', () => scheduleProactiveReplan('pickups')),
      subscribeBusEvent('reminders.changed', (ev) => {
        const action = (ev.payload && typeof ev.payload === 'object'
          ? (ev.payload as { action?: string }).action
          : undefined);
        if (action === 'auto-replan') return;
        scheduleProactiveReplan('reminders');
      }),
    ];
    return () => {
      window.removeEventListener(AGENDA_CHANGED_EVENT, onAgendaDom);
      for (const off of unsubs) off();
      if (proactiveReplanTimerRef.current !== null) {
        window.clearTimeout(proactiveReplanTimerRef.current);
        proactiveReplanTimerRef.current = null;
      }
    };
  }, [scheduleProactiveReplan]);

  // Re-sync Hub resources whenever Gateway / Hub connection settings change
  useEffect(() => {
    if (!settings.token.trim() || (isNativeAndroid && !settings.hubUrl.trim())) return;
    refreshConnectors();
    refreshTasks();
    refreshApprovals();
    refreshBriefings();
    loadShipments();
    refreshModels();
    refreshReminders();
    refreshPlans();
    refreshProactiveConfig();
    checkForUpdate(false);
  }, [
    settings.hubUrl,
    settings.token,
    refreshConnectors,
    refreshTasks,
    refreshApprovals,
    refreshBriefings,
    loadShipments,
    refreshModels,
    refreshPlans,
    refreshReminders,
    refreshProactiveConfig,
    checkForUpdate,
  ]);

  // Refresh connectors whenever user opens the Connectors panel
  useEffect(() => {
    if (profileOpen && profileView === 'connectors') {
      refreshConnectors();
    }
  }, [profileOpen, profileView, refreshConnectors]);

  // Real-time SSE stream from CCA Hub (plugins, plugin data, reminders, tasks, inbox, ecosystem events)
  useEffect(() => {
    const token = settings.token.trim();
    if (!token || (isNativeAndroid && !settings.hubUrl.trim())) return;
    return connectHubStream(
      { hubUrl: settings.hubUrl, token },
      ({ event, data }) => {
        const obj = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
        switch (event) {
          case 'plugins.changed':
            syncPluginsNow();
            break;
          case 'plugin.data': {
            const pluginId = typeof obj.pluginId === 'string' ? obj.pluginId : '';
            const storeData =
              obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
                ? (obj.data as Record<string, unknown>)
                : null;
            if (pluginId && storeData) {
              syncLocalPluginStoreFromRemote(pluginId, storeData);
              emitHostPluginEvent({
                event: 'pluginData',
                payload: obj,
                targetPluginId: pluginId,
              });
            }
            break;
          }
          case 'reminders.changed':
            refreshReminders();
            emitHostPluginEvent({ event: 'reminders', payload: data });
            break;
          case 'plans.changed':
            refreshPlans();
            break;
          case 'tasks.changed':
            refreshTasks();
            emitHostPluginEvent({ event: 'tasks', payload: data });
            break;
          case 'inbox.changed':
            pollInbox();
            break;
          case 'ecosystem.event':
            emitHostPluginEvent({ event: 'ecosystem', payload: data });
            break;
          case 'shipments.changed':
            loadShipments();
            break;
          case 'connectors.changed':
            refreshConnectors();
            break;
          case 'proactive.config':
            refreshProactiveConfig();
            break;
          default:
            break;
        }
      },
      (connected) => {
        if (connected) refreshConnectors();
      }
    );
  }, [
    settings.hubUrl,
    settings.token,
    syncPluginsNow,
    emitHostPluginEvent,
    loadShipments,
    refreshConnectors,
    refreshPlans,
    refreshProactiveConfig,
    refreshReminders,
    refreshTasks,
    pollInbox,
  ]);

  const updateThreadMessages = useCallback(
    (sideId: string | null, updater: (prev: ChatMessage[]) => ChatMessage[]) => {
      if (sideId) {
        setSideChats((prev) =>
          prev.map((c) => {
            if (c.id !== sideId) return c;
            const nextMsgs = updater(c.messages).slice(-60);
            const firstUser = nextMsgs.find((m) => m.role === 'user');
            const firstLabel =
              firstUser?.content.replace(/\s+/g, ' ').trim().slice(0, 18) ||
              (firstUser?.attachments?.length ? '图片与文件' : '');
            const nextTitle = c.title === '新旁聊' && firstLabel ? firstLabel : c.title;
            return { ...c, title: nextTitle, messages: nextMsgs, updatedAt: Date.now() };
          })
        );
      } else {
        setMessages(updater);
      }
    },
    []
  );

  const handleAbortStream = useCallback((sideId: string | null) => {
    const threadKey = sideId ?? 'main';
    const active = activeStreamsRef.current.get(threadKey);
    if (!active) {
      syncStreamingThreads();
      return;
    }
    active.abort();
    activeStreamsRef.current.delete(threadKey);
    updateThreadMessages(active.sideId, (prev) =>
      finalizeInterruptedInList(prev, active.assistantId, false)
    );
    syncStreamingThreads();
  }, [syncStreamingThreads, updateThreadMessages]);

  const sendMessage = useCallback((text: string, opts?: SendMessageOptions) => {
    const trimmed = text.trim();
    const rawAttachments = opts?.attachments ?? [];
    if (!trimmed && rawAttachments.length === 0) return;

    const sideId = opts?.sideChatId ?? null;
    const threadKey = sideId ?? 'main';
    const isSide = Boolean(sideId);
    let wasInterrupted = false;

    const prevStream = activeStreamsRef.current.get(threadKey);
    const hasBaseOverride = opts?.baseMessagesOverride !== undefined;
    if (prevStream && !opts?.confirmedInterject && !hasBaseOverride) {
      setPendingInterject({
        text: trimmed,
        attachments: rawAttachments.length > 0 ? rawAttachments : undefined,
        sideChatId: sideId,
        replyTo: opts?.replyTo,
        onConfirmClear: opts?.onConfirmInterject,
      });
      return;
    }
    if (prevStream) {
      wasInterrupted = !hasBaseOverride;
      prevStream.abort();
      activeStreamsRef.current.delete(threadKey);
      if (hasBaseOverride) {
        syncStreamingThreads();
      }
    }

    const baseMsgsRaw = isSide && sideId
      ? (sideChatsRef.current.find((c) => c.id === sideId)?.messages ?? [])
      : messagesRef.current;

    const baseMsgs = hasBaseOverride
      ? opts!.baseMessagesOverride!
      : prevStream
        ? finalizeInterruptedInList(baseMsgsRaw, prevStream.assistantId, true)
        : baseMsgsRaw;

    const updateActiveThread = (updater: (prev: ChatMessage[]) => ChatMessage[]) =>
      updateThreadMessages(sideId, updater);

    const detectedUrls = trimmed ? extractUrlsFromText(trimmed) : [];
    const amapConn = cloudConnectorsRef.current.find((c) => c.id === 'amap');
    const amapQueryRe = /(怎么走|怎么去|路线|导航|打车|地铁|公交|骑行|步行|驾车|多久到|多远|开车去|坐什么车|附近有什么|附近有|周边有|离我最近|查.*天气|明天天气|今天天气|会不会下雨)/;
    const needsAmap = Boolean(trimmed) && amapQueryRe.test(trimmed) && amapConn?.access !== 'off';
    const connQueryRe = /(飞书|feishu|lark|工作日程|公司日程|飞书任务|github|\bpr\b|pull request|\bci\b|actions|workflow|仓库|issue|rss|rsshub|订阅|公众号|更新|博客|论文|steam|打折|特惠|愿望单|史低|快递|物流|单号|包裹|发货|派送|驿站|顺丰|菜鸟|丰巢|天气|下雨|降雨|气温|空气|PM2\.?5|穿衣)/i;
    const needsConnCtx = Boolean(trimmed) && connQueryRe.test(trimmed);
    const needsMusicCtx = Boolean(trimmed) && /(在听|这首歌|播放|切歌|上一首|下一首|暂停|网易云|音乐)/i.test(trimmed);
    const activeMcpServices = getActiveMcpServices(cloudConnectorsRef.current);
    const hasRideOrFoodMcp = activeMcpServices.some((s) =>
      s.id === 'amap-ride' || s.id === 'didi-ride' || s.id === 'luckin-mcp' || s.id === 'mcd-mcp'
    );
    const needsMcpLocation =
      Boolean(trimmed) &&
      !needsAmap &&
      hasRideOrFoodMcp &&
      permissionsRef.current.location &&
      /(打车|叫车|网约车|滴滴|高德打车|瑞幸|咖啡|麦当劳|麦乐送|附近门店|最近的店)/i.test(trimmed);
    const now = Date.now();
    const userMsg: ChatMessage = {
      id: `u-${now}`,
      role: 'user',
      content: trimmed,
      createdAt: now,
      ...(opts?.interject || wasInterrupted ? { interjected: true } : {}),
      ...(opts?.replyTo ? { replyTo: opts.replyTo } : {}),
      ...(rawAttachments.length > 0 ? { attachments: rawAttachments } : {}),
    };
    const initialSteps: ThinkingStep[] = [];
    if (rawAttachments.length > 0) {
      initialSteps.push({
        id: 'upload',
        kind: 'status',
        label: '正在读取附件…',
        status: 'running',
        startedAt: now,
      });
    }
    if (detectedUrls.length > 0) {
      initialSteps.push({
        id: 'links',
        kind: 'link',
        label: '正在读取网页链接…',
        status: 'running',
        startedAt: now,
      });
    }
    if (needsAmap) {
      initialSteps.push({
        id: 'amap',
        kind: 'tool',
        label: '正在查询高德地图…',
        status: 'running',
        startedAt: now,
      });
    }

    const assistantId = `a-${now + 1}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      createdAt: now,
      streaming: true,
      thinkingStartedAt: now,
      thinkingDone: false,
      ...(initialSteps.length > 0 ? { thinkingSteps: initialSteps } : {}),
    };

    const historyForApi = [...baseMsgs, userMsg];
    updateActiveThread(() => [...historyForApi, assistantMsg]);
    if (sideId === null) {
      setOpenPluginId(null);
      setComposerMenuOpen(false);
      navigateTab('home');
    }

    const liveContext = {
      events: eventsRef.current,
      calendarEvents: calendarRef.current,
      reminders: remindersRef.current,
      plans: plansRef.current,
      shipments: shipmentsRef.current,
      collectedPickups: collectedPickupsRef.current,
      permissions: permissionsRef.current,
      memoryStore: loadMemoryStore(),
      ...(activeMcpServices.length > 0 ? { activeMcpServices } : {}),
    };

    const sideThread = isSide && sideId
      ? sideChatsRef.current.find((c) => c.id === sideId)
      : null;
    const effectiveSettings: CcaSettings = isSide && sideId
      ? {
          ...settingsRef.current,
          sessionKey: sideThread?.sessionNonce
            ? `cca-side-${sideId}-${sideThread.sessionNonce}`
            : `cca-side-${sideId}`,
        }
      : settingsRef.current;

    let cancelled = false;
    let innerAbort: (() => void) | null = null;
    let activeConfirmCancel: (() => void) | null = null;
    const myAbort = () => {
      cancelled = true;
      activeConfirmCancel?.();
      activeConfirmCancel = null;
      innerAbort?.();
    };
    activeStreamsRef.current.set(threadKey, {
      assistantId,
      sideId,
      abort: myAbort,
      startedAt: now,
    });
    syncStreamingThreads();

    const upsertStep = (
      step: { id: string; kind: ThinkingStep['kind']; label: string; detail?: string; status: ThinkingStep['status'] }
    ) => {
      if (cancelled) return;
      const t = Date.now();
      updateActiveThread((prev) =>
        prev.map((m) => {
          if (m.id !== assistantId) return m;
          const list = m.thinkingSteps ? [...m.thinkingSteps] : [];
          const idx = list.findIndex((s) => s.id === step.id);
          if (idx >= 0) {
            list[idx] = {
              ...list[idx],
              label: step.label || list[idx].label,
              detail: step.detail ?? list[idx].detail,
              status: step.status,
              ...(step.status === 'done' ? { endedAt: t } : {}),
            };
          } else {
            list.push({
              id: step.id,
              kind: step.kind,
              label: step.label,
              detail: step.detail,
              status: step.status,
              startedAt: t,
              ...(step.status === 'done' ? { endedAt: t } : {}),
            });
          }
          return { ...m, thinkingSteps: list };
        })
      );
    };

    const startChatStream = (
      resolvedLinks?: ResolvedLinkPreview[],
      uploadedAttachments?: ChatAttachment[],
      amapContext?: AmapAutoResult,
      phoneLocation?: PhoneLocation,
      nowPlaying?: NowPlayingInfo,
      connectorSections?: ConnectorContextSection[],
      mcpTools?: Awaited<ReturnType<typeof discoverEnabledMcpTools>>
    ) => {
      if (cancelled) return;
      let acc = '';
      let accThinking = '';
      let thinkingClosed = false;
      let lastActionProgressLen = -1;
      let lastActionClosed = false;
      const savedPluginCards: CcaAction[] = [];
      const proposedCards: CcaAction[] = [];
      let hadCreationToolAttempt = false;

      const finalUserMsg: ChatMessage = uploadedAttachments
        ? { ...userMsg, attachments: uploadedAttachments }
        : userMsg;
      const apiHistory = uploadedAttachments ? [...baseMsgs, finalUserMsg] : historyForApi;
      const effectiveMcpTools =
        mcpTools && mcpTools.length > 0
          ? mcpTools
          : getEnabledBuiltinTools(cloudConnectorsRef.current);

      const handle = streamOpenClawChat(
        apiHistory,
        effectiveSettings,
        {
          onThinkingDelta: (chunk) => {
            if (cancelled || !chunk) return;
            accThinking += chunk;
            updateActiveThread((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, thinking: accThinking } : m
              )
            );
          },
          onStep: (step) => {
            if (cancelled) return;
            upsertStep(step);
          },
          onFoldInterimToThinking: (interimText) => {
            if (cancelled || !interimText.trim()) return;
            accThinking = accThinking
              ? `${accThinking.trimEnd()}\n\n${interimText.trim()}`
              : interimText.trim();
            acc = '';
            thinkingClosed = false;
            updateActiveThread((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, thinking: accThinking, content: '', thinkingDone: false }
                  : m
              )
            );
          },
          onReplaceContent: (newContent) => {
            if (cancelled) return;
            acc = newContent;
            updateActiveThread((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: acc } : m
              )
            );
          },
          onTruncated: () => {
            if (cancelled) return;
            updateActiveThread((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, truncated: true } : m
              )
            );
          },
          onProposeCard: (cardAction) => {
            if (cancelled) return;
            hadCreationToolAttempt = true;
            const dup = proposedCards.some(
              (existing) =>
                existing.type === cardAction.type &&
                JSON.stringify(existing) === JSON.stringify(cardAction)
            );
            if (!dup) {
              proposedCards.push(cardAction);
            }
          },
          onConfirmTool: async (req) => {
            const isCreation = req.confirmMode === 'creation';
            const sessionKey = `${req.serverName}:${req.toolName}`;
            if (!isCreation && isSessionApproved(sessionKey)) {
              upsertStep({
                id: req.id,
                kind: 'tool',
                label: `已按本次会话允许 ${req.serverName}`,
                detail: req.toolName,
                status: 'done',
              });
              return true;
            }
            const { item } = await createApproval(settingsRef.current, {
              source: 'sentinel',
              actionType: isCreation ? 'exec' : 'purchase',
              title: isCreation ? `创建${req.serverName}` : `调用 ${req.serverName}`,
              target: sessionKey,
              summary: `${req.toolName} · ${req.reason || (isCreation ? '等待用户确认创建' : '敏感操作需确认')}`,
              details: JSON.stringify(req.args, null, 2),
              risk: isCreation ? 'medium' : 'high',
            });
            void refreshApprovals();
            const decision = await new Promise<ToolConfirmDecision>((resolve) => {
              let settled = false;
              const finish = (res: ToolConfirmDecision, scope?: 'once' | 'session') => {
                if (settled) return;
                settled = true;
                activeConfirmCancel = null;
                setPendingMcpConfirm((prev) => (prev?.id === item.id ? null : prev));
                const approvedFlag = typeof res === 'boolean' ? res : Boolean(res?.approved);
                void resolveApproval(
                  settingsRef.current,
                  item.id,
                  approvedFlag ? 'approved' : 'denied',
                  scope || 'once'
                ).then(() => refreshApprovals());
                resolve(res);
              };
              activeConfirmCancel = () => finish(false, 'once');
              setPendingMcpConfirm({
                ...req,
                id: item.id,
                resolve: finish,
              });
            });
            void refreshApprovals();
            if (isCreation) {
              hadCreationToolAttempt = true;
              const editedArgs =
                typeof decision === 'object' && decision?.editedArgs ? decision.editedArgs : req.args;
              const cardAction = toolCallToCcaAction(req.toolName, editedArgs);
              if (cardAction) {
                proposedCards.push(cardAction);
              }
            }
            return decision;
          },
          onDelta: (chunk) => {
            if (cancelled) return;
            acc += chunk;
            const visibleText = stripIncompleteActionFence(acc);
            const openFenceIdx = acc.lastIndexOf('```cca-action');
            if (openFenceIdx !== -1 && visibleText.length < acc.length) {
              const closeFenceIdx = acc.indexOf('```', openFenceIdx + 13);
              const fenceBody = acc.slice(openFenceIdx + 13);
              const isPlugin = /"type"\s*:\s*"plugin_save"/.test(fenceBody);
              if (closeFenceIdx === -1) {
                if (lastActionProgressLen === -1 || fenceBody.length - lastActionProgressLen >= 120) {
                  lastActionProgressLen = fenceBody.length;
                  upsertStep({
                    id: 'action-build',
                    kind: 'tool',
                    label: isPlugin ? '正在编写本地微应用代码' : '正在准备手机动作指令',
                    detail: `已生成 ${fenceBody.length} 字符`,
                    status: 'running',
                  });
                }
              } else if (!lastActionClosed) {
                lastActionClosed = true;
                upsertStep({
                  id: 'action-build',
                  kind: 'tool',
                  label: isPlugin ? '微应用代码已生成' : '手机动作指令已就绪',
                  status: 'done',
                });
              }
            }
            const shouldCloseThinking = !thinkingClosed && visibleText.trim().length > 0;
            if (shouldCloseThinking) thinkingClosed = true;
            const closeAt = Date.now();
            updateActiveThread((prev) =>
              prev.map((m) => {
                if (m.id !== assistantId) return m;
                if (!shouldCloseThinking) {
                  return { ...m, content: acc, statusHint: undefined };
                }
                const durationMs = m.thinkingStartedAt
                  ? Math.max(100, closeAt - m.thinkingStartedAt)
                  : undefined;
                return {
                  ...m,
                  content: acc,
                  statusHint: undefined,
                  thinkingDone: true,
                  ...(durationMs !== undefined ? { thinkingDurationMs: durationMs } : {}),
                  ...(m.thinkingSteps
                    ? {
                        thinkingSteps: m.thinkingSteps.map((s) =>
                          s.status === 'running' ? { ...s, status: 'done', endedAt: closeAt } : s
                        ),
                      }
                    : {}),
                };
              })
            );
          },
          onDone: () => {
            if (cancelled) return;
            const doneAt = Date.now();
            const { cleanText, actions: parsedActions } = parseCcaActions(acc);
            const actions: CcaAction[] = [];
            for (const act of parsedActions) {
              const dupInToolCards = proposedCards.some(
                (pc) => pc.type === act.type
              );
              if (!dupInToolCards) {
                actions.push(act);
              }
            }
            for (const card of savedPluginCards) {
              if (
                card.type === 'plugin_save' &&
                !actions.some((a) => a.type === 'plugin_save' && a.id === card.id)
              ) {
                actions.push(card);
              }
            }
            for (const pc of proposedCards) {
              actions.push(pc);
            }
            const autoExecuted: string[] = [];
            let hasTrackAction = hadCreationToolAttempt;
            let hasPlanAction = hadCreationToolAttempt;
            let hasPickupAction = hadCreationToolAttempt;
            actions.forEach((act, idx) => {
              const idxKey = String(idx);
              if (isCreationApprovalAction(act)) {
                hasTrackAction = true;
                hasPlanAction = true;
                hasPickupAction = true;
                return;
              }
              if (act.type === 'remind_update' || act.type === 'remind_complete' || act.type === 'remind_delete') {
                hasTrackAction = true;
                autoExecuted.push(idxKey);
                executeCcaAction(act, settingsRef.current)
                  .then((msg) => {
                    refreshReminders();
                    showToast(msg);
                  })
                  .catch((err) => {
                    showToast(err instanceof Error ? err.message : '更新提醒失败');
                  });
              } else if (act.type === 'plan_update' || act.type === 'plan_delete') {
                hasPlanAction = true;
                autoExecuted.push(idxKey);
                executeCcaAction(act, settingsRef.current)
                  .then((msg) => {
                    refreshPlans();
                    showToast(msg);
                  })
                  .catch((err) => {
                    showToast(err instanceof Error ? err.message : '更新计划失败');
                  });
              } else if (act.type === 'pickup_collect') {
                hasPickupAction = true;
                autoExecuted.push(idxKey);
                executeCcaAction(act, settingsRef.current)
                  .then((msg) => {
                    const keys: string[] = [];
                    if (act.id) keys.push(act.id);
                    if (act.pickupCode) keys.push(act.pickupCode, `PICKUP-${act.pickupCode.trim().toUpperCase()}`);
                    if (act.trackingNo) keys.push(act.trackingNo);
                    if (keys.length > 0) {
                      setCollectedPickups((prev) => Array.from(new Set([...prev, ...keys])));
                    }
                    loadShipments();
                    showToast(msg);
                  })
                  .catch(() => {});
              } else if (act.type === 'plan_complete') {
                hasPlanAction = true;
                autoExecuted.push(idxKey);
                executeCcaAction(act, settingsRef.current)
                  .then((msg) => {
                    refreshPlans();
                    showToast(msg);
                  })
                  .catch(() => {
                    const key = (act.id || act.title || '').trim().toLowerCase();
                    if (!key) return;
                    setPlans((prev) =>
                      prev.map((p) =>
                        p.id === act.id || p.title.trim().toLowerCase() === key
                          ? { ...p, status: 'done', completedAt: Date.now(), updatedAt: Date.now() }
                          : p
                      )
                    );
                    showToast(`已完成近期计划：「${act.title}」`);
                  });
              } else if (act.type === 'memory_save' || act.type === 'memory_forget') {
                autoExecuted.push(idxKey);
                executeCcaAction(act, settingsRef.current)
                  .then((msg) => {
                    if (msg) showToast(msg);
                  })
                  .catch(() => {});
              } else if (act.type === 'plugin_save' || act.type === 'plugin_delete') {
                autoExecuted.push(idxKey);
                const alreadySavedViaTool =
                  act.type === 'plugin_save' &&
                  savedPluginCards.some((c) => c.type === 'plugin_save' && c.id === act.id);
                if (!alreadySavedViaTool) {
                  executeCcaAction(act, settingsRef.current)
                    .then((msg) => {
                      syncPluginsNow();
                      if (msg) showToast(msg);
                    })
                    .catch((err) => {
                      showToast(err instanceof Error ? err.message : '保存插件失败');
                    });
                }
              }
            });
            updateActiveThread((prev) =>
              prev.map((m) => {
                if (m.id !== assistantId) return m;
                const durationMs =
                  m.thinkingDurationMs ??
                  (m.thinkingStartedAt ? Math.max(100, doneAt - m.thinkingStartedAt) : undefined);
                return {
                  ...m,
                  content: cleanText || '好哒，记下了。',
                  streaming: false,
                  thinkingDone: true,
                  statusHint: undefined,
                  ...(durationMs !== undefined ? { thinkingDurationMs: durationMs } : {}),
                  ...(m.thinkingSteps
                    ? {
                        thinkingSteps: m.thinkingSteps.map((s) =>
                          s.status === 'running' ? { ...s, status: 'done', endedAt: doneAt } : s
                        ),
                      }
                    : {}),
                  actions: actions.length > 0 ? actions : undefined,
                  executedActionKeys: autoExecuted.length > 0 ? autoExecuted : undefined,
                };
              })
            );
            if (activeStreamsRef.current.get(threadKey)?.assistantId === assistantId) {
              activeStreamsRef.current.delete(threadKey);
              syncStreamingThreads();
            }
            syncPluginsNow();

            // Local episode memory summarization for long conversations
            const totalTurnMsgs = baseMsgs.length + 2;
            if (settingsRef.current.memoryAutoSave && totalTurnMsgs >= 6 && totalTurnMsgs % 4 === 0) {
              const ep = summarizeConversationLocally([
                ...baseMsgs,
                finalUserMsg,
                { id: assistantId, role: 'assistant', content: cleanText, createdAt: doneAt },
              ]);
              if (ep) {
                saveMemoryStore(appendEpisodeSummary(loadMemoryStore(), ep));
                syncEpisodeToNative(ep);
              }
            }

            const timeHintRe = /明天|后天|大后天|下周|这周|周[一二三四五六日天]|星期[一二三四五六日天]|\d{1,2}月\d{1,2}[日号]|\d{1,2}[:点时]|每天|每周|每月|工作日|周末|早睡|天气|喝水|吃药|取快递|提醒我|记得|别忘|截止|面试|开会|体检|复查|还款|交房租|航班|高铁|火车|预约|生日|纪念日/;
            const planHintRe = /计划|打算|准备|安排|想做|目标|近期|这周|本周|周末|下周|加到计划|记一下计划/;
            const pickupHintRe = /快递|取件码|取餐码|取茶码|包裹|运单|单号|驿站|菜鸟|丰巢|驿小哥|顺丰|中通|圆通|申通|韵达|极兔|京东物流|加到快递|记个快递/;
            const needRem = !hasTrackAction && settingsRef.current.proactiveChatReminders && timeHintRe.test(trimmed);
            const needPlan = !hasPlanAction && planHintRe.test(trimmed);
            const needPickup = !hasPickupAction && pickupHintRe.test(trimmed);
            if (trimmed && (needRem || needPlan || needPickup)) {
              extractChatReminders(settingsRef.current, trimmed, cleanText, {
                skipReminders: !needRem,
                skipPlans: !needPlan,
                skipPickups: !needPickup,
              })
                .then((res) => {
                  if (res.added && res.added.length > 0) {
                    refreshReminders();
                    showToast(`已记住「${res.added[0].title}」，临近前会提醒你`);
                  }
                  if (res.addedPlans && res.addedPlans.length > 0) {
                    refreshPlans();
                    showToast(`已加入近期计划：「${res.addedPlans[0].title}」`);
                  }
                  if (res.addedShipments && res.addedShipments.length > 0) {
                    loadShipments();
                    const s = res.addedShipments[0];
                    showToast(
                      s.pickupCode
                        ? `已添加取件码 ${s.pickupCode}`
                        : `已添加快递：${s.label || s.carrierName || s.trackingNo}`
                    );
                  }
                })
                .catch(() => {});
            }
          },
          onError: (errMsg) => {
            if (cancelled) return;
            const errAt = Date.now();
            updateActiveThread((prev) =>
              prev.map((m) => {
                if (m.id !== assistantId) return m;
                const durationMs =
                  m.thinkingDurationMs ??
                  (m.thinkingStartedAt ? Math.max(0, errAt - m.thinkingStartedAt) : undefined);
                return {
                  ...m,
                  content: `好像暂时没连上模型：${errMsg}`,
                  streaming: false,
                  thinkingDone: true,
                  statusHint: undefined,
                  error: true,
                  ...(durationMs !== undefined ? { thinkingDurationMs: durationMs } : {}),
                };
              })
            );
            if (activeStreamsRef.current.get(threadKey)?.assistantId === assistantId) {
              activeStreamsRef.current.delete(threadKey);
              syncStreamingThreads();
            }
          },
        },
        {
          ...liveContext,
          ...(resolvedLinks && resolvedLinks.length > 0 ? { resolvedLinks } : {}),
          ...(uploadedAttachments && uploadedAttachments.length > 0
            ? { attachments: uploadedAttachments }
            : {}),
          ...(amapContext ? { amapContext } : {}),
          ...(phoneLocation ? { location: phoneLocation } : {}),
          ...(nowPlaying ? { nowPlaying } : {}),
          ...(connectorSections && connectorSections.length > 0 ? { connectorSections } : {}),
          mcpTools: effectiveMcpTools,
          builtinToolCtx: {
            connectors: cloudConnectorsRef.current,
            settings: settingsRef.current,
            events: eventsRef.current,
            calendarEvents: calendarRef.current,
            collectedPickups: collectedPickupsRef.current,
            queryLedger: formatLedgerQueryForLlm,
            onRemindersChanged: () => { void refreshReminders(); },
            onPlansChanged: () => { void refreshPlans(); },
            onPickupsChanged: () => { void loadShipments(); },
            onMarkPickupCollected: (keys) => {
              if (keys.length === 0) return;
              setCollectedPickups((prev) => Array.from(new Set([...prev, ...keys])));
            },
            onProactiveChanged: () => {
              void refreshProactiveConfig();
              void refreshBriefings();
              scheduleProactiveReplan('proactive_cfg', true);
            },
            onAgendaChanged: () => {
              scheduleProactiveReplan('tool_agenda', true);
            },
            onLedgerChanged: () => { setLedgerRefreshSignal((n) => n + 1); },
            onPluginSaved: (meta) => {
              savedPluginCards.push({
                type: 'plugin_save',
                id: meta.id,
                name: meta.name,
                description: meta.description,
                icon: meta.icon,
                placement: meta.placement,
                permissions: meta.permissions,
                html: meta.html,
              });
              syncPluginsNow();
            },
            onPluginsChanged: () => syncPluginsNow(),
          },
        }
      );
      innerAbort = handle.abort;
    };

    const prepareAndStream = async () => {
      let finalAttachments: ChatAttachment[] | undefined;
      let finalLinks: ResolvedLinkPreview[] | undefined;
      let finalAmap: AmapAutoResult | undefined;
      let finalLocation: PhoneLocation | undefined;
      let finalNowPlaying: NowPlayingInfo | undefined;
      let finalConnSections: ConnectorContextSection[] | undefined;

      if (rawAttachments.length > 0) {
        const cur = settingsRef.current;
        const canUpload = Boolean(cur.token.trim()) && (!isNativeAndroid || Boolean(cur.hubUrl.trim()));
        if (canUpload) {
          finalAttachments = await Promise.all(
            rawAttachments.map(async (att) => {
              if (!att.dataUrl) return att;
              try {
                const res = await uploadAttachment(cur, {
                  name: att.name,
                  mimeType: att.mimeType,
                  dataBase64: att.dataUrl,
                });
                const item = res.item;
                return {
                  ...att,
                  id: item.id,
                  size: item.size,
                  workspacePath: item.workspacePath,
                  extractedText: item.extractedText,
                  previewUrl:
                    item.kind === 'image'
                      ? buildUploadPreviewUrl(cur, item.previewPath) || att.previewUrl
                      : undefined,
                };
              } catch {
                return att;
              }
            })
          );
          if (cancelled) return;
          updateActiveThread((prev) =>
            prev.map((m) => (m.id === userMsg.id ? { ...m, attachments: finalAttachments } : m))
          );
          upsertStep({ id: 'upload', kind: 'status', label: `已接收 ${finalAttachments.length} 个附件`, status: 'done' });
        } else {
          finalAttachments = rawAttachments;
          // Auto-OCR images locally when the active chat model does not support vision
          const activeCfg = resolveActiveChatLlm(settingsRef.current);
          if (isNativeAndroid && ccaBridge.recognizeText && activeCfg && !activeCfg.supportsVision) {
            const enriched: ChatAttachment[] = [];
            let ocrCount = 0;
            for (const att of rawAttachments) {
              if (att.kind === 'image' && !att.extractedText && att.dataUrl) {
                try {
                  const ocrRes = await ccaBridge.recognizeText({ dataUrl: att.dataUrl });
                  if (ocrRes?.ok && ocrRes.text) {
                    ocrCount++;
                    enriched.push({ ...att, extractedText: ocrRes.text, ocrUsed: true });
                    continue;
                  }
                } catch {}
              }
              enriched.push(att);
            }
            if (ocrCount > 0) finalAttachments = enriched;
          }
          const imgCount = finalAttachments.filter((a) => a.kind === 'image').length;
          upsertStep({
            id: 'upload',
            kind: 'status',
            label: imgCount > 0 ? `已读取 ${imgCount} 张图片` : `已读取 ${finalAttachments.length} 个附件`,
            detail: finalAttachments.some((a) => a.ocrUsed) ? '已端侧 OCR 提取文字' : '将直传模型分析',
            status: 'done',
          });
        }
      }

      if (detectedUrls.length > 0) {
        try {
          const res = await resolveLinks(settingsRef.current, detectedUrls);
          if (cancelled) return;
          finalLinks = Array.isArray(res.items) ? res.items : [];
          if (finalLinks.length > 0) {
            updateActiveThread((prev) =>
              prev.map((m) => (m.id === userMsg.id ? { ...m, links: finalLinks } : m))
            );
          }
          upsertStep({ id: 'links', kind: 'link', label: '已读取网页链接', status: 'done' });
        } catch {
          if (cancelled) return;
          upsertStep({ id: 'links', kind: 'link', label: '链接暂未读取', status: 'done' });
        }
      }

      if (needsAmap) {
        try {
          if (permissionsRef.current.location) {
            const loc = await ccaBridge
              .getCurrentLocation({ timeoutMs: 4500, maxAgeMs: 180_000 })
              .catch(() => null);
            if (loc?.ok) finalLocation = loc;
          }
          if (cancelled) return;
          finalAmap = await autoResolveAmap(settingsRef.current, {
            text: trimmed,
            location: finalLocation,
          });
          if (cancelled) return;
          const stepLabel = finalAmap.ok
            ? finalAmap.kind === 'route'
              ? '已获取高德实时路线'
              : finalAmap.kind === 'poi'
                ? '已查询附近地点'
                : '已获取实时天气'
            : !finalAmap.configured
              ? '高德未配置 Key，将直接跳转'
              : finalAmap.needsLocation
                ? '待确认起点或定位权限'
                : '已完成高德查询';
          upsertStep({ id: 'amap', kind: 'tool', label: stepLabel, status: 'done' });
        } catch {
          if (cancelled) return;
          upsertStep({ id: 'amap', kind: 'tool', label: '高德查询暂不可用', status: 'done' });
        }
      }

      if (needsMcpLocation && !finalLocation) {
        try {
          const loc = await ccaBridge
            .getCurrentLocation({ timeoutMs: 3500, maxAgeMs: 180_000 })
            .catch(() => null);
          if (loc?.ok) finalLocation = loc;
        } catch {}
      }

      if (needsMusicCtx) {
        try {
          const np = await ccaBridge.getNowPlaying();
          if (np?.ok) finalNowPlaying = np;
        } catch {}
      }

      if (needsConnCtx) {
        try {
          const res = await fetchConnectorContext(settingsRef.current, {
            text: trimmed,
            location: finalLocation,
          });
          if (cancelled) return;
          if (Array.isArray(res.sections) && res.sections.length > 0) {
            finalConnSections = res.sections;
            upsertStep({
              id: 'connectors',
              kind: 'tool',
              label: `已同步 ${res.sections.map((s) => s.title).join(' / ')}`,
              status: 'done',
            });
          }
        } catch {
          if (cancelled) return;
        }
      }

      const builtinTools = getEnabledBuiltinTools(cloudConnectorsRef.current);
      let mcpTools: Awaited<ReturnType<typeof discoverEnabledMcpTools>> = [...builtinTools];
      if (activeMcpServices.length > 0) {
        upsertStep({
          id: 'mcp-init',
          kind: 'tool',
          label: '正在连接直连 MCP 工具…',
          status: 'running',
        });
        try {
          const remoteMcp = await discoverEnabledMcpTools(cloudConnectorsRef.current);
          if (cancelled) return;
          mcpTools = [...builtinTools, ...remoteMcp];
          upsertStep({
            id: 'mcp-init',
            kind: 'tool',
            label: remoteMcp.length > 0 ? `已就绪 ${remoteMcp.length} 个直连工具 + ${builtinTools.length} 个内置工具` : `已就绪 ${builtinTools.length} 个内置工具`,
            status: 'done',
          });
        } catch {
          if (cancelled) return;
          upsertStep({
            id: 'mcp-init',
            kind: 'tool',
            label: `直连 MCP 暂不可用（内置工具已就绪）`,
            status: 'done',
          });
        }
      }

      startChatStream(finalLinks, finalAttachments, finalAmap, finalLocation, finalNowPlaying, finalConnSections, mcpTools);
    };

    if (rawAttachments.length > 0 || detectedUrls.length > 0 || needsAmap || needsMcpLocation || needsConnCtx || needsMusicCtx || activeMcpServices.length > 0) {
      void prepareAndStream();
    } else {
      startChatStream();
    }
  }, [loadShipments, navigateTab, refreshPlans, refreshReminders, showToast, syncPluginsNow, syncStreamingThreads, updateThreadMessages]);

  const handleClearMessages = useCallback((sideId: string | null) => {
    if (sideId) {
      const active = activeStreamsRef.current.get(sideId);
      if (active) {
        active.abort();
        activeStreamsRef.current.delete(sideId);
        syncStreamingThreads();
      }
      setSideChats((prev) =>
        prev.map((c) =>
          c.id === sideId
            ? {
                ...c,
                title: '新旁聊',
                messages: [],
                sessionNonce: (c.sessionNonce ?? 0) + 1,
                updatedAt: Date.now(),
              }
            : c
        )
      );
      showToast('已清空当前旁聊');
      return;
    }
    if (messagesRef.current.length === 0) return;
    clearSessionApprovals();
    const active = activeStreamsRef.current.get('main');
    if (active) {
      active.abort();
      activeStreamsRef.current.delete('main');
      syncStreamingThreads();
    }
    lastClearedMessagesRef.current = messagesRef.current;
    setMessages([]);
    showToast(
      '已开启新对话',
      {
        label: '撤销',
        onAction: () => {
          if (lastClearedMessagesRef.current.length > 0) {
            setMessages(lastClearedMessagesRef.current);
            lastClearedMessagesRef.current = [];
          }
          setToast(null);
        },
      },
      5000
    );
  }, [showToast, syncStreamingThreads]);

  const handleNewSideChat = useCallback(() => {
    const id = `sc-${Date.now()}`;
    const thread: SideChatThread = {
      id,
      title: '新旁聊',
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setSideChats((prev) => [thread, ...prev].slice(0, 30));
    setOpenPluginId(null);
    setActiveSideChatId(id);
  }, []);

  const handleDeleteSideChat = useCallback((id: string) => {
    const active = activeStreamsRef.current.get(id);
    if (active) {
      active.abort();
      activeStreamsRef.current.delete(id);
      syncStreamingThreads();
    }
    setSideChats((prev) => prev.filter((c) => c.id !== id));
    if (activeSideChatIdRef.current === id) {
      setActiveSideChatId(null);
    }
  }, [syncStreamingThreads]);

  const refreshAfterAction = useCallback(
    (action: CcaAction) => {
      if (
        action.type === 'remind_track' ||
        action.type === 'remind_update' ||
        action.type === 'remind_complete' ||
        action.type === 'remind_delete'
      ) {
        void refreshReminders();
      } else if (
        action.type === 'plan_add' ||
        action.type === 'plan_update' ||
        action.type === 'plan_complete' ||
        action.type === 'plan_delete'
      ) {
        void refreshPlans();
      } else if (action.type === 'agenda_publish') {
        void refreshReminders();
        scheduleProactiveReplan('chat_agenda', true);
      } else if (action.type === 'pickup_add' || action.type === 'pickup_collect') {
        if (action.type === 'pickup_add' && action.pickupCode) {
          const codeKey = `PICKUP-${action.pickupCode.trim().toUpperCase()}`;
          setCollectedPickups((prev) => prev.filter((x) => x !== codeKey));
        }
        void loadShipments();
      } else if (action.type === 'calendar_create') {
        void refreshCalendar();
      } else if (action.type === 'ledger_add') {
        setLedgerRefreshSignal((n) => n + 1);
      } else if (action.type === 'proactive_config') {
        void refreshProactiveConfig();
        void refreshBriefings();
        scheduleProactiveReplan('proactive_cfg', true);
      }
    },
    [
      loadShipments,
      refreshBriefings,
      refreshCalendar,
      refreshPlans,
      refreshProactiveConfig,
      refreshReminders,
      scheduleProactiveReplan,
    ]
  );

  const handleMarkActionExecuted = useCallback(
    (sideId: string | null, msgId: string, actionKey: string) => {
      updateThreadMessages(sideId, (prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                executedActionKeys: Array.from(new Set([...(m.executedActionKeys ?? []), actionKey])),
                rejectedActionKeys: (m.rejectedActionKeys ?? []).filter((k) => k !== actionKey),
              }
            : m
        )
      );
    },
    [updateThreadMessages]
  );

  const handleMarkActionRejected = useCallback(
    (sideId: string | null, msgId: string, actionKey: string) => {
      updateThreadMessages(sideId, (prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                rejectedActionKeys: Array.from(new Set([...(m.rejectedActionKeys ?? []), actionKey])),
              }
            : m
        )
      );
    },
    [updateThreadMessages]
  );

  const handleUpdateMessageAction = useCallback(
    (sideId: string | null, msgId: string, actionIndex: number, nextAction: CcaAction) => {
      updateThreadMessages(sideId, (prev) =>
        prev.map((m) => {
          if (m.id !== msgId || !m.actions) return m;
          const nextActions = m.actions.map((a, i) => (i === actionIndex ? nextAction : a));
          return { ...m, actions: nextActions };
        })
      );
    },
    [updateThreadMessages]
  );

  const openNextQueuedActionApproval = useCallback(() => {
    if (pendingMcpConfirmRef.current) return;
    const next = pendingActionQueueRef.current.shift();
    if (!next) return;
    const { toolName, serverName, args } = actionToToolLikeArgs(next.action);
    const id = `act-appr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const confirmItem: PendingMcpConfirm = {
      id,
      toolName,
      serverName,
      args,
      confirmMode: 'creation',
      actionContext: next,
      reason: `请确认是否创建这条${serverName}`,
      resolve: (decision) => {
        const approvedFlag = typeof decision === 'boolean' ? decision : Boolean(decision?.approved);
        const editedArgs =
          typeof decision === 'object' && decision?.editedArgs ? decision.editedArgs : undefined;
        setPendingMcpConfirm((prev) => (prev?.id === id ? null : prev));
        pendingMcpConfirmRef.current = null;
        if (approvedFlag) {
          const finalAction = editedArgs
            ? applyEditedArgsToAction(next.action, editedArgs)
            : next.action;
          if (editedArgs) {
            handleUpdateMessageAction(next.sideId, next.messageId, next.actionIndex, finalAction);
          }
          void executeCcaAction(finalAction, settingsRef.current)
            .then((msg) => {
              handleMarkActionExecuted(next.sideId, next.messageId, String(next.actionIndex));
              refreshAfterAction(finalAction);
              showToast(msg);
            })
            .catch((err) => {
              showToast(err instanceof Error ? err.message : '创建失败');
            });
        } else {
          handleMarkActionRejected(next.sideId, next.messageId, String(next.actionIndex));
          showToast('已拒绝创建');
        }
        window.setTimeout(() => {
          openNextQueuedActionApproval();
        }, 60);
      },
    };
    pendingMcpConfirmRef.current = confirmItem;
    setPendingMcpConfirm(confirmItem);
  }, [
    handleMarkActionExecuted,
    handleMarkActionRejected,
    handleUpdateMessageAction,
    refreshAfterAction,
    showToast,
  ]);
  openNextQueuedActionApprovalRef.current = openNextQueuedActionApproval;

  const handleRecallMessage = useCallback(
    (sideId: string | null, messageId: string) => {
      const threadKey = sideId ?? 'main';
      const currentList = sideId
        ? (sideChatsRef.current.find((c) => c.id === sideId)?.messages ?? [])
        : messagesRef.current;
      const { nextMessages, removedIds, recalledPair } = computeRecalledMessages(
        currentList,
        messageId
      );
      if (removedIds.length === 0) return;

      const active = activeStreamsRef.current.get(threadKey);
      if (active && removedIds.includes(active.assistantId)) {
        active.abort();
        activeStreamsRef.current.delete(threadKey);
        syncStreamingThreads();
      }

      lastRecalledRef.current = { sideId, messages: currentList };
      updateThreadMessages(sideId, () => nextMessages);
      showToast(
        recalledPair ? '已撤回该轮对话' : '已撤回消息',
        {
          label: '撤销',
          onAction: () => {
            const snap = lastRecalledRef.current;
            if (snap) {
              updateThreadMessages(snap.sideId, () => snap.messages);
              lastRecalledRef.current = null;
            }
            setToast(null);
          },
        },
        5000
      );
    },
    [showToast, syncStreamingThreads, updateThreadMessages]
  );

  const handleRegenerateMessage = useCallback(
    (sideId: string | null, assistantMessageId: string) => {
      const currentList = sideId
        ? (sideChatsRef.current.find((c) => c.id === sideId)?.messages ?? [])
        : messagesRef.current;
      const slice = computeRegenerateSlice(currentList, assistantMessageId);
      if (!slice) {
        showToast('暂无可重答的问题');
        return;
      }
      sendMessage(slice.userMessage.content, {
        sideChatId: sideId,
        attachments: slice.userMessage.attachments,
        replyTo: slice.userMessage.replyTo,
        baseMessagesOverride: slice.baseMessages,
        confirmedInterject: true,
      });
    },
    [sendMessage, showToast]
  );

  const handleEditResendMessage = useCallback(
    (
      sideId: string | null,
      userMessageId: string,
      newText: string,
      attachments?: ChatAttachment[],
      replyTo?: ChatReplyQuote
    ) => {
      const currentList = sideId
        ? (sideChatsRef.current.find((c) => c.id === sideId)?.messages ?? [])
        : messagesRef.current;
      const slice = computeEditResendSlice(currentList, userMessageId);
      if (!slice) {
        sendMessage(newText, {
          sideChatId: sideId,
          attachments,
          replyTo,
        });
        return;
      }
      sendMessage(newText, {
        sideChatId: sideId,
        attachments,
        replyTo,
        baseMessagesOverride: slice.baseMessages,
        confirmedInterject: true,
      });
    },
    [sendMessage]
  );

  const handleCreateMission = useCallback(
    async (goal: string) => {
      try {
        const created = await createTask(settingsRef.current, {
          goal,
          autoPush: true,
          status: 'running',
          steps: [{ id: 'plan', label: '正在分析目标并整理实时信息…', status: 'running', at: Date.now() }],
        });
        const taskId = created.item.id;
        await refreshTasks();
        setActiveSideChatId(null);
        navigateTab('tasks');
        showToast('Zest 开始在本地执行目标');

        const remoteMcp = await discoverEnabledMcpTools(cloudConnectorsRef.current).catch(() => []);
        const mcpTools = [...getEnabledBuiltinTools(cloudConnectorsRef.current), ...remoteMcp];
        let acc = '';
        const startedSteps: CcaTask['steps'] = [
          { id: 'plan', label: '已分析目标并准备上下文', status: 'done', at: Date.now() },
        ];
        const handle = streamOpenClawChat(
          [{ id: `t-u-${Date.now()}`, role: 'user', content: `请直接帮我完成以下目标，并给出清晰、可执行的分步结果：\n${goal}`, createdAt: Date.now() }],
          settingsRef.current,
          {
            onDelta: (chunk) => {
              acc += chunk;
            },
            onStep: (st) => {
              const idx = startedSteps.findIndex((x) => x.id === st.id);
              const mapped = {
                id: st.id,
                label: st.label,
                status: (st.status === 'done' ? 'done' : st.status === 'interrupted' ? 'error' : 'running') as 'running' | 'done' | 'error',
                detail: st.detail,
                at: Date.now(),
              };
              if (idx >= 0) startedSteps[idx] = mapped;
              else startedSteps.push(mapped);
              updateLocalTask(taskId, { steps: [...startedSteps] });
              void refreshTasks();
            },
            onDone: () => {
              const { cleanText } = parseCcaActions(acc);
              const finalSteps = startedSteps.map((s) => (s.status === 'running' ? { ...s, status: 'done' as const } : s));
              updateLocalTask(taskId, {
                status: 'done',
                steps: finalSteps,
                result: cleanText || '已完成',
                completedAt: Date.now(),
              });
              void refreshTasks();
              showToast('目标已完成');
            },
            onError: (errMsg) => {
              updateLocalTask(taskId, {
                status: 'failed',
                error: errMsg,
                steps: startedSteps.map((s) => (s.status === 'running' ? { ...s, status: 'error' as const } : s)),
              });
              void refreshTasks();
            },
          },
          {
            events: eventsRef.current,
            calendarEvents: calendarRef.current,
            reminders: remindersRef.current,
            plans: plansRef.current,
            shipments: shipmentsRef.current,
            permissions: permissionsRef.current,
            memoryStore: loadMemoryStore(),
            mcpTools,
            builtinToolCtx: {
              connectors: cloudConnectorsRef.current,
              settings: settingsRef.current,
              events: eventsRef.current,
              calendarEvents: calendarRef.current,
              queryLedger: formatLedgerQueryForLlm,
              onRemindersChanged: () => { void refreshReminders(); },
              onAgendaChanged: () => { scheduleProactiveReplan('tool_agenda', true); },
              onProactiveChanged: () => {
                void refreshProactiveConfig();
                void refreshBriefings();
                scheduleProactiveReplan('proactive_cfg', true);
              },
            },
          }
        );
        void handle;
      } catch (err) {
        showToast(err instanceof Error ? err.message : '执行失败');
      }
    },
    [navigateTab, refreshTasks, showToast]
  );

  const handleRunBriefing = useCallback(async () => {
    setBriefingRunning(true);
    try {
      const res = await runBriefingNow(settingsRef.current, 'evening', false);
      if (res.latest) setBriefing(res.latest);
    } catch {
      showToast('刷新失败');
    } finally {
      setBriefingRunning(false);
    }
  }, [showToast]);

  const handleIncomingShare = useCallback(
    (item: SharedItem) => {
      setShareHistory((prev) => [item, ...prev.filter((i) => i.id !== item.id)]);
      setActiveSideChatId(null);
      if (item.attachments && item.attachments.length > 0) {
        setMainPendingAttachments((prev) => [...prev, ...item.attachments!].slice(0, 4));
        const hasPdf = item.attachments.some((a) => a.mimeType === 'application/pdf');
        setMainQuickChips(
          hasPdf
            ? ['总结这份 PDF', '提取关键日程', '提取重点待办', '翻译成中文']
            : ['帮我回复', '提取文字', '记进日程', '识别记账', '翻译内容']
        );
        if (item.text) setMainDraft(item.text);
        navigateTab('home');
        showToast(hasPdf ? '已解析分享的 PDF' : '已收到分享的图片');
        return;
      }
      if (settingsRef.current.autoSendShare) {
        sendMessage(`总结并处理这段分享内容：\n${[item.subject, item.text].filter(Boolean).join('\n')}`, {
          sideChatId: null,
        });
      } else {
        setPendingShare(item);
        navigateTab('home');
      }
    },
    [navigateTab, sendMessage, showToast]
  );

  const handleNativePickMedia = useCallback(
    async (source: 'camera' | 'gallery' | 'file', sideChatId: string | null = null) => {
      if (!isNativeAndroid || !ccaBridge.pickMedia) return;
      const res = await ccaBridge.pickMedia({ source, multiple: source === 'gallery' });
      if (res.cancelled) return;
      if (!res.ok || !res.attachments || res.attachments.length === 0) {
        showToast(res.error || '未能获取文件');
        return;
      }
      if (sideChatId === null) {
        setMainPendingAttachments((prev) => [...prev, ...res.attachments].slice(0, 4));
        const hasPdf = res.attachments.some((a) => a.mimeType === 'application/pdf');
        setMainQuickChips(
          hasPdf
            ? ['总结这份 PDF', '提取关键日程', '提取重点待办']
            : source === 'camera'
              ? ['识别记账', '提取文字', '帮我解答', '翻译内容']
              : ['帮我看看', '提取文字', '识别记账', '翻译内容']
        );
      }
      const firstPdf = res.attachments.find((a) => a.pageCount);
      if (firstPdf) {
        showToast(`已解析 ${firstPdf.pageCount} 页 PDF${firstPdf.ocrUsed ? '（含扫描页 OCR）' : ''}`);
      } else if (res.attachments.some((a) => a.ocrUsed)) {
        showToast('已自动识别图中文字');
      }
    },
    [showToast]
  );

  const handleIncomingScreenCapture = useCallback(
    (cap: { id: string; dataUrl: string; extractedText?: string; timestamp: number; needsAccessibility?: boolean }) => {
      if (cap.needsAccessibility || !cap.dataUrl) {
        navigateTab('home');
        showToast('请先开启「Zest 代操作助手」无障碍权限以支持下拉看屏');
        return;
      }
      const att: ChatAttachment = {
        id: cap.id || `cap-${Date.now()}`,
        name: `屏幕截图-${new Date(cap.timestamp || Date.now()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).replace(':', '')}.jpg`,
        mimeType: 'image/jpeg',
        size: Math.round((cap.dataUrl.length * 3) / 4),
        kind: 'image',
        dataUrl: cap.dataUrl,
        previewUrl: cap.dataUrl,
        extractedText: cap.extractedText || undefined,
        ocrUsed: Boolean(cap.extractedText),
      };
      setActiveSideChatId(null);
      setOpenPluginId(null);
      setMainPendingAttachments([att]);
      setMainQuickChips(['帮我回复', '提取文字', '记进日程', '识别记账', '翻译内容']);
      navigateTab('home');
      showToast(cap.extractedText ? '已截取当前屏幕并识文字' : '已截取当前屏幕');
    },
    [navigateTab, showToast]
  );

  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;
  const handleIncomingShareRef = useRef(handleIncomingShare);
  handleIncomingShareRef.current = handleIncomingShare;

  useEffect(() => {
    refreshPermissions();
    refreshInbox();
    refreshCalendar();

    let cancelled = false;
    const handles: Array<{ remove: () => Promise<void> }> = [];
    const register = async (p: Promise<{ remove: () => Promise<void> }>) => {
      const h = await p;
      if (cancelled) {
        h.remove().catch(() => {});
      } else {
        handles.push(h);
      }
    };
    (async () => {
      void hydrateMemoryFromNative().catch(() => {});
      const pending = await ccaBridge.consumePendingShare();
      if (!cancelled && pending.items.length > 0) handleIncomingShareRef.current(pending.items[0]);
      const pendingCap = await ccaBridge.consumePendingScreenCapture?.().catch(() => null);
      if (!cancelled && pendingCap?.item) handleIncomingScreenCapture(pendingCap.item);
      const pendingUndos = await ccaBridge.consumeLedgerUndoEvents?.().catch(() => null);
      if (!cancelled && pendingUndos?.ids?.length) setLedgerRefreshSignal((n) => n + 1);
      const pendingOpen = await ccaBridge.consumePendingOpenTab?.().catch(() => null);
      if (!cancelled && pendingOpen?.tab === 'home') {
        setProfileOpen(false);
        setOpenPluginId(null);
        setActiveSideChatId(null);
        navigateTab('home');
        void pollInbox();
      }
      const logs = await ccaBridge.consumeNotificationActions();
      if (!cancelled && logs.items.length > 0) {
        setActionLogs((prev) => [...logs.items, ...prev].slice(0, 40));
        for (const item of logs.items) handleNotificationFeedback(item);
      }

      await register(
        ccaBridge.addListener('capturedEvent', (ev) => {
          const cur = settingsRef.current;
          if (ev.source !== 'sms' && ev.source !== 'notification') return;
          if (ev.source === 'sms' && !cur.smsListenerEnabled) return;
          if (cur.filterOtp && /验证码|动态密码|动态码|校验码|verification code|OTP/i.test(`${ev.title} ${ev.body}`)) return;
          setEvents((prev) => [ev, ...prev.filter((p) => p.id !== ev.id)].slice(0, 120));

          // Always run local-only analyzer first so whitelisted payment notifications (including WeChat Pay)
          // are recorded strictly locally into SQLite WITHOUT ever touching any LLM.
          analyzePhoneEventFast(ev, cur, { backfill: false })
            .then((res) => {
              if (res.changedReminders) refreshReminders();
              if (res.changedShipments) loadShipments();
              if (res.changedLedger) setLedgerRefreshSignal((n) => n + 1);
            })
            .catch(() => {});

          // Hard privacy gate: WeChat & payment events stay strictly local.
          if (isWeChatEvent(ev) || ev.isPayment) return;
          emitHostPluginEvent({ event: 'captured', payload: ev });
          if (ev.source === 'sms') {
            emitHostPluginEvent({ event: 'sms', payload: ev });
          }
          const matched = matchesKeywords(`${ev.title} ${ev.body}`, cur.keywords, cur.filterOtp);
          if (matched.length > 0 && cur.autoSendCaptured) {
            const label = ev.source === 'sms' ? '新短信' : `新通知（${ev.app || '应用'}）`;
            sendMessageRef.current(`${label}：\n${ev.title}\n${ev.body}`, {
              sideChatId: null,
            });
          }
        })
      );
      await register(ccaBridge.addListener('shareReceived', (item) => handleIncomingShareRef.current(item)));
      await register(ccaBridge.addListener('screenCaptureReady', (cap) => handleIncomingScreenCapture(cap)));
      await register(
        ccaBridge.addListener('ledgerChanged', (ev) => {
          setLedgerRefreshSignal((n) => n + 1);
          if (ev?.action === 'open_tab') {
            setActiveSideChatId(null);
            setOpenPluginId(null);
            navigateTab('ledger');
          } else if (ev?.action === 'undo') {
            showToast('已撤销该笔自动记账');
          }
        })
      );
      await register(ccaBridge.addListener('notificationAction', (log) => {
        setActionLogs((prev) => [log, ...prev].slice(0, 40));
        handleNotificationFeedback(log);
      }));
      await register(ccaBridge.addListener('hubInbox', (item) => deliverProactiveItemsToChat([item])));
      await register(
        ccaBridge.addListener('openTab', (ev) => {
          if (ev?.tab === 'home') {
            setProfileOpen(false);
            setOpenPluginId(null);
            setActiveSideChatId(null);
            navigateTab('home');
            void pollInbox();
          }
        })
      );
      await register(
        ccaBridge.addListener('phoneAgentStatus', (ev) => {
          if (!ev?.state) return;
          if (
            ev.state === 'handoff_payment' ||
            ev.state === 'done' ||
            ev.state === 'need_user' ||
            ev.state === 'stopped' ||
            ev.state === 'error'
          ) {
            showToast(
              ev.statusText ||
                (ev.state === 'handoff_payment'
                  ? '已到付款页，请核对后亲自付款'
                  : ev.state === 'done'
                    ? '代点单已完成'
                    : '已停止代点单')
            );
          }
        })
      );
      await register(ccaBridge.addListener('updateProgress', (ev) => setUpdateProgress(ev)));
      await register(
        ccaBridge.addListener('backPressed', () => {
          const s = backStateRef.current;
          if (s.lightboxOpen) {
            setLightboxImage(null);
            return;
          }
          if (s.approvalModalOpen && pendingMcpConfirmRef.current) {
            pendingMcpConfirmRef.current.resolve(false, 'once');
            return;
          }
          if (s.messageMenuOpen) {
            setCloseMessageMenuSignal((n) => n + 1);
            return;
          }
          if (s.pluginMenuOpen) {
            setPluginMenuOpen(false);
            return;
          }
          if (s.composerMenuOpen) {
            setComposerMenuOpen(false);
            return;
          }
          if (s.modelPickerOpen) {
            setModelPickerOpen(false);
            return;
          }
          if (s.profileOpen) {
            if (s.profileView !== 'root') {
              setProfileView('root');
            } else {
              setProfileOpen(false);
            }
            return;
          }
          if (s.sidebarOpen) {
            setSidebarOpen(false);
            return;
          }
          if (s.activeSideChatId) {
            setActiveSideChatId(null);
            return;
          }
          if (s.openPluginId) {
            setPluginMenuOpen(false);
            setOpenPluginId(null);
            navigateTab('home');
            return;
          }
          if (s.tab !== 'home') {
            navigateTab('home');
            return;
          }
          const nowTs = Date.now();
          if (nowTs - lastBackAtRef.current < 2000) {
            lastBackAtRef.current = 0;
            ccaBridge.minimizeApp().catch(() => {});
          } else {
            lastBackAtRef.current = nowTs;
            showToast('再返回一次退出应用');
          }
        })
      );
    })();

    return () => {
      cancelled = true;
      for (const h of handles) h.remove().catch(() => {});
    };
  }, [deliverProactiveItemsToChat, navigateTab, refreshCalendar, refreshInbox, refreshPermissions, showToast]);

  useEffect(() => {
    if (!pluginMenuOpen && !lightboxImage && !pendingInterject) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pendingInterject) setPendingInterject(null);
      else if (lightboxImage) setLightboxImage(null);
      else if (pluginMenuOpen) setPluginMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pluginMenuOpen, lightboxImage, pendingInterject]);

  const updateSettings = (patch: Partial<CcaSettings>) => {
    const nextTheme = patch.theme;
    if (nextTheme && nextTheme !== settingsRef.current.theme && !prefersReducedMotion()) {
      const doc = document as unknown as {
        startViewTransition?: (
          arg: { update: () => void; types?: string[] } | (() => void)
        ) => unknown;
      };
      if (typeof doc.startViewTransition === 'function') {
        const apply = () => {
          flushSync(() => setSettings((prev) => ({ ...prev, ...patch })));
          document.documentElement.setAttribute('data-theme', nextTheme);
        };
        try {
          doc.startViewTransition({ update: apply, types: ['theme-fade'] });
          return;
        } catch {
          try {
            doc.startViewTransition(apply);
            return;
          } catch {
            // Fall through to standard update
          }
        }
      }
    }
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      syncProactiveToNative(undefined, { settings: next });
      return next;
    });
  };

  const handleOpenPlugin = (plugin: InstalledPlugin) => {
    setPluginMenuOpen(false);
    setActiveSideChatId(null);
    if (plugin.status === 'pending') {
      setOpenPluginId(null);
      navigateTab('approvals');
      showToast('请先批准插件权限');
      return;
    }
    setOpenPluginId(plugin.id);
  };

  const handleApproveAndOpenPlugin = (pluginId: string) => {
    clawPluginsState.approve(pluginId);
    setPluginMenuOpen(false);
    setActiveSideChatId(null);
    setOpenPluginId(pluginId);
  };

  const handleContinueTruncated = useCallback((sideId: string | null) => {
    sendMessage('请紧接你上一条未说完的内容继续输出，不要重复已写的部分。', { sideChatId: sideId });
  }, [sendMessage]);

  const handlePluginNavigate = useCallback((target: string) => {
    const clean = target.trim().replace(/^#/, '');
    if (!clean) return;
    setActiveSideChatId(null);
    if (clean.startsWith('plugin/')) {
      const targetId = clean.slice('plugin/'.length);
      const found = clawPluginsState.installed.find((p) => p.id === targetId);
      if (found) {
        if (found.status === 'pending') {
          setOpenPluginId(null);
          navigateTab('approvals');
          showToast('请先批准插件权限');
        } else {
          setOpenPluginId(found.id);
        }
      } else {
        showToast('未找到目标插件');
      }
      return;
    }
    setOpenPluginId(null);
    if (clean === 'home') navigateTab('home');
    else if (clean === 'feed') navigateTab('feed');
    else if (clean === 'tasks' || clean === 'tasks/vm' || clean === 'vm') {
      navigateTab('tasks');
    } else if (clean === 'approvals') navigateTab('approvals');
  }, [clawPluginsState.installed, navigateTab, showToast]);

  const handlePluginSendChat = useCallback((prompt: string, opts?: PluginChatOptions) => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    if (opts?.newSideChat) {
      const id = `sc-${Date.now()}`;
      const thread: SideChatThread = {
        id,
        title: trimmed.replace(/\s+/g, ' ').slice(0, 18) || '新旁聊',
        messages: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      const nextSideChats = [thread, ...sideChatsRef.current].slice(0, 30);
      sideChatsRef.current = nextSideChats;
      setSideChats(nextSideChats);
      if (opts?.switchToChat !== false) {
        activeSideChatIdRef.current = id;
        setOpenPluginId(null);
        setActiveSideChatId(id);
      }
      sendMessageRef.current(trimmed, { sideChatId: id });
      return;
    }
    if (opts?.switchToChat !== false) {
      setOpenPluginId(null);
      setActiveSideChatId(null);
      navigateTab('home');
    }
    sendMessageRef.current(trimmed, { sideChatId: null });
  }, [navigateTab]);

  const activeSideChat = activeSideChatId
    ? sideChats.find((c) => c.id === activeSideChatId) || null
    : null;
  const isMainStreaming = streamingThreadIds.includes('main');
  const isActiveSideChatStreaming = Boolean(
    activeSideChat && streamingThreadIds.includes(activeSideChat.id)
  );
  const streamingSideChatIds = streamingThreadIds.filter((k) => k !== 'main');

  const pendingPluginList = clawPluginsState.installed.filter((p) => p.status === 'pending');
  const totalPendingApprovals = pendingApprovals.length + pendingPluginList.length;
  const activeTaskCount = tasks.filter((t) => t.status === 'running' || t.status === 'waiting_approval').length;
  const openPlugin = openPluginId ? clawPluginsState.installed.find((p) => p.id === openPluginId) || null : null;

  const activeModelLabel = (() => {
    const pid = settings.activeProviderId || 'deepseek';
    if (pid === 'custom') {
      return (settings.customModelId || settings.activeModelId || '自定义模型').trim();
    }
    const preset = getProviderPreset(pid);
    const modelId = settings.activeModelId || preset.models[0]?.id || '';
    const modelMeta = getModelPreset(pid, modelId);
    return modelMeta?.name || modelId || preset.shortName;
  })();

  const hasUpdate = isRemoteNewer(appInfo, remoteUpdate);

  const openModelPicker = () => {
    refreshModels();
    setModelPickerOpen(true);
  };

  const pageTitle =
    tab === 'feed' ? '动态' : tab === 'tasks' ? '目标' : tab === 'ledger' ? '账本' : tab === 'approvals' ? '审批' : '';
  const latestMainMsg = messages[messages.length - 1];
  const isWaitingFirstToken = Boolean(
    isMainStreaming &&
      latestMainMsg &&
      latestMainMsg.role === 'assistant' &&
      !latestMainMsg.content.trim()
  );
  const globalCompanionMood: CompanionMood = isMainStreaming
    ? isWaitingFirstToken
      ? 'thinking'
      : 'speaking'
    : activeTaskCount > 0
      ? 'working'
      : 'idle';
  const companionSkin = settings.orbSkin || 'azure';
  const companionFace = settings.companionFace ?? true;
  const companionStatusLabel = isMainStreaming
    ? isWaitingFirstToken
      ? 'Zest 思考中…'
      : 'Zest 回复中…'
    : activeTaskCount > 0
      ? `${activeTaskCount} 个目标运行中`
      : '';
  const hasStreamingSideChat = streamingSideChatIds.length > 0;
  const firstStreamingSideChat = hasStreamingSideChat
    ? sideChats.find((c) => c.id === streamingSideChatIds[0]) || null
    : null;
  const firstSideLatestMsg = firstStreamingSideChat?.messages[firstStreamingSideChat.messages.length - 1];
  const isSideWaitingFirstToken = Boolean(
    firstStreamingSideChat &&
      firstSideLatestMsg &&
      firstSideLatestMsg.role === 'assistant' &&
      !firstSideLatestMsg.content.trim()
  );
  const floatingCompanionMood: CompanionMood = isMainStreaming
    ? globalCompanionMood
    : hasStreamingSideChat
      ? isSideWaitingFirstToken
        ? 'thinking'
        : 'speaking'
      : activeTaskCount > 0
        ? 'working'
        : 'idle';
  const floatingCompanionLabel = isMainStreaming
    ? companionStatusLabel
    : hasStreamingSideChat
      ? isSideWaitingFirstToken
        ? '旁聊思考中…'
        : '旁聊回复中…'
      : companionStatusLabel;
  const showFloatingCompanion =
    !openPlugin &&
    !activeSideChat &&
    tab !== 'home' &&
    (isMainStreaming || hasStreamingSideChat || activeTaskCount > 0);
  const titleKey = openPlugin
    ? `plugin-${openPlugin.id}`
    : tab === 'home'
      ? messages.length > 0
        ? 'home-chat-main'
        : 'home-empty'
      : `page-${tab}`;

  return (
    <div className="cca-shell">
      {/* Subtle misty atmospheric gradient at top of Home & Full-screen Plugin */}
      <div
        className="cca-mist-top"
        aria-hidden="true"
        style={{ opacity: openPlugin || tab === 'home' ? 1 : 0 }}
      />

      <header
        className={`cca-topbar ${!openPlugin && tab !== 'home' ? 'cca-topbar-solid' : ''}`}
        data-menu-open={pluginMenuOpen ? 'true' : undefined}
        onClick={() => pluginMenuOpen && setPluginMenuOpen(false)}
      >
        {openPlugin ? (
          <button
            type="button"
            aria-label="返回主页面"
            className="cca-circle-btn"
            onClick={(e) => {
              e.stopPropagation();
              setPluginMenuOpen(false);
              setOpenPluginId(null);
              setActiveSideChatId(null);
              navigateTab('home');
            }}
          >
            <ArrowLeft size={18} strokeWidth={2.1} />
          </button>
        ) : (
          <button
            type="button"
            aria-label="菜单"
            className="cca-circle-btn"
            onClick={(e) => {
              e.stopPropagation();
              setPluginMenuOpen(false);
              setSidebarOpen(true);
            }}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <path d="M4 6.5H14M4 11.5H14" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
            </svg>
            {(hasUpdate || totalPendingApprovals > 0) && (
              <span
                className="w-2 h-2 rounded-full bg-[var(--amber)] border border-[var(--surface)] absolute top-1.5 right-1.5"
                aria-hidden="true"
              />
            )}
          </button>
        )}

        {/* Center Identity / Title */}
        <div className="flex-1 min-w-0 flex items-center justify-center px-2">
          <div
            key={titleKey}
            className="flex items-center justify-center min-w-0 max-w-full cca-topbar-title-enter"
          >
            {openPlugin ? (
              <div className="flex items-center gap-2 min-w-0 max-w-full">
                <CompanionOrb
                  size="sm"
                  mood={globalCompanionMood}
                  skin={companionSkin}
                  showFace={companionFace}
                  calm={globalCompanionMood === 'idle'}
                />
                <span className="font-semibold text-[15px] text-[var(--text)] truncate">
                  {openPlugin.name}
                </span>
              </div>
            ) : tab === 'home' && messages.length > 0 ? (
              <div className="flex items-center gap-2 min-w-0 max-w-full">
                <CompanionOrb
                  size="sm"
                  mood={globalCompanionMood}
                  skin={companionSkin}
                  showFace={companionFace}
                  calm={globalCompanionMood === 'idle'}
                />
                <span className="font-semibold text-[15px] text-[var(--text)] truncate">
                  Zest
                </span>
                {globalCompanionMood !== 'idle' && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[10.5px] font-medium shrink-0">
                    {globalCompanionMood === 'thinking'
                      ? '思考中'
                      : globalCompanionMood === 'speaking'
                        ? '回复中'
                        : '运行中'}
                  </span>
                )}
              </div>
            ) : pageTitle ? (
              <span className="font-semibold text-[16px] text-[var(--text)]">{pageTitle}</span>
            ) : null}
          </div>
        </div>

        {/* Right Action */}
        <div className="relative flex items-center justify-end min-w-[38px]">
          {openPlugin ? (
            <>
              <button
                type="button"
                aria-label="插件操作"
                className="cca-circle-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setPluginMenuOpen((v) => !v);
                }}
              >
                <MoreHorizontal size={18} />
              </button>
              {pluginMenuMounted && (
                <>
                  {typeof document !== 'undefined' && createPortal(
                    <div
                      className="fixed inset-0 z-[70] bg-transparent pointer-events-auto"
                      aria-hidden="true"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        setPluginMenuOpen(false);
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPluginMenuOpen(false);
                      }}
                    />,
                    document.body
                  )}
                  <div
                    className="cca-card cca-popover p-1.5 min-w-[144px] flex flex-col absolute right-0 top-[44px] z-[85]"
                    data-origin="top-right"
                    data-state={pluginMenuActive ? 'open' : 'closed'}
                    onClick={(e) => e.stopPropagation()}
                  >
                  <button
                    type="button"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
                    onClick={() => {
                      setPluginMenuOpen(false);
                      setPluginReloadNonce((n) => n + 1);
                      clawPluginsState.syncNow();
                      showToast('已刷新');
                    }}
                  >
                    <RefreshCw size={15} className="text-[var(--text-muted)]" />
                    刷新插件
                  </button>
                  {listPluginSnapshotsSync(openPlugin.id).length > 0 && (
                    <button
                      type="button"
                      className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
                      onClick={() => {
                        const res = rollbackLocalPluginSync(openPlugin.id);
                        setPluginMenuOpen(false);
                        if (res.ok) {
                          setPluginReloadNonce((n) => n + 1);
                          clawPluginsState.syncNow();
                          showToast(`已回退至上一版（v${res.plugin?.version || ''}）`);
                        } else {
                          showToast('没有可回滚的历史版本');
                        }
                      }}
                    >
                      <History size={15} className="text-[var(--amber)]" />
                      回退上一版
                    </button>
                  )}
                  <button
                    type="button"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
                    onClick={() => {
                      setPluginMenuOpen(false);
                      setOpenPluginId(null);
                      navigateTab('home');
                    }}
                  >
                    <MessageCircle size={15} className="text-[var(--text-muted)]" />
                    回到对话
                  </button>
                  <button
                    type="button"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--danger)] border-t border-[var(--border)] mt-1 pt-2.5 cca-card-press"
                    onClick={() => {
                      const id = openPlugin.id;
                      setPluginMenuOpen(false);
                      setOpenPluginId(null);
                      clawPluginsState.remove(id);
                    }}
                  >
                    <Trash2 size={15} />
                    删除插件
                  </button>
                  </div>
                </>
              )}
            </>
          ) : tab === 'home' && messages.length > 0 ? (
            <button
              type="button"
              aria-label="新对话"
              className="cca-circle-btn"
              onClick={() => handleClearMessages(null)}
            >
              <SquarePen size={16} />
            </button>
          ) : activeTaskCount > 0 && tab !== 'tasks' && !showFloatingCompanion ? (
            <button
              type="button"
              className="px-2.5 py-1.5 rounded-full bg-[var(--ok-soft)] text-[var(--ok)] border-0 text-[12px] font-semibold flex items-center gap-1.5 cca-pop-in cca-card-press"
              onClick={() => {
                navigateTab('tasks');
              }}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--ok)] cca-live-dot" />
              运行中
            </button>
          ) : (
            <span className="w-[38px]" aria-hidden="true" />
          )}
        </div>
      </header>

      <main className="cca-main" onClick={() => pluginMenuOpen && setPluginMenuOpen(false)}>
        {openPlugin ? (
          <div
            key={`plugin-${openPlugin.id}`}
            className="flex-1 min-h-0 flex flex-col cca-page-enter"
            data-dir="fade"
          >
            <PluginFrame
              key={`${openPlugin.id}:${pluginReloadNonce}`}
              plugin={openPlugin}
              mode="page"
              theme={settings.theme}
              settings={settings}
              events={events}
              installedPlugins={clawPluginsState.installed}
              reminders={reminders}
              tasks={tasks}
              collectedPickups={collectedPickups}
              onToast={showToast}
              onRefreshInbox={refreshInbox}
              onSendChat={handlePluginSendChat}
              onNavigate={handlePluginNavigate}
              onRefreshReminders={refreshReminders}
              onRefreshPlans={refreshPlans}
              onRefreshPickups={async () => { await loadShipments(); }}
              onMarkPickupCollected={(eventId, code) => {
                const keys = [eventId, ...(code ? [code, `PICKUP-${code.trim().toUpperCase()}`] : [])];
                setCollectedPickups((prev) => Array.from(new Set([...prev, ...keys])));
                markPickupCollectedHub(settingsRef.current, { eventId, code, trackingNo: code })
                  .then(() => { loadShipments(); })
                  .catch(() => {});
              }}
              onRefreshTasks={refreshTasks}
              subscribeHostEvents={subscribeHostPluginEvents}
            />
          </div>
        ) : (
          <div
            key={tab}
            className="cca-page-enter flex-1 min-h-0 flex flex-col"
            data-dir={tabDir}
          >
            {tab === 'home' && (
              <HomeView
                messages={messages}
                draft={mainDraft}
                onDraftChange={setMainDraft}
                pendingAttachments={mainPendingAttachments}
                onPendingAttachmentsChange={setMainPendingAttachments}
                onNativePickMedia={(src) => { void handleNativePickMedia(src, null); }}
                quickChips={mainQuickChips}
                onQuickChipClick={(chip) => {
                  const atts = mainPendingAttachments;
                  setMainQuickChips([]);
                  setMainPendingAttachments([]);
                  sendMessage(chip, { sideChatId: null, attachments: atts });
                }}
                onDismissQuickChips={() => setMainQuickChips([])}
                taskMode={mainTaskMode}
                onTaskModeChange={setMainTaskMode}
                isStreaming={isMainStreaming}
                runningTasksCount={activeTaskCount}
                menuOpen={composerMenuOpen}
                onMenuOpenChange={setComposerMenuOpen}
                onPreviewImage={(url, alt) => setLightboxImage({ url, alt })}
                onSendMessage={(text, opts) => sendMessage(text, { ...opts, sideChatId: null })}
                onCreateMission={handleCreateMission}
                onAbortStream={() => handleAbortStream(null)}
                onClearMessages={() => handleClearMessages(null)}
                onMarkActionExecuted={(msgId, actionKey) =>
                  handleMarkActionExecuted(null, msgId, actionKey)
                }
                onRejectAction={(msgId, actionKey) =>
                  handleMarkActionRejected(null, msgId, actionKey)
                }
                onActionExecutedSuccess={refreshAfterAction}
                onProactiveAction={handleProactiveMessageAction}
                onRecallMessage={(msgId) => handleRecallMessage(null, msgId)}
                onRegenerateMessage={(msgId) => handleRegenerateMessage(null, msgId)}
                onEditResendMessage={(msgId, newText, atts, replyTo) =>
                  handleEditResendMessage(null, msgId, newText, atts, replyTo)
                }
                onMessageMenuOpenChange={setMessageMenuOpen}
                closeMessageMenuSignal={closeMessageMenuSignal}
                installedPlugins={clawPluginsState.installed}
                onOpenPlugin={handleOpenPlugin}
                onApproveAndOpenPlugin={handleApproveAndOpenPlugin}
                onContinueTruncated={() => handleContinueTruncated(null)}
                events={events}
                calendarEvents={calendarEvents}
                pendingShare={pendingShare}
                onDismissShare={() => setPendingShare(null)}
                onJumpTab={(target) => {
                  navigateTab(target);
                }}
                pendingApprovalsCount={totalPendingApprovals}
                settings={settings}
                activeModelLabel={activeModelLabel}
                onOpenModelPicker={openModelPicker}
                neteaseEnabled={isNativeAndroid && cloudConnectors.find((c) => c.id === 'netease-music')?.access !== 'off'}
                onOpenNotificationSettings={() => ccaBridge.openNotificationListenerSettings()}
                onToast={showToast}
              />
            )}

            {tab === 'feed' && (
              <FeedView
                briefing={briefing}
                briefingRunning={briefingRunning}
                onRunBriefing={handleRunBriefing}
                events={events}
                calendarEvents={calendarEvents}
                reminders={reminders}
                completedCalendarKeys={completedCalendarKeys}
                onCompleteCalendarEvent={(calKey) => {
                  setCompletedCalendarKeys((prev) =>
                    prev.includes(calKey) ? prev : [calKey, ...prev].slice(0, 200)
                  );
                  showToast(
                    '已完成该日程',
                    {
                      label: '撤销',
                      onAction: () => {
                        setCompletedCalendarKeys((prev) => prev.filter((k) => k !== calKey));
                        setToast(null);
                      },
                    },
                    2600
                  );
                }}
                onCompleteReminder={async (id, isRecurring) => {
                  try {
                    const res = await completeReminder(settingsRef.current, id, true);
                    if (res.advanced && res.item) {
                      const nextItem = res.item;
                      setReminders((prev) => prev.map((r) => (r.id === id ? nextItem : r)));
                      showToast('本次已完成，已排到下一次');
                    } else {
                      setReminders((prev) => prev.map((r) => (r.id === id ? { ...r, status: 'done' } : r)));
                      showToast(isRecurring ? '已完成本次提醒' : '好啦，划掉这件事');
                    }
                  } catch {
                    setReminders((prev) => prev.map((r) => (r.id === id ? { ...r, status: 'done' } : r)));
                    showToast('好啦，划掉这件事');
                  }
                }}
                onDeleteReminder={async (id) => {
                  setReminders((prev) => prev.filter((r) => r.id !== id));
                  await deleteReminder(settingsRef.current, id).catch(() => {});
                  showToast('已删除提醒');
                }}
                plans={plans}
                onAddPlan={async (payload) => {
                  const title = payload.title.trim();
                  if (!title) return;
                  try {
                    await createPlan(settingsRef.current, { ...payload, title, source: 'manual' });
                    await refreshPlans();
                    showToast(`已加入计划：「${title}」`);
                  } catch {
                    const nowTs = Date.now();
                    setPlans((prev) => [
                      {
                        id: `plan-local-${nowTs}-${Math.random().toString(36).slice(2, 6)}`,
                        title,
                        timeframe: payload.timeframe,
                        note: payload.note,
                        priority: 'normal',
                        status: 'active',
                        source: 'manual',
                        createdAt: nowTs,
                        updatedAt: nowTs,
                      },
                      ...prev,
                    ]);
                    showToast(`已加入计划：「${title}」`);
                  }
                }}
                onTogglePlan={async (id, nextStatus) => {
                  const nowTs = Date.now();
                  setPlans((prev) =>
                    prev.map((p) =>
                      p.id === id
                        ? {
                            ...p,
                            status: nextStatus,
                            updatedAt: nowTs,
                            ...(nextStatus === 'done' ? { completedAt: nowTs } : { completedAt: undefined }),
                          }
                        : p
                    )
                  );
                  await togglePlan(settingsRef.current, id, nextStatus).catch(() => {});
                  showToast(nextStatus === 'done' ? '计划已完成，干得漂亮' : '已放回近期计划');
                }}
                onDeletePlan={async (id) => {
                  setPlans((prev) => prev.filter((p) => p.id !== id));
                  await deletePlan(settingsRef.current, id).catch(() => {});
                  showToast('已删除计划');
                }}
                builtinPlugins={builtinPlugins}
                collectedPickups={collectedPickups}
                shipments={shipments}
                onRefreshShipments={async () => {
                  try {
                    await refreshShipments(settingsRef.current);
                    await loadShipments();
                  } catch {}
                }}
                onAddShipment={async (payload) => {
                  try {
                    const res = await addShipment(settingsRef.current, { ...payload, source: 'manual' });
                    if (res.item?.id || res.item?.trackingNo) {
                      setCollectedPickups((prev) =>
                        prev.filter((x) => x !== res.item.id && x !== res.item.trackingNo)
                      );
                    }
                    await loadShipments();
                    showToast(
                      res.item?.pickupCode
                        ? `已添加取件码 ${res.item.pickupCode}`
                        : res.item?.latestTrace
                          ? `已添加：${res.item.statusLabel}`
                          : `已添加 ${res.item?.label || res.item?.trackingNo}`
                    );
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : '添加失败');
                  }
                }}
                onMarkPickupCollected={(id, code) => {
                  setCollectedPickups((prev) => (prev.includes(id) ? prev : [...prev, id]));
                  markPickupCollectedHub(settingsRef.current, {
                    eventId: id,
                    code,
                    trackingNo: code,
                  })
                    .then(() => {
                      loadShipments();
                      refreshReminders();
                      refreshProactiveConfig();
                    })
                    .catch(() => {});
                  showToast('已标记取件，不再重复催啦', undefined, 1400);
                }}
                tasks={tasks}
                onSendPrompt={(prompt) => {
                  setActiveSideChatId(null);
                  sendMessage(prompt, { sideChatId: null });
                }}
                onJumpTab={(target, sec) => {
                  if (target === 'feed' && (sec === 'inbox' || sec === 'notify')) {
                    setLinkSection(sec);
                    setProfileView('connectors');
                    setProfileOpen(true);
                    return;
                  }
                  navigateTab(target);
                }}
                onRefreshInbox={refreshInbox}
                onToast={showToast}
              />
            )}

            {tab === 'tasks' && (
              <TasksView
                tasks={tasks}
                onRefreshTasks={refreshTasks}
                onCreateMission={handleCreateMission}
                onSendResultToChat={(msg) => {
                  setActiveSideChatId(null);
                  sendMessage(msg, { sideChatId: null });
                }}
                settings={settings}
                onToast={showToast}
              />
            )}

            {tab === 'ledger' && (
              <LedgerView
                refreshSignal={ledgerRefreshSignal}
                settings={settings}
                onToast={showToast}
              />
            )}

            {tab === 'approvals' && (
              <ApprovalsView
                pending={pendingApprovals}
                history={approvalHistory}
                pendingPlugins={pendingPluginList}
                onRefresh={() => {
                  refreshApprovals();
                  clawPluginsState.syncNow();
                }}
                onApprovePlugin={clawPluginsState.approve}
                onRejectPlugin={clawPluginsState.reject}
                settings={settings}
                onToast={showToast}
              />
            )}
          </div>
        )}
      </main>

      {/* dsh-Go style collapsible floating companion pill when active off Home */}
      <FloatingCompanion
        visible={showFloatingCompanion}
        mood={floatingCompanionMood}
        skin={companionSkin}
        showFace={companionFace}
        label={floatingCompanionLabel}
        onPress={() => {
          if (isMainStreaming) {
            setActiveSideChatId(null);
            navigateTab('home');
          } else if (streamingSideChatIds.length > 0) {
            setActiveSideChatId(streamingSideChatIds[0]);
          } else {
            navigateTab('tasks');
          }
        }}
      />

      {/* Floating Pure-Icon 4-Tab Pill Dock (hidden inside full-screen plugins) */}
      {!openPlugin && (
        <div className="cca-dock-wrap">
          <nav className="cca-dock" role="tablist" aria-label="主导航">
            <span
              className="cca-dock-indicator"
              aria-hidden="true"
              style={{
                transform: `translate3d(${Math.max(0, TAB_ORDER.indexOf(tab)) * 100}%, 0, 0)`,
              }}
            />
            <button
              type="button"
              role="tab"
              aria-label="主聊天"
              aria-selected={tab === 'home'}
              className="cca-dock-tab"
              onClick={() => {
                setActiveSideChatId(null);
                navigateTab('home');
              }}
            >
              <MessageCircle size={20} strokeWidth={1.9} />
              {unreadProactiveCount > 0 && tab !== 'home' && (
                <span className="cca-tab-dot" aria-label="有新的主动提醒消息" />
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-label="动态"
              aria-selected={tab === 'feed'}
              className="cca-dock-tab"
              onClick={() => navigateTab('feed')}
            >
              <Newspaper size={20} strokeWidth={1.9} />
            </button>
            <button
              type="button"
              role="tab"
              aria-label="目标"
              aria-selected={tab === 'tasks'}
              className="cca-dock-tab"
              onClick={() => navigateTab('tasks')}
            >
              <SquareCheck size={20} strokeWidth={1.9} />
            </button>
            <button
              type="button"
              role="tab"
              aria-label="审批"
              aria-selected={tab === 'approvals'}
              className="cca-dock-tab"
              onClick={() => navigateTab('approvals')}
            >
              <LayoutGrid size={20} strokeWidth={1.9} />
              {totalPendingApprovals > 0 && <span className="cca-tab-dot" aria-label="待审批" />}
            </button>
          </nav>
        </div>
      )}

      <SideChatWindow
        sideChat={activeSideChat}
        isStreaming={isActiveSideChatStreaming}
        canEscapeClose={!sidebarOpen && !modelPickerOpen && !profileOpen && !lightboxImage && !pendingInterject && !messageMenuOpen && !pendingMcpConfirm}
        events={events}
        calendarEvents={calendarEvents}
        settings={settings}
        activeModelLabel={activeModelLabel}
        onClose={() => setActiveSideChatId(null)}
        onOpenDrawer={() => setSidebarOpen(true)}
        onNewSideChat={handleNewSideChat}
        onDeleteSideChat={handleDeleteSideChat}
        onClearMessages={(id) => handleClearMessages(id)}
        onSendMessage={(sideId, text, opts) =>
          sendMessage(text, { ...opts, sideChatId: sideId })
        }
        onAbortStream={(sideId) => handleAbortStream(sideId)}
        onMarkActionExecuted={(sideId, msgId, actionKey) =>
          handleMarkActionExecuted(sideId, msgId, actionKey)
        }
        onRejectAction={(sideId, msgId, actionKey) =>
          handleMarkActionRejected(sideId, msgId, actionKey)
        }
        onActionExecutedSuccess={refreshAfterAction}
        onRecallMessage={(sideId, msgId) => handleRecallMessage(sideId, msgId)}
        onRegenerateMessage={(sideId, msgId) => handleRegenerateMessage(sideId, msgId)}
        onEditResendMessage={(sideId, msgId, newText, atts, replyTo) =>
          handleEditResendMessage(sideId, msgId, newText, atts, replyTo)
        }
        onMessageMenuOpenChange={setMessageMenuOpen}
        closeMessageMenuSignal={closeMessageMenuSignal}
        installedPlugins={clawPluginsState.installed}
        onOpenPlugin={handleOpenPlugin}
        onApproveAndOpenPlugin={handleApproveAndOpenPlugin}
        onContinueTruncated={(sideId) => handleContinueTruncated(sideId)}
        onPreviewImage={(url, alt) => setLightboxImage({ url, alt })}
        onOpenModelPicker={openModelPicker}
        onToast={showToast}
      />

      <SidebarDrawer
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        tab={tab}
        activeSideChatId={activeSideChatId}
        openPluginId={openPlugin?.id || null}
        activeModelLabel={activeModelLabel}
        pendingApprovalsCount={totalPendingApprovals}
        hasUpdate={hasUpdate}
        clawPlugins={clawPluginsState.installed}
        syncingPlugins={clawPluginsState.syncing}
        sideChats={sideChats}
        streamingSideChatIds={streamingSideChatIds}
        onSelectTab={(nextTab) => {
          setOpenPluginId(null);
          setActiveSideChatId(null);
          navigateTab(nextTab);
        }}
        onOpenModelPicker={openModelPicker}
        onOpenConnectors={() => {
          setProfileView('connectors');
          setProfileOpen(true);
        }}
        onOpenSettings={() => {
          checkForUpdate(false);
          setProfileView('root');
          setProfileOpen(true);
        }}
        onSyncPlugins={clawPluginsState.syncNow}
        onOpenPlugin={handleOpenPlugin}
        onNewSideChat={handleNewSideChat}
        onSelectSideChat={(id) => {
          setOpenPluginId(null);
          setActiveSideChatId(id);
        }}
        onDeleteSideChat={handleDeleteSideChat}
      />

      <ProfileSheet
        open={profileOpen}
        initialView={profileView}
        onViewChange={setProfileView}
        settings={settings}
        onUpdateSettings={updateSettings}
        proactiveConfig={proactiveConfig}
        proactiveStatus={proactiveStatus}
        onSaveProactiveConfig={async (patch) => {
          setProactiveConfig((prev) => ({ ...prev, ...patch }));
          try {
            const res = await saveProactiveConfig(settingsRef.current, patch);
            if (res.config) setProactiveConfig((prev) => ({ ...prev, ...res.config }));
            refreshProactiveConfig();
          } catch {
            showToast('保存主动提醒设置失败');
          }
        }}
        onTriggerProactiveScene={async (scene: ProactiveSceneId) => {
          try {
            const res = await triggerProactiveScene(settingsRef.current, scene);
            showToast(res.message || (res.triggered ? '已发送提醒' : '当前无需提醒'));
            if (res.triggered) {
              pollInbox();
            }
          } catch (err) {
            showToast(err instanceof Error ? err.message : '触发失败');
          }
        }}
        briefingConfig={briefingConfig}
        onSaveBriefingConfig={async (patch) => {
          setBriefingConfig((prev) => ({ ...prev, ...patch }));
          await saveBriefingConfig(settingsRef.current, patch).catch(() => {});
        }}
        briefingRunning={briefingRunning}
        onRunBriefing={handleRunBriefing}
        cloudConnectors={cloudConnectors}
        onRefreshConnectors={refreshConnectors}
        onSaveCloudConnectors={async (items) => {
          setCloudConnectors(items);
          try {
            const res = await saveConnectors(settingsRef.current, items);
            if (Array.isArray(res?.items) && res.items.length > 0) {
              setCloudConnectors(mergeCloudConnectors(res.items, DEFAULT_CLOUD_CONNECTORS));
            }
            showToast('已保存');
          } catch {
            showToast('已保存在本地，连接 Hub 后将同步');
          }
        }}
        linkSection={linkSection}
        onLinkSectionChange={setLinkSection}
        permissions={permissions}
        onRefreshPermissions={refreshPermissions}
        events={events}
        onRefreshInbox={refreshInbox}
        onClearInbox={async () => {
          await ccaBridge.clearCapturedEvents();
          setEvents([]);
          showToast('已清空');
        }}
        actionLogs={actionLogs}
        shareHistory={shareHistory}
        onClearShareHistory={() => setShareHistory([])}
        calendarEvents={calendarEvents}
        onRefreshCalendar={refreshCalendar}
        onRefreshShipments={loadShipments}
        onSendPrompt={sendMessage}
        models={models}
        activeModelLabel={activeModelLabel}
        onOpenModelPicker={() => {
          setProfileOpen(false);
          openModelPicker();
        }}
        appInfo={appInfo}
        remoteUpdate={remoteUpdate}
        hasUpdate={hasUpdate}
        updateChecking={updateChecking}
        updateProgress={updateProgress}
        onCheckUpdate={() => checkForUpdate(true)}
        onInstallUpdate={handleInstallUpdate}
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

      {pendingInterject && (
        <div
          className="fixed inset-0 z-[92] flex items-center justify-center px-5"
          style={{ background: 'rgba(15, 23, 42, 0.42)', backdropFilter: 'blur(4px)' }}
          role="dialog"
          aria-modal="true"
          aria-label="确认是否插话"
          onClick={() => setPendingInterject(null)}
        >
          <div
            className="cca-card w-full max-w-[340px] p-5 flex flex-col gap-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="t-heading text-[16px]">Zest 正在回复中</div>
            <div className="text-[13px] text-[var(--text-muted)] leading-relaxed">
              当前回答尚未完成，是否立即打断并插话发送？
            </div>
            {(pendingInterject.text || pendingInterject.attachments?.length) && (
              <div className="text-[12.5px] bg-[var(--surface-elevated)] text-[var(--text)] rounded-xl px-3 py-2 line-clamp-3 break-words">
                {pendingInterject.text || `含 ${pendingInterject.attachments?.length || 0} 个附件`}
              </div>
            )}
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                className="cca-btn-ghost flex-1 py-2 text-[13px]"
                onClick={() => setPendingInterject(null)}
              >
                继续等待
              </button>
              <button
                type="button"
                className="cca-btn-primary flex-1 py-2 text-[13px]"
                onClick={() => {
                  const p = pendingInterject;
                  setPendingInterject(null);
                  p.onConfirmClear?.();
                  const stillStreaming = activeStreamsRef.current.has(p.sideChatId ?? 'main');
                  sendMessage(p.text, {
                    attachments: p.attachments,
                    sideChatId: p.sideChatId,
                    replyTo: p.replyTo,
                    interject: stillStreaming,
                    confirmedInterject: true,
                  });
                }}
              >
                确认插话
              </button>
            </div>
          </div>
        </div>
      )}

      <ApprovalCardModal
        pending={pendingMcpConfirm}
        onApprove={(editedArgs, scope) => {
          const p = pendingMcpConfirmRef.current;
          if (!p) return;
          p.resolve(editedArgs ? { approved: true, editedArgs } : true, scope || 'once');
        }}
        onReject={() => {
          const p = pendingMcpConfirmRef.current;
          if (!p) return;
          p.resolve(false, 'once');
        }}
      />

      {lightboxImage && (
        <div
          className="cca-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="图片预览"
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            aria-label="关闭预览"
            className="w-10 h-10 rounded-full bg-white/15 border-0 text-white flex items-center justify-center fixed top-5 right-5 z-[96]"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxImage(null);
            }}
          >
            <X size={20} />
          </button>
          <img
            src={lightboxImage.url}
            alt={lightboxImage.alt || '预览图片'}
            className="max-w-full max-h-[86dvh] rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {toastMounted && renderedToast && (
        <div
          className="cca-toast"
          role="status"
          aria-live="polite"
          data-state={toastActive ? 'open' : 'closed'}
          data-placement={tab === 'home' || Boolean(activeSideChatId) ? 'composer' : 'dock'}
        >
          <span>{renderedToast.text}</span>
          {renderedToast.actionLabel && renderedToast.onAction && (
            <button
              type="button"
              className="cca-toast-action"
              onClick={renderedToast.onAction}
            >
              {renderedToast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default App;
