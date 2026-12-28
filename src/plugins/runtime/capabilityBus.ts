import type { CCAPermission } from '../../types/cca';

export interface PluginBusEvent {
  topic: string;
  source: string;
  payload: unknown;
  at: number;
}

export interface CapabilityDescriptor {
  id: string;
  domain: string;
  description: string;
  permissions?: CCAPermission[];
}

export type BusEventListener = (event: PluginBusEvent) => void;

const listeners = new Map<string, Set<BusEventListener>>();
const capabilities = new Map<string, CapabilityDescriptor>();

function normalizeTopic(topic: string): string {
  return String(topic || '').trim().toLowerCase();
}

export function subscribeBusEvent(topicOrWildcard: string, handler: BusEventListener): () => void {
  const key = normalizeTopic(topicOrWildcard) || '*';
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(handler);
  return () => {
    const cur = listeners.get(key);
    if (!cur) return;
    cur.delete(handler);
    if (cur.size === 0) listeners.delete(key);
  };
}

export function dispatchBusEvent(topic: string, payload: unknown, source = 'host'): PluginBusEvent {
  const norm = normalizeTopic(topic);
  const event: PluginBusEvent = {
    topic: norm,
    source: String(source || 'host'),
    payload,
    at: Date.now(),
  };
  if (!norm) return event;

  const notified = new Set<BusEventListener>();
  const invoke = (set?: Set<BusEventListener>) => {
    if (!set) return;
    for (const fn of Array.from(set)) {
      if (notified.has(fn)) continue;
      notified.add(fn);
      try {
        fn(event);
      } catch {
        // Isolate subscriber errors
      }
    }
  };

  invoke(listeners.get(norm));
  // Domain wildcard e.g. "reminders.*"
  const dotIdx = norm.indexOf('.');
  if (dotIdx > 0) {
    invoke(listeners.get(`${norm.slice(0, dotIdx)}.*`));
  }
  invoke(listeners.get('*'));
  return event;
}

export function registerCapability(desc: CapabilityDescriptor): void {
  const id = String(desc.id || '').trim();
  if (!id) return;
  capabilities.set(id, { ...desc, id });
}

export function listCapabilities(): CapabilityDescriptor[] {
  return Array.from(capabilities.values());
}

export function clearBusForTests(): void {
  listeners.clear();
  capabilities.clear();
}

// Register core host capabilities uniformly for both plugins and LLM tools
const CORE_CAPABILITIES: CapabilityDescriptor[] = [
  { id: 'reminders.read', domain: 'reminders', description: '读取近期惦记与待办提醒', permissions: ['reminders'] },
  { id: 'reminders.write', domain: 'reminders', description: '创建、修改、完成、删除近期惦记提醒', permissions: ['reminders'] },
  { id: 'plans.read', domain: 'plans', description: '读取近期计划', permissions: ['reminders'] },
  { id: 'plans.write', domain: 'plans', description: '创建、修改、完成、删除近期计划', permissions: ['reminders'] },
  { id: 'agenda.read', domain: 'agenda', description: '读取今日安排总表', permissions: ['agenda'] },
  { id: 'agenda.write', domain: 'agenda', description: '向今日安排总表发布或清空时间轴安排', permissions: ['agenda'] },
  { id: 'pickups.read', domain: 'pickups', description: '汇总短信取件码与在途快递', permissions: ['inbox.read'] },
  { id: 'pickups.write', domain: 'pickups', description: '添加或标记已取件', permissions: ['inbox.read'] },
  { id: 'calendar.read', domain: 'calendar', description: '读取未来系统日程', permissions: ['calendar.read'] },
  { id: 'calendar.write', domain: 'calendar', description: '写入系统日历日程', permissions: ['calendar.write'] },
  { id: 'ledger.read', domain: 'ledger', description: '查询本地账本消费统计与明细' },
  { id: 'ledger.write', domain: 'ledger', description: '本地记账与删除账单' },
  { id: 'alarm.write', domain: 'alarm', description: '创建系统闹钟与倒计时', permissions: ['alarm'] },
  { id: 'notify.write', domain: 'notify', description: '发送或预约锁屏提醒', permissions: ['notify'] },
  { id: 'proactive.read', domain: 'proactive', description: '读取主动关怀与简报配置' },
  { id: 'proactive.write', domain: 'proactive', description: '调整主动关怀与早晚简报设置' },
  { id: 'memory.read', domain: 'memory', description: '查看本地长期记忆' },
  { id: 'memory.write', domain: 'memory', description: '保存或遗忘本地长期记忆' },
  { id: 'plugins.lifecycle', domain: 'plugins', description: '列出、读取源码、创建/更新、删除与读写本地微插件数据', permissions: ['plugins.bridge'] },
  { id: 'bus.pubsub', domain: 'bus', description: '插件与宿主之间发布/订阅本地事件总线', permissions: ['plugins.bridge'] },
];

for (const cap of CORE_CAPABILITIES) {
  registerCapability(cap);
}
