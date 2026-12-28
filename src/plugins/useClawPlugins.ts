import { useCallback, useEffect, useRef, useState } from 'react';
import { STORAGE_KEYS } from '../data/defaults';
import { deleteRemotePlugin, fetchPlugins, LOCAL_PLUGINS_CHANGED_EVENT } from '../services/hub';
import type {
  InstalledPlugin,
  CCAPermission,
  CcaSettings,
} from '../types/cca';

const LOW_RISK = new Set<CCAPermission>(['assistant', 'notify', 'reminders', 'agenda']);

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isLowRiskOnly(perms: CCAPermission[]): boolean {
  return perms.every((p) => LOW_RISK.has(p));
}

function isSubset(next: CCAPermission[], approved: CCAPermission[]): boolean {
  const set = new Set(approved);
  return next.every((p) => set.has(p));
}

export function useClawPlugins(
  settings: CcaSettings,
  onToast: (msg: string) => void
) {
  const [installed, setInstalled] = useState<InstalledPlugin[]>(() =>
    loadJson<InstalledPlugin[]>(STORAGE_KEYS.installedPlugins, [])
  );
  const [dismissed, setDismissed] = useState<Record<string, string>>(() =>
    loadJson<Record<string, string>>(STORAGE_KEYS.dismissedPlugins, {})
  );
  const [hubStatus, setHubStatus] = useState<{ ok: boolean; message: string }>({
    ok: false,
    message: '未同步',
  });
  const [syncing, setSyncing] = useState(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const installedRef = useRef(installed);
  installedRef.current = installed;
  const dismissedRef = useRef(dismissed);
  dismissedRef.current = dismissed;
  const toastRef = useRef(onToast);
  toastRef.current = onToast;
  const inFlightRef = useRef(false);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.installedPlugins, JSON.stringify(installed));
  }, [installed]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.dismissedPlugins, JSON.stringify(dismissed));
  }, [dismissed]);

  const sync = useCallback(async (manual = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (manual) setSyncing(true);
    const startedAt = Date.now();
    try {
      const curSettings = settingsRef.current;
      const { plugins: remoteList, errors } = await fetchPlugins(curSettings);
      const remoteIds = new Set(remoteList.map((p) => p.id));

      // Always read fresh dismissed map so clears from hub.ts take effect immediately
      const freshDismissed = loadJson<Record<string, string>>(STORAGE_KEYS.dismissedPlugins, {});
      let dismissedChanged = false;
      const nextDismissed: Record<string, string> = {};
      for (const [k, v] of Object.entries(freshDismissed)) {
        if (remoteIds.has(k)) {
          nextDismissed[k] = v;
        } else {
          dismissedChanged = true;
        }
      }
      if (dismissedChanged || JSON.stringify(nextDismissed) !== JSON.stringify(dismissedRef.current)) {
        dismissedRef.current = nextDismissed;
        setDismissed(nextDismissed);
      }

      const prev = installedRef.current;
      const prevMap = new Map(prev.map((p) => [p.id, p]));
      const next: InstalledPlugin[] = [];
      const toasts: string[] = [];

      for (const remote of remoteList) {
        if (nextDismissed[remote.id] === remote.version) {
          continue;
        }
        const existing = prevMap.get(remote.id);
        if (!existing) {
          const autoApprove =
            curSettings.autoInstallPlugins && isLowRiskOnly(remote.permissions);
          next.push({
            ...remote,
            status: autoApprove ? 'active' : 'pending',
            approvedPermissions: autoApprove ? [...remote.permissions] : [],
            installedAt: Date.now(),
          });
          toasts.push(
            autoApprove
              ? `Zest 新增了插件「${remote.name}」`
              : `Zest 新增了插件「${remote.name}」，需要你批准权限`
          );
        } else if (
          existing.version !== remote.version ||
          existing.updatedAt !== remote.updatedAt ||
          existing.html !== remote.html ||
          existing.name !== remote.name ||
          existing.description !== remote.description ||
          existing.icon !== remote.icon ||
          existing.placement !== remote.placement ||
          JSON.stringify(existing.permissions) !== JSON.stringify(remote.permissions)
        ) {
          const alreadyApproved = isSubset(
            remote.permissions,
            existing.approvedPermissions
          );
          const autoApproveUpdate =
            curSettings.autoInstallPlugins && isLowRiskOnly(remote.permissions);
          if (alreadyApproved || autoApproveUpdate) {
            next.push({
              ...remote,
              status: existing.status === 'disabled' ? 'disabled' : 'active',
              approvedPermissions: alreadyApproved
                ? [...existing.approvedPermissions]
                : [...remote.permissions],
              installedAt: existing.installedAt,
            });
          } else {
            next.push({
              ...remote,
              status: 'pending',
              approvedPermissions: existing.approvedPermissions.filter((p) =>
                remote.permissions.includes(p)
              ),
              installedAt: existing.installedAt,
            });
            toasts.push(`插件「${remote.name}」请求了新权限，待你批准`);
          }
        } else {
          next.push(existing);
        }
      }

      const finalNext = next.filter((p) => remoteIds.has(p.id));
      installedRef.current = finalNext;
      setInstalled(finalNext);

      if (manual) {
        const elapsed = Date.now() - startedAt;
        if (elapsed < 350) {
          await new Promise((r) => window.setTimeout(r, 350 - elapsed));
        }
      }

      for (const msg of toasts) {
        toastRef.current(msg);
      }
      if (manual && toasts.length === 0) {
        toastRef.current(
          remoteList.length > 0
            ? `已刷新，共 ${remoteList.length} 个本地插件`
            : '已刷新，暂无本地插件'
        );
      }

      setHubStatus({
        ok: true,
        message:
          errors.length > 0
            ? `本地空间（${remoteList.length} 个插件，${errors.length} 个格式异常）`
            : `本地空间（${remoteList.length} 个插件）`,
      });
    } catch (err) {
      setHubStatus({
        ok: false,
        message: err instanceof Error ? err.message : '读取本地插件失败',
      });
      if (manual) {
        toastRef.current(err instanceof Error ? err.message : '刷新插件失败');
      }
    } finally {
      inFlightRef.current = false;
      if (manual) setSyncing(false);
    }
  }, []);

  useEffect(() => {
    sync(false);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        sync(false);
      }
    }, 30_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') sync(false);
    };
    const onLocalChange = () => {
      void sync(false);
    };
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === 'xcc.local.plugins' ||
        e.key === STORAGE_KEYS.dismissedPlugins
      ) {
        void sync(false);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener(LOCAL_PLUGINS_CHANGED_EVENT, onLocalChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener(LOCAL_PLUGINS_CHANGED_EVENT, onLocalChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [sync]);

  const approve = useCallback((id: string) => {
    setInstalled((prev) =>
      prev.map((p) =>
        p.id === id
          ? {
              ...p,
              status: 'active',
              approvedPermissions: [...p.permissions],
            }
          : p
      )
    );
    toastRef.current('已批准并启用插件');
  }, []);

  const toggle = useCallback((id: string) => {
    setInstalled((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        if (p.status === 'pending') return p;
        return { ...p, status: p.status === 'active' ? 'disabled' : 'active' };
      })
    );
  }, []);

  const remove = useCallback(
    async (id: string) => {
      const target = installed.find((p) => p.id === id);
      if (target) {
        setDismissed((prev) => ({ ...prev, [id]: target.version }));
      }
      setInstalled((prev) => prev.filter((p) => p.id !== id));
      try {
        await deleteRemotePlugin(settingsRef.current, id);
        toastRef.current(`已移除插件「${target?.name || id}」`);
      } catch {
        toastRef.current('已在本地移除插件');
      }
    },
    [installed]
  );

  const syncNow = useCallback(() => {
    void sync(true);
  }, [sync]);

  return {
    installed,
    hubStatus,
    syncing,
    syncNow,
    approve,
    reject: remove,
    toggle,
    remove,
  };
}
