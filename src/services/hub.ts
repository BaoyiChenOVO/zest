/**
 * Pure on-device local store & direct external connector service for Zest.
 * Zero remote Hub / OpenClaw required.
 */
import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import { DEFAULT_CLOUD_CONNECTORS, DEFAULT_PROACTIVE_CONFIG, STORAGE_KEYS } from '../data/defaults';
import { ZEST_PROACTIVE_VOICE_RULES } from '../data/personaSkill';
import { normalizeChatCompletionsUrl, resolveActiveChatLlm } from '../data/providers';
import type {
  AmapAutoResult,
  BriefingConfig,
  BriefingItem,
  CalendarEventItem,
  CapturedEvent,
  CCAPermission,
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
} from '../types/cca';
import { runBriefingDirect } from './briefing';
import { extractRemindersFromChatDirect } from './chatExtractor';
import { autoResolveAmapDirect } from './connectors/amap';
import { queryKuaidi100Direct, testExpressDirect } from './connectors/express';
import { fetchGitHubDigestDirect, fetchRssDigestDirect, fetchSteamDigestDirect, testGitHubDirect, testRssDirect, testSteamDirect } from './connectors/feeds';
import { getFeishuSummaryDirect, testFeishuDirect } from './connectors/feishu';
import { httpRequest, withTimeout } from './connectors/http';
import { readWebpageDirect } from './connectors/linkReader';
import { queryQWeatherDirect } from './connectors/qweather';
import { dispatchBusEvent } from '../plugins/runtime/capabilityBus';
import { testWebSearchDirect, type WebSearchProvider } from './connectors/webSearch';
import { testDirectMcpConnector } from './mcpClient';
import { loadMemoryStore, MEMORY_CATEGORY_LABELS, saveMemoryStore, upsertMemoryFact } from './memoryEngine';
import { checkForAppUpdate, type ParsedAppUpdate } from './updater';

const KEYS = {
  plugins: 'xcc.local.plugins',
  pluginData: 'xcc.local.pluginData',
  pluginSnapshots: 'xcc.local.pluginSnapshots',
  reminders: 'xcc.local.reminders',
  plans: 'xcc.local.plans',
  shipments: 'xcc.local.shipments',
  connectors: 'xcc.local.connectors',
  proactive: 'xcc.local.proactive',
  tasks: 'xcc.local.tasks',
  approvals: 'zest.local.approvals',
  location: 'xcc.local.location',
  briefingCfg: 'xcc.local.briefingCfg',
  briefingLatest: 'zest.local.briefingLatest',
  settings: 'cca.settings.v1',
};

const DEFAULT_BRIEFING_CONFIG: BriefingConfig = {
  enabled: true,
  morningTime: '08:00',
  eveningTime: '21:00',
  includeTasks: true,
  includeEvents: true,
  includeMemory: true,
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

export type HubConn = Pick<CcaSettings, 'hubUrl' | 'token'>;

export function hubBase(_settings: HubConn): string {
  return '';
}

export async function hubHealth(_settings: HubConn): Promise<{ ok: boolean; status: number; message: string }> {
  return { ok: true, status: 200, message: '纯手机本地模式运行中（免 Hub）' };
}

// ---------- Local Plugins ----------
export const LOCAL_PLUGINS_CHANGED_EVENT = 'zest:plugins-changed';

export const VALID_CCA_PERMISSIONS: ReadonlySet<CCAPermission> = new Set<CCAPermission>([
  'assistant',
  'notify',
  'deeplink',
  'calendar.read',
  'calendar.write',
  'inbox.read',
  'alarm',
  'reminders',
  'agenda',
  'tasks',
  'plugins.bridge',
]);

export function sanitizePluginPermissions(raw?: unknown): CCAPermission[] {
  if (!Array.isArray(raw)) return ['notify'];
  const out: CCAPermission[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const perm = item.trim() as CCAPermission;
    if (VALID_CCA_PERMISSIONS.has(perm) && !seen.has(perm)) {
      seen.add(perm);
      out.push(perm);
    }
  }
  return out.length > 0 ? out : ['notify'];
}

function bumpPatchVersion(v: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec((v || '').trim());
  if (!m) return '1.0.1';
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

function clearDismissedPluginLocal(id: string): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.dismissedPlugins);
    if (!raw) return;
    const map = JSON.parse(raw) as Record<string, string>;
    if (map && typeof map === 'object' && id in map) {
      delete map[id];
      localStorage.setItem(STORAGE_KEYS.dismissedPlugins, JSON.stringify(map));
    }
  } catch {}
}

function notifyLocalPluginsChanged(detail: { id?: string; action: 'save' | 'delete' }): void {
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCAL_PLUGINS_CHANGED_EVENT, { detail }));
  }
}

export function listLocalPluginsSync(): RemotePlugin[] {
  return readStore<RemotePlugin[]>(KEYS.plugins, []);
}

export function getLocalPluginByIdSync(id: string): RemotePlugin | null {
  const clean = String(id || '').trim();
  if (!clean) return null;
  return listLocalPluginsSync().find((p) => p.id === clean) || null;
}

export async function fetchPlugins(_settings: HubConn): Promise<{ plugins: RemotePlugin[]; errors: string[] }> {
  return { plugins: listLocalPluginsSync(), errors: [] };
}

export interface PluginSnapshot {
  version: string;
  updatedAt: number;
  name: string;
  description: string;
  html: string;
  permissions: CCAPermission[];
  placement: 'card' | 'page';
  icon?: string;
}

export function listPluginSnapshotsSync(id: string): PluginSnapshot[] {
  const clean = String(id || '').trim();
  if (!clean) return [];
  const all = readStore<Record<string, PluginSnapshot[]>>(KEYS.pluginSnapshots, {});
  const list = all[clean];
  return Array.isArray(list) ? list : [];
}

