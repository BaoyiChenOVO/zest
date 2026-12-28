export interface PluginStorageReadStat {
  key: string;
  found: boolean;
  at: number;
}

export interface PluginTelemetryRecord {
  pluginId: string;
  lastOpenedAt?: number;
  storageReads: PluginStorageReadStat[];
  recentErrors: Array<{ message: string; at: number }>;
}

const TELEMETRY_KEY = 'zest.plugin.telemetry.v1';
const MAX_PLUGINS = 30;
const MAX_STORAGE_READS = 16;
const MAX_ERRORS = 5;

function readAll(): Record<string, PluginTelemetryRecord> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(TELEMETRY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, PluginTelemetryRecord>)
      : {};
  } catch {
    return {};
  }
}

function writeAll(map: Record<string, PluginTelemetryRecord>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const entries = Object.entries(map);
    if (entries.length > MAX_PLUGINS) {
      entries.sort((a, b) => (b[1].lastOpenedAt || 0) - (a[1].lastOpenedAt || 0));
      const trimmed: Record<string, PluginTelemetryRecord> = {};
      for (const [k, v] of entries.slice(0, MAX_PLUGINS)) {
        trimmed[k] = v;
      }
      localStorage.setItem(TELEMETRY_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(TELEMETRY_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota overflow
  }
}

function ensureRecord(
  map: Record<string, PluginTelemetryRecord>,
  pluginId: string
): PluginTelemetryRecord {
  const existing = map[pluginId];
  if (existing && typeof existing === 'object') {
    return {
      pluginId,
      lastOpenedAt: existing.lastOpenedAt,
      storageReads: Array.isArray(existing.storageReads) ? [...existing.storageReads] : [],
      recentErrors: Array.isArray(existing.recentErrors) ? [...existing.recentErrors] : [],
    };
  }
  return {
    pluginId,
    storageReads: [],
    recentErrors: [],
  };
}

export function recordPluginOpened(pluginId: string): void {
  const clean = String(pluginId || '').trim();
  if (!clean) return;
  const map = readAll();
  const rec = ensureRecord(map, clean);
  rec.lastOpenedAt = Date.now();
  map[clean] = rec;
  writeAll(map);
}

export function recordPluginStorageRead(pluginId: string, key: string, found: boolean): void {
  const cleanId = String(pluginId || '').trim();
  const cleanKey = String(key || '').trim();
  if (!cleanId || !cleanKey) return;
  const map = readAll();
  const rec = ensureRecord(map, cleanId);
  const filtered = rec.storageReads.filter((r) => r.key !== cleanKey);
  filtered.unshift({ key: cleanKey, found: Boolean(found), at: Date.now() });
  rec.storageReads = filtered.slice(0, MAX_STORAGE_READS);
  map[cleanId] = rec;
  writeAll(map);
}

export function recordPluginRuntimeError(pluginId: string, message: string): void {
  const cleanId = String(pluginId || '').trim();
  const cleanMsg = String(message || '').trim().slice(0, 200);
  if (!cleanId || !cleanMsg) return;
  const map = readAll();
  const rec = ensureRecord(map, cleanId);
  const now = Date.now();
  // Dedupe consecutive identical errors to keep diagnostics crisp
  if (rec.recentErrors[0]?.message === cleanMsg) {
    rec.recentErrors[0] = { message: cleanMsg, at: now };
  } else {
    rec.recentErrors.unshift({ message: cleanMsg, at: now });
    rec.recentErrors = rec.recentErrors.slice(0, MAX_ERRORS);
  }
  map[cleanId] = rec;
  writeAll(map);
}

export function getPluginTelemetry(pluginId: string): PluginTelemetryRecord | null {
  const clean = String(pluginId || '').trim();
  if (!clean) return null;
  const map = readAll();
  return map[clean] || null;
}

export function clearPluginTelemetry(pluginId?: string): void {
  if (typeof localStorage === 'undefined') return;
  if (!pluginId) {
    localStorage.removeItem(TELEMETRY_KEY);
    return;
  }
  const map = readAll();
  delete map[String(pluginId).trim()];
  writeAll(map);
}
