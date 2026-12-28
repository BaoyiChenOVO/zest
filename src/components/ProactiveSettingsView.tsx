import React, { useEffect, useState } from 'react';
import { BatteryCharging, MessageCircle, Sparkles } from 'lucide-react';
import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import type { BriefingConfig, CcaSettings, ProactiveConfig, ProactiveStatus } from '../types/cca';

interface ProactiveSettingsViewProps {
  config: ProactiveConfig;
  briefingConfig?: BriefingConfig;
  status: ProactiveStatus | null;
  settings: CcaSettings;
  onUpdateSettings: (patch: Partial<CcaSettings>) => void;
  onSaveConfig: (patch: Partial<ProactiveConfig>) => Promise<void> | void;
  onSendPrompt?: (text: string) => void;
}

const EXAMPLE_PROMPTS = [
  '早上 7:30 提醒我看天气和日程',
  '工作日中午 12 点喊我吃饭休息',
  '晚上 11 点半以后再免打扰',
  '先别提醒我喝水了',
];

export const ProactiveSettingsView: React.FC<ProactiveSettingsViewProps> = ({
  config,
  briefingConfig,
  status,
  onSendPrompt,
}) => {
  const [batteryOk, setBatteryOk] = useState<boolean>(true);

  useEffect(() => {
    if (!isNativeAndroid) return;
    ccaBridge.isIgnoringBatteryOptimizations().then((r) => setBatteryOk(r.ignoring)).catch(() => {});
  }, []);

  const scheduleRows: Array<{ label: string; value: string; active: boolean }> = [
    {
      label: '早安出门顾问',
      value: config.morningWeatherEnabled ? `${config.morningWeatherTime} · 天气 + 日程` : '未安排',
      active: Boolean(config.enabled && config.morningWeatherEnabled),
    },
    {
      label: '出行出发提醒',
      value: config.departureAlertEnabled !== false ? '结合天气与高德路况提前喊你' : '未安排',
      active: Boolean(config.enabled && config.departureAlertEnabled !== false),
    },
    {
      label: '突发降雨与降温',
      value: config.rainAlertEnabled || config.coldFrontEnabled !== false ? '白天静默监测' : '未安排',
      active: Boolean(config.enabled && (config.rainAlertEnabled || config.coldFrontEnabled !== false)),
    },
    {
      label: '晚安与明日预告',
      value: config.bedtimeEnabled ? `${config.bedtimeTime} · 明天早事与天气` : '未安排',
      active: Boolean(config.enabled && config.bedtimeEnabled),
    },
    {
      label: '快递晚间汇总',
      value: config.parcelFollowupEnabled ? `${config.parcelFollowupTime}` : '未安排',
      active: Boolean(config.enabled && config.parcelFollowupEnabled),
    },
    {
      label: '早晚 AI 简报',
      value: briefingConfig?.enabled
        ? `${briefingConfig.morningTime} / ${briefingConfig.eveningTime}`
        : '未安排',
      active: Boolean(briefingConfig?.enabled),
    },
    {
      label: '午饭提醒',
      value: config.lunchEnabled ? `工作日 ${config.lunchTime || '12:05'}` : '未安排',
      active: Boolean(config.enabled && config.lunchEnabled),
    },
    {
      label: '喝水与护眼',
      value: config.hydrationEnabled ? `每 ${config.hydrationIntervalMinutes} 分钟` : '未安排',
      active: Boolean(config.enabled && config.hydrationEnabled),
    },
    {
      label: '生日与纪念日',
      value: config.anniversaryEnabled !== false ? '提前 3 天与当天提醒' : '未安排',
      active: Boolean(config.enabled && config.anniversaryEnabled !== false),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      {isNativeAndroid && (
        <div className="cca-card p-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-medium text-[var(--text)] text-[14px]">
              <BatteryCharging size={15} className={batteryOk ? 'text-[var(--ok)]' : 'text-[var(--amber)]'} />
              <span>{batteryOk ? '息屏准点推送已保活' : '建议开启电池无限制'}</span>
            </div>
            <div className="t-meta text-[12px] mt-0.5">
              {batteryOk
                ? '提醒与早晚简报由本机准点唤醒，同时发送到锁屏通知和应用内主对话。'
                : '国产系统休眠可能延迟提醒，点右侧去设为无限制更稳；提醒也会同步发进主对话。'}
            </div>
          </div>
          {!batteryOk && (
            <button
              type="button"
              className="cca-btn-primary py-1.5 px-3 text-[12px] shrink-0"
              onClick={async () => {
                await ccaBridge.openBatteryOptimizationSettings().catch(() => {});
                setTimeout(() => {
                  ccaBridge.isIgnoringBatteryOptimizations().then((r) => setBatteryOk(r.ignoring)).catch(() => {});
                }, 1200);
              }}
            >
              去设置
            </button>
          )}
        </div>
      )}

      <div className="cca-card p-3.5 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[var(--text)] text-[14px] flex items-center gap-1.5">
            <Sparkles size={14} className="text-[var(--accent)]" />
            当前主动关怀安排
          </span>
          <span className="t-meta text-[12px]">
            {config.weatherCity || status?.locationCity || '自动定位'} · 静音 {config.quietStart}–{config.quietEnd}
          </span>
        </div>
        <div className="divide-y divide-[var(--border)]">
          {scheduleRows.map((row) => (
            <div key={row.label} className="py-2 flex items-center justify-between gap-3 text-[13px]">
              <span className="text-[var(--text)]">{row.label}</span>
              <span className={row.active ? 'text-[var(--text-muted)] tabular' : 'text-[var(--text-faint)]'}>
                {row.value}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="cca-card p-3.5 flex flex-col gap-2.5">
        <div className="flex items-center gap-1.5 font-medium text-[var(--text)] text-[13.5px]">
          <MessageCircle size={14} className="text-[var(--accent)]" />
          <span>想改时间或增减提醒，直接和 Zest 说就行</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {EXAMPLE_PROMPTS.map((text) => (
            <button
              key={text}
              type="button"
              className="cca-btn-ghost py-1.5 px-3 text-[12.5px]"
              onClick={() => onSendPrompt?.(text)}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
