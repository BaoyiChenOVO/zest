import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import type {
  CalendarEventItem,
  CapturedEvent,
  ChatAttachment,
  HubFeedItem,
  CcaAppInfo,
  LedgerEntry,
  LedgerSummary,
  LocalMemoryStore,
  MemoryEpisodeSummary,
  MemoryFactItem,
  NotificationActionLog,
  NowPlayingInfo,
  PermissionsStatus,
  PhoneAgentStatusEvent,
  PhoneLocation,
  ProactiveActionMode,
  ProactiveCategory,
  ScreenCaptureItem,
  SharedItem,
  StartPhoneAgentOptions,
  UpdateProgressEvent,
} from '../types/cca';

export interface OpenClawStreamOptions {
  requestId: string;
  baseUrl: string;
  token: string;
  bodyJson: string;
  modelOverride?: string;
}

export interface ScheduleNotificationOptions {
  id: number;
  title: string;
  body: string;
  delaySeconds: number;
  urgent: boolean;
  deepLinkUrl?: string;
  deepLinkLabel?: string;
  reminderId?: string;
  actionMode?: ProactiveActionMode;
  category?: ProactiveCategory;
  deliverToChat?: boolean;
  feedId?: string;
}

export interface CreateCalendarOptions {
  title: string;
  description?: string;
  location?: string;
  startMs: number;
  endMs: number;
}

export interface NativeHttpResponse {
  ok: boolean;
  status: number;
  headers?: Record<string, string>;
  text: string;
  error?: string;
}

export interface DirectLlmStreamOptions {
  requestId: string;
  url: string;
  apiKey?: string;
  headers?: Record<string, string>;
  bodyJson: string;
}

export interface CcaBridgePlugin {
  nativeHttpRequest(options: {
    url: string;
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  }): Promise<NativeHttpResponse>;
  llmChatStream(options: DirectLlmStreamOptions): Promise<{ started: boolean }>;
  llmAbortStream(options: { requestId: string }): Promise<{ aborted: boolean }>;
  syncProactiveConfig(options: {
    config: Record<string, unknown>;
    qweatherKey?: string;
    qweatherHost?: string;
    amapKey?: string;
    lat?: number;
    lng?: number;
    llmUrl?: string;
    llmApiKey?: string;
    llmModel?: string;
    voiceSkill?: string;
    briefingConfig?: Record<string, unknown>;
    calendarEvents?: Array<Record<string, unknown>>;
    plans?: Array<Record<string, unknown>>;
    anniversaries?: Array<Record<string, unknown>>;
  }): Promise<{ ok: boolean }>;
  syncLocalParcels(options: { items: Array<Record<string, unknown>> }): Promise<{ ok: boolean }>;
  syncLocalReminders(options: { items: Array<Record<string, unknown>> }): Promise<{ ok: boolean }>;
  triggerProactiveScene(options: { scene: string }): Promise<{ ok: boolean; triggered?: boolean; message?: string }>;
  isIgnoringBatteryOptimizations(): Promise<{ ignoring: boolean }>;
  openBatteryOptimizationSettings(): Promise<void>;

  // SQLite + FTS5 local database (memory + ledger)
  dbGetMemoryStore(): Promise<LocalMemoryStore & { ftsMode?: string; migratedV1?: boolean }>;
  dbUpsertMemoryFact(options: { fact: MemoryFactItem }): Promise<{ ok: boolean }>;
  dbDeleteMemoryFact(options: { id?: string; query?: string }): Promise<{ ok: boolean; removedCount: number }>;
  dbAppendEpisode(options: { episode: MemoryEpisodeSummary }): Promise<{ ok: boolean }>;
  dbSaveMemoryMeta(options: { userProfile?: string; soulPersona?: string; markMigrated?: boolean }): Promise<{ ok: boolean }>;
  dbImportMemoryStore(options: { store: LocalMemoryStore; replaceAll?: boolean }): Promise<{ ok: boolean }>;
  dbSearchMemory(options: { query: string; limit?: number }): Promise<{ ftsMode?: string; facts: MemoryFactItem[]; episodes: MemoryEpisodeSummary[] }>;
  dbGetStats(): Promise<{ ftsMode: string; factsCount: number; episodesCount: number; ledgerCount: number }>;