function pushPluginSnapshotSync(plugin: RemotePlugin): void {
  const all = readStore<Record<string, PluginSnapshot[]>>(KEYS.pluginSnapshots, {});
  const prev = Array.isArray(all[plugin.id]) ? all[plugin.id] : [];
  const snap: PluginSnapshot = {
    version: plugin.version,
    updatedAt: plugin.updatedAt || Date.now(),
    name: plugin.name,
    description: plugin.description,
    html: plugin.html,
    permissions: sanitizePluginPermissions(plugin.permissions),
    placement: plugin.placement,
    icon: plugin.icon,
  };
  all[plugin.id] = [snap, ...prev].slice(0, 5);
  writeStore(KEYS.pluginSnapshots, all);
}

export function rollbackLocalPluginSync(id: string): { ok: boolean; plugin?: RemotePlugin } {
  const clean = String(id || '').trim();
  if (!clean) return { ok: false };
  const allSnaps = readStore<Record<string, PluginSnapshot[]>>(KEYS.pluginSnapshots, {});
  const stack = Array.isArray(allSnaps[clean]) ? [...allSnaps[clean]] : [];
  if (stack.length === 0) return { ok: false };
  const snap = stack.shift()!;
  allSnaps[clean] = stack;
  writeStore(KEYS.pluginSnapshots, allSnaps);

  const list = readStore<RemotePlugin[]>(KEYS.plugins, []);
  const existing = list.find((p) => p.id === clean);
  const restored: RemotePlugin = {
    id: clean,
    name: snap.name,
    description: snap.description,
    version: existing ? bumpPatchVersion(existing.version) : snap.version,
    placement: snap.placement,
    permissions: sanitizePluginPermissions(snap.permissions),
    icon: snap.icon || existing?.icon || '🍊',
    author: existing?.author || 'Zest',
    updatedAt: Date.now(),
    html: snap.html,
  };
  writeStore(KEYS.plugins, [restored, ...list.filter((p) => p.id !== clean)]);
  clearDismissedPluginLocal(clean);
  notifyLocalPluginsChanged({ id: clean, action: 'save' });
  dispatchBusEvent('plugins.changed', { id: clean, action: 'rollback', version: restored.version }, 'host');
  return { ok: true, plugin: restored };
}

export function upsertLocalPluginSync(plugin: RemotePlugin): RemotePlugin[] {
  const list = readStore<RemotePlugin[]>(KEYS.plugins, []);
  const existing = list.find((p) => p.id === plugin.id);
  if (existing && existing.html && existing.html !== plugin.html) {
    pushPluginSnapshotSync(existing);
  }
  const nextVersion =
    existing && (!plugin.version || plugin.version === existing.version)
      ? bumpPatchVersion(existing.version)
      : plugin.version || '1.0.0';
  const saved: RemotePlugin = {
    ...plugin,
    version: nextVersion,
    permissions: sanitizePluginPermissions(plugin.permissions),
    updatedAt: Date.now(),
  };
  const next = [saved, ...list.filter((p) => p.id !== saved.id)];
  writeStore(KEYS.plugins, next);
  clearDismissedPluginLocal(saved.id);
  notifyLocalPluginsChanged({ id: saved.id, action: 'save' });
  dispatchBusEvent('plugins.changed', { id: saved.id, action: 'save', version: saved.version }, 'host');
  return next;
}

export async function deleteRemotePlugin(_settings: HubConn, id: string): Promise<{ ok: boolean }> {
  const list = readStore<RemotePlugin[]>(KEYS.plugins, []);
  writeStore(KEYS.plugins, list.filter((p) => p.id !== id));
  clearDismissedPluginLocal(id);
  notifyLocalPluginsChanged({ id, action: 'delete' });
  dispatchBusEvent('plugins.changed', { id, action: 'delete' }, 'host');
  return { ok: true };
}

function pluginStorePrefix(id: string): string {
  return `cca.pluginstore.${id}.`;
}

function readPrefixPluginStore(id: string): Record<string, unknown> {
  if (typeof localStorage === 'undefined') return {};
  const prefix = pluginStorePrefix(id);
  const out: Record<string, unknown> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(prefix)) continue;
    const raw = localStorage.getItem(k);
    if (raw === null) continue;
    const shortKey = k.slice(prefix.length);
    try {
      out[shortKey] = JSON.parse(raw);
    } catch {
      out[shortKey] = raw;
    }
  }
  return out;
}

function writePrefixPluginStore(id: string, data: Record<string, unknown>): void {
  if (typeof localStorage === 'undefined') return;
  const prefix = pluginStorePrefix(id);
  const existingKeys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) existingKeys.push(k);
  }
  for (const k of existingKeys) {
    if (!(k.slice(prefix.length) in data)) {
      localStorage.removeItem(k);
    }
  }
  for (const [key, val] of Object.entries(data)) {
    try {
      localStorage.setItem(`${prefix}${key}`, JSON.stringify(val ?? null));
    } catch {
      // Ignore quota overflow
    }
  }
}

export function readLocalPluginDataSync(id: string): Record<string, unknown> {
  const all = readStore<Record<string, Record<string, unknown>>>(KEYS.pluginData, {});
  const hubBucket = all[id] && typeof all[id] === 'object' && !Array.isArray(all[id]) ? all[id] : {};
  const prefixBucket = readPrefixPluginStore(id);
  const merged: Record<string, unknown> = { ...prefixBucket, ...hubBucket };
  const mergedKeys = Object.keys(merged);
  const hubKeys = Object.keys(hubBucket);
  const prefixKeys = Object.keys(prefixBucket);
  const needsSync =
    hubKeys.length !== mergedKeys.length ||
    prefixKeys.length !== mergedKeys.length ||
    mergedKeys.some((k) => {
      try {
        return (
          JSON.stringify(hubBucket[k]) !== JSON.stringify(merged[k]) ||
          JSON.stringify(prefixBucket[k]) !== JSON.stringify(merged[k])
        );
      } catch {
        return true;
      }
    });
  if (needsSync && mergedKeys.length > 0) {
    writeLocalPluginDataSync(id, merged);
  }
  return merged;
}

export function writeLocalPluginDataSync(id: string, data: Record<string, unknown>): void {
  const all = readStore<Record<string, Record<string, unknown>>>(KEYS.pluginData, {});
  all[id] = data;
  writeStore(KEYS.pluginData, all);
  writePrefixPluginStore(id, data);
}

