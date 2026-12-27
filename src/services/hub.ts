/**
 * Pure on-device local store & direct external connector service for XiaoCuiCheng.
 * Replaces the remote Node Hub so every shared UI component works 100% locally with ZERO server.
 */
import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import { DEFAULT_CLOUD_CONNECTORS, DEFAULT_PROACTIVE_CONFIG } from '../data/defaults';
import { resolveActiveChatLlm } from '../data/providers';
import { testDirectMcpConnector } from './mcpClient';
import {
  loadMemoryStore,
  MEMORY_CATEGORY_LABELS,
  saveMemoryStore,
  upsertMemoryFact,
} from './memoryEngine';
import { checkForAppUpdate, type ParsedAppUpdate } from './updater';
import type {
  AmapAutoResult,
  BriefingConfig,
  BriefingItem,
  CalendarEventItem,
  CapturedEvent,
  CCAModelOption,
  CcaSettings,
  CcaTask,
  CloudConnectorItem,
  ConnectorContextSection,
  EcosystemEvent,
  EcosystemPluginSummary,
  HubFeedItem,
  MemoryCategory,
  MemoryFiles,
  PhoneLocation,
  PlanItem,
  ProactiveConfig,
  ProactiveReminder,
  ProactiveSceneId,
  ProactiveStatus,
  RemotePlugin,
  ResolvedLinkPreview,
  SentinelApproval,
  ShipmentItem,
  VmFrame,
  VmStatus,
} from '../types/cca';

const KEYS = {
  plugins: 'xcc.local.plugins',
  pluginData: 'xcc.local.pluginData',
  reminders: 'xcc.local.reminders',
  plans: 'xcc.local.plans',
  shipments: 'xcc.local.shipments',
  connectors: 'xcc.local.connectors',
  proactive: 'xcc.local.proactive',
  tasks: 'xcc.local.tasks',
  approvals: 'zest.local.approvals',
  location: 'xcc.local.location',
  briefingCfg: 'xcc.local.briefingCfg',
};