  dbAddLedgerEntry(options: { entry: Partial<LedgerEntry>; dedup?: boolean }): Promise<{ ok: boolean; deduplicated?: boolean; entry?: LedgerEntry }>;
  dbUpdateLedgerEntry(options: { id: string; patch: Partial<LedgerEntry> }): Promise<{ ok: boolean }>;
  dbDeleteLedgerEntry(options: { id: string }): Promise<{ ok: boolean }>;
  dbQueryLedger(options: { startMs?: number; endMs?: number; category?: string; direction?: string; keyword?: string; limit?: number }): Promise<{ items: LedgerEntry[] }>;
  dbGetLedgerSummary(options: { startMs?: number; endMs?: number }): Promise<LedgerSummary>;

  // Phase 2 & 3 native stubs (implemented in subsequent steps)
  recognizeText?(options: { dataUrl: string }): Promise<{ ok: boolean; text: string; blocks?: Array<Record<string, unknown>>; error?: string }>;
  extractPdfText?(options: { dataUrl?: string; uri?: string; maxPages?: number }): Promise<{ ok: boolean; text: string; title?: string; pageCount?: number; extractedPages?: number; ocrPages?: number; truncated?: boolean; error?: string }>;
  pickMedia?(options: { source: 'camera' | 'gallery' | 'file'; multiple?: boolean }): Promise<{ ok: boolean; cancelled?: boolean; attachments: ChatAttachment[]; error?: string }>;
  requestAddQuickTile?(): Promise<{ ok: boolean; message?: string }>;
  consumePendingScreenCapture?(): Promise<{ item?: ScreenCaptureItem | null }>;
  showLedgerNotification?(options: { entryId: string; title: string; body: string }): Promise<{ ok: boolean }>;
  consumeLedgerUndoEvents?(): Promise<{ ids: string[] }>;

  openclawHealth(options: { baseUrl: string; token: string }): Promise<{
    ok: boolean;
    status: number;
    message: string;
  }>;
  openclawChatStream(options: OpenClawStreamOptions): Promise<{ started: boolean }>;
  openclawAbortStream(options: { requestId: string }): Promise<{ aborted: boolean }>;

  getPermissionsStatus(): Promise<PermissionsStatus>;
  requestNotificationPermission(): Promise<{ granted: boolean }>;
  requestSmsPermissions(): Promise<{ granted: boolean }>;
  requestCalendarPermissions(): Promise<{ granted: boolean }>;
  requestLocationPermission(): Promise<{ granted: boolean }>;
  getCurrentLocation(options?: { timeoutMs?: number; maxAgeMs?: number }): Promise<PhoneLocation>;
  getNowPlaying(): Promise<NowPlayingInfo>;
  controlMedia(options: { action: 'play' | 'pause' | 'toggle' | 'next' | 'previous' }): Promise<{ ok: boolean; error?: string; needsNotificationListener?: boolean }>;
  showBigCodeNotification(options: {
    id?: number;
    brand: string;
    code: string;
    detail?: string;
    deepLinkUrl?: string;
    deepLinkLabel?: string;
    label?: string;
  }): Promise<{ ok: boolean; id?: number }>;
  isNotificationListenerEnabled(): Promise<{ enabled: boolean }>;
  openNotificationListenerSettings(): Promise<void>;
  isAccessibilityEnabled(): Promise<{
    enabled: boolean;
    running: boolean;
    androidVersion?: number;
    supportsScreenshot?: boolean;
  }>;
  openAccessibilitySettings(): Promise<void>;
  startPhoneAgent(options: StartPhoneAgentOptions): Promise<{
    ok: boolean;
    sessionId?: string;
    needsAccessibility?: boolean;
    message?: string;
  }>;
  stopPhoneAgent(options?: { reason?: string }): Promise<{ ok: boolean }>;
  getPhoneAgentState(): Promise<PhoneAgentStatusEvent>;
  openExactAlarmSettings(): Promise<void>;
  openAppSettings(): Promise<void>;

