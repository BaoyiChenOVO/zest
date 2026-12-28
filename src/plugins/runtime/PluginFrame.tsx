import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Wrench, X } from 'lucide-react';
import type {
  CapturedEvent,
  InstalledPlugin,
  CcaSettings,
  CcaTask,
  ProactiveReminder,
  ThemeMode,
} from '../../types/cca';
import { buildPluginSrcdoc } from './buildSrcdoc';
import { subscribeBusEvent } from './capabilityBus';
import { handlePluginCall, type PluginChatOptions } from './host';
import { recordPluginOpened, recordPluginRuntimeError } from './telemetry';

export interface HostPushEvent {
  event: string;
  payload: unknown;
  targetPluginId?: string;
}

interface PluginFrameProps {
  plugin: InstalledPlugin;
  mode: 'card' | 'page';
  theme: ThemeMode;
  settings: CcaSettings;
  events: CapturedEvent[];
  installedPlugins?: InstalledPlugin[];
  reminders?: ProactiveReminder[];
  tasks?: CcaTask[];
  onToast: (msg: string) => void;
  onRefreshInbox?: () => Promise<CapturedEvent[]>;
  onSendChat?: (prompt: string, opts?: PluginChatOptions) => void;
  onNavigate?: (target: string) => void;
  onRefreshReminders?: () => Promise<void>;
  onRefreshPlans?: () => Promise<void>;
  onRefreshPickups?: () => Promise<void>;
  onMarkPickupCollected?: (eventId: string, code?: string) => void;
  onRefreshTasks?: () => Promise<void>;
  collectedPickups?: string[];
  subscribeHostEvents?: (listener: (ev: HostPushEvent) => void) => () => void;
}

const INBOX_EVENTS = new Set(['sms', 'notification', 'captured']);

