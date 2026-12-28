export type ThemeMode = 'dark' | 'light';

export type OrbSkinId = 'citrus' | 'yuzu' | 'blood' | 'mint' | 'azure' | 'deepy' | 'peach';

export type CompanionMood =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'working'
  | 'happy'
  | 'error';

export type TabId = 'home' | 'feed' | 'tasks' | 'ledger' | 'approvals';

export interface SideChatThread {
  id: string;
  title: string;
  messages: ChatMessage[];
  sessionNonce?: number;
  createdAt: number;
  updatedAt: number;
}

export type LinkSectionId = 'notify' | 'inbox' | 'share' | 'calendar';

export interface ThinkingStep {
  id: string;
  kind: 'think' | 'tool' | 'link' | 'status';
  label: string;
  detail?: string;
  status: 'running' | 'done' | 'interrupted';
  startedAt: number;
  endedAt?: number;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'file';
  dataUrl?: string;
  previewUrl?: string;
  workspacePath?: string;
  extractedText?: string;
  pageCount?: number;
  ocrUsed?: boolean;
}

export type CcaAction =
  | {
      type: 'alarm';
      hour: number;
      minute: number;
      message: string;
      days?: number[];
      skipUi?: boolean;
    }
  | {
      type: 'timer';
      seconds: number;
      message: string;
    }
  | {
      type: 'calendar_create';
      title: string;
      description?: string;
      location?: string;
      startIso: string;
      endIso?: string;
    }
  | {
      type: 'notify';
      title: string;
      body: string;
      delayMinutes?: number;
      urgent?: boolean;
      deepLinkUrl?: string;
      deepLinkLabel?: string;
    }
  | {
      type: 'deeplink';
      label: string;
      url: string;
      fallbackUrl?: string;
    }
  | {
      type: 'remind_track';
      title: string;
      dueAt: string;
      leadMinutes?: number[];
      note?: string;
      urgent?: boolean;
      repeat?: ReminderRepeat;
      category?: ProactiveCategory;
    }
  | {
      type: 'remind_update';
      id?: string;
      matchTitle?: string;
      title?: string;
      dueAt?: string;
      leadMinutes?: number[];
      note?: string;
      urgent?: boolean;
      repeat?: ReminderRepeat;
      category?: ProactiveCategory;
    }
  | {
      type: 'remind_complete';
      id?: string;
      title?: string;
    }
  | {
      type: 'remind_delete';
      id?: string;
      title?: string;
    }
  | {
      type: 'plan_add';
      title: string;
      timeframe?: string;
      note?: string;
      priority?: 'normal' | 'high';
    }
  | {
      type: 'plan_update';
      id?: string;
      matchTitle?: string;
      title?: string;
      timeframe?: string;
      note?: string;
      priority?: 'normal' | 'high';
    }
  | {
      type: 'plan_complete';
      title: string;
      id?: string;
    }
  | {
      type: 'plan_delete';
      id?: string;
      title?: string;
    }
  | {
      type: 'pickup_add';
      kind?: 'parcel' | 'locker' | 'food' | 'shipment';
      trackingNo?: string;
      pickupCode?: string;
      carrierName?: string;
      station?: string;
      deadline?: string;
      label?: string;
      note?: string;
    }
  | {
      type: 'pickup_collect';
      id?: string;
      pickupCode?: string;
      trackingNo?: string;
    }
  | {
      type: 'proactive_config';
      enabled?: boolean;
      quietHoursEnabled?: boolean;
      quietStart?: string;
      quietEnd?: string;
      morningWeatherEnabled?: boolean;
      morningWeatherTime?: string;
      weatherCity?: string;
      rainAlertEnabled?: boolean;
      coldFrontEnabled?: boolean;
      departureAlertEnabled?: boolean;
      bedtimeEnabled?: boolean;
      bedtimeTime?: string;
      lunchEnabled?: boolean;
      lunchTime?: string;
      anniversaryEnabled?: boolean;
      parcelInstantEnabled?: boolean;
      parcelFollowupEnabled?: boolean;
      parcelFollowupTime?: string;
      hydrationEnabled?: boolean;
      hydrationIntervalMinutes?: number;
      hydrationStart?: string;
      hydrationEnd?: string;
      briefingEnabled?: boolean;
      briefingMorningTime?: string;
      briefingEveningTime?: string;
      summary?: string;
    }
  | {
      type: 'amap_route';
      destination: string;
      origin?: string;
      mode?: 'driving' | 'transit' | 'walking' | 'bicycling';
      dlat?: number;
      dlon?: number;
      slat?: number;
      slon?: number;
      label?: string;
      detail?: string;
    }
  | {
      type: 'ride_hail';
      provider?: 'didi' | 'amap';
      platform?: PhoneOrderPlatform;
      mode?: 'agent' | 'deeplink';
      destination: string;
      origin?: string;
      rideType?: string;
      dlat?: number;
      dlon?: number;
      slat?: number;
      slon?: number;
      label?: string;
      detail?: string;
      maxSteps?: number;
    }
  | {
      type: 'media_control';
      action: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'open_netease';
      query?: string;
      label?: string;
      detail?: string;
    }
  | {
      type: 'phone_order';
      brand: string;
      store?: string;
      item: string;
      specs?: string;
      channel?: 'auto' | 'app' | 'delivery' | 'taobao_flash' | 'wechat_miniprogram';
      platform?: PhoneOrderPlatform;
      miniProgramName?: string;
      appPackage?: string;
      deepLinkUrl?: string;
      label?: string;
      detail?: string;
      maxSteps?: number;
    }
  | {
      type: 'phone_task';
      goal: string;
      appName?: string;
      platform?: PhoneOrderPlatform;
      appPackage?: string;
      deepLinkUrl?: string;
      miniProgramName?: string;
      label?: string;
      detail?: string;
      maxSteps?: number;
    }
  | {
      type: 'memory_save';
      category?: MemoryCategory;
      key?: string;
      content: string;
      pinned?: boolean;
    }
  | {
      type: 'memory_forget';
      query: string;
      id?: string;
    }
  | {
      type: 'plugin_save';
      id: string;
      name: string;
      description?: string;
      version?: string;
      icon?: string;
      placement?: 'card' | 'page';
      permissions?: CCAPermission[];
      html: string;
    }
  | {
      type: 'ledger_add';
      direction?: 'expense' | 'income';
      amount: number;
      merchant?: string;
      category?: LedgerCategory;
      account?: string;
      note?: string;
      occurredAt?: number | string;
    }
  | {
      type: 'agenda_publish';
      items: Array<{
        title: string;
        startTime: string;
        endTime?: string;
        location?: string;
        bring?: string[];
        note?: string;
        kind?: 'event' | 'deadline' | 'task';
        priority?: 'normal' | 'high';
        leadMinutes?: number;
      }>;
      replace?: boolean;
    }
  | {
      type: 'plugin_delete';
      id: string;
    };