  scheduleNotification(options: ScheduleNotificationOptions): Promise<{
    scheduled: boolean;
    id: number;
    fireAt: number;
  }>;
  openDeepLink(options: { url: string; fallbackUrl?: string }): Promise<{
    opened: boolean;
    usedFallback?: boolean;
  }>;
  consumeNotificationActions(): Promise<{ items: NotificationActionLog[] }>;
  consumePendingOpenTab?(): Promise<{ tab?: string | null; reminderId?: string | null }>;

  getRecentSms(options: { limit: number }): Promise<{ items: CapturedEvent[] }>;
  getCapturedEvents(): Promise<{ items: CapturedEvent[] }>;
  clearCapturedEvents(): Promise<void>;

  consumePendingShare(): Promise<{ items: SharedItem[] }>;

  configureHub(options: {
    baseUrl: string;
    token: string;
    enabled: boolean;
    proactiveSms?: boolean;
    proactiveCalendar?: boolean;
    filterOtp?: boolean;
    keywords?: string[];
  }): Promise<void>;
  syncContextNow(): Promise<{ ok: boolean; delivered: number }>;
  pollHubNow(): Promise<{ delivered: number }>;
  getHubFeed(): Promise<{ items: HubFeedItem[] }>;
  clearHubFeed(): Promise<void>;

  setSystemBarsTheme(options: { theme: 'light' | 'dark' }): Promise<void>;
  minimizeApp(): Promise<{ ok: boolean }>;
  getAppInfo(): Promise<CcaAppInfo>;
  openInstallPermissionSettings(): Promise<void>;
  downloadAndInstallApk(options: {
    url: string;
    token: string;
    expectedSha256?: string;
  }): Promise<{ ok: boolean; needsPermission?: boolean; sha256?: string; message?: string }>;

  listCalendarEvents(options: { daysAhead: number }): Promise<{ items: CalendarEventItem[] }>;
  createCalendarEvent(options: CreateCalendarOptions): Promise<{ created: boolean; id?: string }>;
  setAlarm(options: {
    hour: number;
    minute: number;
    message: string;
    days?: number[];
    skipUi?: boolean;
  }): Promise<{ ok: boolean; skippedUi?: boolean }>;
  setTimer(options: {
    seconds: number;
    message: string;
    skipUi?: boolean;
  }): Promise<{ ok: boolean }>;

