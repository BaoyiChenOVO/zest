import React, { useEffect, useState } from 'react';
import {
  BatteryCharging,
  CloudRain,
  Droplets,
  Moon,
  Package,
  Send,
  Sun,
  VolumeX,
} from 'lucide-react';
import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import type {
  CcaSettings,
  ProactiveConfig,
  ProactiveSceneId,
  ProactiveStatus,
} from '../types/cca';

interface ProactiveSettingsViewProps {
  config: ProactiveConfig;
  status: ProactiveStatus | null;
  settings: CcaSettings;
  onUpdateSettings: (patch: Partial<CcaSettings>) => void;
  onSaveConfig: (patch: Partial<ProactiveConfig>) => Promise<void> | void;
  onTriggerScene: (scene: ProactiveSceneId) => Promise<void> | void;
}

const WEATHER_SOURCE_LABELS: Record<string, string> = {
  qweather: '和风天气',
  amap: '高德天气',
  'open-meteo': '免费天气源',
};

export const ProactiveSettingsView: React.FC<ProactiveSettingsViewProps> = ({
  config,
  status,
  settings,
  onUpdateSettings,
  onSaveConfig,
  onTriggerScene,
}) => {
  const [cityDraft, setCityDraft] = useState(config.weatherCity || '');
  const [triggering, setTriggering] = useState<ProactiveSceneId | null>(null);
  const [batteryOk, setBatteryOk] = useState<boolean>(true);

  useEffect(() => {
    if (!isNativeAndroid) return;
    ccaBridge.isIgnoringBatteryOptimizations().then((r) => setBatteryOk(r.ignoring)).catch(() => {});
  }, []);

  useEffect(() => {
    setCityDraft(config.weatherCity || '');
  }, [config.weatherCity]);

  const handleTrigger = async (scene: ProactiveSceneId) => {
    setTriggering(scene);
    try {
      await onTriggerScene(scene);
    } finally {
      setTriggering(null);
    }
  };

  const weatherBadge =
    status?.weatherSource && status.weatherSource !== 'none'
      ? WEATHER_SOURCE_LABELS[status.weatherSource] || status.weatherSource
      : '';

  return (
    <div className="flex flex-col gap-4">
      {/* Master Switch */}
      <div className="cca-group">
        <div className="px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-semibold text-[var(--text)]">主动提醒与生活关怀</div>
            <div className="t-meta">不止日程，也会在早晚、下雨、取快递时轻轻提醒你</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.enabled}
            className="cca-switch"
            onClick={() => onSaveConfig({ enabled: !config.enabled })}
          >
            <span className="cca-switch-thumb" />
          </button>
        </div>
      </div>

      {/* Native Battery Whitelist Card */}
      {isNativeAndroid && (
        <div className="cca-card p-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-medium text-[var(--text)] text-[14px]">
              <BatteryCharging size={15} className={batteryOk ? 'text-[var(--ok)]' : 'text-[var(--amber)]'} />
              <span>{batteryOk ? '后台定时推送已保活' : '建议开启电池无限制'}</span>
            </div>
            <div className="t-meta text-[12px] mt-0.5">
              {batteryOk
                ? '早间带伞、降雨与早睡提醒均由本机 AlarmManager 准时触发。'
                : '国产系统休眠可能拦截后台天气提醒，点右侧按钮设为无限制更稳。'}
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

      {/* Life Scenes */}
      <div className={config.enabled ? '' : 'opacity-60'}>
        <div className="t-meta font-medium px-1 mb-2">生活场景关怀</div>
        <div className="cca-group divide-y divide-[var(--border)]">
          {/* Morning Weather */}
          <div className="px-4 py-3 flex flex-col gap-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Sun size={15} className="text-[var(--amber)] shrink-0" />
                  <span className="font-medium text-[var(--text)]">早间天气与带伞</span>
                  {weatherBadge && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[var(--ok-soft)] text-[var(--ok)] text-[10.5px] font-medium">
                      {weatherBadge}
                    </span>
                  )}
                </div>
                <div className="t-meta mt-0.5">提醒气温、温差穿衣、降雨带伞与空气质量</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={config.morningWeatherEnabled}
                className="cca-switch shrink-0"
                onClick={() =>
                  onSaveConfig({ morningWeatherEnabled: !config.morningWeatherEnabled })
                }
              >
                <span className="cca-switch-thumb" />
              </button>
            </div>
            {config.morningWeatherEnabled && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <input
                    type="time"
                    className="cca-field tabular w-[110px] py-1.5 text-[13px]"
                    value={config.morningWeatherTime}
                    onChange={(e) => {
                      if (e.target.value) onSaveConfig({ morningWeatherTime: e.target.value });
                    }}
                  />
                  <input
                    className="cca-field py-1.5 text-[13px] min-w-0 flex-1"
                    value={cityDraft}
                    onChange={(e) => setCityDraft(e.target.value)}
                    onBlur={() => {
                      if (cityDraft.trim() !== (config.weatherCity || '')) {
                        onSaveConfig({ weatherCity: cityDraft.trim() });
                      }
                    }}
                    placeholder={
                      status?.locationCity
                        ? `自动：${status.locationCity}`
                        : '城市（留空自动定位）'
                    }
                  />
                  <button
                    type="button"
                    disabled={triggering === 'morning_weather'}
                    className="cca-btn-ghost py-1.5 px-2.5 text-[12px] shrink-0"
                    onClick={() => handleTrigger('morning_weather')}
                  >
                    <Send size={12} />
                    {triggering === 'morning_weather' ? '发送中' : '试发'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Sudden Rain Alert */}
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <CloudRain size={15} className="text-[var(--accent)] shrink-0" />
                <span className="font-medium text-[var(--text)]">突发降雨 / 气象预警</span>
              </div>
              <div className="t-meta mt-0.5">白天每 30 分钟检查，有降水或预警提前提醒带伞</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {config.rainAlertEnabled && (
                <button
                  type="button"
                  disabled={triggering === 'rain_alert'}
                  className="cca-btn-ghost py-1 px-2 text-[12px]"
                  onClick={() => handleTrigger('rain_alert')}
                >
                  {triggering === 'rain_alert' ? '检查中' : '检查'}
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={config.rainAlertEnabled}
                className="cca-switch"
                onClick={() => onSaveConfig({ rainAlertEnabled: !config.rainAlertEnabled })}
              >
                <span className="cca-switch-thumb" />
              </button>
            </div>
          </div>

          {/* Bedtime */}
          <div className="px-4 py-3 flex flex-col gap-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <Moon size={15} className="text-[var(--accent)] shrink-0" />
                  <span className="font-medium text-[var(--text)]">晚安早睡提醒</span>
                </div>
                <div className="t-meta mt-0.5">结合明早日程轻轻催你早点睡，不受勿扰限制</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={config.bedtimeEnabled}
                className="cca-switch shrink-0"
                onClick={() => onSaveConfig({ bedtimeEnabled: !config.bedtimeEnabled })}
              >
                <span className="cca-switch-thumb" />
              </button>
            </div>
            {config.bedtimeEnabled && (
              <div className="flex items-center justify-between gap-2">
                <input
                  type="time"
                  className="cca-field tabular w-[116px] py-1.5 text-[13px]"
                  value={config.bedtimeTime}
                  onChange={(e) => {
                    if (e.target.value) onSaveConfig({ bedtimeTime: e.target.value });
                  }}
                />
                <button
                  type="button"
                  disabled={triggering === 'bedtime'}
                  className="cca-btn-ghost py-1.5 px-2.5 text-[12px] shrink-0"
                  onClick={() => handleTrigger('bedtime')}
                >
                  <Send size={12} />
                  {triggering === 'bedtime' ? '发送中' : '试发'}
                </button>
              </div>
            )}
          </div>

          {/* SMS Parcel Lifecycle */}
          <div className="px-4 py-3 flex flex-col gap-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Package size={15} className="text-[var(--ok)] shrink-0" />
                  <span className="font-medium text-[var(--text)]">短信取快递提醒</span>
                  {(status?.pendingParcelsCount ?? 0) > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[var(--amber-soft)] text-[var(--amber)] text-[10.5px] font-medium">
                      {status?.pendingParcelsCount} 件待取
                    </span>
                  )}
                </div>
                <div className="t-meta mt-0.5">到站即刻提醒（不重复），收到「已取件」短信自动划掉</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={config.parcelInstantEnabled}
                className="cca-switch shrink-0"
                onClick={() =>
                  onSaveConfig({ parcelInstantEnabled: !config.parcelInstantEnabled })
                }
              >
                <span className="cca-switch-thumb" />
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border)]/60">
              <span className="text-[13px] text-[var(--text)]">晚间未取汇总追催</span>
              <button
                type="button"
                role="switch"
                aria-checked={config.parcelFollowupEnabled}
                className="cca-switch shrink-0"
                onClick={() =>
                  onSaveConfig({ parcelFollowupEnabled: !config.parcelFollowupEnabled })
                }
              >
                <span className="cca-switch-thumb" />
              </button>
            </div>
            {config.parcelFollowupEnabled && (
              <div className="flex items-center justify-between gap-2">
                <input
                  type="time"
                  className="cca-field tabular w-[116px] py-1.5 text-[13px]"
                  value={config.parcelFollowupTime}
                  onChange={(e) => {
                    if (e.target.value) onSaveConfig({ parcelFollowupTime: e.target.value });
                  }}
                />
                <button
                  type="button"
                  disabled={triggering === 'parcel_followup'}
                  className="cca-btn-ghost py-1.5 px-2.5 text-[12px] shrink-0"
                  onClick={() => handleTrigger('parcel_followup')}
                >
                  {triggering === 'parcel_followup' ? '检查中' : '检查'}
                </button>
              </div>
            )}
          </div>

          {/* Hydration / Eye break */}
          <div className="px-4 py-3 flex flex-col gap-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <Droplets size={15} className="text-[var(--accent)] shrink-0" />
                  <span className="font-medium text-[var(--text)]">久坐喝水与护眼</span>
                </div>
                <div className="t-meta mt-0.5">白天定时提醒喝水、看看远处放松一下</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={config.hydrationEnabled}
                className="cca-switch shrink-0"
                onClick={() => onSaveConfig({ hydrationEnabled: !config.hydrationEnabled })}
              >
                <span className="cca-switch-thumb" />
              </button>
            </div>
            {config.hydrationEnabled && (
              <div className="flex flex-col gap-2">
                <div className="grid grid-cols-3 gap-2">
                  <select
                    className="cca-field py-1.5 px-2 text-[12.5px]"
                    value={config.hydrationIntervalMinutes}
                    onChange={(e) =>
                      onSaveConfig({ hydrationIntervalMinutes: Number(e.target.value) || 120 })
                    }
                  >
                    <option value={60}>每 1 小时</option>
                    <option value={90}>每 1.5 小时</option>
                    <option value={120}>每 2 小时</option>
                    <option value={180}>每 3 小时</option>
                  </select>
                  <input
                    type="time"
                    className="cca-field tabular py-1.5 px-2 text-[12.5px]"
                    value={config.hydrationStart}
                    onChange={(e) => {
                      if (e.target.value) onSaveConfig({ hydrationStart: e.target.value });
                    }}
                  />
                  <input
                    type="time"
                    className="cca-field tabular py-1.5 px-2 text-[12.5px]"
                    value={config.hydrationEnd}
                    onChange={(e) => {
                      if (e.target.value) onSaveConfig({ hydrationEnd: e.target.value });
                    }}
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={triggering === 'hydration'}
                    className="cca-btn-ghost py-1 px-2.5 text-[12px]"
                    onClick={() => handleTrigger('hydration')}
                  >
                    <Send size={12} />
                    {triggering === 'hydration' ? '发送中' : '试发'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Schedule, SMS & Habits */}
      <div>
        <div className="t-meta font-medium px-1 mb-2">日程、短信与习惯</div>
        <div className="cca-group divide-y divide-[var(--border)]">
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-medium text-[var(--text)]">短信与通知主动捕获</div>
              <div className="t-meta">取件码、取餐码与重要通知自动同步分析</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.backgroundAgent}
              className="cca-switch"
              onClick={() => onUpdateSettings({ backgroundAgent: !settings.backgroundAgent })}
            >
              <span className="cca-switch-thumb" />
            </button>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-medium text-[var(--text)]">日历临近自动提醒</div>
              <div className="t-meta">提前同步未来日程，临近前轻轻提醒你</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.proactiveCalendarReminders}
              className="cca-switch"
              onClick={() =>
                onUpdateSettings({
                  proactiveCalendarReminders: !settings.proactiveCalendarReminders,
                })
              }
            >
              <span className="cca-switch-thumb" />
            </button>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-medium text-[var(--text)]">对话日程与习惯自动惦记</div>
              <div className="t-meta">聊天里提到的未来安排或每日习惯自动记下</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.proactiveChatReminders}
              className="cca-switch"
              onClick={() =>
                onUpdateSettings({
                  proactiveChatReminders: !settings.proactiveChatReminders,
                })
              }
            >
              <span className="cca-switch-thumb" />
            </button>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-medium text-[var(--text)]">账单还款与行程短信提醒</div>
              <div className="t-meta">自动识别信用卡、房租、高铁和航班到期时间</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={config.travelAndBillEnabled}
              className="cca-switch"
              onClick={() =>
                onSaveConfig({ travelAndBillEnabled: !config.travelAndBillEnabled })
              }
            >
              <span className="cca-switch-thumb" />
            </button>
          </div>
        </div>
      </div>

      {/* Quiet Hours */}
      <div>
        <div className="t-meta font-medium px-1 mb-2">勿扰时段</div>
        <div className="cca-group px-4 py-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <VolumeX size={15} className="text-[var(--text-muted)] shrink-0" />
                <span className="font-medium text-[var(--text)]">开启夜间勿扰</span>
              </div>
              <div className="t-meta mt-0.5">紧急预警和早睡提醒不受勿扰限制</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={config.quietHoursEnabled}
              className="cca-switch"
              onClick={() => onSaveConfig({ quietHoursEnabled: !config.quietHoursEnabled })}
            >
              <span className="cca-switch-thumb" />
            </button>
          </div>
          {config.quietHoursEnabled && (
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[11.5px] text-[var(--text-faint)]">开始</span>
                <input
                  type="time"
                  className="cca-field tabular py-1.5 text-[13px]"
                  value={config.quietStart}
                  onChange={(e) => {
                    if (e.target.value) onSaveConfig({ quietStart: e.target.value });
                  }}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11.5px] text-[var(--text-faint)]">结束</span>
                <input
                  type="time"
                  className="cca-field tabular py-1.5 text-[13px]"
                  value={config.quietEnd}
                  onChange={(e) => {
                    if (e.target.value) onSaveConfig({ quietEnd: e.target.value });
                  }}
                />
              </label>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