export type LedgerCategory =
  | '餐饮'
  | '交通出行'
  | '购物'
  | '日用百货'
  | '娱乐休闲'
  | '住房水电'
  | '医疗健康'
  | '学习办公'
  | '人情转账'
  | '其他';

export interface LedgerEntry {
  id: string;
  direction: 'expense' | 'income';
  amountCents: number;
  amount: number;
  merchant: string;
  category: LedgerCategory;
  account?: string;
  note?: string;
  source: 'notification' | 'sms' | 'chat' | 'manual';
  rawHash?: string;
  occurredAt: number;
  createdAt: number;
}

export interface LedgerCategorySummary {
  category: LedgerCategory;
  amountCents: number;
  ratio: number;
}

export interface LedgerSummary {
  expenseCents: number;
  incomeCents: number;
  balanceCents: number;
  count: number;
  categories: LedgerCategorySummary[];
}

export type MemoryCategory = 'preference' | 'profile' | 'address' | 'schedule' | 'relation' | 'habit' | 'other';

export interface MemoryFactItem {
  id: string;
  category: MemoryCategory;
  key?: string;
  content: string;
  pinned?: boolean;
  source: 'chat' | 'manual';
  createdAt: number;
  updatedAt: number;
}

export interface MemoryEpisodeSummary {
  id: string;
  title: string;
  summary: string;
  keywords: string[];
  messageCount: number;
  createdAt: number;
}

