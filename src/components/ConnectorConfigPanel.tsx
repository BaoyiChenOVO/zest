import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  MapPin,
  Pause,
  Play,
  RefreshCw,
  Save,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { ccaBridge } from '../bridge/ccaBridge';
import { MCP_CONNECTOR_GUIDES } from '../data/defaults';
import type {
  CloudConnectorItem,
  CcaSettings,
  NowPlayingInfo,
  PermissionsStatus,
} from '../types/cca';
import {
  refreshShipments,
  regeoLocation,
  testAmapConnector,
  testExpress,
  testFeishu,
  testGitHub,
  testMcpConnector,
  testQWeather,
  testWebSearch,
  testRss,
  testSteam,
} from '../services/hub';

interface ConnectorConfigPanelProps {
  conn: CloudConnectorItem;
  allConnectors?: CloudConnectorItem[];
  settings: CcaSettings;
  permissions: PermissionsStatus;
  onRefreshPermissions: () => void;
  onSaveConfig: (
    connId: string,
    config: Record<string, string>,
    account?: string,
    nextAccess?: CloudConnectorItem['access']
  ) => void;
  onRefreshShipments?: () => void;
  onToast: (msg: string) => void;
}

const MCP_PANEL_IDS = [
  'amap-ride',
  'didi-ride',
  'luckin-mcp',
  'mcd-mcp',
  'train-12306',
  'variflight-mcp',
  'fliggy-travel',
];

export function isMcpConnector(id: string): boolean {
  return Boolean(MCP_CONNECTOR_GUIDES[id]);
}

export function isConnectorConfigurable(id: string): boolean {
  return [
    ...MCP_PANEL_IDS,
    'amap',
    'web-search',
    'qweather',
    'feishu',
    'express-track',
    'netease-music',
    'github',
    'rss',
    'steam',
    'travel-ride',
  ].includes(id);
}

export function isMcpConnectorReady(
  conn: CloudConnectorItem,
  allConnectors: CloudConnectorItem[] = []
): boolean {
  if (conn.access === 'off') return false;
  const cfg = conn.config || {};
  switch (conn.id) {
    case 'amap-ride': {
      if (cfg.apiKey?.trim()) return true;
      if (cfg.reuseAmapKey !== 'false') {
        const amap = allConnectors.find((c) => c.id === 'amap');
        return Boolean(amap?.config?.apiKey?.trim());
      }
      return false;
    }
    case 'didi-ride':
    case 'variflight-mcp':
    case 'fliggy-travel':
      return Boolean(cfg.apiKey?.trim());
    case 'luckin-mcp':
    case 'mcd-mcp':
      return Boolean(cfg.token?.trim());
    case 'train-12306':
      return true;
    case 'express-track':
      return Boolean(cfg.key?.trim() && cfg.mcpEnabled !== 'false');
    default:
      return false;
  }
}

export function getActiveMcpServices(
  connectors: CloudConnectorItem[]
): Array<{ id: string; name: string; category: string; access: string }> {
  return connectors
    .filter((c) => isMcpConnector(c.id) && isMcpConnectorReady(c, connectors))
    .map((c) => ({
      id: c.id,
      name: c.name,
      category: c.category,
      access: c.access,
    }));
}