function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStore<T>(key: string, val: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

function mergeConnectors(saved: CloudConnectorItem[]): CloudConnectorItem[] {
  const map = new Map(saved.map((c) => [c.id, c]));
  return DEFAULT_CLOUD_CONNECTORS.map((def) => {
    const hit = map.get(def.id);
    return hit ? { ...def, ...hit, config: { ...(def.config || {}), ...(hit.config || {}) } } : def;
  });
}

async function nativeGet(url: string, headers: Record<string, string> = {}, timeoutMs = 10_000) {
  if (isNativeAndroid) {
    return ccaBridge.nativeHttpRequest({ url, method: 'GET', headers, timeoutMs });
  }
  const resp = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  return { ok: resp.ok, status: resp.status, text: await resp.text() };
}

export type HubConn = Pick<CcaSettings, 'hubUrl' | 'token'>;

export function hubBase(_settings: HubConn): string {
  return '';
}

export async function hubHealth(_settings: HubConn): Promise<{ ok: boolean; status: number; message: string }> {
  return { ok: true, status: 200, message: '纯手机本地模式运行中（免 Hub）' };
}

// ---------- Local Plugins ----------
export async function fetchPlugins(_settings: HubConn): Promise<{ plugins: RemotePlugin[]; errors: string[] }> {
  return { plugins: readStore<RemotePlugin[]>(KEYS.plugins, []), errors: [] };
}

export function upsertLocalPluginSync(plugin: RemotePlugin): RemotePlugin[] {
  const list = readStore<RemotePlugin[]>(KEYS.plugins, []);
  const next = [plugin, ...list.filter((p) => p.id !== plugin.id)];
  writeStore(KEYS.plugins, next);
  return next;
}

export async function deleteRemotePlugin(_settings: HubConn, id: string): Promise<{ ok: boolean }> {
  const list = readStore<RemotePlugin[]>(KEYS.plugins, []);
  writeStore(KEYS.plugins, list.filter((p) => p.id !== id));
  return { ok: true };
}

export async function fetchPluginData(_settings: HubConn, id: string): Promise<{ ok: boolean; data: Record<string, unknown>; updatedAt: number }> {
  const all = readStore<Record<string, Record<string, unknown>>>(KEYS.pluginData, {});
  return { ok: true, data: all[id] || {}, updatedAt: Date.now() };
}

export interface SavePluginDataPayload {
  data?: Record<string, unknown>;
  key?: string;
  value?: unknown;
  remove?: boolean;
  appendItem?: unknown;
  dedupeKey?: string;
  maxItems?: number;
}

export async function savePluginData(_settings: HubConn, id: string, payload: SavePluginDataPayload): Promise<{ ok: boolean; updatedAt: number }> {
  const all = readStore<Record<string, Record<string, unknown>>>(KEYS.pluginData, {});
  const cur = { ...(all[id] || {}) };
  if (payload.data && typeof payload.data === 'object') {
    all[id] = payload.data;
  } else if (payload.key) {
    if (payload.remove) {
      delete cur[payload.key];
    } else if ('appendItem' in payload && payload.appendItem !== undefined) {
      const list = Array.isArray(cur[payload.key]) ? [...(cur[payload.key] as unknown[])] : [];
      const item = payload.appendItem;
      if (payload.dedupeKey && item && typeof item === 'object') {
        const dv = (item as Record<string, unknown>)[payload.dedupeKey];
        if (!list.some((x) => x && typeof x === 'object' && (x as Record<string, unknown>)[payload.dedupeKey!] === dv)) {
          list.unshift(item);
        }
      } else {
        list.unshift(item);
      }
      cur[payload.key] = payload.maxItems ? list.slice(0, payload.maxItems) : list;
    } else {
      cur[payload.key] = payload.value;
    }
    all[id] = cur;
  }
  writeStore(KEYS.pluginData, all);
  return { ok: true, updatedAt: Date.now() };
}

export async function fetchEcosystem(_settings: HubConn): Promise<{ plugins: EcosystemPluginSummary[]; events: EcosystemEvent[] }> {
  return { plugins: [], events: [] };
}

export async function emitEcosystemEvent(_settings: HubConn, payload: { topic: string; sourcePluginId?: string; payload?: unknown; notifyAssistant?: boolean }) {
  return { ok: true, event: { id: `eco-${Date.now()}`, topic: payload.topic, payload: payload.payload, at: Date.now() }, queued: false };
}

export function connectHubStream(
  _settings: HubConn,
  _onEvent: (evt: { event: string; data: unknown }) => void,
  _onStatus?: (connected: boolean) => void
): () => void {
  return () => {};
}

// ---------- Inbox & Context ----------
export async function fetchInbox(_settings: HubConn): Promise<{ items: HubFeedItem[] }> {
  if (isNativeAndroid) {
    const res = await ccaBridge.getHubFeed();
    return { items: res.items || [] };
  }
  return { items: [] };
}

export async function ackInbox(_settings: HubConn, _id: string): Promise<{ ok: boolean }> {
  return { ok: true };
}

export async function postPhoneEvent(_settings: HubConn, _event: CapturedEvent, _process = true) {
  return { ok: true, created: [] };
}

export async function batchPostPhoneEvents(_settings: HubConn, _events: CapturedEvent[], _backfill?: boolean) {
  return { ok: true, added: 0 };
}

export async function syncCalendarContext(_settings: HubConn, _events: CalendarEventItem[]) {
  return { ok: true };
}

// ---------- Reminders & Native Alarms ----------
function syncRemindersNative(items: ProactiveReminder[]) {
  if (!isNativeAndroid) return;
  ccaBridge.syncLocalReminders({
    items: items.map((r) => ({
      id: r.id,
      title: r.title,
      note: r.note || '',
      dueAt: r.dueAt,
      status: r.status,
      urgent: Boolean(r.urgent),
      repeat: r.repeat || 'none',
    })),
  }).catch(() => {});
}

export async function fetchReminders(_settings: HubConn): Promise<{ items: ProactiveReminder[]; reminders: ProactiveReminder[] }> {
  const items = readStore<ProactiveReminder[]>(KEYS.reminders, []);
  return { items, reminders: items };
}

export async function createReminder(
  _settings: HubConn,
  input: Omit<ProactiveReminder, 'id' | 'status' | 'createdAt' | 'updatedAt'> & { status?: 'active' }
): Promise<{ ok: boolean; item: ProactiveReminder }> {
  const list = readStore<ProactiveReminder[]>(KEYS.reminders, []);
  const now = Date.now();
  const item: ProactiveReminder = {
    ...input,
    id: `rem-${now}-${Math.random().toString(36).slice(2, 6)}`,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
  const next = [item, ...list];
  writeStore(KEYS.reminders, next);
  syncRemindersNative(next);
  return { ok: true, item };
}

export async function completeReminder(_settings: HubConn, id: string, _advanceRecurring?: boolean): Promise<{ ok: boolean; item?: ProactiveReminder; advanced?: boolean }> {
  const list = readStore<ProactiveReminder[]>(KEYS.reminders, []);
  let updated: ProactiveReminder | undefined;
  const next = list.map((r) => {
    if (r.id !== id) return r;
    updated = { ...r, status: 'done', updatedAt: Date.now() };
    return updated;
  });
  writeStore(KEYS.reminders, next);
  syncRemindersNative(next);
  return { ok: true, item: updated, advanced: false };
}

export async function deleteReminder(_settings: HubConn, id: string): Promise<{ ok: boolean }> {
  const next = readStore<ProactiveReminder[]>(KEYS.reminders, []).filter((r) => r.id !== id);
  writeStore(KEYS.reminders, next);
  syncRemindersNative(next);
  return { ok: true };
}

// ---------- Proactive Config (Native Android AlarmManager) ----------
export function syncProactiveToNative(cfg?: ProactiveConfig) {
  if (!isNativeAndroid) return;
  const resolvedCfg = cfg || { ...DEFAULT_PROACTIVE_CONFIG, ...readStore<Partial<ProactiveConfig>>(KEYS.proactive, {}) };
  const connectors = mergeConnectors(readStore<CloudConnectorItem[]>(KEYS.connectors, []));
  const qw = connectors.find((c) => c.id === 'qweather');
  const loc = readStore<PhoneLocation | null>(KEYS.location, null);
  ccaBridge.syncProactiveConfig({
    config: resolvedCfg as unknown as Record<string, unknown>,
    qweatherKey: qw?.config?.apiKey || '',
    qweatherHost: qw?.config?.apiHost || '',
    lat: loc?.lat || 0,
    lng: loc?.lng || 0,
  }).catch(() => {});
}

export async function fetchProactiveConfig(_settings: HubConn): Promise<{ ok: boolean; config: ProactiveConfig; status: ProactiveStatus }> {
  const config = { ...DEFAULT_PROACTIVE_CONFIG, ...readStore<Partial<ProactiveConfig>>(KEYS.proactive, {}) };
  const conns = mergeConnectors(readStore<CloudConnectorItem[]>(KEYS.connectors, []));
  const hasQw = Boolean(conns.find((c) => c.id === 'qweather')?.config?.apiKey?.trim());
  return {
    ok: true,
    config,
    status: {
      pendingParcelsCount: readStore<ShipmentItem[]>(KEYS.shipments, []).filter((s) => s.status !== 'signed').length,
      activeRemindersCount: readStore<ProactiveReminder[]>(KEYS.reminders, []).filter((r) => r.status === 'active').length,
      weatherSource: hasQw ? 'qweather' : 'open-meteo',
      locationCity: config.weatherCity || '',
      lastRainCheckAt: 0,
    },
  };
}

export async function saveProactiveConfig(_settings: HubConn, patch: Partial<ProactiveConfig>): Promise<{ ok: boolean; config: ProactiveConfig }> {
  const cur = { ...DEFAULT_PROACTIVE_CONFIG, ...readStore<Partial<ProactiveConfig>>(KEYS.proactive, {}) };
  const next = { ...cur, ...patch };
  writeStore(KEYS.proactive, next);
  syncProactiveToNative(next);
  return { ok: true, config: next };
}

export async function triggerProactiveScene(_settings: HubConn, scene: ProactiveSceneId): Promise<{ ok: boolean; triggered: boolean; message: string }> {
  const res = await ccaBridge.triggerProactiveScene({ scene });
  return { ok: res.ok, triggered: Boolean(res.triggered), message: res.message || '' };
}

export async function markPickupCollectedHub(
  _settings: HubConn,
  _payload: { pickupCode?: string; title?: string; eventId?: string; code?: string; trackingNo?: string }
) {
  return { ok: true };
}

// ---------- Plans ----------
export async function fetchPlans(_settings: HubConn): Promise<{ items: PlanItem[]; plans: PlanItem[] }> {
  const items = readStore<PlanItem[]>(KEYS.plans, []);
  return { items, plans: items };
}

export async function createPlan(
  _settings: HubConn,
  input: { title: string; timeframe?: string; note?: string; priority?: 'normal' | 'high'; source?: 'chat' | 'manual' }
): Promise<{ ok: boolean; item: PlanItem }> {
  const list = readStore<PlanItem[]>(KEYS.plans, []);
  const now = Date.now();
  const item: PlanItem = {
    id: `plan-${now}-${Math.random().toString(36).slice(2, 6)}`,
    title: input.title,
    timeframe: input.timeframe,
    note: input.note,
    priority: input.priority || 'normal',
    status: 'active',
    source: input.source || 'manual',
    createdAt: now,
    updatedAt: now,
  };
  writeStore(KEYS.plans, [item, ...list]);
  return { ok: true, item };
}

export async function togglePlan(_settings: HubConn, id: string, nextStatus?: 'active' | 'done'): Promise<{ ok: boolean; item?: PlanItem }> {
  const list = readStore<PlanItem[]>(KEYS.plans, []);
  let updated: PlanItem | undefined;
  const next = list.map((p) => {
    if (p.id !== id) return p;
    updated = { ...p, status: nextStatus || (p.status === 'active' ? 'done' : 'active'), updatedAt: Date.now() };
    return updated;
  });
  writeStore(KEYS.plans, next);
  return { ok: true, item: updated };
}

export async function completePlanByTitle(_settings: HubConn, input: string | { id?: string; title?: string }) {
  const targetId = typeof input === 'object' ? input.id : undefined;
  const t = (typeof input === 'string' ? input : input.title || '').trim().toLowerCase();
  const list = readStore<PlanItem[]>(KEYS.plans, []);
  const next = list.map((p) => {
    const match = (targetId && p.id === targetId) || (t && p.title.toLowerCase().includes(t));
    return match ? { ...p, status: 'done' as const, updatedAt: Date.now() } : p;
  });
  writeStore(KEYS.plans, next);
  return { ok: true };
}

export async function deletePlan(_settings: HubConn, id: string) {
  writeStore(KEYS.plans, readStore<PlanItem[]>(KEYS.plans, []).filter((p) => p.id !== id));
  return { ok: true };
}

export async function extractChatReminders(
  _settings: HubConn,
  _userText?: unknown,
  _assistantText?: string,
  _opts?: { skipReminders?: boolean; skipPlans?: boolean; skipPickups?: boolean }
) {
  return {
    ok: true,
    added: [] as ProactiveReminder[],
    addedPlans: [] as PlanItem[],
    addedShipments: [] as ShipmentItem[],
    created: [] as ProactiveReminder[],
    plansCreated: [] as PlanItem[],
    plansCompleted: [] as PlanItem[],
  };
}

// ---------- Tasks (local stub) ----------
export async function fetchTasks(_settings: HubConn): Promise<{ items: CcaTask[]; tasks: CcaTask[] }> {
  const items = readStore<CcaTask[]>(KEYS.tasks, []);
  return { items, tasks: items };
}
export async function createTask(_settings: HubConn, input: { title?: string; goal: string; autoPush?: boolean }): Promise<{ ok: boolean; item: CcaTask; task: CcaTask }> {
  const now = Date.now();
  const item: CcaTask = {
    id: `task-${now}`,
    title: input.title || input.goal.slice(0, 32),
    goal: input.goal,
    status: 'done',
    autoPush: input.autoPush,
    steps: [],
    result: '纯手机本地任务已记录',
    createdAt: now,
    updatedAt: now,
  };
  writeStore(KEYS.tasks, [item, ...readStore<CcaTask[]>(KEYS.tasks, [])]);
  return { ok: true, item, task: item };
}
export async function cancelTask(_settings: HubConn, id: string) {
  writeStore(KEYS.tasks, readStore<CcaTask[]>(KEYS.tasks, []).filter((t) => t.id !== id));
  return { ok: true };
}
export async function deleteTask(_settings: HubConn, id: string) {
  writeStore(KEYS.tasks, readStore<CcaTask[]>(KEYS.tasks, []).filter((t) => t.id !== id));
  return { ok: true };
}

// ---------- Approvals (local store) ----------
export async function fetchApprovals(_settings: HubConn): Promise<{ pending: SentinelApproval[]; history: SentinelApproval[] }> {
  const all = readStore<SentinelApproval[]>(KEYS.approvals, []);
  return {
    pending: all.filter((a) => a.status === 'pending'),
    history: all.filter((a) => a.status !== 'pending').slice(0, 50),
  };
}

export async function createApproval(
  _settings: HubConn,
  input: Omit<SentinelApproval, 'id' | 'status' | 'createdAt'>
): Promise<{ ok: boolean; item: SentinelApproval }> {
  const all = readStore<SentinelApproval[]>(KEYS.approvals, []);
  const item: SentinelApproval = {
    ...input,
    id: `appr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    status: 'pending',
    createdAt: Date.now(),
  };
  writeStore(KEYS.approvals, [item, ...all].slice(0, 100));
  return { ok: true, item };
}

export async function resolveApproval(
  _settings: HubConn,
  id: string,
  decision: 'approved' | 'denied',
  scope: 'once' | 'session' = 'once'
): Promise<{ ok: boolean; item?: SentinelApproval }> {
  const all = readStore<SentinelApproval[]>(KEYS.approvals, []);
  let updated: SentinelApproval | undefined;
  const next = all.map((a) => {
    if (a.id !== id) return a;
    updated = { ...a, status: decision, scope, resolvedAt: Date.now() };
    return updated;
  });
  writeStore(KEYS.approvals, next);
  return { ok: true, item: updated };
}

// ---------- Cloud Browser VM (local fallback) ----------
const VM_OFFLINE_MSG = '纯手机本地模式暂未启用云端浏览器';
const VM_EMPTY_STATUS: VmStatus = { running: false, tabs: [], activeTabId: null };

export async function fetchVmStatus(_settings: HubConn): Promise<VmStatus> {
  return VM_EMPTY_STATUS;
}
export async function startVm(_settings: HubConn, _url?: string): Promise<VmStatus> {
  return VM_EMPTY_STATUS;
}
export async function stopVm(_settings: HubConn): Promise<VmStatus> {
  return VM_EMPTY_STATUS;
}
export async function navigateVm(_settings: HubConn, _url: string): Promise<VmStatus> {
  return VM_EMPTY_STATUS;
}
export async function fetchVmFrame(_settings: HubConn, _tabId?: string | null, _touch?: boolean): Promise<VmFrame> {
  return { ok: false, running: false, error: VM_OFFLINE_MSG };
}
export async function clickVm(_settings: HubConn, _tabId: string | null, _xRatio: number, _yRatio: number): Promise<{ ok: boolean; error?: string; focusedInput?: boolean }> {
  return { ok: false, error: VM_OFFLINE_MSG, focusedInput: false };
}
export async function typeVm(_settings: HubConn, _tabId: string | null, _text: string, _opts?: { submit?: boolean }) {
  return { ok: false, error: VM_OFFLINE_MSG };
}
export async function pressVmKey(_settings: HubConn, _tabId: string | null, _key: string) {
  return { ok: false, error: VM_OFFLINE_MSG };
}
export async function scrollVm(_settings: HubConn, _tabId: string | null, _deltaY: number) {
  return { ok: false, error: VM_OFFLINE_MSG };
}
export async function vmTabAction(_settings: HubConn, _tabId: string | null, _action: string): Promise<{ ok: boolean; error?: string; status: VmStatus }> {
  return { ok: false, error: VM_OFFLINE_MSG, status: VM_EMPTY_STATUS };
}

// ---------- Briefings / Models / App Updates / Memory ----------
export async function fetchBriefings(_settings: HubConn): Promise<{ config: BriefingConfig; latest: BriefingItem | null; running: boolean }> {
  return {
    config: readStore<BriefingConfig>(KEYS.briefingCfg, { enabled: false, morningTime: '08:00', eveningTime: '21:00', includeTasks: true, includeEvents: true, includeMemory: true }),
    latest: null,
    running: false,
  };
}
export async function saveBriefingConfig(_settings: HubConn, patch: Partial<BriefingConfig>) {
  const next = { ...readStore<BriefingConfig>(KEYS.briefingCfg, { enabled: false, morningTime: '08:00', eveningTime: '21:00', includeTasks: true, includeEvents: true, includeMemory: true }), ...patch };
  writeStore(KEYS.briefingCfg, next);
  return { ok: true, config: next };
}
export async function runBriefingNow(_settings: HubConn, _kind?: string, _notify?: boolean): Promise<{ ok: boolean; latest: BriefingItem | null }> { return { ok: true, latest: null }; }
export async function fetchModels(_settings: HubConn): Promise<{ primary: string; models: CCAModelOption[] }> { return { primary: '', models: [] }; }
export async function setDefaultModel(_settings: HubConn, model: string): Promise<{ primary: string }> { return { primary: model }; }
export async function fetchLatestApp(settings: Pick<CcaSettings, 'updateUrl' | 'updateToken'>): Promise<ParsedAppUpdate> {
  const res = await checkForAppUpdate(settings);
  return res.update;
}

function formatFactsAsMarkdown(): string {
  const store = loadMemoryStore();
  if (store.facts.length === 0) return '';
  return store.facts
    .map((f) => `- ${f.pinned ? '★ ' : ''}[${MEMORY_CATEGORY_LABELS[f.category] || '其他记忆'}] ${f.content}`)
    .join('\n');
}

const LABEL_TO_CAT: Record<string, MemoryCategory> = Object.fromEntries(
  Object.entries(MEMORY_CATEGORY_LABELS).map(([k, v]) => [v, k as MemoryCategory])
);

export async function fetchMemory(_settings: HubConn): Promise<{ files: MemoryFiles }> {
  const store = loadMemoryStore();
  return {
    files: {
      user: store.userProfile,
      memory: formatFactsAsMarkdown(),
      soul: store.soulPersona,
      identity: '星柚（Zest）· 零部署纯手机 AI 助手',
    },
  };
}

export async function saveMemoryFile(_settings: HubConn, key: keyof MemoryFiles | string, content: string): Promise<{ ok: boolean }> {
  const store = loadMemoryStore();
  if (key === 'user') {
    saveMemoryStore({ ...store, userProfile: content });
  } else if (key === 'soul') {
    saveMemoryStore({ ...store, soulPersona: content });
  } else if (key === 'memory') {
    const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const byContent = new Map(store.facts.map((f) => [f.content, f]));
    let nextStore = { ...store, facts: [] as typeof store.facts };
    for (const raw of lines) {
      const cleaned = raw.replace(/^[-*•]\s*/, '').trim();
      const pinned = cleaned.startsWith('★');
      const noStar = cleaned.replace(/^★\s*/, '');
      const catMatch = noStar.match(/^\[([^\]]+)\]\s*(.+)$/);
      const category = catMatch ? (LABEL_TO_CAT[catMatch[1]] || 'other') : 'other';
      const body = (catMatch ? catMatch[2] : noStar).trim();
      if (!body) continue;
      const existing = byContent.get(body);
      if (existing) {
        nextStore.facts.push({ ...existing, pinned, category, updatedAt: Date.now() });
      } else {
        nextStore = upsertMemoryFact(nextStore, { content: body, category, pinned, source: 'manual' }).store;
      }
    }
    saveMemoryStore(nextStore);
  }
  return { ok: true };
}

// ---------- Shipments (synced to native parcel summary) ----------
function syncParcelsNative(items: ShipmentItem[]) {
  if (!isNativeAndroid) return;
  const pending = items.filter((s) => s.status !== 'signed');
  ccaBridge.syncLocalParcels({
    items: pending.map((s) => ({
      id: s.id,
      label: s.label || s.carrierName || '包裹',
      pickupCode: s.pickupCode || '',
      station: s.station || '',
    })),
  }).catch(() => {});
}

export async function fetchShipments(_settings: HubConn): Promise<{ items: ShipmentItem[] }> {
  return { items: readStore<ShipmentItem[]>(KEYS.shipments, []) };
}

export async function addShipment(
  _settings: HubConn,
  input: Partial<ShipmentItem> & { trackingNo?: string; note?: string; source?: string }
): Promise<{ ok: boolean; item: ShipmentItem }> {
  const list = readStore<ShipmentItem[]>(KEYS.shipments, []);
  const now = Date.now();
  const item: ShipmentItem = {
    id: `ship-${now}-${Math.random().toString(36).slice(2, 6)}`,
    trackingNo: input.trackingNo || `PICKUP-${now}`,
    carrierCode: input.carrierCode || 'auto',
    carrierName: input.carrierName || (input.kind === 'food' ? '餐饮取餐' : '快递包裹'),
    label: input.label || input.carrierName || '包裹',
    kind: input.kind || 'parcel',
    pickupCode: input.pickupCode,
    station: input.station,
    deadline: input.deadline,
    status: input.status || 'arrived',
    statusLabel: input.pickupCode ? '待取件' : '运输中',
    latestTrace: input.note || input.station || '已本地登记',
    latestTime: new Date(now).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
    traces: [],
    createdAt: now,
    updatedAt: now,
  };
  const next = [item, ...list];
  writeStore(KEYS.shipments, next);
  syncParcelsNative(next);
  return { ok: true, item };
}

export async function refreshShipments(settings: HubConn): Promise<{ ok: boolean; updated: number; items: ShipmentItem[] }> {
  const res = await fetchShipments(settings);
  return { ok: true, updated: res.items.length, items: res.items };
}

export async function deleteShipment(_settings: HubConn, id: string): Promise<{ ok: boolean }> {
  const next = readStore<ShipmentItem[]>(KEYS.shipments, []).filter((s) => s.id !== id);
  writeStore(KEYS.shipments, next);
  syncParcelsNative(next);
  return { ok: true };
}

// ---------- Connectors (direct native HTTP) ----------
export async function fetchConnectors(_settings: HubConn): Promise<{ items: CloudConnectorItem[] }> {
  const saved = readStore<CloudConnectorItem[]>(KEYS.connectors, []);
  const merged = mergeConnectors(saved);
  if (saved.length === 0) {
    writeStore(KEYS.connectors, merged);
  }
  return { items: merged };
}

export async function saveConnectors(_settings: HubConn, items: CloudConnectorItem[]): Promise<{ items: CloudConnectorItem[]; mcpSync?: { ok: boolean } }> {
  writeStore(KEYS.connectors, items);
  syncProactiveToNative({ ...DEFAULT_PROACTIVE_CONFIG, ...readStore<Partial<ProactiveConfig>>(KEYS.proactive, {}) });
  return { items: mergeConnectors(items), mcpSync: { ok: true } };
}

export async function testMcpConnector(
  _settings: HubConn,
  payload: { connectorId: string; config: Record<string, string> }
) {
  const all = mergeConnectors(readStore<CloudConnectorItem[]>(KEYS.connectors, []));
  return testDirectMcpConnector(payload.connectorId, payload.config, all);
}

export async function syncMcpConnectors(_settings: HubConn) { return { ok: true, active: [] }; }

export async function testAmapConnector(_settings: HubConn, apiKey: string): Promise<{ ok: boolean; message: string }> {
  const key = apiKey.trim();
  if (!key) return { ok: false, message: '请先填写高德 Web 服务 Key' };
  const res = await nativeGet(`https://restapi.amap.com/v3/geocode/geo?address=${encodeURIComponent('北京站')}&key=${encodeURIComponent(key)}`);
  if (!res.ok) return { ok: false, message: `请求失败 HTTP ${res.status}` };
  try {
    const j = JSON.parse(res.text);
    return j.status === '1' ? { ok: true, message: '高德 Key 验证成功' } : { ok: false, message: j.info || 'Key 无效' };
  } catch {
    return { ok: false, message: '响应解析失败' };
  }
}

export async function autoResolveAmap(
  _settings: HubConn,
  _query: string | { text: string; location?: PhoneLocation },
  _location?: PhoneLocation
): Promise<AmapAutoResult> {
  return { ok: false, configured: false };
}

export async function regeoLocation(
  _settings: HubConn,
  loc: Pick<PhoneLocation, 'lat' | 'lng'>
): Promise<{ ok: boolean; location?: { city?: string; district?: string; formattedAddress?: string }; error?: string }> {
  const lat = loc.lat ?? 0;
  const lng = loc.lng ?? 0;
  const conns = mergeConnectors(readStore<CloudConnectorItem[]>(KEYS.connectors, []));
  const amapKey = conns.find((c) => c.id === 'amap')?.config?.apiKey?.trim();
  if (!amapKey) return { ok: false, error: '未配置高德 Key' };
  const res = await nativeGet(`https://restapi.amap.com/v3/geocode/regeo?location=${lng.toFixed(6)},${lat.toFixed(6)}&key=${encodeURIComponent(amapKey)}`);
  try {
    const j = JSON.parse(res.text);
    if (j.status !== '1') return { ok: false, error: j.info || '逆地理失败' };
    const comp = j.regeocode?.addressComponent || {};
    const city = typeof comp.city === 'string' && comp.city ? comp.city : (typeof comp.province === 'string' ? comp.province : '');
    const district = typeof comp.district === 'string' ? comp.district : '';
    return { ok: true, location: { city, district, formattedAddress: j.regeocode?.formatted_address || '' } };
  } catch {
    return { ok: false, error: '响应解析失败' };
  }
}

export async function syncLocationContext(_settings: HubConn, loc: PhoneLocation) {
  writeStore(KEYS.location, loc);
  syncProactiveToNative({ ...DEFAULT_PROACTIVE_CONFIG, ...readStore<Partial<ProactiveConfig>>(KEYS.proactive, {}) });
  return { ok: true };
}

export async function testQWeather(_settings: HubConn, payload: { apiKey?: string; apiHost?: string }): Promise<{ ok: boolean; message: string }> {
  const key = String(payload?.apiKey || '').trim();
  if (!key) return { ok: true, message: '不填 Key 也可使用免费 Open-Meteo 天气提醒！' };
  const rawHost = String(payload?.apiHost || '').trim().replace(/\/+$/, '');
  const host = !rawHost
    ? 'https://devapi.qweather.com'
    : /^https?:\/\//i.test(rawHost)
      ? rawHost
      : `https://${rawHost}`;
  const res = await nativeGet(`${host}/v7/weather/now?location=101010100&key=${encodeURIComponent(key)}`);
  try {
    const j = JSON.parse(res.text);
    return j.code === '200' ? { ok: true, message: `和风天气连接成功（${j.now?.text || ''} ${j.now?.temp || ''}°C）` } : { ok: false, message: `返回错误码 ${j.code}` };
  } catch {
    return { ok: false, message: '请求失败' };
  }
}

export async function testFeishu(_settings: HubConn, _payload?: Record<string, unknown>): Promise<{ ok: boolean; message: string }> {
  return { ok: false, message: '纯手机端暂未内置飞书长连接' };
}
export async function testExpress(_settings: HubConn, _payload?: Record<string, unknown>): Promise<{ ok: boolean; message: string }> {
  return { ok: true, message: '本地取件码自动抓取已启用；填快递 100 Key 可直连 MCP 查运费时效' };
}
export async function testGitHub(_settings: HubConn, _payload?: Record<string, unknown>): Promise<{ ok: boolean; message: string }> { return { ok: false, message: '可选扩展' }; }
export async function testRss(_settings: HubConn, _payload?: Record<string, unknown>): Promise<{ ok: boolean; message: string }> { return { ok: false, message: '可选扩展' }; }
export async function testSteam(_settings: HubConn, _payload?: Record<string, unknown>): Promise<{ ok: boolean; message: string }> { return { ok: false, message: '可选扩展' }; }
export async function fetchConnectorContext(_settings: HubConn, _payload?: { text?: string; location?: PhoneLocation }): Promise<{ sections: ConnectorContextSection[] }> { return { sections: [] }; }

export async function resolveLinks(_settings: HubConn, urls: string[]): Promise<{ items: ResolvedLinkPreview[] }> {
  const items: ResolvedLinkPreview[] = [];
  for (const url of urls.slice(0, 3)) {
    let siteName = '';
    try { siteName = new URL(url).hostname; } catch {}
    try {
      const res = await nativeGet(url, { 'User-Agent': 'Mozilla/5.0' }, 8000);
      if (!res.ok) {
        items.push({ url, finalUrl: url, siteName, kind: 'web', title: url, ok: false, error: `HTTP ${res.status}` });
        continue;
      }
      const titleM = res.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleM ? titleM[1].replace(/\s+/g, ' ').trim().slice(0, 120) : url;
      const body = res.text
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 2200);
      items.push({ url, finalUrl: url, siteName, kind: 'article', title, content: body, ok: true });
    } catch (err) {
      items.push({ url, finalUrl: url, siteName, kind: 'web', title: url, ok: false, error: err instanceof Error ? err.message : '读取失败' });
    }
  }
  return { items };
}

export interface UploadedAttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'file';
  dataUrl?: string;
  workspacePath?: string;
  extractedText?: string;
  previewPath?: string;
}

export async function uploadAttachment(
  _settings: HubConn,
  input: File | { name: string; mimeType: string; dataBase64: string }
): Promise<UploadedAttachmentItem & { item: UploadedAttachmentItem }> {
  if (input instanceof File) {
    const kind: 'image' | 'file' = input.type.startsWith('image/') ? 'image' : 'file';
    let dataUrl: string | undefined;
    if (kind === 'image') {
      dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => resolve('');
        reader.readAsDataURL(input);
      });
    }
    const item: UploadedAttachmentItem = { id: `att-${Date.now()}`, name: input.name, mimeType: input.type, size: input.size, kind, dataUrl };
    return { ...item, item };
  }
  const kind: 'image' | 'file' = input.mimeType.startsWith('image/') ? 'image' : 'file';
  const item: UploadedAttachmentItem = {
    id: `att-${Date.now()}`,
    name: input.name,
    mimeType: input.mimeType,
    size: input.dataBase64.length,
    kind,
    dataUrl: kind === 'image' ? input.dataBase64 : undefined,
  };
  return { ...item, item };
}

export function buildUploadPreviewUrl(_settings: HubConn, _id?: string): string { return ''; }

export function hasAnyConfiguredModel(settings: CcaSettings): boolean {
  return Boolean(resolveActiveChatLlm(settings));
}