export interface LocalMemoryStore {
  version: number;
  userProfile: string;
  soulPersona: string;
  facts: MemoryFactItem[];
  episodes: MemoryEpisodeSummary[];
  updatedAt: number;
}

export interface ModelPresetItem {
  id: string;
  name: string;
  supportsVision?: boolean;
  supportsTools?: boolean;
  isGuiSpecialist?: boolean;
  reasoning?: boolean;
  recommended?: boolean;
  note?: string;
}

export interface ModelProviderPreset {
  id: string;
  name: string;
  shortName: string;
  baseUrl: string;
  keyPlaceholder: string;
  keyGuideUrl?: string;
  description: string;
  models: ModelPresetItem[];
}

export interface LlmRuntimeConfig {
  providerId: string;
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  supportsVision?: boolean;
  supportsTools?: boolean;
  reasoning?: boolean;
  reasoningEffort?: 'auto' | 'none' | 'low' | 'high' | 'max';
  protocol?: PhoneAgentProtocol;
}

export interface McpToolDefinition {
  serverId: string;
  serverName: string;
  connectorId: string;
  toolName: string;
  openAiName: string;
  description: string;
  parameters: Record<string, unknown>;
  sensitive: boolean;
  entryUrl: string;
  entryHeaders?: Record<string, string>;
}

export type ToolConfirmDecision =
  | boolean
  | {
      approved: boolean;
      editedArgs?: Record<string, unknown>;
    };

export interface PendingMcpConfirm {
  id: string;
  toolName: string;
  serverName: string;
  args: Record<string, unknown>;
  reason: string;
  confirmMode?: 'creation' | 'mcp';
  actionContext?: {
    sideId: string | null;
    messageId: string;
    actionIndex: number;
    action: CcaAction;
  };
  resolve: (decision: ToolConfirmDecision, scope?: 'once' | 'session') => void;
}

export type PhoneTaskType = 'food_order' | 'ride_hail' | 'general';

export type PhoneOrderPlatform =
  | 'auto'
  | 'meituan'
  | 'meituan_waimai'
  | 'taobao_flash'
  | 'eleme'
  | 'brand_app'
  | 'wechat_miniprogram'
  | 'didi'
  | 'amap_taxi'
  | 'amap'
  | 'meituan_taxi'
  | 't3'
  | 'caocao'
  | 'wechat_didi'
  | 'jd'
  | 'taobao'
  | 'ctrip'
  | '12306'
  | 'dianping'
  | 'fliggy';

export type PhoneAgentProtocol = 'auto' | 'som' | 'autoglm';

export interface PhoneAgentAdvancedModelConfig {
  enabled: boolean;
  modelRef?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  protocol?: PhoneAgentProtocol;
}

export interface StartPhoneAgentOptions {
  hubUrl?: string;
  token?: string;
  modelOverride?: string;
  normalModel?: {
    baseUrl: string;
    apiKey?: string;
    model: string;
    protocol?: PhoneAgentProtocol;
  };
  advancedModel?: PhoneAgentAdvancedModelConfig;
  sessionId?: string;
  taskType?: PhoneTaskType;
  brand: string;
  store?: string;
  item: string;
  specs?: string;
  goal?: string;
  origin?: string;
  destination?: string;
  rideType?: string;
  dlat?: number;
  dlon?: number;
  channel?: 'auto' | 'app' | 'delivery' | 'taobao_flash' | 'wechat_miniprogram';
  platform?: PhoneOrderPlatform;
  miniProgramName?: string;
  appPackage?: string;
  deepLinkUrl?: string;
  maxSteps?: number;
}