export async function fetchPluginData(_settings: HubConn, id: string): Promise<{ ok: boolean; data: Record<string, unknown>; updatedAt: number }> {
  const data = readLocalPluginDataSync(id);
  return { ok: true, data, updatedAt: Date.now() };
}

export interface SavePluginDataPayload {
  data?: Record<string, unknown>;
  key?: string;
  value?: unknown;
  remove?: boolean;
  appendItem?: unknown;
  dedupeKey?: string;
  maxItems?: number;
  source?: 'llm' | 'plugin' | 'host';
  sourcePluginId?: string;
}

export async function savePluginData(_settings: HubConn, id: string, payload: SavePluginDataPayload): Promise<{ ok: boolean; updatedAt: number }> {
  const cur = { ...readLocalPluginDataSync(id) };
  let nextData: Record<string, unknown> = cur;
  if (payload.data && typeof payload.data === 'object') {
    nextData = { ...payload.data };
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
    nextData = cur;
  }
  writeLocalPluginDataSync(id, nextData);
  dispatchBusEvent(
    'plugin.data.changed',
    {
      pluginId: id,
      key: payload.key || '*',
      removed: payload.remove === true,
      ...(payload.sourcePluginId ? { sourcePluginId: payload.sourcePluginId } : {}),
    },
    payload.source || 'host'
  );
  return { ok: true, updatedAt: Date.now() };
}

export async function fetchEcosystem(_settings: HubConn): Promise<{ plugins: EcosystemPluginSummary[]; events: EcosystemEvent[] }> {
  return { plugins: [], events: [] };
}

export async function emitEcosystemEvent(_settings: HubConn, payload: { topic: string; sourcePluginId?: string; payload?: unknown; notifyAssistant?: boolean }) {
  const event = dispatchBusEvent(payload.topic, payload.payload, payload.sourcePluginId || 'plugin');
  return { ok: true, event: { id: `eco-${event.at}`, topic: event.topic, payload: event.payload, at: event.at, sourcePluginId: payload.sourcePluginId }, queued: false };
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
      leadMinutes: Array.isArray(r.leadMinutes) ? r.leadMinutes : [],
      category: r.category || 'schedule',
      deepLinkUrl: r.deepLinkUrl || '',
      deepLinkLabel: r.deepLinkLabel || '',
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
  dispatchBusEvent('reminders.changed', { action: 'create', id: item.id, title: item.title }, 'host');
  return { ok: true, item };
}

function findReminderIndex(
  list: ProactiveReminder[],
  target: { id?: string; matchTitle?: string; title?: string }
): number {
  const targetId = String(target.id || '').trim();
  if (targetId) {
    const byId = list.findIndex((r) => r.id === targetId);
    if (byId >= 0) return byId;
  }
  const q = String(target.matchTitle || target.title || '').trim().toLowerCase();
  if (!q) return -1;
  // Prefer exact active match -> substring active match -> exact any -> substring any
  const exactActive = list.findIndex((r) => r.status === 'active' && r.title.trim().toLowerCase() === q);
  if (exactActive >= 0) return exactActive;
  const subActive = list.findIndex(
    (r) =>
      r.status === 'active' &&
      (r.title.trim().toLowerCase().includes(q) || q.includes(r.title.trim().toLowerCase()))
  );
  if (subActive >= 0) return subActive;
  const exactAny = list.findIndex((r) => r.title.trim().toLowerCase() === q);
  if (exactAny >= 0) return exactAny;
  return list.findIndex(
    (r) => r.title.trim().toLowerCase().includes(q) || q.includes(r.title.trim().toLowerCase())
  );
}

