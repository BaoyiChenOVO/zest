/**
 * Pure on-device local store & direct external connector service for XiaoCuiCheng.
 * Replaces the remote Node Hub so every shared UI component works 100% locally with ZERO server.
 */
import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import { DEFAULT_CLOUD_CONNECTORS, DEFAULT_PROACTIVE_CONFIG } from '../data/defaults';
import { resolveActiveChatLlm } from '../data/providers';
import { testDirectMcpConnector } from './mcpClient';
import type {
  AmapAutoResult,
  BriefingConfig,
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
  PhoneLocation,
  PlanItem,
  ProactiveConfig,
  ProactiveReminder,
  ProactiveSceneId,
  ProactiveStatus,
  RemoteAppUpdate,
  RemotePlugin,
  ResolvedLinkPreview,
  ShipmentItem,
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

export function connectHubStream(_settings: HubConn, _handlers: Record<string, unknown>): { close: () => void } {
  return { close: () => {} };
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

export async function batchPostPhoneEvents(_settings: HubConn, _events: CapturedEvent[]) {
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

export async function fetchReminders(_settings: HubConn): Promise<{ items: ProactiveReminder[] }> {
  return { items: readStore<ProactiveReminder[]>(KEYS.reminders, []) };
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

export async function completeReminder(_settings: HubConn, id: string): Promise<{ ok: boolean; item?: ProactiveReminder }> {
  const list = readStore<ProactiveReminder[]>(KEYS.reminders, []);
  let updated: ProactiveReminder | undefined;
  const next = list.map((r) => {
    if (r.id !== id) return r;
    updated = { ...r, status: 'done', updatedAt: Date.now() };
    return updated;
  });
  writeStore(KEYS.reminders, next);
  syncRemindersNative(next);
  return { ok: true, item: updated };
}

export async function deleteReminder(_settings: HubConn, id: string): Promise<{ ok: boolean }> {
  const next = readStore<ProactiveReminder[]>(KEYS.reminders, []).filter((r) => r.id !== id);
  writeStore(KEYS.reminders, next);
  syncRemindersNative(next);
  return { ok: true };
}

// ---------- Proactive Config (Native Android AlarmManager) ----------
function syncProactiveToNative(cfg: ProactiveConfig) {
  if (!isNativeAndroid) return;
  const connectors = readStore<CloudConnectorItem[]>(KEYS.connectors, DEFAULT_CLOUD_CONNECTORS);
  const qw = connectors.find((c) => c.id === 'qweather');
  const loc = readStore<PhoneLocation | null>(KEYS.location, null);
  ccaBridge.syncProactiveConfig({
    config: cfg as unknown as Record<string, unknown>,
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

export async function markPickupCollectedHub(_settings: HubConn, _payload: { pickupCode?: string; title?: string }) {
  return { ok: true };
}

// ---------- Plans ----------
export async function fetchPlans(_settings: HubConn): Promise<{ items: PlanItem[] }> {
  return { items: readStore<PlanItem[]>(KEYS.plans, []) };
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

export async function togglePlan(_settings: HubConn, id: string): Promise<{ ok: boolean; item?: PlanItem }> {
  const list = readStore<PlanItem[]>(KEYS.plans, []);
  let updated: PlanItem | undefined;
  const next = list.map((p) => {
    if (p.id !== id) return p;
    updated = { ...p, status: p.status === 'active' ? 'done' : 'active', updatedAt: Date.now() };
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

export async function extractChatReminders(_settings: HubConn, _payload: unknown) {
  return { ok: true, created: [] as ProactiveReminder[], plansCreated: [] as PlanItem[], plansCompleted: [] as PlanItem[] };
}

// ---------- Tasks (local stub) ----------
export async function fetchTasks(_settings: HubConn): Promise<{ items: CcaTask[] }> {
  return { items: readStore<CcaTask[]>(KEYS.tasks, []) };
}
export async function createTask(_settings: HubConn, input: { title?: string; goal: string; autoPush?: boolean }): Promise<{ ok: boolean; item: CcaTask }> {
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
  return { ok: true, item };
}
export async function cancelTask(_settings: HubConn, id: string) {
  writeStore(KEYS.tasks, readStore<CcaTask[]>(KEYS.tasks, []).filter((t) => t.id !== id));
  return { ok: true };
}
export async function deleteTask(_settings: HubConn, id: string) {
  writeStore(KEYS.tasks, readStore<CcaTask[]>(KEYS.tasks, []).filter((t) => t.id !== id));
  return { ok: true };
}

// ---------- Briefings / Models / App Updates ----------
export async function fetchBriefings(_settings: HubConn): Promise<{ config: BriefingConfig; latest: null }> {
  return {
    config: readStore<BriefingConfig>(KEYS.briefingCfg, { enabled: false, morningTime: '08:00', eveningTime: '21:00', includeTasks: true, includeEvents: true, includeMemory: true }),
    latest: null,
  };
}
export async function saveBriefingConfig(_settings: HubConn, patch: Partial<BriefingConfig>) {
  const next = { ...readStore<BriefingConfig>(KEYS.briefingCfg, { enabled: false, morningTime: '08:00', eveningTime: '21:00', includeTasks: true, includeEvents: true, includeMemory: true }), ...patch };
  writeStore(KEYS.briefingCfg, next);
  return { ok: true, config: next };
}
export async function runBriefingNow(_settings: HubConn) { return { ok: true, latest: null }; }
export async function fetchModels(_settings: HubConn): Promise<{ primary: string; models: CCAModelOption[] }> { return { primary: '', models: [] }; }
export async function setDefaultModel(_settings: HubConn, model: string): Promise<{ primary: string }> { return { primary: model }; }
export async function fetchLatestApp(_settings: HubConn): Promise<RemoteAppUpdate> { return { available: false }; }
export async function fetchMemory(_settings: HubConn) { return { files: { user: '', memory: '', soul: '', identity: '' } }; }
export async function saveMemoryFile(_settings: HubConn, _key: string, _content: string) { return { ok: true }; }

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

export async function autoResolveAmap(_settings: HubConn, _query: string, _location?: PhoneLocation): Promise<AmapAutoResult> {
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
export async function fetchConnectorContext(_settings: HubConn): Promise<{ sections: ConnectorContextSection[] }> { return { sections: [] }; }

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
}

export async function uploadAttachment(_settings: HubConn, file: File): Promise<UploadedAttachmentItem> {
  const kind: 'image' | 'file' = file.type.startsWith('image/') ? 'image' : 'file';
  let dataUrl: string | undefined;
  if (kind === 'image') {
    dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  }
  return { id: `att-${Date.now()}`, name: file.name, mimeType: file.type, size: file.size, kind, dataUrl };
}

export function buildUploadPreviewUrl(_settings: HubConn, _id: string): string { return ''; }

export function hasAnyConfiguredModel(settings: CcaSettings): boolean {
  return Boolean(resolveActiveChatLlm(settings));
}