export function getConnectorStatusBadge(
  conn: CloudConnectorItem,
  permissions: PermissionsStatus,
  allConnectors: CloudConnectorItem[] = []
): { ok: boolean; text: string } | null {
  if (conn.id === 'train-12306') {
    return conn.access !== 'off'
      ? { ok: true, text: 'MCP 免密就绪' }
      : { ok: false, text: '未开启' };
  }
  if (conn.access === 'off') return { ok: false, text: '已关闭' };
  const cfg = conn.config || {};
  switch (conn.id) {
    case 'amap-ride': {
      if (cfg.apiKey?.trim()) return { ok: true, text: 'MCP 已配置' };
      if (cfg.reuseAmapKey !== 'false') {
        const amap = allConnectors.find((c) => c.id === 'amap');
        if (amap?.config?.apiKey?.trim()) return { ok: true, text: '复用高德 Key' };
      }
      return { ok: false, text: '未授权' };
    }
    case 'didi-ride':
    case 'variflight-mcp':
    case 'fliggy-travel':
      return cfg.apiKey?.trim()
        ? { ok: true, text: 'MCP 已配置' }
        : { ok: false, text: '未授权' };
    case 'luckin-mcp':
    case 'mcd-mcp':
      return cfg.token?.trim()
        ? { ok: true, text: 'MCP 已配置' }
        : { ok: false, text: '未授权' };
    case 'amap':
      return cfg.apiKey
        ? { ok: true, text: '已配置 Key' }
        : { ok: false, text: '未配置 Key' };
    case 'web-search': {
      const hasPaidKey = Boolean(cfg.bochaKey?.trim() || cfg.tavilyKey?.trim() || cfg.serperKey?.trim());
      if (hasPaidKey) return { ok: true, text: cfg.bochaKey?.trim() ? '博查已配置' : cfg.tavilyKey?.trim() ? 'Tavily 已配置' : 'Serper 已配置' };
      return { ok: true, text: '免 Key 兜底' };
    }
    case 'qweather':
      return cfg.apiKey
        ? { ok: true, text: '已配置' }
        : { ok: false, text: '未配置' };
    case 'feishu':
      return (cfg.appId && cfg.appSecret) || cfg.webhookUrl
        ? { ok: true, text: '已配置' }
        : { ok: false, text: '未配置' };
    case 'express-track': {
      const hasMcp = Boolean(cfg.key?.trim() && cfg.mcpEnabled !== 'false');
      if (cfg.key && cfg.customer) {
        return { ok: true, text: hasMcp ? 'API + MCP' : '已配置 API' };
      }
      if (hasMcp) return { ok: true, text: 'MCP 已配置' };
      return { ok: false, text: '仅短信提取' };
    }
    case 'netease-music':
      return permissions.notificationListener
        ? { ok: true, text: '已授权' }
        : { ok: false, text: '需通知权限' };
    case 'github':
      return cfg.token || cfg.repos
        ? { ok: true, text: '已配置' }
        : { ok: false, text: '未配置' };
    case 'rss':
      return cfg.urls
        ? { ok: true, text: '已订阅' }
        : { ok: false, text: '未订阅' };
    case 'steam':
      return cfg.watchAppIds || cfg.steamId
        ? { ok: true, text: '已关注' }
        : { ok: false, text: '未配置' };
    case 'travel-ride':
      return { ok: true, text: cfg.preferredRide === 'amap' ? '高德打车' : '滴滴优先' };
    case 'food-pickup':
      return { ok: true, text: '锁屏大字' };
    default:
      return null;
  }
}

const SecretInput: React.FC<{
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}> = ({ value, onChange, placeholder }) => {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        type={show ? 'text' : 'password'}
        className="cca-field pr-10 text-[13px]"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
      />
      <button
        type="button"
        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)]"
        aria-label={show ? '隐藏' : '显示'}
        onClick={() => setShow((v) => !v)}
      >
        {show ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </div>
  );
};

