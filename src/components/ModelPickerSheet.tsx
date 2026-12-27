import React, { useState } from 'react';
import { Check, ExternalLink, Eye, KeyRound, Sparkles, Wifi, X } from 'lucide-react';
import { getProviderPreset, MODEL_PROVIDER_PRESETS } from '../data/providers';
import { testLlmConnection } from '../services/directLlm';
import type { CcaSettings } from '../types/cca';
import { BottomSheet } from './BottomSheet';

interface ModelPickerSheetProps {
  open: boolean;
  settings: CcaSettings;
  onUpdateSettings: (patch: Partial<CcaSettings>) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const ModelPickerSheet: React.FC<ModelPickerSheetProps> = ({
  open,
  settings,
  onUpdateSettings,
  onClose,
  onToast,
}) => {
  const [selectedPid, setSelectedPid] = useState(settings.activeProviderId || 'deepseek');
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const provider = getProviderPreset(selectedPid);
  const apiKey = settings.providerKeys?.[selectedPid] || '';
  const isCustom = selectedPid === 'custom';

  const setProviderKey = (val: string) => {
    onUpdateSettings({
      providerKeys: {
        ...(settings.providerKeys || {}),
        [selectedPid]: val,
      },
    });
    setTestMsg(null);
  };

  const handleTest = async () => {
    const model = isCustom
      ? (settings.customModelId || settings.activeModelId || '').trim()
      : (settings.activeProviderId === selectedPid ? settings.activeModelId : provider.models[0]?.id || '');
    const baseUrl = isCustom ? settings.customBaseUrl : provider.baseUrl;
    setTesting(true);
    setTestMsg(null);
    const res = await testLlmConnection({
      providerId: selectedPid,
      providerName: provider.shortName,
      baseUrl,
      apiKey: apiKey.trim(),
      model,
    });
    setTestMsg({ ok: res.ok, text: res.message });
    setTesting(false);
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      ariaLabel="选择模型与 API Key"
      header={
        <>
          <h2 className="t-heading m-0">模型与 API Key</h2>
          <button type="button" aria-label="关闭" className="cca-icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5 pb-2">
        {/* Provider pills */}
        <div className="flex flex-wrap gap-1.5">
          {MODEL_PROVIDER_PRESETS.map((p) => {
            const active = p.id === selectedPid;
            const hasKey = p.id === 'custom'
              ? Boolean(settings.customBaseUrl && settings.customModelId)
              : Boolean(settings.providerKeys?.[p.id]?.trim());
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedPid(p.id);
                  setTestMsg(null);
                }}
                className={`px-3 py-1.5 rounded-full text-[13px] font-medium border transition-colors flex items-center gap-1.5 ${
                  active
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]'
                    : 'bg-[var(--surface)] text-[var(--text)] border-[var(--border-strong)]'
                }`}
              >
                <span>{p.shortName}</span>
                {hasKey && (
                  <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-white' : 'bg-[var(--ok)]'}`} />
                )}
              </button>
            );
          })}
        </div>

        {/* Selected provider API key card */}
        <div className="cca-card p-3.5 flex flex-col gap-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-semibold text-[var(--text)] text-[14px]">{provider.name}</div>
              <div className="t-meta text-[12px] mt-0.5">{provider.description}</div>
            </div>
            {provider.keyGuideUrl && (
              <a
                href={provider.keyGuideUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[12px] text-[var(--accent)] flex items-center gap-0.5 shrink-0 no-underline"
              >
                获取 Key <ExternalLink size={12} />
              </a>
            )}
          </div>

          {isCustom && (
            <>
              <label className="flex flex-col gap-1">
                <span className="t-meta text-[12px]">OpenAI 兼容 Base URL</span>
                <input
                  className="cca-field text-[13px]"
                  placeholder="https://your-api.example.com/v1"
                  value={settings.customBaseUrl}
                  onChange={(e) => onUpdateSettings({ customBaseUrl: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="t-meta text-[12px]">模型 ID</span>
                <input
                  className="cca-field text-[13px]"
                  placeholder="例如 gpt-4o-mini / qwen2.5-vl-72b-instruct"
                  value={settings.customModelId}
                  onChange={(e) => onUpdateSettings({ customModelId: e.target.value, activeProviderId: 'custom', activeModelId: e.target.value })}
                />
              </label>
            </>
          )}

          <label className="flex flex-col gap-1">
            <span className="t-meta text-[12px] flex items-center gap-1">
              <KeyRound size={12} /> API Key（仅保存在手机本地）
            </span>
            <input
              type="password"
              className="cca-field text-[13px]"
              placeholder={provider.keyPlaceholder}
              value={apiKey}
              onChange={(e) => setProviderKey(e.target.value)}
            />
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={testing}
              onClick={handleTest}
              className="cca-btn-ghost py-1.5 px-3 text-[12px] flex items-center gap-1.5"
            >
              <Wifi size={13} /> {testing ? '检测中…' : '测试连通性'}
            </button>
            {isCustom && settings.customBaseUrl && settings.customModelId && (
              <button
                type="button"
                className="cca-btn-primary py-1.5 px-3 text-[12px]"
                onClick={() => {
                  onUpdateSettings({ activeProviderId: 'custom', activeModelId: settings.customModelId.trim() });
                  onToast('已切换到自定义模型');
                  onClose();
                }}
              >
                设为当前模型
              </button>
            )}
          </div>
          {testMsg && (
            <div className={`text-[12px] ${testMsg.ok ? 'text-[var(--ok)]' : 'text-[var(--danger)]'}`}>
              {testMsg.text}
            </div>
          )}
        </div>

        {/* Preset model list */}
        {!isCustom && (
          <div className="cca-group divide-y divide-[var(--border)]">
            {provider.models.map((m) => {
              const active = settings.activeProviderId === selectedPid && settings.activeModelId === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  className="w-full px-4 py-3 bg-transparent border-0 flex items-center justify-between gap-2 text-left cca-card-press"
                  onClick={() => {
                    onUpdateSettings({ activeProviderId: selectedPid, activeModelId: m.id, model: m.id });
                    onToast(`已选择 ${provider.shortName} · ${m.name}`);
                    if (apiKey.trim()) onClose();
                  }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-medium text-[var(--text)] text-[14px]">{m.name}</span>
                      {m.recommended && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--accent-soft)] text-[var(--accent)]">推荐</span>
                      )}
                      {m.supportsVision && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--ok-soft)] text-[var(--ok)] flex items-center gap-0.5">
                          <Eye size={10} /> 视觉
                        </span>
                      )}
                      {m.isGuiSpecialist && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--amber-soft)] text-[var(--amber)] flex items-center gap-0.5">
                          <Sparkles size={10} /> 操控专用
                        </span>
                      )}
                    </div>
                    <div className="t-meta text-[11px] truncate mt-0.5">{m.note || m.id}</div>
                  </div>
                  {active && <Check size={18} className="text-[var(--accent)] shrink-0" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