  addListener(
    eventName: 'llmChunk',
    listener: (data: { requestId: string; chunk: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'llmDone',
    listener: (data: { requestId: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'llmError',
    listener: (data: { requestId: string; message: string; status?: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'openclawChunk',
    listener: (data: { requestId: string; chunk: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'openclawDone',
    listener: (data: { requestId: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'openclawError',
    listener: (data: { requestId: string; message: string; status?: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'capturedEvent',
    listener: (event: CapturedEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'shareReceived',
    listener: (item: SharedItem) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'notificationAction',
    listener: (item: NotificationActionLog) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'hubInbox',
    listener: (item: HubFeedItem) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'updateProgress',
    listener: (ev: UpdateProgressEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'backPressed',
    listener: (data: { at: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'phoneAgentStatus',
    listener: (ev: PhoneAgentStatusEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'screenCaptureReady',
    listener: (item: ScreenCaptureItem) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'ledgerChanged',
    listener: (data: { action: string; entryId?: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'openTab',
    listener: (data: { tab: string; reminderId?: string }) => void
  ): Promise<PluginListenerHandle>;
  hapticFeedback?(options?: { style?: 'light' | 'medium' | 'heavy' }): Promise<{ ok: boolean }>;
  copyToClipboard?(options: { text: string }): Promise<{ ok: boolean }>;
}

export const isNativeAndroid = Capacitor.getPlatform() === 'android';

export const isIosSafari =
  !isNativeAndroid &&
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent || '') ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

const WEB_CALENDAR_STORAGE_KEY = 'zest.web.calendar.v1';

function loadWebCalendar(): CalendarEventItem[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(WEB_CALENDAR_STORAGE_KEY) : null;
    const arr = raw ? (JSON.parse(raw) as CalendarEventItem[]) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveWebCalendar(items: CalendarEventItem[]) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WEB_CALENDAR_STORAGE_KEY, JSON.stringify(items.slice(0, 100)));
    }
  } catch {}
}

function formatIcsUtc(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

function downloadIcsEvent(opts: { title: string; description?: string; location?: string; startMs: number; endMs: number }) {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Zest//Personal Assistant//CN',
    'BEGIN:VEVENT',
    `UID:zest-${Date.now()}@zest.app`,
    `DTSTAMP:${formatIcsUtc(Date.now())}`,
    `DTSTART:${formatIcsUtc(opts.startMs)}`,
    `DTEND:${formatIcsUtc(opts.endMs)}`,
    `SUMMARY:${esc(opts.title)}`,
    opts.location ? `LOCATION:${esc(opts.location)}` : '',
    opts.description ? `DESCRIPTION:${esc(opts.description)}` : '',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean).join('\r\n');
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${opts.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 24) || 'event'}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function createTimeoutController(timeoutMs: number): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  return { signal: controller.signal, clear: () => window.clearTimeout(timer) };
}

const NativeCcaBridge = registerPlugin<CcaBridgePlugin>('CcaBridge');

const noopHandle: PluginListenerHandle = {
  remove: async () => {},
};

const webListeners = new Map<string, Set<(data: unknown) => void>>();

function emitWebEvent(eventName: string, data: unknown) {
  const set = webListeners.get(eventName);
  if (!set) return;
  for (const listener of Array.from(set)) {
    try {
      listener(data);
    } catch {}
  }
}

function mapSceneCategory(scene: string): ProactiveCategory {
  switch (scene) {
    case 'morning_weather':
    case 'rain_alert':
      return 'weather';
    case 'departure_check':
      return 'travel';
    case 'bedtime':
      return 'sleep';
    case 'lunch':
    case 'hydration':
      return 'health';
    case 'parcel_followup':
      return 'parcel';
    case 'anniversary':
      return 'habit';
    case 'briefing_morning':
    case 'briefing_evening':
      return 'briefing';
    default:
      return 'general';
  }
}

function wgs84ToGcj02Web(lng: number, lat: number): [number, number] {
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) {
    return [lng, lat];
  }
  const transformLat = (x: number, y: number) => {
    let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0;
    ret += ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320.0 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0;
    return ret;
  };
  const transformLng = (x: number, y: number) => {
    let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0;
    ret += ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0;
    return ret;
  };
  const a = 6378245.0;
  const ee = 0.00669342162296594323;
  let dlat = transformLat(lng - 105.0, lat - 35.0);
  let dlng = transformLng(lng - 105.0, lat - 35.0);
  const radlat = (lat / 180.0) * Math.PI;
  let magic = Math.sin(radlat);
  magic = 1.0 - ee * magic * magic;
  const sqrtmagic = Math.sqrt(magic);
  dlat = (dlat * 180.0) / (((a * (1.0 - ee)) / (magic * sqrtmagic)) * Math.PI);
  dlng = (dlng * 180.0) / ((a / sqrtmagic) * Math.cos(radlat) * Math.PI);
  return [lng + dlng, lat + dlat];
}

export const ccaBridge: CcaBridgePlugin = isNativeAndroid
  ? NativeCcaBridge
  : {
      async openclawHealth() {
        try {
          const resp = await fetch('/api/openclaw/v1/chat/completions', {
            method: 'OPTIONS',
          });
          return {
            ok: resp.status < 500,
            status: resp.status,
            message: resp.status < 500 ? 'Web 代理可达' : `HTTP ${resp.status}`,
          };
        } catch (err) {
          return {
            ok: false,
            status: 0,
            message: err instanceof Error ? err.message : '连接失败',
          };
        }
      },
      async openclawChatStream() {
        return { started: false };
      },
      async openclawAbortStream() {
        return { aborted: true };
      },
      async getPermissionsStatus() {
        return {
          native: false,
          notifications: typeof Notification !== 'undefined' && Notification.permission === 'granted',
          smsRead: false,
          smsReceive: false,
          notificationListener: false,
          calendarRead: false,
          calendarWrite: false,
          exactAlarm: false,
          location: false,
          accessibility: false,
        };
      },
      async requestNotificationPermission() {
        if (typeof Notification !== 'undefined') {
          const res = await Notification.requestPermission();
          return { granted: res === 'granted' };
        }
        return { granted: false };
      },
      async requestSmsPermissions() {
        return { granted: false };
      },
      async requestCalendarPermissions() {
        return { granted: false };
      },
      async requestLocationPermission() {
        if (typeof navigator === 'undefined' || !navigator.geolocation) {
          return { granted: false };
        }
        return new Promise((resolve) => {
          navigator.geolocation.getCurrentPosition(
            () => resolve({ granted: true }),
            () => resolve({ granted: false }),
            { enableHighAccuracy: false, timeout: 4500, maximumAge: 60_000 }
          );
        });
      },
      async getCurrentLocation(options) {
        if (typeof navigator === 'undefined' || !navigator.geolocation) {
          return { ok: false, error: '当前环境不支持定位' };
        }
        const timeoutMs = Math.max(1500, Math.min(12_000, options?.timeoutMs ?? 5000));
        const maxAgeMs = Math.max(0, options?.maxAgeMs ?? 180_000);
        return new Promise((resolve) => {
          let settled = false;
          const timer = window.setTimeout(() => {
            if (!settled) {
              settled = true;
              resolve({ ok: false, error: '定位超时' });
            }
          }, timeoutMs + 300);
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              if (settled) return;
              settled = true;
              window.clearTimeout(timer);
              const wgsLat = pos.coords.latitude;
              const wgsLng = pos.coords.longitude;
              const [gcjLng, gcjLat] = wgs84ToGcj02Web(wgsLng, wgsLat);
              resolve({
                ok: true,
                lat: gcjLat,
                lng: gcjLng,
                wgsLat,
                wgsLng,
                accuracy: pos.coords.accuracy,
                timestamp: pos.timestamp || Date.now(),
                provider: 'browser',
                coordSystem: 'gcj02',
              });
            },
            (err) => {
              if (settled) return;
              settled = true;
              window.clearTimeout(timer);
              resolve({
                ok: false,
                error: err.code === 1 ? '未授予定位权限' : err.message || '暂时无法获取定位',
              });
            },
            { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: maxAgeMs }
          );
        });
      },
      async isNotificationListenerEnabled() {
        return { enabled: false };
      },
      async getNowPlaying() {
        return {
          ok: true,
          hasSession: false,
          playing: false,
          title: '',
          artist: '',
          appName: '网易云音乐',
          isNetease: true,
        };
      },
      async controlMedia() {
        return { ok: false, error: '请在安卓 App 中控制播放' };
      },
      async showBigCodeNotification() {
        return { ok: true };
      },
      async openNotificationListenerSettings() {},
      async isAccessibilityEnabled() {
        return { enabled: false, running: false, supportsScreenshot: false };
      },
      async openAccessibilitySettings() {},
      async startPhoneAgent() {
        return { ok: false, message: '真机代点单仅支持安卓 App（无障碍模式）' };
      },
      async stopPhoneAgent() {
        return { ok: true };
      },
      async getPhoneAgentState() {
        return { active: false, state: 'stopped' };
      },
      async openExactAlarmSettings() {},
      async openAppSettings() {},
      async scheduleNotification(options) {
        const delayMs = Math.max(0, options.delaySeconds) * 1000;
        const fireAt = Date.now() + delayMs;
        const fire = () => {
          const nowTs = Date.now();
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            try {
              new Notification(options.title, { body: options.body });
            } catch {}
          }
          if (options.deliverToChat !== false) {
            const item: HubFeedItem = {
              id: options.feedId || `web-notif-${options.id}-${Math.floor(nowTs / 60_000)}`,
              title: options.title,
              body: options.body,
              category: options.category || (options.actionMode === 'habit' ? 'habit' : 'schedule'),
              deliverAt: fireAt,
              receivedAt: nowTs,
              ...(options.deepLinkUrl ? { deepLinkUrl: options.deepLinkUrl } : {}),
              ...(options.deepLinkLabel ? { deepLinkLabel: options.deepLinkLabel } : {}),
              ...(options.reminderId ? { reminderId: options.reminderId } : {}),
              actionMode: options.actionMode || 'reminder',
              urgent: options.urgent,
            };
            emitWebEvent('hubInbox', item);
          }
        };
        if (delayMs <= 24 * 3600_000) {
          window.setTimeout(fire, delayMs === 0 ? 0 : delayMs);
        }
        return { scheduled: true, id: options.id, fireAt };
      },
      async openDeepLink(options) {
        const target =
          options.fallbackUrl && options.fallbackUrl.startsWith('http')
            ? options.fallbackUrl
            : options.url;
        const usedFallback = Boolean(options.fallbackUrl && options.fallbackUrl.startsWith('http'));
        const win = window.open(target, '_blank', 'noopener,noreferrer');
        if (!win) {
          // Safari async popup blocker fallback
          if (/^https?:\/\//i.test(target)) {
            window.location.href = target;
          } else {
            const a = document.createElement('a');
            a.href = target;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
          }
        }
        return { opened: true, usedFallback };
      },
      async consumeNotificationActions() {
        return { items: [] };
      },
      async consumePendingOpenTab() {
        return { tab: null, reminderId: null };
      },
      async getRecentSms() {
        return { items: [] };
      },
      async getCapturedEvents() {
        return { items: [] };
      },
      async clearCapturedEvents() {},
      async consumePendingShare() {
        return { items: [] };
      },
      async configureHub() {},
      async syncContextNow() {
        return { ok: true, delivered: 0 };
      },
      async pollHubNow() {
        return { delivered: 0 };
      },
      async getHubFeed() {
        return { items: [] };
      },
      async clearHubFeed() {},
      async setSystemBarsTheme() {},
      async minimizeApp() {
        return { ok: false };
      },
      async getAppInfo() {
        return {
          packageName: 'app.zest.assistant',
          versionName: '1.2.2',
          versionCode: 10,
          lastUpdateTime: Date.now(),
          canInstallPackages: false,
        };
      },
      async openInstallPermissionSettings() {},
      async downloadAndInstallApk() {
        return { ok: false, message: '请在安卓 App 中安装更新' };
      },
      async listCalendarEvents() {
        return { items: loadWebCalendar() };
      },
      async createCalendarEvent(options) {
        const list = loadWebCalendar();
        const item: CalendarEventItem = {
          id: `web-cal-${Date.now()}`,
          title: options.title,
          location: options.location,
          description: options.description,
          startMs: options.startMs,
          endMs: options.endMs,
        };
        list.unshift(item);
        saveWebCalendar(list);
        try { downloadIcsEvent(options); } catch {}
        return { created: true, id: item.id };
      },
      async setAlarm() {
        return { ok: true };
      },
      async setTimer() {
        return { ok: true };
      },
      async addListener(eventName: string, listener: (data: any) => void) {
        let set = webListeners.get(eventName);
        if (!set) {
          set = new Set();
          webListeners.set(eventName, set);
        }
        set.add(listener);
        return {
          remove: async () => {
            webListeners.get(eventName)?.delete(listener);
          },
        };
      },
      async nativeHttpRequest(options) {
        const tc = createTimeoutController(options.timeoutMs || 15_000);
        try {
          const resp = await fetch(options.url, {
            method: options.method || 'GET',
            headers: options.headers,
            body: options.body,
            signal: tc.signal,
          });
          const headers: Record<string, string> = {};
          resp.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
          return { ok: resp.ok, status: resp.status, headers, text: await resp.text() };
        } catch (err) {
          return { ok: false, status: 0, text: '', error: err instanceof Error ? err.message : 'CORS/网络错误' };
        } finally {
          tc.clear();
        }
      },
      async llmChatStream() {
        return { started: false };
      },
      async llmAbortStream() {
        return { aborted: true };
      },
      async syncProactiveConfig() {
        return { ok: true };
      },
      async syncLocalParcels() {
        return { ok: true };
      },
      async syncLocalReminders() {
        return { ok: true };
      },
      async triggerProactiveScene(options) {
        const nowTs = Date.now();
        const message = `浏览器预览模式已模拟触发：${options.scene}`;
        const item: HubFeedItem = {
          id: `web-scene-${options.scene}-${nowTs}`,
          title: `主动提醒预览 · ${options.scene}`,
          body: message,
          category: mapSceneCategory(options.scene),
          deliverAt: nowTs,
          receivedAt: nowTs,
          actionMode: 'scene',
        };
        emitWebEvent('hubInbox', item);
        return { ok: true, triggered: true, message };
      },
      async isIgnoringBatteryOptimizations() {
        return { ignoring: true };
      },
      async openBatteryOptimizationSettings() {},
      async dbGetMemoryStore() {
        return { version: 1, userProfile: '', soulPersona: '', facts: [], episodes: [], updatedAt: Date.now(), ftsMode: 'web-localStorage', migratedV1: true };
      },
      async dbUpsertMemoryFact() { return { ok: false }; },
      async dbDeleteMemoryFact() { return { ok: false, removedCount: 0 }; },
      async dbAppendEpisode() { return { ok: false }; },
      async dbSaveMemoryMeta() { return { ok: false }; },
      async dbImportMemoryStore() { return { ok: false }; },
      async dbSearchMemory() { return { ftsMode: 'web-localStorage', facts: [], episodes: [] }; },
      async dbGetStats() { return { ftsMode: 'web-localStorage', factsCount: 0, episodesCount: 0, ledgerCount: 0 }; },
      async dbAddLedgerEntry() { return { ok: false }; },
      async dbUpdateLedgerEntry() { return { ok: false }; },
      async dbDeleteLedgerEntry() { return { ok: false }; },
      async dbQueryLedger() { return { items: [] }; },
      async dbGetLedgerSummary() { return { expenseCents: 0, incomeCents: 0, balanceCents: 0, count: 0, categories: [] }; },
      async recognizeText() { return { ok: false, text: '', error: '请在安卓 App 中使用端侧中文 OCR' }; },
      async extractPdfText() { return { ok: false, text: '', error: '请在安卓 App 中使用原生 PDF 解析' }; },
      async pickMedia() { return { ok: false, cancelled: true, attachments: [] }; },
      async requestAddQuickTile() { return { ok: false, message: '请在安卓 App 中添加下拉快捷磁贴' }; },
      async consumePendingScreenCapture() { return { item: null }; },
      async showLedgerNotification() { return { ok: false }; },
      async consumeLedgerUndoEvents() { return { ids: [] }; },
      async hapticFeedback(options) {
        try {
          const style = options?.style || 'light';
          const ms = style === 'heavy' ? 18 : style === 'medium' ? 12 : 8;
          navigator.vibrate?.(ms);
        } catch {}
        return { ok: true };
      },
      async copyToClipboard(options) {
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(options.text);
            return { ok: true };
          }
          return { ok: false };
        } catch {
          return { ok: false };
        }
      },
    };