export async function updateReminder(
  _settings: HubConn,
  target: { id?: string; matchTitle?: string },
  patch: Partial<Pick<ProactiveReminder, 'title' | 'dueAt' | 'leadMinutes' | 'note' | 'urgent' | 'repeat' | 'category' | 'status'>>
): Promise<{ ok: boolean; item?: ProactiveReminder }> {
  const list = readStore<ProactiveReminder[]>(KEYS.reminders, []);
  const idx = findReminderIndex(list, target);
  if (idx < 0) return { ok: false };
  const prev = list[idx];
  const updated: ProactiveReminder = {
    ...prev,
    ...(patch.title !== undefined && patch.title.trim() ? { title: patch.title.trim() } : {}),
    ...(patch.dueAt !== undefined && Number.isFinite(patch.dueAt) ? { dueAt: patch.dueAt } : {}),
    ...(patch.leadMinutes !== undefined ? { leadMinutes: patch.leadMinutes } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    ...(patch.urgent !== undefined ? { urgent: Boolean(patch.urgent) } : {}),
    ...(patch.repeat !== undefined ? { repeat: patch.repeat } : {}),
    ...(patch.category !== undefined ? { category: patch.category } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    updatedAt: Date.now(),
  };
  const next = list.map((r, i) => (i === idx ? updated : r));
  writeStore(KEYS.reminders, next);
  syncRemindersNative(next);
  dispatchBusEvent('reminders.changed', { action: 'update', id: updated.id, title: updated.title }, 'host');
  return { ok: true, item: updated };
}

export async function upsertReminderByTitle(
  settings: HubConn,
  input: Omit<ProactiveReminder, 'id' | 'status' | 'createdAt' | 'updatedAt'> & { id?: string; matchTitle?: string }
): Promise<{ ok: boolean; item: ProactiveReminder; updated: boolean }> {
  const list = readStore<ProactiveReminder[]>(KEYS.reminders, []);
  const activeHitIdx = input.id
    ? findReminderIndex(list, { id: input.id })
    : findReminderIndex(
        list.filter((r) => r.status === 'active'),
        { matchTitle: input.matchTitle || input.title }
      );
  if (activeHitIdx >= 0) {
    const activeTarget = input.id ? list[activeHitIdx] : list.filter((r) => r.status === 'active')[activeHitIdx];
    const res = await updateReminder(
      settings,
      { id: activeTarget.id },
      {
        title: input.title,
        dueAt: input.dueAt,
        leadMinutes: input.leadMinutes,
        note: input.note,
        urgent: input.urgent,
        repeat: input.repeat,
        category: input.category,
        status: 'active',
      }
    );
    if (res.ok && res.item) return { ok: true, item: res.item, updated: true };
  }
  const created = await createReminder(settings, {
    title: input.title,
    dueAt: input.dueAt,
    leadMinutes: input.leadMinutes,
    source: input.source || 'chat',
    category: input.category,
    repeat: input.repeat,
    note: input.note,
    urgent: input.urgent,
    deepLinkUrl: input.deepLinkUrl,
    deepLinkLabel: input.deepLinkLabel,
  });
  return { ok: true, item: created.item, updated: false };
}

export async function completeReminder(_settings: HubConn, id: string, _advanceRecurring?: boolean): Promise<{ ok: boolean; item?: ProactiveReminder; advanced?: boolean }> {
  const list = readStore<ProactiveReminder[]>(KEYS.reminders, []);
  const idx = findReminderIndex(list, { id });
  let updated: ProactiveReminder | undefined;
  const next = list.map((r, i) => {
    if (i !== idx && r.id !== id) return r;
    updated = { ...r, status: 'done', updatedAt: Date.now() };
    return updated;
  });
  writeStore(KEYS.reminders, next);
  syncRemindersNative(next);
  dispatchBusEvent('reminders.changed', { action: 'complete', id: updated?.id || id }, 'host');
  return { ok: Boolean(updated), item: updated, advanced: false };
}

export async function deleteReminder(_settings: HubConn, id: string): Promise<{ ok: boolean }> {
  const list = readStore<ProactiveReminder[]>(KEYS.reminders, []);
  const idx = findReminderIndex(list, { id });
  const targetId = idx >= 0 ? list[idx].id : id;
  const next = list.filter((r) => r.id !== targetId);
  writeStore(KEYS.reminders, next);
  syncRemindersNative(next);
  dispatchBusEvent('reminders.changed', { action: 'delete', id: targetId }, 'host');
  return { ok: next.length !== list.length };
}

export function isAutoManagedReminderId(id: string): boolean {
  return id.startsWith('auto-') || id.startsWith('phase-');
}

/**
 * 用主动提醒引擎生成的提醒（id 以 auto- 或 phase- 开头）整体替换旧的自动提醒；
 * 用户手动/聊天创建的提醒不受影响。已被标记完成的同 id 自动提醒保持完成状态。
 */
export function replaceAutoReminders(
  nextAuto: Array<Omit<ProactiveReminder, 'status' | 'createdAt' | 'updatedAt'>>
): { ok: boolean; written: number; removed: number } {
  const list = readStore<ProactiveReminder[]>(KEYS.reminders, []);
  const now = Date.now();
  const prevAuto = new Map(list.filter((r) => isAutoManagedReminderId(r.id)).map((r) => [r.id, r]));
  const manual = list.filter((r) => !isAutoManagedReminderId(r.id));
  const written: ProactiveReminder[] = [];
  for (const it of nextAuto) {
    const prev = prevAuto.get(it.id);
    if (prev?.status === 'done') {
      written.push(prev);
      continue;
    }
    written.push({
      ...it,
      status: 'active',
      createdAt: prev?.createdAt || now,
      updatedAt: now,
    });
  }
  // 保留最近一天内已完成的自动提醒用于去重，其余旧的自动提醒移除
  const keepDone = Array.from(prevAuto.values()).filter(
    (r) => r.status === 'done' && !written.some((w) => w.id === r.id) && now - r.updatedAt < 24 * 3600_000
  );
  const next = [...manual, ...written, ...keepDone];
  const changed =
    prevAuto.size !== written.length + keepDone.length ||
    written.some((w) => {
      const p = prevAuto.get(w.id);
      return !p || p.dueAt !== w.dueAt || p.title !== w.title || p.note !== w.note || p.status !== w.status;
    });
  if (!changed) return { ok: true, written: written.length, removed: 0 };
  writeStore(KEYS.reminders, next);
  // 原生层只会取消列表里出现的闹钟：把被移除的旧自动提醒以 done 状态带上一次，确保对应闹钟被取消
  const nextIds = new Set(next.map((r) => r.id));
  const dropped = Array.from(prevAuto.values())
    .filter((r) => !nextIds.has(r.id))
    .map((r) => ({ ...r, status: 'done' as const }));
  syncRemindersNative([...next, ...dropped]);
  dispatchBusEvent('reminders.changed', { action: 'auto-replan', count: written.length }, 'host');
  return { ok: true, written: written.length, removed: Math.max(0, prevAuto.size - written.length) };
}

// ---------- Proactive Config (Native Android AlarmManager + Screen-off LLM) ----------
export interface NativeProactiveExtra {
  settings?: CcaSettings;
  calendarEvents?: CalendarEventItem[];
  plans?: PlanItem[];
  briefingConfig?: BriefingConfig;
}

export function syncProactiveToNative(cfg?: ProactiveConfig, extra?: NativeProactiveExtra) {
  if (!isNativeAndroid) return;
  const resolvedCfg: ProactiveConfig = cfg || {
    ...DEFAULT_PROACTIVE_CONFIG,
    ...readStore<Partial<ProactiveConfig>>(KEYS.proactive, {}),
  };
  const connectors = mergeConnectors(readStore<CloudConnectorItem[]>(KEYS.connectors, []));
  const qw = connectors.find((c) => c.id === 'qweather');
  const amap = connectors.find((c) => c.id === 'amap');
  const loc = readStore<PhoneLocation | null>(KEYS.location, null);
  const savedSettings = extra?.settings || readStore<Partial<CcaSettings>>(KEYS.settings, {});
  const llm = savedSettings.activeProviderId || savedSettings.customBaseUrl
    ? resolveActiveChatLlm(savedSettings as CcaSettings)
    : null;
  const briefingConfig = extra?.briefingConfig || {
    ...DEFAULT_BRIEFING_CONFIG,
    ...readStore<Partial<BriefingConfig>>(KEYS.briefingCfg, {}),
  };
  const plans = (extra?.plans || readStore<PlanItem[]>(KEYS.plans, []))
    .filter((p) => p.status === 'active')
    .slice(0, 8)
    .map((p) => ({ title: p.title, timeframe: p.timeframe || '' }));
  const now = Date.now();
  const calendarEvents = (extra?.calendarEvents || [])
    .filter((e) => e.endMs >= now && e.startMs <= now + 48 * 3600_000)
    .slice(0, 12)
    .map((e) => ({ id: e.id, title: e.title, location: e.location || '', startMs: e.startMs, endMs: e.endMs }));
  const mem = loadMemoryStore();
  const anniversaries = mem.facts
    .filter((f) => /生日|纪念日|周年|诞辰/.test(f.content) || f.category === 'relation')
    .slice(0, 20)
    .map((f) => ({ id: f.id, content: f.content }));

  ccaBridge.syncProactiveConfig({
    config: resolvedCfg as unknown as Record<string, unknown>,
    qweatherKey: qw?.config?.apiKey || '',
    qweatherHost: qw?.config?.apiHost || '',
    amapKey: amap?.config?.apiKey || '',
    lat: loc?.lat || 0,
    lng: loc?.lng || 0,
    llmUrl: llm ? normalizeChatCompletionsUrl(llm.baseUrl) : '',
    llmApiKey: llm?.apiKey || '',
    llmModel: llm?.model || '',
    voiceSkill: ZEST_PROACTIVE_VOICE_RULES,
    briefingConfig: briefingConfig as unknown as Record<string, unknown>,
    calendarEvents,
    plans,
    anniversaries,
  }).catch(() => {});
}

export async function fetchProactiveConfig(_settings: HubConn): Promise<{ ok: boolean; config: ProactiveConfig; status: ProactiveStatus }> {
  const config: ProactiveConfig = { ...DEFAULT_PROACTIVE_CONFIG, ...readStore<Partial<ProactiveConfig>>(KEYS.proactive, {}) };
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
  const cur: ProactiveConfig = { ...DEFAULT_PROACTIVE_CONFIG, ...readStore<Partial<ProactiveConfig>>(KEYS.proactive, {}) };
  const next: ProactiveConfig = { ...cur, ...patch };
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
  payload: { pickupCode?: string; title?: string; eventId?: string; code?: string; trackingNo?: string }
) {
  const code = String(payload.code || payload.pickupCode || '').trim().toUpperCase();
  const track = String(payload.trackingNo || '').trim().toUpperCase();
  const list = readStore<ShipmentItem[]>(KEYS.shipments, []);
  let changed = false;
  const next = list.map((s) => {
    const match =
      (payload.eventId && s.id === payload.eventId) ||
      (code && (s.pickupCode || '').toUpperCase() === code) ||
      (track && s.trackingNo.toUpperCase() === track);
    if (!match || s.status === 'signed') return s;
    changed = true;
    return { ...s, status: 'signed', statusLabel: '已取件', updatedAt: Date.now() };
  });
  if (changed) {
    writeStore(KEYS.shipments, next);
    syncParcelsNative(next);
  }
  dispatchBusEvent('pickups.changed', { action: 'collect', code, track, eventId: payload.eventId }, 'host');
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
  const next = [item, ...list];
  writeStore(KEYS.plans, next);
  syncProactiveToNative(undefined, { plans: next });
  dispatchBusEvent('plans.changed', { action: 'create', id: item.id, title: item.title }, 'host');
  return { ok: true, item };
}

export async function updatePlan(
  _settings: HubConn,
  target: { id?: string; matchTitle?: string },
  patch: Partial<Pick<PlanItem, 'title' | 'timeframe' | 'note' | 'priority' | 'status'>>
): Promise<{ ok: boolean; item?: PlanItem }> {
  const list = readStore<PlanItem[]>(KEYS.plans, []);
  const targetId = String(target.id || '').trim();
  const q = String(target.matchTitle || '').trim().toLowerCase();
  let idx = targetId ? list.findIndex((p) => p.id === targetId) : -1;
  if (idx < 0 && q) {
    idx = list.findIndex((p) => p.status === 'active' && p.title.trim().toLowerCase() === q);
    if (idx < 0) idx = list.findIndex((p) => p.status === 'active' && p.title.trim().toLowerCase().includes(q));
    if (idx < 0) idx = list.findIndex((p) => p.title.trim().toLowerCase().includes(q));
  }
  if (idx < 0) return { ok: false };
  const updated: PlanItem = {
    ...list[idx],
    ...(patch.title !== undefined && patch.title.trim() ? { title: patch.title.trim() } : {}),
    ...(patch.timeframe !== undefined ? { timeframe: patch.timeframe } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    updatedAt: Date.now(),
  };
  const next = list.map((p, i) => (i === idx ? updated : p));
  writeStore(KEYS.plans, next);
  syncProactiveToNative(undefined, { plans: next });
  dispatchBusEvent('plans.changed', { action: 'update', id: updated.id, title: updated.title }, 'host');
  return { ok: true, item: updated };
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
  syncProactiveToNative(undefined, { plans: next });
  dispatchBusEvent('plans.changed', { action: 'toggle', id }, 'host');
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
  syncProactiveToNative(undefined, { plans: next });
  dispatchBusEvent('plans.changed', { action: 'complete', id: targetId, title: t }, 'host');
  return { ok: true };
}

export async function deletePlan(_settings: HubConn, id: string) {
  const next = readStore<PlanItem[]>(KEYS.plans, []).filter((p) => p.id !== id);
  writeStore(KEYS.plans, next);
  syncProactiveToNative(undefined, { plans: next });
  dispatchBusEvent('plans.changed', { action: 'delete', id }, 'host');
  return { ok: true };
}

export async function deletePlanByMatch(_settings: HubConn, target: { id?: string; title?: string }): Promise<{ ok: boolean; deletedTitle?: string }> {
  const list = readStore<PlanItem[]>(KEYS.plans, []);
  const targetId = String(target.id || '').trim();
  const q = String(target.title || '').trim().toLowerCase();
  let idx = targetId ? list.findIndex((p) => p.id === targetId) : -1;
  if (idx < 0 && q) {
    idx = list.findIndex((p) => p.status === 'active' && p.title.trim().toLowerCase() === q);
    if (idx < 0) idx = list.findIndex((p) => p.title.trim().toLowerCase().includes(q));
  }
  if (idx < 0) return { ok: false };
  const removed = list[idx];
  const next = list.filter((_, i) => i !== idx);
  writeStore(KEYS.plans, next);
  syncProactiveToNative(undefined, { plans: next });
  dispatchBusEvent('plans.changed', { action: 'delete', id: removed.id }, 'host');
  return { ok: true, deletedTitle: removed.title };
}

// ---------- Post-chat secondary light extraction (Block 4) ----------
export async function extractChatReminders(
  settings: CcaSettings,
  userText?: string,
  assistantText?: string,
  opts?: { skipReminders?: boolean; skipPlans?: boolean; skipPickups?: boolean }
) {
  return extractRemindersFromChatDirect(settings, String(userText || ''), String(assistantText || ''), opts);
}

// ---------- Local Tasks ----------
export async function fetchTasks(_settings: HubConn): Promise<{ items: CcaTask[]; tasks: CcaTask[] }> {
  const items = readStore<CcaTask[]>(KEYS.tasks, []);
  return { items, tasks: items };
}

export async function createTask(
  _settings: HubConn,
  input: { id?: string; title?: string; goal: string; autoPush?: boolean; status?: CcaTask['status']; steps?: CcaTask['steps']; result?: string }
): Promise<{ ok: boolean; item: CcaTask; task: CcaTask }> {
  const now = Date.now();
  const item: CcaTask = {
    id: input.id || `task-${now}-${Math.random().toString(36).slice(2, 5)}`,
    title: input.title || input.goal.slice(0, 32),
    goal: input.goal,
    status: input.status || 'running',
    autoPush: input.autoPush,
    steps: input.steps || [],
    result: input.result,
    createdAt: now,
    updatedAt: now,
  };
  writeStore(KEYS.tasks, [item, ...readStore<CcaTask[]>(KEYS.tasks, [])]);
  return { ok: true, item, task: item };
}

export function updateLocalTask(id: string, patch: Partial<CcaTask>): CcaTask | undefined {
  const list = readStore<CcaTask[]>(KEYS.tasks, []);
  let updated: CcaTask | undefined;
  const next = list.map((t) => {
    if (t.id !== id) return t;
    updated = { ...t, ...patch, updatedAt: Date.now() };
    return updated;
  });
  writeStore(KEYS.tasks, next);
  return updated;
}

export async function cancelTask(_settings: HubConn, id: string) {
  updateLocalTask(id, { status: 'cancelled' });
  return { ok: true };
}

export async function deleteTask(_settings: HubConn, id: string) {
  writeStore(KEYS.tasks, readStore<CcaTask[]>(KEYS.tasks, []).filter((t) => t.id !== id));
  return { ok: true };
}

// ---------- Local Sentinel Centralized Approval Loop (Block 3) ----------
const sessionAllowedKeys = new Set<string>();
const pendingResolvers = new Map<string, (approved: boolean) => void>();
const approvalSessionKeys = new Map<string, string>();
let approvalUiCallback: ((approvalId: string | null) => void) | null = null;

export function registerApprovalUiListener(fn: ((approvalId: string | null) => void) | null) {
  approvalUiCallback = fn;
}

export function isSessionApproved(sessionKey: string): boolean {
  return Boolean(sessionKey && sessionAllowedKeys.has(sessionKey));
}

export function clearSessionApprovals(): void {
  sessionAllowedKeys.clear();
}

export async function fetchApprovals(_settings: HubConn): Promise<{ pending: SentinelApproval[]; history: SentinelApproval[] }> {
  const all = readStore<SentinelApproval[]>(KEYS.approvals, []);
  return {
    pending: all.filter((a) => a.status === 'pending'),
    history: all.filter((a) => a.status !== 'pending').slice(0, 60),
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
  writeStore(KEYS.approvals, [item, ...all].slice(0, 120));
  return { ok: true, item };
}

export async function requestSentinelApproval(
  settings: HubConn,
  input: Omit<SentinelApproval, 'id' | 'status' | 'createdAt'>,
  sessionKey: string
): Promise<{ approvalId: string; approved: boolean }> {
  if (sessionKey && isSessionApproved(sessionKey)) {
    return { approvalId: '', approved: true };
  }
  const { item } = await createApproval(settings, input);
  if (sessionKey) approvalSessionKeys.set(item.id, sessionKey);
  const approved = await new Promise<boolean>((resolve) => {
    pendingResolvers.set(item.id, resolve);
    approvalUiCallback?.(item.id);
  });
  return { approvalId: item.id, approved };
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

  const sKey = approvalSessionKeys.get(id) || updated?.target || '';
  if (decision === 'approved' && scope === 'session' && sKey) {
    sessionAllowedKeys.add(sKey);
  }
  approvalSessionKeys.delete(id);

  const resolver = pendingResolvers.get(id);
  if (resolver) {
    pendingResolvers.delete(id);
    resolver(decision === 'approved');
    approvalUiCallback?.(null);
  }
  return { ok: true, item: updated };
}

// ---------- Briefings / Models / App Updates / Memory ----------
export function saveLatestBriefingLocal(item: BriefingItem): void {
  writeStore(KEYS.briefingLatest, item);
}

export async function fetchBriefings(_settings: HubConn): Promise<{ config: BriefingConfig; latest: BriefingItem | null; running: boolean }> {
  const config: BriefingConfig = {
    ...DEFAULT_BRIEFING_CONFIG,
    ...readStore<Partial<BriefingConfig>>(KEYS.briefingCfg, {}),
  };
  const latest = readStore<BriefingItem | null>(KEYS.briefingLatest, null);
  return { config, latest, running: false };
}

export async function saveBriefingConfig(_settings: HubConn, patch: Partial<BriefingConfig>) {
  const next: BriefingConfig = {
    ...DEFAULT_BRIEFING_CONFIG,
    ...readStore<Partial<BriefingConfig>>(KEYS.briefingCfg, {}),
    ...patch,
  };
  writeStore(KEYS.briefingCfg, next);
  syncProactiveToNative(undefined, { briefingConfig: next });
  return { ok: true, config: next };
}

export async function runBriefingNow(
  settings: CcaSettings,
  kind: 'morning' | 'evening' | 'manual' = 'manual',
  push = true
): Promise<{ ok: boolean; latest: BriefingItem | null; error?: string }> {
  return runBriefingDirect(settings, kind, push);
}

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
      identity: 'Zest · 零部署纯手机 AI 助手',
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
    syncProactiveToNative();
  }
  return { ok: true };
}

// ---------- Shipments (synced to native parcel summary + Kuaidi100 live query) ----------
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
    smsEventId: input.smsEventId,
    status: input.status || (input.pickupCode ? 'arrived' : 'in_transit'),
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

export async function refreshShipments(_settings: HubConn): Promise<{ ok: boolean; updated: number; items: ShipmentItem[] }> {
  const items = readStore<ShipmentItem[]>(KEYS.shipments, []);
  const conns = mergeConnectors(readStore<CloudConnectorItem[]>(KEYS.connectors, []));
  const exp = conns.find((c) => c.id === 'express-track');
  const key = exp?.config?.key?.trim() || '';
  const customer = exp?.config?.customer?.trim() || '';
  const phone = exp?.config?.phoneTail?.trim() || '';
  if (!key || !customer || exp?.access === 'off') {
    return { ok: true, updated: 0, items };
  }

  let updatedCount = 0;
  const next = [...items];
  for (let i = 0; i < next.length; i++) {
    const s = next[i];
    if (s.status === 'signed' || !s.trackingNo || s.trackingNo.startsWith('PICKUP-') || s.trackingNo.startsWith('MANUAL-')) {
      continue;
    }
    const q = await queryKuaidi100Direct({ key, customer, trackingNo: s.trackingNo, carrier: s.carrierCode, phone });
    if (!q.ok) continue;
    const prevStatus = s.status;
    next[i] = {
      ...s,
      status: q.status || s.status,
      statusLabel: q.statusLabel || s.statusLabel,
      latestTrace: q.latestTrace || s.latestTrace,
      latestTime: q.latestTime || s.latestTime,
      traces: q.traces || s.traces,
      updatedAt: Date.now(),
    };
    updatedCount++;
    if (isNativeAndroid && prevStatus !== next[i].status && (next[i].status === 'arrived' || next[i].status === 'out_for_delivery' || next[i].status === 'signed')) {
      ccaBridge.scheduleNotification({
        id: 4_220_000 + (i % 100),
        title: `快递${next[i].statusLabel} · ${next[i].label || next[i].carrierName}`,
        body: next[i].latestTrace || next[i].trackingNo,
        delaySeconds: 1,
        urgent: false,
        category: 'parcel',
        actionMode: 'scene',
        deliverToChat: true,
      }).catch(() => {});
    }
  }
  if (updatedCount > 0) {
    writeStore(KEYS.shipments, next);
    syncParcelsNative(next);
  }
  return { ok: true, updated: updatedCount, items: next };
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
  if (saved.length === 0) writeStore(KEYS.connectors, merged);
  return { items: merged };
}

export async function saveConnectors(_settings: HubConn, items: CloudConnectorItem[]): Promise<{ items: CloudConnectorItem[]; mcpSync?: { ok: boolean } }> {
  writeStore(KEYS.connectors, items);
  syncProactiveToNative();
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
  const res = await httpRequest({
    url: `https://restapi.amap.com/v3/geocode/geo?address=${encodeURIComponent('北京站')}&key=${encodeURIComponent(key)}`,
    timeoutMs: 8000,
  });
  if (!res.ok) return { ok: false, message: `请求失败 HTTP ${res.status}` };
  try {
    const j = JSON.parse(res.text) as { status?: string; info?: string };
    return j.status === '1' ? { ok: true, message: '高德 Key 验证成功' } : { ok: false, message: j.info || 'Key 无效' };
  } catch {
    return { ok: false, message: '响应解析失败' };
  }
}

export async function autoResolveAmap(
  _settings: HubConn,
  query: string | { text: string; location?: PhoneLocation },
  location?: PhoneLocation
): Promise<AmapAutoResult> {
  const text = typeof query === 'string' ? query : query.text;
  const loc = typeof query === 'string' ? location : query.location;
  const conns = mergeConnectors(readStore<CloudConnectorItem[]>(KEYS.connectors, []));
  const amap = conns.find((c) => c.id === 'amap');
  if (!amap || amap.access === 'off') {
    return { ok: false, configured: false, error: '高德地图已关闭' };
  }
  const savedLoc = loc?.ok ? loc : readStore<PhoneLocation | null>(KEYS.location, null);
  return autoResolveAmapDirect(amap.config?.apiKey || '', amap.config?.defaultCity || '', text, savedLoc);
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
  const res = await httpRequest({
    url: `https://restapi.amap.com/v3/geocode/regeo?location=${lng.toFixed(6)},${lat.toFixed(6)}&key=${encodeURIComponent(amapKey)}`,
    timeoutMs: 8000,
  });
  try {
    const j = JSON.parse(res.text) as { status?: string; info?: string; regeocode?: { addressComponent?: Record<string, string>; formatted_address?: string } };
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
  syncProactiveToNative();
  return { ok: true };
}

export async function testQWeather(_settings: HubConn, payload: { apiKey?: string; apiHost?: string }): Promise<{ ok: boolean; message: string }> {
  const key = String(payload?.apiKey || '').trim();
  if (!key) return { ok: true, message: '不填 Key 也可使用免费天气源提醒' };
  const rawHost = String(payload?.apiHost || '').trim().replace(/\/+$/, '');
  const host = !rawHost ? 'https://devapi.qweather.com' : /^https?:\/\//i.test(rawHost) ? rawHost : `https://${rawHost}`;
  const res = await httpRequest({ url: `${host}/v7/weather/now?location=101010100&key=${encodeURIComponent(key)}`, timeoutMs: 8000 });
  try {
    const j = JSON.parse(res.text) as { code?: string; now?: { text?: string; temp?: string } };
    return j.code === '200' ? { ok: true, message: `和风天气连接成功（${j.now?.text || ''} ${j.now?.temp || ''}°C）` } : { ok: false, message: `返回错误码 ${j.code}` };
  } catch {
    return { ok: false, message: '请求失败' };
  }
}

export async function testFeishu(_settings: HubConn, payload?: Record<string, unknown>) {
  return testFeishuDirect({
    appId: String(payload?.appId || ''),
    appSecret: String(payload?.appSecret || ''),
    webhookUrl: String(payload?.webhookUrl || ''),
  });
}

export async function testExpress(_settings: HubConn, payload?: Record<string, unknown>) {
  return testExpressDirect({ key: String(payload?.key || ''), customer: String(payload?.customer || '') });
}

export async function testGitHub(_settings: HubConn, payload?: Record<string, unknown>) {
  return testGitHubDirect({ token: String(payload?.token || ''), repos: String(payload?.repos || '') });
}

export async function testRss(_settings: HubConn, payload?: Record<string, unknown>) {
  return testRssDirect({ urls: String(payload?.urls || '') });
}

export async function testSteam(_settings: HubConn, payload?: Record<string, unknown>) {
  return testSteamDirect({
    apiKey: String(payload?.apiKey || ''),
    steamId: String(payload?.steamId || ''),
    watchAppIds: String(payload?.watchAppIds || ''),
  });
}

export async function fetchConnectorContext(
  _settings: HubConn,
  payload?: { text?: string; location?: PhoneLocation; allForBriefing?: boolean }
): Promise<{ sections: ConnectorContextSection[] }> {
  const conns = mergeConnectors(readStore<CloudConnectorItem[]>(KEYS.connectors, []));
  const byId = new Map(conns.map((c) => [c.id, c]));
  const text = String(payload?.text || '');
  const all = Boolean(payload?.allForBriefing);
  const loc = payload?.location?.ok ? payload.location : readStore<PhoneLocation | null>(KEYS.location, null);
  const jobs: Array<Promise<ConnectorContextSection | null>> = [];

  if (all || /天气|下雨|降雨|气温|空气|穿衣|冷不冷|热不热/.test(text)) {
    const qw = byId.get('qweather');
    if (qw && qw.access !== 'off' && qw.config?.apiKey?.trim()) {
      jobs.push(withTimeout((async () => {
        const res = await queryQWeatherDirect({
          apiKey: qw.config!.apiKey,
          apiHost: qw.config!.apiHost,
          city: qw.config!.defaultCity || readStore<Partial<ProactiveConfig>>(KEYS.proactive, {}).weatherCity || '',
          location: loc,
        });
        return res.ok ? { id: 'qweather', title: '和风天气', text: res.summaryText } : null;
      })(), 7000));
    }
  }

  if (all || /飞书|feishu|lark|工作日程|公司日程|飞书任务/i.test(text)) {
    const fs = byId.get('feishu');
    if (fs && fs.access !== 'off' && fs.config?.appId && fs.config?.appSecret) {
      jobs.push(withTimeout((async () => {
        const res = await getFeishuSummaryDirect({
          appId: fs.config!.appId,
          appSecret: fs.config!.appSecret,
          calendarId: fs.config!.calendarId || 'primary',
        });
        return res.ok && (res.events.length || res.tasks.length)
          ? { id: 'feishu', title: '飞书日程与任务', text: res.summaryText }
          : null;
      })(), 7000));
    }
  }

  if (all || /github|\bpr\b|pull request|\bci\b|actions|workflow|仓库|issue/i.test(text)) {
    const gh = byId.get('github');
    if (gh && gh.access !== 'off' && (gh.config?.token || gh.config?.repos)) {
      jobs.push(withTimeout((async () => {
        const res = await fetchGitHubDigestDirect({ token: gh.config!.token, repos: gh.config!.repos });
        return res.ok && (res.failedRuns || res.openPrs || res.notifications)
          ? { id: 'github', title: 'GitHub 动态', text: res.summaryText }
          : null;
      })(), 7500));
    }
  }

  if (all || /rss|rsshub|订阅|公众号|更新|博客|论文/i.test(text)) {
    const rss = byId.get('rss');
    if (rss && rss.access !== 'off' && rss.config?.urls) {
      jobs.push(withTimeout((async () => {
        const res = await fetchRssDigestDirect({ urls: rss.config!.urls, maxPerFeed: Number(rss.config!.maxPerFeed) || 3 });
        return res.ok && res.items.length > 0 ? { id: 'rss', title: 'RSS / RSSHub 更新', text: res.summaryText } : null;
      })(), 8000));
    }
  }

  if (all || /steam|打折|特惠|愿望单|史低/i.test(text)) {
    const st = byId.get('steam');
    if (st && st.access !== 'off' && (st.config?.steamId || st.config?.watchAppIds)) {
      jobs.push(withTimeout((async () => {
        const res = await fetchSteamDigestDirect({
          apiKey: st.config!.apiKey,
          steamId: st.config!.steamId,
          watchAppIds: st.config!.watchAppIds,
        });
        return res.ok ? { id: 'steam', title: 'Steam 游戏动态', text: res.summaryText } : null;
      })(), 8000));
    }
  }

  const results = (await Promise.all(jobs)).filter((x): x is ConnectorContextSection => Boolean(x));
  return { sections: results };
}

export async function testWebSearch(_settings: HubConn, payload: { provider?: string; bochaKey?: string; tavilyKey?: string; serperKey?: string }): Promise<{ ok: boolean; message: string }> {
  const raw = String(payload?.provider || 'auto');
  const provider: WebSearchProvider = raw === 'bocha' || raw === 'tavily' || raw === 'serper' || raw === 'free' ? raw : 'auto';
  return testWebSearchDirect({
    provider,
    bochaKey: String(payload?.bochaKey || ''),
    tavilyKey: String(payload?.tavilyKey || ''),
    serperKey: String(payload?.serperKey || ''),
  });
}

export async function resolveLinks(_settings: HubConn, urls: string[]): Promise<{ items: ResolvedLinkPreview[] }> {
  const items: ResolvedLinkPreview[] = [];
  for (const url of urls.slice(0, 3)) {
    let siteName = '';
    try { siteName = new URL(url).hostname; } catch {}
    const res = await readWebpageDirect(url, { maxChars: 4800 });
    items.push({
      url,
      finalUrl: url,
      siteName,
      kind: 'article',
      title: res.title || url,
      description: res.description || undefined,
      content: res.content || undefined,
      ok: res.ok,
      error: res.error,
    });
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