export const ConnectorConfigPanel: React.FC<ConnectorConfigPanelProps> = ({
  conn,
  allConnectors = [],
  settings,
  permissions,
  onRefreshPermissions,
  onSaveConfig,
  onRefreshShipments,
  onToast,
}) => {
  const [draft, setDraft] = useState<Record<string, string>>(() => ({ ...(conn.config || {}) }));
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [nowPlaying, setNowPlaying] = useState<NowPlayingInfo | null>(null);
  const [guideOpen, setGuideOpen] = useState(() => !isMcpConnectorReady(conn, allConnectors));
  const [advancedOpen, setAdvancedOpen] = useState(() => Boolean(conn.config?.customUrl?.trim()));

  const configSig = JSON.stringify(conn.config || {});

  useEffect(() => {
    setDraft({ ...(conn.config || {}) });
    setMsg(null);
    setGuideOpen(!isMcpConnectorReady(conn, allConnectors));
    setAdvancedOpen(Boolean(conn.config?.customUrl?.trim()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn.id, configSig]);

  useEffect(() => {
    if (conn.id === 'netease-music') {
      ccaBridge.getNowPlaying().then(setNowPlaying).catch(() => {});
    }
  }, [conn.id]);

  const setField = (k: string, v: string) => {
    setDraft((prev) => ({ ...prev, [k]: v }));
    setMsg(null);
  };

  const runTest = async (fn: () => Promise<{ ok: boolean; message: string }>) => {
    setTesting(true);
    setMsg(null);
    try {
      const res = await fn();
      setMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : '测试失败' });
    } finally {
      setTesting(false);
    }
  };

  const renderStatusMsg = () =>
    msg ? (
      <div className={`text-[12px] flex items-center gap-1.5 ${msg.ok ? 'text-[var(--ok)]' : 'text-[var(--danger)]'}`}>
        {msg.ok ? <CheckCircle2 size={13} className="shrink-0" /> : <AlertCircle size={13} className="shrink-0" />}
        <span>{msg.text}</span>
      </div>
    ) : null;

  const openPortalUrl = (url: string) => {
    ccaBridge.openDeepLink({ url, fallbackUrl: url }).catch(() => {
      try {
        window.open(url, '_blank', 'noopener,noreferrer');
      } catch {}
    });
  };

  const mcpGuide = MCP_CONNECTOR_GUIDES[conn.id];
  if (mcpGuide && MCP_PANEL_IDS.includes(conn.id)) {
    const amapConn = allConnectors.find((c) => c.id === 'amap');
    const amapHasKey = Boolean(amapConn?.config?.apiKey?.trim());
    const reuseAmap = draft.reuseAmapKey !== 'false';
    const keyField = mcpGuide.keyField;
    const isOff = conn.access === 'off';
    const enableAccess = mcpGuide.defaultEnableAccess || 'approve';

    const handleSaveMcp = (forceEnable: boolean) => {
      const nextCfg: Record<string, string> = {
        ...draft,
        customUrl: (draft.customUrl || '').trim(),
      };
      if (keyField) {
        nextCfg[keyField] = (draft[keyField] || '').trim();
      }
      if (mcpGuide.supportsAmapReuse) {
        nextCfg.reuseAmapKey = reuseAmap ? 'true' : 'false';
      }
      const nextAccount = mcpGuide.zeroKey
        ? 'MCP 免密就绪'
        : keyField && nextCfg[keyField]
          ? 'MCP 已配置'
          : mcpGuide.supportsAmapReuse && reuseAmap && amapHasKey
            ? '复用高德 Key'
            : '';
      onSaveConfig(conn.id, nextCfg, nextAccount, forceEnable ? enableAccess : undefined);
      setMsg(null);
      onToast(forceEnable ? '已保存并开启，正在同步给对话' : '已保存，正在同步给对话');
    };

    return (
      <div className="pt-2.5 border-t border-[var(--border)] flex flex-col gap-2.5">
        {/* Auth entry & collapsible 3-step tutorial */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="cca-btn-ghost py-1.5 px-2.5 text-[12px]"
            onClick={() => openPortalUrl(mcpGuide.portalUrl)}
          >
            <ExternalLink size={13} />
            {mcpGuide.portalLabel}
          </button>
          <button
            type="button"
            className="cca-btn-ghost py-1.5 px-2.5 text-[12px]"
            onClick={() => setGuideOpen((v) => !v)}
          >
            <BookOpen size={13} />
            快速获取教程（{mcpGuide.steps.length}步）
            {guideOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>

        {guideOpen && (
          <div className="rounded-xl bg-[var(--surface-elevated)] px-3 py-2.5 text-[12px] text-[var(--text-muted)] leading-relaxed">
            <ol className="m-0 pl-4 flex flex-col gap-1 list-decimal">
              {mcpGuide.steps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
            {mcpGuide.extraNote && (
              <div className="mt-1.5 text-[11.5px] text-[var(--text-faint)]">{mcpGuide.extraNote}</div>
            )}
          </div>
        )}

        {/* Reuse Amap Key toggle */}
        {mcpGuide.supportsAmapReuse && (
          <label className="flex items-center justify-between gap-2 text-[12.5px] text-[var(--text)] cursor-pointer py-0.5">
            <span>
              复用「高德地图」已填的 Web 服务 Key
              <span className={`ml-1.5 text-[11px] ${amapHasKey ? 'text-[var(--ok)]' : 'text-[var(--text-faint)]'}`}>
                {amapHasKey ? '（已检测到）' : '（暂未填写）'}
              </span>
            </span>
            <input
              type="checkbox"
              className="accent-[var(--accent)] w-4 h-4 shrink-0"
              checked={reuseAmap}
              onChange={(e) => setField('reuseAmapKey', e.target.checked ? 'true' : 'false')}
            />
          </label>
        )}

        {/* Credential input */}
        {keyField && (
          <div className="flex flex-col gap-1">
            {mcpGuide.keyLabel && (
              <span className="text-[11.5px] text-[var(--text-muted)]">{mcpGuide.keyLabel}</span>
            )}
            <SecretInput
              value={draft[keyField] || ''}
              onChange={(v) => setField(keyField, v)}
              placeholder={mcpGuide.keyPlaceholder || '填入个人授权 Key / Token'}
            />
          </div>
        )}

        {/* Optional advanced endpoint override */}
        <div>
          <button
            type="button"
            className="bg-transparent border-0 p-0 text-[11.5px] text-[var(--text-faint)] flex items-center gap-1 cursor-pointer"
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            {advancedOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            高级：自定义 MCP 地址（可选）
          </button>
          {advancedOpen && (
            <input
              type="url"
              className="cca-field text-[12.5px] mt-1.5"
              value={draft.customUrl || ''}
              onChange={(e) => setField('customUrl', e.target.value)}
              placeholder={mcpGuide.defaultUrl || 'https://...（留空使用官方默认地址）'}
            />
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
            onClick={() => handleSaveMcp(isOff)}
          >
            <Save size={13} />
            {isOff ? '保存并开启' : '保存'}
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() =>
              runTest(() =>
                testMcpConnector(settings, {
                  connectorId: conn.id,
                  config: {
                    ...draft,
                    ...(keyField ? { [keyField]: (draft[keyField] || '').trim() } : {}),
                    customUrl: (draft.customUrl || '').trim(),
                    ...(mcpGuide.supportsAmapReuse ? { reuseAmapKey: reuseAmap ? 'true' : 'false' } : {}),
                  },
                })
              )
            }
          >
            <RefreshCw size={13} className={testing ? 'animate-spin' : ''} />
            测试连接
          </button>
        </div>

        {renderStatusMsg()}

        {mcpGuide.examplePrompts.length > 0 && (
          <div className="text-[11.5px] text-[var(--text-faint)] leading-relaxed">
            开启后直接和 Zest 说：{mcpGuide.examplePrompts.map((p) => `「${p}」`).join('、')}
          </div>
        )}
      </div>
    );
  }

  if (conn.id === 'amap') {
    return (
      <div className="pt-2.5 border-t border-[var(--border)] flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${conn.config?.apiKey ? 'bg-[var(--ok-soft)] text-[var(--ok)]' : 'bg-[var(--surface-elevated)] text-[var(--text-muted)]'}`}>
            {conn.config?.apiKey ? <CheckCircle2 size={11} /> : <AlertCircle size={11} />}
            {conn.config?.apiKey ? '已配置 Key' : '未配置 Key'}
          </span>
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${permissions.location ? 'bg-[var(--ok-soft)] text-[var(--ok)]' : 'bg-[var(--surface-elevated)] text-[var(--text-muted)]'}`}>
            <MapPin size={11} />
            {permissions.location ? '定位已授权' : '未授权定位'}
          </span>
        </div>
        <SecretInput
          value={draft.apiKey || ''}
          onChange={(v) => setField('apiKey', v)}
          placeholder="填入高德 Web 服务 Key"
        />
        <input
          type="text"
          className="cca-field text-[13px]"
          value={draft.defaultCity || ''}
          onChange={(e) => setField('defaultCity', e.target.value)}
          placeholder="默认城市（可选，例如：上海 / 北京）"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
            onClick={() => {
              const apiKey = (draft.apiKey || '').trim();
              const defaultCity = (draft.defaultCity || '').trim();
              onSaveConfig(conn.id, { apiKey, defaultCity }, defaultCity || (apiKey ? 'Web 服务已配置' : ''));
              setMsg(null);
            }}
          >
            <Save size={13} />
            保存
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() => runTest(() => testAmapConnector(settings, (draft.apiKey || '').trim()))}
          >
            <RefreshCw size={13} className={testing ? 'animate-spin' : ''} />
            测试连接
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={async () => {
              setTesting(true);
              setMsg(null);
              try {
                let granted = permissions.location;
                if (!granted) {
                  const p = await ccaBridge.requestLocationPermission();
                  granted = p.granted;
                  onRefreshPermissions();
                }
                if (!granted) {
                  setMsg({ ok: false, text: '未授予定位权限，可在系统设置中开启' });
                  return;
                }
                const loc = await ccaBridge.getCurrentLocation({ timeoutMs: 6000, maxAgeMs: 60_000 });
                if (!loc.ok || loc.lat === undefined || loc.lng === undefined) {
                  setMsg({ ok: false, text: loc.error || '暂时无法获取定位' });
                  return;
                }
                let regeoErr = '';
                const r = await regeoLocation(settings, loc).catch((err) => {
                  regeoErr = err instanceof Error ? err.message : '';
                  return null;
                });
                const addr = [r?.location?.city, r?.location?.district].filter(Boolean).join(' ') || r?.location?.formattedAddress;
                const regeoNote = r?.error || regeoErr;
                if (addr) {
                  setMsg({ ok: true, text: `定位成功：${addr}` });
                } else if (regeoNote) {
                  setMsg({ ok: false, text: `已获取坐标 ${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}，但高德逆地理失败：${regeoNote}` });
                } else {
                  setMsg({ ok: true, text: `定位成功：${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}` });
                }
              } finally {
                setTesting(false);
              }
            }}
          >
            <MapPin size={13} />
            {permissions.location ? '定位测试' : '授权定位'}
          </button>
        </div>
        {renderStatusMsg()}
        <div className="text-[11.5px] text-[var(--text-faint)] leading-relaxed">
          在 lbs.amap.com 免费创建「Web 服务」Key 填入即可；未填 Key 也可直接拉起高德 App。
        </div>
      </div>
    );
  }

  if (conn.id === 'web-search') {
    const provider = draft.provider || 'auto';
    return (
      <div className="pt-2.5 border-t border-[var(--border)] flex flex-col gap-2.5">
        <div className="flex items-center gap-2">
          <span className="text-[12px] text-[var(--text-muted)] shrink-0">优先引擎</span>
          <select
            className="cca-field text-[13px] py-1.5"
            value={provider}
            onChange={(e) => setField('provider', e.target.value)}
          >
            <option value="auto">自动（有 Key 优先，无 Key 免 Key 兜底）</option>
            <option value="bocha">博查 Bocha（推荐中文）</option>
            <option value="tavily">Tavily</option>
            <option value="serper">Serper（Google）</option>
            <option value="free">仅免 Key 兜底（Bing / DDG）</option>
          </select>
        </div>
        <SecretInput value={draft.bochaKey || ''} onChange={(v) => setField('bochaKey', v)} placeholder="博查 API Key（可选，api.bochaai.com）" />
        <SecretInput value={draft.tavilyKey || ''} onChange={(v) => setField('tavilyKey', v)} placeholder="Tavily API Key（可选）" />
        <SecretInput value={draft.serperKey || ''} onChange={(v) => setField('serperKey', v)} placeholder="Serper API Key（可选）" />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
            onClick={() => {
              const badge = (draft.bochaKey || '').trim()
                ? '博查已配置'
                : (draft.tavilyKey || '').trim()
                  ? 'Tavily 已配置'
                  : (draft.serperKey || '').trim()
                    ? 'Serper 已配置'
                    : '免 Key 兜底已就绪';
              onSaveConfig(conn.id, {
                provider,
                bochaKey: (draft.bochaKey || '').trim(),
                tavilyKey: (draft.tavilyKey || '').trim(),
                serperKey: (draft.serperKey || '').trim(),
              }, badge);
            }}
          >
            <Save size={13} />
            保存
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() => runTest(() => testWebSearch(settings, {
              provider,
              bochaKey: draft.bochaKey,
              tavilyKey: draft.tavilyKey,
              serperKey: draft.serperKey,
            }))}
          >
            <RefreshCw size={13} className={testing ? 'animate-spin' : ''} />
            测试搜索
          </button>
        </div>
        {renderStatusMsg()}
        <div className="text-[11.5px] text-[var(--text-faint)] leading-relaxed">
          不填任何 Key 也可直接用 Bing/DDG 网页兜底；填入博查 Key 可获得更稳定的中文摘要与时效性结果。
        </div>
      </div>
    );
  }

  if (conn.id === 'qweather') {
    return (
      <div className="pt-2.5 border-t border-[var(--border)] flex flex-col gap-2.5">
        <SecretInput value={draft.apiKey || ''} onChange={(v) => setField('apiKey', v)} placeholder="和风天气 API Key" />
        <input
          type="text"
          className="cca-field text-[13px]"
          value={draft.apiHost || ''}
          onChange={(e) => setField('apiHost', e.target.value)}
          placeholder="自定义 API Host（可选，默认 devapi.qweather.com）"
        />
        <input
          type="text"
          className="cca-field text-[13px]"
          value={draft.defaultCity || ''}
          onChange={(e) => setField('defaultCity', e.target.value)}
          placeholder="默认城市（可选，例如：上海）"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
            onClick={() => onSaveConfig(conn.id, {
              apiKey: (draft.apiKey || '').trim(),
              apiHost: (draft.apiHost || '').trim(),
              defaultCity: (draft.defaultCity || '').trim(),
            }, (draft.defaultCity || '').trim() || ((draft.apiKey || '').trim() ? '和风已配置' : ''))}
          >
            <Save size={13} />
            保存
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() => runTest(() => testQWeather(settings, { apiKey: draft.apiKey, apiHost: draft.apiHost }))}
          >
            <RefreshCw size={13} className={testing ? 'animate-spin' : ''} />
            测试连接
          </button>
        </div>
        {renderStatusMsg()}
        <div className="text-[11.5px] text-[var(--text-faint)] leading-relaxed">
          支持和风新版专属 Host（如 xxx.qweatherapi.com），接入后对话与简报均含 2 小时分钟级降雨预警。
        </div>
      </div>
    );
  }

  if (conn.id === 'feishu') {
    return (
      <div className="pt-2.5 border-t border-[var(--border)] flex flex-col gap-2.5">
        <input
          type="text"
          className="cca-field text-[13px]"
          value={draft.appId || ''}
          onChange={(e) => setField('appId', e.target.value)}
          placeholder="飞书 App ID（cli_xxx）"
        />
        <SecretInput value={draft.appSecret || ''} onChange={(v) => setField('appSecret', v)} placeholder="飞书 App Secret" />
        <input
          type="text"
          className="cca-field text-[13px]"
          value={draft.webhookUrl || ''}
          onChange={(e) => setField('webhookUrl', e.target.value)}
          placeholder="群机器人 Webhook（可选）"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
            onClick={() => onSaveConfig(conn.id, {
              appId: (draft.appId || '').trim(),
              appSecret: (draft.appSecret || '').trim(),
              webhookUrl: (draft.webhookUrl || '').trim(),
              calendarId: (draft.calendarId || 'primary').trim(),
            }, (draft.appId || '').trim() ? '应用已配置' : (draft.webhookUrl || '').trim() ? 'Webhook' : '')}
          >
            <Save size={13} />
            保存
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() => runTest(() => testFeishu(settings, { appId: draft.appId, appSecret: draft.appSecret, webhookUrl: draft.webhookUrl }))}
          >
            <RefreshCw size={13} className={testing ? 'animate-spin' : ''} />
            测试连接
          </button>
          <button
            type="button"
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() => ccaBridge.openDeepLink({ url: 'feishu://' })}
          >
            <ExternalLink size={13} />
            打开飞书
          </button>
        </div>
        {renderStatusMsg()}
      </div>
    );
  }

  if (conn.id === 'express-track') {
    const mcpEnabled = draft.mcpEnabled !== 'false';
    return (
      <div className="pt-2.5 border-t border-[var(--border)] flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="cca-btn-ghost py-1.5 px-2.5 text-[12px]"
            onClick={() => openPortalUrl('https://api.kuaidi100.com/')}
          >
            <ExternalLink size={13} />
            打开快递100平台
          </button>
        </div>
        <SecretInput value={draft.key || ''} onChange={(v) => setField('key', v)} placeholder="快递100 授权 Key" />
        <input
          type="text"
          className="cca-field text-[13px]"
          value={draft.customer || ''}
          onChange={(e) => setField('customer', e.target.value)}
          placeholder="快递100 Customer（可选，仅用 MCP 可留空）"
        />
        <input
          type="text"
          className="cca-field text-[13px]"
          value={draft.phoneTail || ''}
          onChange={(e) => setField('phoneTail', e.target.value)}
          placeholder="收件手机号后 4 位（顺丰查询需要，可选）"
        />
        <label className="flex items-center justify-between gap-2 text-[12.5px] text-[var(--text)] cursor-pointer py-0.5">
          <span>同步为快递 100 MCP（对话直接查运费/时效/物流）</span>
          <input
            type="checkbox"
            className="accent-[var(--accent)] w-4 h-4 shrink-0"
            checked={mcpEnabled}
            onChange={(e) => setField('mcpEnabled', e.target.checked ? 'true' : 'false')}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
            onClick={() => onSaveConfig(conn.id, {
              key: (draft.key || '').trim(),
              customer: (draft.customer || '').trim(),
              phoneTail: (draft.phoneTail || '').trim(),
              mcpEnabled: mcpEnabled ? 'true' : 'false',
            }, draft.key && draft.customer ? 'API + MCP' : draft.key && mcpEnabled ? 'MCP 已配置' : '')}
          >
            <Save size={13} />
            保存
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() => runTest(() => testExpress(settings, { key: draft.key, customer: draft.customer }))}
          >
            <RefreshCw size={13} className={testing ? 'animate-spin' : ''} />
            测试 API
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() => runTest(() => testMcpConnector(settings, { connectorId: conn.id, config: { ...draft, key: (draft.key || '').trim(), mcpEnabled: 'true' } }))}
          >
            测试 MCP
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={async () => {
              setTesting(true);
              try {
                const res = await refreshShipments(settings);
                onRefreshShipments?.();
                setMsg({ ok: res.ok, text: res.ok ? `已刷新 ${res.updated ?? 0} 条在途物流` : '未配置快递100 API，仅支持短信提取单号' });
              } finally {
                setTesting(false);
              }
            }}
          >
            刷新物流
          </button>
        </div>
        {renderStatusMsg()}
        <div className="text-[11.5px] text-[var(--text-faint)] leading-relaxed">
          不填 Key 也会自动从短信提取单号与取件码；填入 Key 后可同时启用 MCP（对话算运费/查物流）与 30 分钟定时派送预警。
        </div>
      </div>
    );
  }

  if (conn.id === 'netease-music') {
    return (
      <div className="pt-2.5 border-t border-[var(--border)] flex flex-col gap-2.5">
        <div className="text-[12.5px] text-[var(--text)]">
          {nowPlaying?.needsNotificationListener
            ? '需开启「通知访问」才能感知播放歌曲与切歌。'
            : nowPlaying?.title
              ? `${nowPlaying.playing ? '正在播放' : '已暂停'}：${nowPlaying.title}${nowPlaying.artist ? ` · ${nowPlaying.artist}` : ''}`
              : '当前未检测到播放会话（对话上方的小球会自动感应）。'}
        </div>
        <div className="flex flex-wrap gap-2">
          {nowPlaying?.needsNotificationListener ? (
            <button
              type="button"
              className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
              onClick={() => ccaBridge.openNotificationListenerSettings()}
            >
              开启通知访问
            </button>
          ) : (
            <>
              <button type="button" className="cca-btn-ghost py-1.5 px-2.5" onClick={() => ccaBridge.controlMedia({ action: 'previous' })}>
                <SkipBack size={14} />
              </button>
              <button
                type="button"
                className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
                onClick={async () => {
                  const r = await ccaBridge.controlMedia({ action: 'toggle' });
                  if (!r.ok) onToast(r.error || '暂时无法控制');
                  setTimeout(() => { ccaBridge.getNowPlaying().then(setNowPlaying).catch(() => {}); }, 350);
                }}
              >
                {nowPlaying?.playing ? <Pause size={13} /> : <Play size={13} />}
                {nowPlaying?.playing ? '暂停' : '播放'}
              </button>
              <button type="button" className="cca-btn-ghost py-1.5 px-2.5" onClick={() => ccaBridge.controlMedia({ action: 'next' })}>
                <SkipForward size={14} />
              </button>
            </>
          )}
          <button
            type="button"
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() => ccaBridge.openDeepLink({ url: 'orpheus://', fallbackUrl: 'https://music.163.com' })}
          >
            <ExternalLink size={13} />
            打开网易云
          </button>
        </div>
      </div>
    );
  }

  if (conn.id === 'github') {
    return (
      <div className="pt-2.5 border-t border-[var(--border)] flex flex-col gap-2.5">
        <SecretInput value={draft.token || ''} onChange={(v) => setField('token', v)} placeholder="GitHub Token（可选，用于私有仓库与通知）" />
        <textarea
          rows={2}
          className="cca-field resize-none text-[13px]"
          value={draft.repos || ''}
          onChange={(e) => setField('repos', e.target.value)}
          placeholder="关注仓库（每行或逗号分隔，如 owner/repo）"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
            onClick={() => onSaveConfig(conn.id, { token: (draft.token || '').trim(), repos: (draft.repos || '').trim() }, (draft.repos || '').split(/[\s,]+/).filter(Boolean)[0] || '')}
          >
            <Save size={13} />
            保存
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() => runTest(() => testGitHub(settings, { token: draft.token, repos: draft.repos }))}
          >
            <RefreshCw size={13} className={testing ? 'animate-spin' : ''} />
            测试连接
          </button>
        </div>
        {renderStatusMsg()}
      </div>
    );
  }

  if (conn.id === 'rss') {
    return (
      <div className="pt-2.5 border-t border-[var(--border)] flex flex-col gap-2.5">
        <textarea
          rows={3}
          className="cca-field resize-none text-[13px]"
          value={draft.urls || ''}
          onChange={(e) => setField('urls', e.target.value)}
          placeholder={'每行一个 RSS / Atom / RSSHub 地址\n例如：https://rsshub.app/bilibili/user/video/xxx'}
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
            onClick={() => onSaveConfig(conn.id, { urls: (draft.urls || '').trim(), maxPerFeed: draft.maxPerFeed || '3' }, '')}
          >
            <Save size={13} />
            保存
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() => runTest(() => testRss(settings, { urls: draft.urls }))}
          >
            <RefreshCw size={13} className={testing ? 'animate-spin' : ''} />
            测试解析
          </button>
        </div>
        {renderStatusMsg()}
      </div>
    );
  }

  if (conn.id === 'steam') {
    return (
      <div className="pt-2.5 border-t border-[var(--border)] flex flex-col gap-2.5">
        <input
          type="text"
          className="cca-field text-[13px]"
          value={draft.watchAppIds || ''}
          onChange={(e) => setField('watchAppIds', e.target.value)}
          placeholder="关注游戏 AppID（逗号分隔，如 1245620,2358720）"
        />
        <input
          type="text"
          className="cca-field text-[13px]"
          value={draft.steamId || ''}
          onChange={(e) => setField('steamId', e.target.value)}
          placeholder="SteamID64（可选，自动读公开愿望单）"
        />
        <SecretInput value={draft.apiKey || ''} onChange={(v) => setField('apiKey', v)} placeholder="Steam Web API Key（可选）" />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="cca-btn-primary py-1.5 px-3 text-[12.5px]"
            onClick={() => onSaveConfig(conn.id, {
              watchAppIds: (draft.watchAppIds || '').trim(),
              steamId: (draft.steamId || '').trim(),
              apiKey: (draft.apiKey || '').trim(),
            }, '')}
          >
            <Save size={13} />
            保存
          </button>
          <button
            type="button"
            disabled={testing}
            className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
            onClick={() => runTest(() => testSteam(settings, { apiKey: draft.apiKey, steamId: draft.steamId, watchAppIds: draft.watchAppIds }))}
          >
            <RefreshCw size={13} className={testing ? 'animate-spin' : ''} />
            查价测试
          </button>
        </div>
        {renderStatusMsg()}
        <div className="text-[11.5px] text-[var(--text-faint)] leading-relaxed">
          仅填商店 AppID（无需 API Key）即可监测国区实时价格与打折信息并汇入早晚简报。
        </div>
      </div>
    );
  }

  if (conn.id === 'travel-ride') {
    const pref = draft.preferredRide || 'didi';
    return (
      <div className="pt-2.5 border-t border-[var(--border)] flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] text-[var(--text-muted)]">默认打车应用</span>
          <select
            className="cca-field w-[124px] py-1.5 px-2 text-[12.5px]"
            value={pref}
            onChange={(e) => {
              const next = e.target.value;
              setField('preferredRide', next);
              onSaveConfig(conn.id, { preferredRide: next }, next === 'amap' ? '高德打车' : '滴滴出行');
            }}
          >
            <option value="didi">滴滴出行</option>
            <option value="amap">高德打车</option>
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="cca-btn-ghost py-1.5 px-2.5 text-[12px]" onClick={() => ccaBridge.openDeepLink({ url: 'diditaxi://', fallbackUrl: 'https://common.diditaxi.com.cn/general/webEntry' })}>
            滴滴
          </button>
          <button type="button" className="cca-btn-ghost py-1.5 px-2.5 text-[12px]" onClick={() => ccaBridge.openDeepLink({ url: 'railway12306://', fallbackUrl: 'https://www.12306.cn' })}>
            12306
          </button>
          <button type="button" className="cca-btn-ghost py-1.5 px-2.5 text-[12px]" onClick={() => ccaBridge.openDeepLink({ url: 'umetrip://' })}>
            航旅纵横
          </button>
          <button type="button" className="cca-btn-ghost py-1.5 px-2.5 text-[12px]" onClick={() => ccaBridge.openDeepLink({ url: 'ctrip://', fallbackUrl: 'https://www.ctrip.com' })}>
            携程
          </button>
        </div>
      </div>
    );
  }

  return null;
};
