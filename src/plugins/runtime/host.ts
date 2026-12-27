import { ccaBridge } from '../../bridge/ccaBridge';
import {
  addShipment,
  completePlanByTitle,
  completeReminder,
  createPlan,
  createReminder,
  createTask,
  deletePlanByMatch,
  deleteReminder,
  emitEcosystemEvent,
  fetchPlans,
  fetchPluginData,
  fetchReminders,
  fetchShipments,
  fetchTasks,
  markPickupCollectedHub,
  savePluginData,
  updatePlan,
  updateReminder,
} from '../../services/hub';
import { aggregateActivePickups } from '../../services/actions';
import { addLedgerEntry, formatLedgerQueryForLlm } from '../../services/ledger';
import { listCapabilities } from './capabilityBus';
import { parseCcaActions, streamOpenClawChat } from '../../services/openclaw';
import type {
  CapturedEvent,
  InstalledPlugin,
  CCAPermission,
  CcaSettings,
  CcaTask,
  ProactiveReminder,
} from '../../types/cca';

export interface PluginChatOptions {
  newSideChat?: boolean;
  switchToChat?: boolean;
}

export interface PluginHostContext {
  settings: CcaSettings;
  events: CapturedEvent[];
  installedPlugins?: InstalledPlugin[];
  reminders?: ProactiveReminder[];
  tasks?: CcaTask[];
  collectedPickups?: string[];
  onToast: (msg: string) => void;
  onResize?: (height: number) => void;
  onRefreshInbox?: () => Promise<CapturedEvent[]>;
  onSendChat?: (prompt: string, opts?: PluginChatOptions) => void;
  onNavigate?: (target: string) => void;
  onRefreshReminders?: () => Promise<void>;
  onRefreshPlans?: () => Promise<void>;
  onRefreshPickups?: () => Promise<void>;
  onMarkPickupCollected?: (eventId: string, code?: string) => void;
  onRefreshTasks?: () => Promise<void>;
}

const MAX_STORAGE_BYTES = 512 * 1024;
const OTP_RE = /验证码|动态密码|动态码|校验码|verification code|OTP/i;
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

function storagePrefix(pluginId: string): string {
  return `cca.pluginstore.${pluginId}.`;
}

function storageKey(pluginId: string, key: string): string {
  return `${storagePrefix(pluginId)}${key}`;
}

function readLocalPluginStore(pluginId: string): Record<string, unknown> {
  const prefix = storagePrefix(pluginId);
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

function writeLocalPluginStore(pluginId: string, data: Record<string, unknown>): void {
  const prefix = storagePrefix(pluginId);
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
      localStorage.setItem(storageKey(pluginId, key), JSON.stringify(val ?? null));
    } catch {
      // Ignore quota overflow
    }
  }
}

export function syncLocalPluginStoreFromRemote(
  pluginId: string,
  data: Record<string, unknown>
): void {
  if (!PLUGIN_ID_RE.test(pluginId) || !data || typeof data !== 'object' || Array.isArray(data)) {
    return;
  }
  writeLocalPluginStore(pluginId, data);
}

async function copyTextFallback(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to execCommand fallback for WebView
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-9999px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  try {
    document.execCommand('copy');
  } finally {
    document.body.removeChild(ta);
  }
}

function assertPermission(plugin: InstalledPlugin, perm: CCAPermission) {
  if (!plugin.permissions.includes(perm)) {
    throw new Error(`permission not declared: ${perm}`);
  }
  if (!plugin.approvedPermissions.includes(perm)) {
    throw new Error(`permission not approved: ${perm}`);
  }
}