export const PluginFrame: React.FC<PluginFrameProps> = ({
  plugin,
  mode,
  theme,
  settings,
  events,
  installedPlugins,
  reminders,
  tasks,
  onToast,
  onRefreshInbox,
  onSendChat,
  onNavigate,
  onRefreshReminders,
  onRefreshPlans,
  onRefreshPickups,
  onMarkPickupCollected,
  onRefreshTasks,
  collectedPickups,
  subscribeHostEvents,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState(84);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  useEffect(() => {
    setRuntimeError(null);
    recordPluginOpened(plugin.id);
  }, [plugin.id, plugin.version, plugin.updatedAt]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const installedPluginsRef = useRef(installedPlugins);
  installedPluginsRef.current = installedPlugins;
  const remindersRef = useRef(reminders);
  remindersRef.current = reminders;
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const pluginRef = useRef(plugin);
  pluginRef.current = plugin;
  const toastRef = useRef(onToast);
  toastRef.current = onToast;
  const refreshInboxRef = useRef(onRefreshInbox);
  refreshInboxRef.current = onRefreshInbox;
  const sendChatRef = useRef(onSendChat);
  sendChatRef.current = onSendChat;
  const navigateRef = useRef(onNavigate);
  navigateRef.current = onNavigate;
  const refreshRemindersRef = useRef(onRefreshReminders);
  refreshRemindersRef.current = onRefreshReminders;
  const refreshPlansRef = useRef(onRefreshPlans);
  refreshPlansRef.current = onRefreshPlans;
  const refreshPickupsRef = useRef(onRefreshPickups);
  refreshPickupsRef.current = onRefreshPickups;
  const markPickupCollectedRef = useRef(onMarkPickupCollected);
  markPickupCollectedRef.current = onMarkPickupCollected;
  const collectedPickupsRef = useRef(collectedPickups);
  collectedPickupsRef.current = collectedPickups;
  const refreshTasksRef = useRef(onRefreshTasks);
  refreshTasksRef.current = onRefreshTasks;

  const srcDoc = useMemo(
    () => buildPluginSrcdoc(plugin, theme, mode),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plugin.id, plugin.version, plugin.updatedAt, theme, mode]
  );

  useEffect(() => {
    const unsubBus = subscribeBusEvent('*', (busEv) => {
      const curPlugin = pluginRef.current;
      if (busEv.topic === 'plugin.data.changed') {
        const payload = (
          busEv.payload && typeof busEv.payload === 'object' ? busEv.payload : {}
        ) as { pluginId?: string; sourcePluginId?: string };
        if (payload.pluginId && payload.pluginId !== curPlugin.id) return;
        if (busEv.source === 'plugin' && payload.sourcePluginId === curPlugin.id) return;
        const win = iframeRef.current?.contentWindow;
        if (!win) return;
        try {
          win.postMessage({ __cca: 1, type: 'event', event: 'plugin.data.changed', payload: busEv.payload }, '*');
          win.postMessage({ __cca: 1, type: 'event', event: 'pluginData', payload: busEv.payload }, '*');
        } catch {
          // Ignore disposed iframe
        }
        return;
      }
      // Always deliver domain changes for modules the plugin has permission to read,
      // or explicit plugins.bridge events when approved.
      if (busEv.topic === 'plugins.changed') {
        // allowed
      } else if (busEv.topic.startsWith('reminders.') || busEv.topic.startsWith('plans.')) {
        if (!curPlugin.approvedPermissions.includes('reminders')) return;
      } else if (busEv.topic.startsWith('pickups.')) {
        if (!curPlugin.approvedPermissions.includes('inbox.read')) return;
      } else if (!busEv.topic.startsWith('ledger.')) {
        if (!curPlugin.approvedPermissions.includes('plugins.bridge')) return;
      }
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      try {
        win.postMessage({ __cca: 1, type: 'event', event: busEv.topic, payload: busEv.payload }, '*');
      } catch {
        // Ignore disposed iframe
      }
    });
    return unsubBus;
  }, []);

  useEffect(() => {
    if (!subscribeHostEvents) return;
    return subscribeHostEvents((ev) => {
      const curPlugin = pluginRef.current;
      if (ev.targetPluginId && ev.targetPluginId !== curPlugin.id) return;
      if (INBOX_EVENTS.has(ev.event) && !curPlugin.approvedPermissions.includes('inbox.read')) {
        return;
      }
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      try {
        win.postMessage({ __cca: 1, type: 'event', event: ev.event, payload: ev.payload }, '*');
      } catch {
        // Ignore disposed iframe
      }
    });
  }, [subscribeHostEvents]);

  useEffect(() => {
    const listener = (ev: MessageEvent) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || ev.source !== win) return;
      const data = ev.data;
      if (!data || data.__cca !== 1) return;
      if (data.type === 'runtime_error') {
        const msg = String(data.message || '插件脚本运行出错');
        const loc = data.line ? ` (line ${data.line}${data.col ? `:${data.col}` : ''})` : '';
        const fullErr = `${msg}${loc}`;
        recordPluginRuntimeError(pluginRef.current.id, fullErr);
        setRuntimeError(fullErr);
        return;
      }
      if (typeof data.method !== 'string') return;

      const reply = (payload: { result?: unknown; error?: string }) => {
        try {
          win.postMessage({ __cca: 1, id: data.id, ...payload }, '*');
        } catch {
          // Ignore disposed iframe
        }
      };

      if (data.method === 'resize') {
        if (mode === 'card') {
          const next = Number(data.params?.height);
          if (Number.isFinite(next) && next > 0) {
            setHeight(Math.max(48, Math.min(640, Math.ceil(next))));
          }
        }
        return;
      }

      handlePluginCall(
        pluginRef.current,
        data.method,
        (data.params && typeof data.params === 'object' ? data.params : {}) as Record<string, unknown>,
        {
          settings: settingsRef.current,
          events: eventsRef.current,
          installedPlugins: installedPluginsRef.current,
          reminders: remindersRef.current,
          tasks: tasksRef.current,
          collectedPickups: collectedPickupsRef.current,
          onToast: toastRef.current,
          onRefreshInbox: refreshInboxRef.current,
          onSendChat: sendChatRef.current,
          onNavigate: navigateRef.current,
          onRefreshReminders: refreshRemindersRef.current,
          onRefreshPlans: refreshPlansRef.current,
          onRefreshPickups: refreshPickupsRef.current,
          onMarkPickupCollected: markPickupCollectedRef.current,
          onRefreshTasks: refreshTasksRef.current,
        }
      )
        .then((result) => reply({ result }))
        .catch((err) =>
          reply({ error: err instanceof Error ? err.message : String(err) })
        );
    };

    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [mode]);

  const iframeEl = (
    <iframe
      ref={iframeRef}
      title={plugin.name}
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      style={
        mode === 'card'
          ? {
              width: '100%',
              height: `${height}px`,
              border: 0,
              background: 'var(--surface)',
              colorScheme: theme,
              display: 'block',
            }
          : {
              width: '100%',
              height: '100%',
              flex: 1,
              border: 0,
              background: 'var(--bg)',
              colorScheme: theme,
              display: 'block',
            }
      }
    />
  );

  if (!runtimeError) return iframeEl;

  return (
    <div className={mode === 'page' ? 'flex flex-col flex-1 min-h-0 h-full relative' : 'flex flex-col relative'}>
      {iframeEl}
      <div
        className="mx-3 mb-3 px-3 py-2.5 rounded-2xl border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)] text-[12px] flex items-center gap-2 shrink-0"
        style={mode === 'page' ? { marginBottom: 'calc(12px + var(--safe-bottom))' } : undefined}
      >
        <AlertTriangle size={15} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate" title={runtimeError}>
          {runtimeError}
        </span>
        {onSendChat && (
          <button
            type="button"
            className="px-2.5 py-1 rounded-full bg-[var(--danger)] text-white border-0 text-[11.5px] font-medium flex items-center gap-1 shrink-0"
            onClick={() => {
              const errSnap = runtimeError.slice(0, 240);
              setRuntimeError(null);
              onSendChat(
                `请帮我修复本地插件「${plugin.name}」(id=${plugin.id})：运行时报错「${errSnap}」。请先调用 zest_plugin_get 查看源码，优先使用 zest_plugin_patch 局部修复并通过沙箱自检。`
              );
            }}
          >
            <Wrench size={11} />
            一键修复
          </button>
        )}
        <button
          type="button"
          aria-label="关闭错误提示"
          className="w-6 h-6 rounded-full bg-transparent border-0 text-[var(--danger)] flex items-center justify-center shrink-0"
          onClick={() => setRuntimeError(null)}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
};
