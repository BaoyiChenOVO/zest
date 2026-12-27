import { useCallback, useEffect, useRef, useState } from 'react';
import { STORAGE_KEYS } from '../data/defaults';
import { deleteRemotePlugin, fetchPlugins } from '../services/hub';
import type {
  InstalledPlugin,
  CCAPermission,
  CcaSettings,
} from '../types/cca';

const LOW_RISK = new Set<CCAPermission>(['assistant', 'notify', 'reminders']);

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
    try {
      const curSettings = settingsRef.current;
      const { plugins: remoteList, errors } = await fetchPlugins(curSettings);
      const curDismissed = dismissedRef.current;
      const remoteIds = new Set(remoteList.map((p) => p.id));

      const toasts: string[] = [];

      setInstalled((prev) => {
        const prevMap = new Map(prev.map((p) => [p.id, p]));
        const next: InstalledPlugin[] = [];

        for (const remote of remoteList) {
          if (curDismissed[remote.id] === remote.version) {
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
            existing.updatedAt !== remote.updatedAt
          ) {
            const needsReapproval = !isSubset(
              remote.permissions,
              existing.approvedPermissions
            );
            next.push({
              ...remote,
              status: needsReapproval ? 'pending' : existing.status,
              approvedPermissions: needsReapproval
                ? existing.approvedPermissions.filter((p) =>
                    remote.permissions.includes(p)
                  )
                : existing.approvedPermissions,
              installedAt: existing.installedAt,
            });
            if (needsReapproval) {
              toasts.push(`插件「${remote.name}」请求了新权限，待你批准`);
            }
          } else {
            next.push(existing);
          }
        }

        // Removed on hub -> drop locally
        return next.filter((p) => remoteIds.has(p.id));
      });

      for (const msg of toasts) {
        toastRef.current(msg);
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
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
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