export async function handlePluginCall(
  plugin: InstalledPlugin,
  method: string,
  params: Record<string, unknown>,
  ctx: PluginHostContext
): Promise<unknown> {
  switch (method) {
    case 'resize': {
      const h = Number(params.height);
      if (Number.isFinite(h) && h > 0 && ctx.onResize) {
        ctx.onResize(h);
      }
      return { ok: true };
    }

    case 'toast': {
      ctx.onToast(String(params.text || '').slice(0, 120));
      return { ok: true };
    }

    case 'storage.get': {
      const key = String(params.key || '');
      if (!key) return null;
      const local = readLocalPluginStore(plugin.id);
      if (ctx.settings.hubUrl && ctx.settings.token.trim()) {
        try {
          const remote = await fetchPluginData(ctx.settings, plugin.id);
          const merged = { ...local, ...(remote.data || {}) };
          if (remote.updatedAt > 0) writeLocalPluginStore(plugin.id, merged);
          return key in merged ? merged[key] : null;
        } catch {
          // Offline fallback to local cache
        }
      }
      return key in local ? local[key] : null;
    }

    case 'storage.getAll': {
      const local = readLocalPluginStore(plugin.id);
      if (ctx.settings.hubUrl && ctx.settings.token.trim()) {
        try {
          const remote = await fetchPluginData(ctx.settings, plugin.id);
          const merged = { ...local, ...(remote.data || {}) };
          if (remote.updatedAt > 0) writeLocalPluginStore(plugin.id, merged);
          return merged;
        } catch {
          // Offline fallback to local cache
        }
      }
      return local;
    }

    case 'storage.set': {
      const key = String(params.key || '');
      if (!key) throw new Error('storage key required');
      const encoded = JSON.stringify(params.value ?? null);
      if (new Blob([encoded]).size > MAX_STORAGE_BYTES) {
        throw new Error('storage value exceeds 512 KB');
      }
      localStorage.setItem(storageKey(plugin.id, key), encoded);
      if (ctx.settings.hubUrl && ctx.settings.token.trim()) {
        await savePluginData(ctx.settings, plugin.id, {
          key,
          value: params.value ?? null,
        }).catch(() => {});
      }
      return { ok: true };
    }

    case 'storage.remove': {
      const key = String(params.key || '');
      if (key) {
        localStorage.removeItem(storageKey(plugin.id, key));
        if (ctx.settings.hubUrl && ctx.settings.token.trim()) {
          await savePluginData(ctx.settings, plugin.id, {
            key,
            remove: true,
          }).catch(() => {});
        }
      }
      return { ok: true };
    }

    case 'clipboard.write': {
      const text = String(params.text || '');
      await copyTextFallback(text);
      return { ok: true };
    }

    case 'clipboard.read': {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        try {
          return await navigator.clipboard.readText();
        } catch {
          throw new Error('无法读取剪贴板，请手动粘贴');
        }
      }
      throw new Error('无法读取剪贴板，请手动粘贴');
    }

    case 'ask': {
      assertPermission(plugin, 'assistant');
      const prompt = String(params.prompt || '').trim();
      if (!prompt) throw new Error('prompt required');
      return new Promise<string>((resolve, reject) => {
        let acc = '';
        let done = false;
        const timer = window.setTimeout(() => {
          if (done) return;
          done = true;
          handle.abort();
          reject(new Error('OpenClaw 请求超时'));
        }, 120_000);

        const handle = streamOpenClawChat(
          [
            {
              id: `p-${Date.now()}`,
              role: 'user',
              content: prompt,
              createdAt: Date.now(),
            },
          ],
          {
            ...ctx.settings,
            sessionKey: `cca-plugin-${plugin.id}`,
          },
          {
            onDelta: (chunk) => {
              acc += chunk;
            },
            onDone: () => {
              if (done) return;
              done = true;
              window.clearTimeout(timer);
              resolve(parseCcaActions(acc).cleanText);
            },
            onError: (msg) => {
              if (done) return;
              done = true;
              window.clearTimeout(timer);
              reject(new Error(msg));
            },
          }
        );
      });
    }

    case 'notify': {
      assertPermission(plugin, 'notify');
      const delayMinutes = Number(params.delayMinutes ?? 0);
      await ccaBridge.scheduleNotification({
        id: Math.floor(Date.now() % 1_000_000),
        title: String(params.title || plugin.name).slice(0, 120),
        body: String(params.body || '').slice(0, 500),
        delaySeconds: Number.isFinite(delayMinutes) ? Math.max(0, Math.round(delayMinutes * 60)) : 0,
        urgent: Boolean(params.urgent),
        deepLinkUrl: typeof params.deepLinkUrl === 'string' ? params.deepLinkUrl : undefined,
        deepLinkLabel: typeof params.deepLinkLabel === 'string' ? params.deepLinkLabel : undefined,
      });
      return { ok: true };
    }

    case 'openLink': {
      assertPermission(plugin, 'deeplink');
      return ccaBridge.openDeepLink({
        url: String(params.url || ''),
        fallbackUrl: typeof params.fallbackUrl === 'string' ? params.fallbackUrl : undefined,
      });
    }

    case 'calendar.list': {
      assertPermission(plugin, 'calendar.read');
      const days = Number(params.days ?? 7);
      const res = await ccaBridge.listCalendarEvents({
        daysAhead: Number.isFinite(days) ? Math.max(1, Math.min(30, Math.round(days))) : 7,
      });
      return res.items;
    }

    case 'calendar.create': {
      assertPermission(plugin, 'calendar.write');
      const startMs = new Date(String(params.startIso || '')).getTime();
      if (Number.isNaN(startMs)) throw new Error('invalid startIso');
      const endRaw = params.endIso ? new Date(String(params.endIso)).getTime() : NaN;
      const endMs = Number.isNaN(endRaw) ? startMs + 3600_000 : Math.max(endRaw, startMs + 15 * 60_000);
      return ccaBridge.createCalendarEvent({
        title: String(params.title || '').trim(),
        description: typeof params.description === 'string' ? params.description : undefined,
        location: typeof params.location === 'string' ? params.location : undefined,
        startMs,
        endMs,
      });
    }

    case 'inbox.list': {
      assertPermission(plugin, 'inbox.read');
      const sourceRaw = String(params.source || 'all').toLowerCase();
      const source = sourceRaw === 'sms' || sourceRaw === 'notification' ? sourceRaw : 'all';
      const limitRaw = Number(params.limit ?? 60);
      const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.round(limitRaw))) : 60;
      const includeOtp =
        typeof params.includeOtp === 'boolean' ? params.includeOtp : !ctx.settings.filterOtp;
      const baseEvents =
        params.refresh === true && ctx.onRefreshInbox
          ? await ctx.onRefreshInbox()
          : ctx.events;
      let filtered = source === 'all' ? baseEvents : baseEvents.filter((e) => e.source === source);
      if (!includeOtp) {
        filtered = filtered.filter((e) => !OTP_RE.test(`${e.title} ${e.body}`));
      }
      return filtered.slice(0, limit);
    }

    case 'chat.send': {
      assertPermission(plugin, 'assistant');
      const prompt = String(params.prompt || '').trim();
      if (!prompt) throw new Error('prompt required');
      if (!ctx.onSendChat) throw new Error('chat bridge unavailable');
      ctx.onSendChat(prompt, {
        newSideChat: Boolean(params.newSideChat),
        switchToChat: params.switchToChat !== false,
      });
      return { ok: true };
    }

    case 'reminders.list': {
      assertPermission(plugin, 'reminders');
      try {
        const res = await fetchReminders(ctx.settings);
        return res.items;
      } catch {
        return ctx.reminders || [];
      }
    }

    case 'reminders.add': {
      assertPermission(plugin, 'reminders');
      const title = String(params.title || '').trim();
      if (!title) throw new Error('title required');
      const dueRaw = params.dueAt ?? params.dueAtIso;
      const dueMs = typeof dueRaw === 'number' ? dueRaw : new Date(String(dueRaw || '')).getTime();
      if (Number.isNaN(dueMs)) throw new Error('invalid dueAt');
      const leadMinutes = Array.isArray(params.leadMinutes)
        ? params.leadMinutes.map((m) => Number(m)).filter((m) => Number.isFinite(m) && m >= 0)
        : [60, 15];
      const sourceRaw = String(params.source || 'manual');
      const source = ['chat', 'calendar', 'sms', 'manual'].includes(sourceRaw)
        ? (sourceRaw as ProactiveReminder['source'])
        : 'manual';
      const note = typeof params.note === 'string' ? params.note : undefined;
      const urgent = Boolean(params.urgent);
      const res = await createReminder(ctx.settings, {
        title,
        dueAt: dueMs,
        leadMinutes: leadMinutes.length > 0 ? leadMinutes : [15],
        source,
        note,
        urgent,
        deepLinkUrl: typeof params.deepLinkUrl === 'string' ? params.deepLinkUrl : undefined,
        deepLinkLabel: typeof params.deepLinkLabel === 'string' ? params.deepLinkLabel : undefined,
      });
      // Schedule a local notification fallback if within the next 7 days
      const now = Date.now();
      const sortedLeads = [...leadMinutes].sort((a, b) => a - b);
      const leadMin = sortedLeads.length > 0 ? sortedLeads[0] : 15;
      const fireAt = dueMs - leadMin * 60_000;
      const targetAt = fireAt > now + 10_000 ? fireAt : dueMs;
      if (targetAt > now + 5_000 && targetAt - now <= 7 * 24 * 3600_000) {
        const delaySeconds = Math.round((targetAt - now) / 1000);
        await ccaBridge
          .scheduleNotification({
            id: 4_000_000 + Math.floor(Math.random() * 500_000),
            title: targetAt < dueMs ? `快到点了：${title}` : `提醒：${title}`,
            body: note || `记得处理「${title}」～`,
            delaySeconds,
            urgent,
          })
          .catch(() => {});
      }
      await ctx.onRefreshReminders?.().catch(() => {});
      return res.item;
    }

    case 'reminders.complete': {
      assertPermission(plugin, 'reminders');
      const id = String(params.id || '').trim();
      if (!id) throw new Error('reminder id required');
      const res = await completeReminder(ctx.settings, id);
      await ctx.onRefreshReminders?.().catch(() => {});
      return res.item;
    }

    case 'reminders.update': {
      assertPermission(plugin, 'reminders');
      const id = String(params.id || '').trim();
      if (!id) throw new Error('reminder id required');
      const patch: Parameters<typeof updateReminder>[2] = {};
      if (typeof params.title === 'string' && params.title.trim()) patch.title = params.title.trim();
      if (params.dueAt !== undefined || params.dueAtIso !== undefined) {
        const dueRaw = params.dueAt ?? params.dueAtIso;
        const dueMs = typeof dueRaw === 'number' ? dueRaw : new Date(String(dueRaw || '')).getTime();
        if (Number.isNaN(dueMs)) throw new Error('invalid dueAt');
        patch.dueAt = dueMs;
      }
      if (typeof params.note === 'string') patch.note = params.note;
      if (typeof params.urgent === 'boolean') patch.urgent = params.urgent;
      if (Array.isArray(params.leadMinutes)) {
        patch.leadMinutes = params.leadMinutes.map(Number).filter((m) => Number.isFinite(m) && m >= 0);
      }
      const res = await updateReminder(ctx.settings, { id }, patch);
      await ctx.onRefreshReminders?.().catch(() => {});
      return res.item;
    }

    case 'reminders.delete': {
      assertPermission(plugin, 'reminders');
      const id = String(params.id || '').trim();
      if (!id) throw new Error('reminder id required');
      const res = await deleteReminder(ctx.settings, id);
      await ctx.onRefreshReminders?.().catch(() => {});
      return res;
    }

    case 'plans.list': {
      assertPermission(plugin, 'reminders');
      const res = await fetchPlans(ctx.settings);
      return res.items;
    }

    case 'plans.add': {
      assertPermission(plugin, 'reminders');
      const title = String(params.title || '').trim();
      if (!title) throw new Error('title required');
      const res = await createPlan(ctx.settings, {
        title,
        timeframe: typeof params.timeframe === 'string' ? params.timeframe : undefined,
        note: typeof params.note === 'string' ? params.note : undefined,
        priority: params.priority === 'high' ? 'high' : 'normal',
        source: 'manual',
      });
      await ctx.onRefreshPlans?.().catch(() => {});
      return res.item;
    }

    case 'plans.update': {
      assertPermission(plugin, 'reminders');
      const id = String(params.id || '').trim();
      if (!id) throw new Error('plan id required');
      const res = await updatePlan(
        ctx.settings,
        { id },
        {
          title: typeof params.title === 'string' ? params.title : undefined,
          timeframe: typeof params.timeframe === 'string' ? params.timeframe : undefined,
          note: typeof params.note === 'string' ? params.note : undefined,
          priority: params.priority === 'high' || params.priority === 'normal' ? params.priority : undefined,
        }
      );
      await ctx.onRefreshPlans?.().catch(() => {});
      return res.item;
    }

    case 'plans.complete': {
      assertPermission(plugin, 'reminders');
      const id = String(params.id || '').trim();
      const title = typeof params.title === 'string' ? params.title.trim() : '';
      const res = await completePlanByTitle(ctx.settings, { id: id || undefined, title: title || undefined });
      await ctx.onRefreshPlans?.().catch(() => {});
      return res;
    }

    case 'plans.delete': {
      assertPermission(plugin, 'reminders');
      const id = String(params.id || '').trim();
      const title = typeof params.title === 'string' ? params.title.trim() : '';
      const res = await deletePlanByMatch(ctx.settings, { id: id || undefined, title: title || undefined });
      await ctx.onRefreshPlans?.().catch(() => {});
      return res;
    }

    case 'pickups.list': {
      assertPermission(plugin, 'inbox.read');
      const shipRes = await fetchShipments(ctx.settings);
      return aggregateActivePickups(ctx.events, shipRes.items, ctx.collectedPickups || []);
    }

    case 'pickups.add': {
      assertPermission(plugin, 'inbox.read');
      const res = await addShipment(ctx.settings, {
        kind: params.kind === 'food' || params.kind === 'locker' || params.kind === 'shipment' ? params.kind : 'parcel',
        pickupCode: typeof params.pickupCode === 'string' ? params.pickupCode : undefined,
        trackingNo: typeof params.trackingNo === 'string' ? params.trackingNo : undefined,
        carrierName: typeof params.carrierName === 'string' ? params.carrierName : undefined,
        station: typeof params.station === 'string' ? params.station : undefined,
        deadline: typeof params.deadline === 'string' ? params.deadline : undefined,
        label: typeof params.label === 'string' ? params.label : undefined,
        note: typeof params.note === 'string' ? params.note : undefined,
        source: 'manual',
      });
      await ctx.onRefreshPickups?.().catch(() => {});
      return res.item;
    }

    case 'pickups.collect': {
      assertPermission(plugin, 'inbox.read');
      const eventId = String(params.eventId || params.id || '').trim();
      const code = typeof params.pickupCode === 'string' ? params.pickupCode : (typeof params.code === 'string' ? params.code : '');
      const trackingNo = typeof params.trackingNo === 'string' ? params.trackingNo : '';
      await markPickupCollectedHub(ctx.settings, { eventId: eventId || undefined, pickupCode: code || undefined, trackingNo: trackingNo || undefined });
      if (ctx.onMarkPickupCollected && (eventId || code || trackingNo)) {
        ctx.onMarkPickupCollected(eventId || trackingNo || `PICKUP-${code.toUpperCase()}`, code || trackingNo || undefined);
      }
      await ctx.onRefreshPickups?.().catch(() => {});
      return { ok: true };
    }

    case 'ledger.query': {
      const text = await formatLedgerQueryForLlm({
        month: typeof params.month === 'string' ? params.month : undefined,
        startDate: typeof params.startDate === 'string' ? params.startDate : undefined,
        endDate: typeof params.endDate === 'string' ? params.endDate : undefined,
        category: typeof params.category === 'string' ? params.category : undefined,
        keyword: typeof params.keyword === 'string' ? params.keyword : undefined,
        direction: params.direction === 'expense' || params.direction === 'income' ? params.direction : undefined,
      });
      return { ok: true, summary: text };
    }

    case 'ledger.add': {
      const res = await addLedgerEntry(
        {
          direction: params.direction === 'income' ? 'income' : 'expense',
          amount: Number(params.amount) || 0,
          merchant: typeof params.merchant === 'string' ? params.merchant : undefined,
          category: typeof params.category === 'string' ? (params.category as Parameters<typeof addLedgerEntry>[0]['category']) : undefined,
          account: typeof params.account === 'string' ? params.account : undefined,
          note: typeof params.note === 'string' ? params.note : undefined,
          source: 'manual',
        },
        false
      );
      return res;
    }

    case 'capabilities.list': {
      return listCapabilities();
    }

    case 'tasks.list': {
      assertPermission(plugin, 'tasks');
      try {
        const res = await fetchTasks(ctx.settings);
        return res.items;
      } catch {
        return ctx.tasks || [];
      }
    }

    case 'tasks.create': {
      assertPermission(plugin, 'tasks');
      const goal = String(params.goal || '').trim();
      if (!goal) throw new Error('goal required');
      const res = await createTask(ctx.settings, {
        title: typeof params.title === 'string' && params.title.trim() ? params.title.trim() : goal.slice(0, 32),
        goal,
        autoPush: params.autoPush !== false,
      });
      await ctx.onRefreshTasks?.().catch(() => {});
      return res.item;
    }

    case 'navigate': {
      if (!ctx.onNavigate) throw new Error('navigate unavailable');
      ctx.onNavigate(String(params.target || '').trim());
      return { ok: true };
    }

    case 'plugins.list': {
      assertPermission(plugin, 'plugins.bridge');
      return (ctx.installedPlugins || []).map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        version: p.version,
        placement: p.placement,
        icon: p.icon,
        status: p.status,
        permissions: p.permissions,
        subscriptions: p.subscriptions || [],
        capabilities: p.capabilities || [],
        dataSchema: p.dataSchema,
        updatedAt: p.updatedAt,
      }));
    }

    case 'plugins.readData': {
      assertPermission(plugin, 'plugins.bridge');
      const targetId = String(params.pluginId || '').trim();
      if (!PLUGIN_ID_RE.test(targetId)) throw new Error('invalid pluginId');
      const remote = await fetchPluginData(ctx.settings, targetId);
      const data = remote.data || {};
      const key = typeof params.key === 'string' && params.key.trim() ? params.key.trim() : '';
      return key ? (key in data ? data[key] : null) : data;
    }

    case 'plugins.writeData': {
      assertPermission(plugin, 'plugins.bridge');
      const targetId = String(params.pluginId || '').trim();
      if (!PLUGIN_ID_RE.test(targetId)) throw new Error('invalid pluginId');
      if (params.data && typeof params.data === 'object' && !Array.isArray(params.data)) {
        return savePluginData(ctx.settings, targetId, {
          data: params.data as Record<string, unknown>,
        });
      }
      const key = typeof params.key === 'string' ? params.key.trim() : '';
      if (!key) throw new Error('key or data required');
      if ('appendItem' in params && params.appendItem !== undefined) {
        return savePluginData(ctx.settings, targetId, {
          key,
          appendItem: params.appendItem,
          dedupeKey: typeof params.dedupeKey === 'string' ? params.dedupeKey : undefined,
          maxItems: typeof params.maxItems === 'number' ? params.maxItems : undefined,
        });
      }
      return savePluginData(ctx.settings, targetId, {
        key,
        value: params.value,
        remove: params.remove === true,
      });
    }

    case 'plugins.emit': {
      assertPermission(plugin, 'plugins.bridge');
      const topic = String(params.topic || '').trim().toLowerCase();
      if (!topic) throw new Error('topic required');
      return emitEcosystemEvent(ctx.settings, {
        topic,
        sourcePluginId: plugin.id,
        payload: params.payload ?? {},
        notifyAssistant: params.notifyAssistant === true,
      });
    }

    case 'alarm.set': {
      assertPermission(plugin, 'alarm');
      return ccaBridge.setAlarm({
        hour: Number(params.hour ?? 8),
        minute: Number(params.minute ?? 0),
        message: String(params.message || plugin.name),
      });
    }

    case 'timer.set': {
      assertPermission(plugin, 'alarm');
      return ccaBridge.setTimer({
        seconds: Math.max(1, Math.round(Number(params.seconds ?? 60))),
        message: String(params.message || plugin.name),
      });
    }

    default:
      throw new Error(`unknown method: ${method}`);
  }
}