export interface PhoneAgentStatusEvent {
  active?: boolean;
  sessionId?: string;
  state: 'starting' | 'running' | 'handoff_payment' | 'done' | 'need_user' | 'stopped' | 'error' | string;
  statusText?: string;
  reason?: string;
  brand?: string;
  step?: number;
  maxSteps?: number;
  guardrailTriggered?: boolean;
  timestamp?: number;
}

export interface NowPlayingInfo {
  ok: boolean;
  hasSession?: boolean;
  playing?: boolean;
  title?: string;
  artist?: string;
  album?: string;
  packageName?: string;
  appName?: string;
  isNetease?: boolean;
  durationMs?: number;
  positionMs?: number;
  needsNotificationListener?: boolean;
  error?: string;
}

export interface ShipmentItem {
  id: string;
  trackingNo: string;
  carrierCode: string;
  carrierName: string;
  kind?: 'parcel' | 'locker' | 'food' | 'shipment';
  label?: string;
  status: 'shipped' | 'in_transit' | 'out_for_delivery' | 'arrived' | 'signed' | 'exception' | string;
  statusLabel: string;
  latestTrace?: string;
  latestTime?: string;
  pickupCode?: string;
  station?: string;
  deadline?: string;
  smsEventId?: string;
  traces?: Array<{ time: string; context: string }>;
  source?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ConnectorContextSection {
  id: string;
  title: string;
  text: string;
}

export interface PhoneLocation {
  ok: boolean;
  lat?: number;
  lng?: number;
  wgsLat?: number;
  wgsLng?: number;
  accuracy?: number;
  timestamp?: number;
  provider?: string;
  coordSystem?: 'gcj02' | 'wgs84';
  error?: string;
}

export interface AmapRouteModeSummary {
  mode: 'driving' | 'transit' | 'walking' | 'bicycling';
  label: string;
  distanceMeters?: number;
  durationSeconds?: number;
  taxiCostYuan?: number;
  transitCostYuan?: number;
  trafficLights?: number;
  tollsYuan?: number;
  summary: string;
  steps?: string[];
  deepLinkUrl: string;
  fallbackUrl: string;
}

export interface AmapPoiItem {
  name: string;
  address: string;
  distanceMeters?: number;
  rating?: string;
  cost?: string;
  tel?: string;
  lat?: number;
  lng?: number;
  deepLinkUrl: string;
  fallbackUrl: string;
}

export interface AmapAutoResult {
  ok: boolean;
  configured: boolean;
  kind?: 'route' | 'poi' | 'weather' | 'fallback';
  needsLocation?: boolean;
  originName?: string;
  originLat?: number;
  originLng?: number;
  destinationName?: string;
  destinationAddress?: string;
  destinationLat?: number;
  destinationLng?: number;
  city?: string;
  routes?: AmapRouteModeSummary[];
  pois?: AmapPoiItem[];
  weatherSummary?: string;
  summaryText?: string;
  error?: string;
}

export type ProactiveCategory =
  | 'schedule'
  | 'weather'
  | 'sleep'
  | 'parcel'
  | 'health'
  | 'bill'
  | 'travel'
  | 'food'
  | 'briefing'
  | 'habit'
  | 'general'
  | 'other';

export type ReminderRepeat = 'none' | 'daily' | 'weekdays' | 'weekends' | 'weekly' | 'monthly';

export type ProactiveSceneId =
  | 'morning_weather'
  | 'departure_check'
  | 'rain_alert'
  | 'parcel_followup'
  | 'bedtime'
  | 'lunch'
  | 'anniversary'
  | 'hydration'
  | 'briefing_morning'
  | 'briefing_evening';

export interface ProactiveConfig {
  enabled: boolean;
  quietHoursEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  morningWeatherEnabled: boolean;
  morningWeatherTime: string;
  weatherCity: string;
  rainAlertEnabled: boolean;
  coldFrontEnabled?: boolean;
  departureAlertEnabled?: boolean;
  bedtimeEnabled: boolean;
  bedtimeTime: string;
  lunchEnabled?: boolean;
  lunchTime?: string;
  anniversaryEnabled?: boolean;
  parcelInstantEnabled: boolean;
  parcelFollowupEnabled: boolean;
  parcelFollowupTime: string;
  hydrationEnabled: boolean;
  hydrationIntervalMinutes: number;
  hydrationStart: string;
  hydrationEnd: string;
  scheduleEnabled: boolean;
  travelAndBillEnabled: boolean;
  customNotes?: string;
}

export interface ProactiveStatus {
  pendingParcelsCount: number;
  activeRemindersCount: number;
  weatherSource: 'qweather' | 'amap' | 'open-meteo' | 'none' | string;
  locationCity: string;
  lastRainCheckAt: number;
}

export interface ProactiveReminder {
  id: string;
  title: string;
  dueAt: number;
  leadMinutes: number[];
  source: 'chat' | 'calendar' | 'sms' | 'manual' | 'auto';
  category?: ProactiveCategory;
  repeat?: ReminderRepeat;
  pickupCode?: string;
  station?: string;
  note?: string;
  urgent?: boolean;
  deepLinkUrl?: string;
  deepLinkLabel?: string;
  status: 'active' | 'done';
  createdAt: number;
  updatedAt: number;
}

export interface PlanItem {
  id: string;
  title: string;
  timeframe?: string;
  note?: string;
  priority?: 'normal' | 'high';
  status: 'active' | 'done';
  source: 'chat' | 'manual';
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface ResolvedLinkPreview {
  url: string;
  finalUrl: string;
  siteName: string;
  kind: 'video' | 'article' | 'repo' | 'social' | 'web';
  title: string;
  author?: string;
  description?: string;
  content?: string;
  image?: string;
  duration?: string;
  stats?: string;
  hasTranscript?: boolean;
  ok: boolean;
  error?: string;
}

export interface ChatReplyQuote {
  messageId: string;
  role: 'user' | 'assistant';
  excerpt: string;
}

export type ProactiveActionMode = 'reminder' | 'habit' | 'phase_check' | 'scene';

export type ProactiveResolvedAction =
  | 'done'
  | 'snooze'
  | 'mute'
  | 'habit_accept'
  | 'habit_reject'
  | 'phase_done'
  | 'phase_delay';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: number;
  streaming?: boolean;
  error?: boolean;
  statusHint?: string;
  thinking?: string;
  thinkingSteps?: ThinkingStep[];
  thinkingStartedAt?: number;
  thinkingDurationMs?: number;
  thinkingDone?: boolean;
  interrupted?: boolean;
  interjected?: boolean;
  truncated?: boolean;
  proactive?: boolean;
  proactiveCategory?: ProactiveCategory;
  proactiveTitle?: string;
  proactiveReminderId?: string;
  proactiveActionMode?: ProactiveActionMode;
  proactiveResolvedAction?: ProactiveResolvedAction;
  attachments?: ChatAttachment[];
  links?: ResolvedLinkPreview[];
  actions?: CcaAction[];
  executedActionKeys?: string[];
  rejectedActionKeys?: string[];
  replyTo?: ChatReplyQuote;
}

export interface CapturedEvent {
  id: string;
  source: 'sms' | 'notification';
  app: string;
  packageName?: string;
  title: string;
  body: string;
  timestamp: number;
  matchedKeywords?: string[];
  noLlm?: boolean;
  isPayment?: boolean;
}

export interface SharedItem {
  id: string;
  subject?: string;
  text: string;
  timestamp: number;
  source?: string;
  attachments?: ChatAttachment[];
}

export interface ScreenCaptureItem {
  id: string;
  dataUrl: string;
  extractedText?: string;
  timestamp: number;
  needsAccessibility?: boolean;
}

export interface CalendarEventItem {
  id: string;
  title: string;
  location?: string;
  description?: string;
  startMs: number;
  endMs: number;
  allDay?: boolean;
}

export interface NotificationActionLog {
  id: string;
  notificationId: number;
  action:
    | 'done'
    | 'snooze'
    | 'dismiss'
    | 'mute'
    | 'habit_accept'
    | 'habit_reject'
    | 'phase_done'
    | 'phase_delay'
    | 'opened';
  title: string;
  reminderId?: string;
  actionMode?: string;
  timestamp: number;
}

export interface AppDeepLinkItem {
  id: string;
  name: string;
  url: string;
  fallbackUrl?: string;
  note?: string;
}

export interface CCAModelOption {
  ref: string;
  id: string;
  name: string;
  provider: string;
  providerName: string;
  reasoning?: boolean;
}

export interface CcaSettings {
  // Multi-provider direct API settings (zero OpenClaw / zero Hub)
  activeProviderId: string;
  activeModelId: string;
  providerKeys: Record<string, string>;
  customBaseUrl: string;
  customModelId: string;
  visionProviderId?: string;
  visionModelId?: string;
  reasoningEffort?: 'auto' | 'none' | 'low' | 'high' | 'max';
  memoryAutoSave: boolean;
  maxHistoryTurns: number;
  updateUrl: string;
  updateToken: string;
  // Legacy optional fields kept for component type compatibility
  baseUrl: string;
  hubUrl: string;
  token: string;
  model: string;
  selectedModel: string;
  phoneAgentAdvancedEnabled?: boolean;
  phoneAgentProviderId?: string;
  phoneAgentModelRef?: string;
  phoneAgentApiBaseUrl?: string;
  phoneAgentApiKey?: string;
  phoneAgentCustomModel?: string;
  phoneAgentProtocol?: PhoneAgentProtocol;
  sessionKey: string;
  systemPrompt: string;
  smsListenerEnabled: boolean;
  notifListenerEnabled: boolean;
  filterOtp: boolean;
  autoSendCaptured: boolean;
  backgroundAgent: boolean;
  proactiveCalendarReminders: boolean;
  proactiveChatReminders: boolean;
  autoInstallPlugins: boolean;
  keywords: string[];
  autoSendShare: boolean;
  theme: ThemeMode;
  orbSkin: OrbSkinId;
  companionFace: boolean;
}

export type CCAPermission =
  | 'assistant'
  | 'notify'
  | 'deeplink'
  | 'calendar.read'
  | 'calendar.write'
  | 'inbox.read'
  | 'alarm'
  | 'reminders'
  | 'agenda'
  | 'tasks'
  | 'plugins.bridge';

export interface RemotePlugin {
  id: string;
  name: string;
  description: string;
  version: string;
  placement: 'card' | 'page';
  permissions: CCAPermission[];
  subscriptions?: string[];
  capabilities?: string[];
  dataSchema?: string;
  icon?: string;
  author: string;
  updatedAt: number;
  html: string;
}

export interface EcosystemEvent {
  id: string;
  topic: string;
  sourcePluginId?: string;
  payload: unknown;
  at: number;
}

export interface EcosystemPluginSummary {
  id: string;
  name: string;
  description: string;
  version: string;
  placement: 'card' | 'page';
  icon?: string;
  permissions: CCAPermission[];
  subscriptions: string[];
  capabilities: string[];
  dataSchema?: string;
  dataPath: string;
  updatedAt: number;
}

export interface EcosystemSnapshot {
  plugins: EcosystemPluginSummary[];
  activeRemindersCount: number;
  runningTasksCount: number;
  updatedAt: number;
}

export interface HubStreamEvent {
  event: string;
  data: unknown;
}

export interface InstalledPlugin extends RemotePlugin {
  status: 'active' | 'pending' | 'disabled';
  approvedPermissions: CCAPermission[];
  installedAt: number;
}

export interface HubFeedItem {
  id: string;
  title: string;
  body: string;
  deliverAt?: number | string;
  receivedAt: number;
  category?: ProactiveCategory;
  deepLinkUrl?: string;
  deepLinkLabel?: string;
  reminderId?: string;
  actionMode?: ProactiveActionMode;
  urgent?: boolean;
}

export interface CcaTaskStep {
  id: string;
  label: string;
  status: 'running' | 'done' | 'error';
  detail?: string;
  at: number;
}

export interface CcaTask {
  id: string;
  title: string;
  goal: string;
  status: 'running' | 'waiting_approval' | 'done' | 'failed' | 'cancelled';
  autoPush?: boolean;
  steps: CcaTaskStep[];
  result?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface SentinelApproval {
  id: string;
  source: 'sentinel' | 'openclaw';
  actionType: 'payment' | 'purchase' | 'message' | 'delete' | 'external_api' | 'exec' | string;
  title: string;
  summary: string;
  target?: string;
  details?: string;
  risk: 'high' | 'medium';
  taskId?: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  scope?: 'once' | 'session';
  createdAt: number;
  resolvedAt?: number;
}

export interface MemoryFiles {
  user: string;
  memory: string;
  soul: string;
  identity: string;
}

export interface BriefingConfig {
  enabled: boolean;
  morningTime: string;
  eveningTime: string;
  includeTasks: boolean;
  includeEvents: boolean;
  includeMemory: boolean;
}

export interface BriefingItem {
  id: string;
  kind: 'morning' | 'evening' | 'manual';
  title: string;
  summary: string;
  generatedAt: number;
}

export interface CloudConnectorItem {
  id: string;
  name: string;
  category: string;
  access: 'off' | 'read' | 'approve' | 'auto';
  account?: string;
  note?: string;
  config?: Record<string, string>;
}

export interface McpTestResult {
  ok: boolean;
  message: string;
  serverName?: string;
  toolCount?: number;
  tools?: string[];
}

export interface McpConnectorGuide {
  id: string;
  badgeLabel: string;
  portalUrl: string;
  portalLabel: string;
  steps: string[];
  examplePrompts: string[];
  keyField?: string;
  keyLabel?: string;
  keyPlaceholder?: string;
  zeroKey?: boolean;
  supportsAmapReuse?: boolean;
  defaultUrl?: string;
  defaultEnableAccess?: 'approve' | 'auto';
  extraNote?: string;
}

export interface PermissionsStatus {
  native: boolean;
  notifications: boolean;
  smsRead: boolean;
  smsReceive: boolean;
  notificationListener: boolean;
  calendarRead: boolean;
  calendarWrite: boolean;
  exactAlarm: boolean;
  location: boolean;
  accessibility: boolean;
}

export interface CustomPluginItem {
  id: string;
  name: string;
  description: string;
  kind: 'prompt' | 'deeplink';
  payload: string;
  enabled: boolean;
}

export interface CcaAppInfo {
  packageName: string;
  versionName: string;
  versionCode: number;
  lastUpdateTime: number;
  canInstallPackages: boolean;
}

export interface RemoteAppUpdate {
  available: boolean;
  versionName?: string;
  versionCode?: number;
  size?: number;
  builtAt?: number;
  sha256?: string;
  notes?: string;
  downloadPath?: string;
}

export interface UpdateProgressEvent {
  status: 'downloading' | 'verifying' | 'installing' | 'error';
  percent: number;
  received: number;
  total: number;
}

export interface BuiltinPluginMeta {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  order: number;
}
