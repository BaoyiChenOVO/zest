import { ccaBridge } from '../bridge/ccaBridge';
import { resolveAdvancedPhoneLlm, resolveNormalVisionLlm } from '../data/providers';
import { dispatchBusEvent } from '../plugins/runtime/capabilityBus';
import { publishAgenda } from './agenda';
import { addLedgerEntry } from './ledger';
import { runProactivePlanner } from './proactiveRunner';
import {
  deleteMemoryFactFromNative,
  forgetMemoryFact,
  loadMemoryStore,
  saveMemoryStore,
  syncMemoryFactToNative,
  upsertMemoryFact,
} from './memoryEngine';
import type { CapturedEvent, CcaAction, CcaSettings, ShipmentItem } from '../types/cca';
import {
  addShipment,
  completePlanByTitle,
  completeReminder,
  createPlan,
  deletePlanByMatch,
  deleteReminder,
  deleteRemotePlugin,
  markPickupCollectedHub,
  sanitizePluginPermissions,
  saveBriefingConfig,
  saveProactiveConfig,
  updatePlan,
  updateReminder,
  upsertLocalPluginSync,
  upsertReminderByTitle,
} from './hub';

export function isWeChatEvent(
  ev?: Pick<CapturedEvent, 'app' | 'packageName' | 'noLlm'> | null
): boolean {
  if (!ev) return false;
  if (ev.noLlm) return true;
  const pkg = String(ev.packageName || '').trim();
  if (pkg === 'com.tencent.mm' || pkg === 'com.tencent.wework') return true;
  const app = String(ev.app || '').trim().toLowerCase();
  return app.includes('微信') || app.includes('wechat');
}

const DAY_LABELS: Record<number, string> = {
  1: '周日',
  2: '周一',
  3: '周二',
  4: '周三',
  5: '周四',
  6: '周五',
  7: '周六',
};

function normalizeAlarmDays(days?: unknown): number[] | undefined {
  if (!Array.isArray(days)) return undefined;
  const unique = Array.from(
    new Set(
      days
        .map((d) => Number(d))
        .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
    )
  ).sort((a, b) => a - b);
  return unique.length > 0 ? unique : undefined;
}

function formatAlarmDays(days?: number[]): string {
  const norm = normalizeAlarmDays(days);
  if (!norm) return '';
  if (norm.length === 7) return '每天';
  if (norm.length === 5 && [2, 3, 4, 5, 6].every((d) => norm.includes(d))) return '工作日';
  if (norm.length === 2 && norm.includes(1) && norm.includes(7)) return '周末';
  return norm.map((d) => DAY_LABELS[d]).join('、');
}

function parseAlarmTime(rawHour: unknown, rawMinute: unknown): { hour: number; minute: number } {
  const h = Number(rawHour);
  const m = Number(rawMinute);
  const hour = Number.isFinite(h) ? Math.min(23, Math.max(0, Math.floor(h))) : 8;
  const minute = Number.isFinite(m) ? Math.min(59, Math.max(0, Math.floor(m))) : 0;
  return { hour, minute };
}

export function describeCcaAction(action: CcaAction): {
  title: string;
  detail: string;
  buttonLabel: string;
} {
  switch (action.type) {
    case 'alarm': {
      const { hour, minute } = parseAlarmTime(action.hour, action.minute);
      const hh = String(hour).padStart(2, '0');
      const mm = String(minute).padStart(2, '0');
      const repeatText = formatAlarmDays(action.days);
      return {
        title: `系统闹钟 ${hh}:${mm}`,
        detail: [repeatText, action.message || '提醒'].filter(Boolean).join(' · '),
        buttonLabel: '创建闹钟',
      };
    }
    case 'timer': {
      const mins = Math.floor(action.seconds / 60);
      const secs = action.seconds % 60;
      const dur = mins > 0 ? `${mins} 分钟${secs ? ` ${secs} 秒` : ''}` : `${secs} 秒`;
      return {
        title: `倒计时 ${dur}`,
        detail: action.message || '计时结束',
        buttonLabel: '开始计时',
      };
    }
    case 'calendar_create': {
      const start = new Date(action.startIso);
      const timeStr = Number.isNaN(start.getTime())
        ? action.startIso
        : start.toLocaleString('zh-CN', {
            month: 'numeric',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          });
      return {
        title: action.title,
        detail: [timeStr, action.location].filter(Boolean).join(' · '),
        buttonLabel: '写入日历',
      };
    }
    case 'notify': {
      const delay = action.delayMinutes ? `${action.delayMinutes} 分钟后` : '立即';
      return {
        title: action.title,
        detail: `${delay} · ${action.body}`,
        buttonLabel: action.delayMinutes ? '定时锁屏提醒' : '发送锁屏提醒',
      };
    }
    case 'deeplink':
      return {
        title: action.label,
        detail: action.url,
        buttonLabel: '打开应用',
      };
    case 'remind_track': {
      const due = new Date(action.dueAt);
      const timeStr = Number.isNaN(due.getTime())
        ? action.dueAt
        : due.toLocaleString('zh-CN', {
            month: 'numeric',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          });
      const repeatLabels: Record<string, string> = {
        daily: '每天',
        weekdays: '工作日',
        weekends: '周末',
        weekly: '每周',
        monthly: '每月',
      };
      const repLabel = action.repeat ? repeatLabels[action.repeat] || '' : '';
      return {
        title: action.title,
        detail: [repLabel, timeStr, action.note].filter(Boolean).join(' · '),
        buttonLabel: '记下提醒',
      };
    }
    case 'remind_update': {
      const due = action.dueAt ? new Date(action.dueAt) : null;
      const timeStr = due
        ? Number.isNaN(due.getTime())
          ? action.dueAt || ''
          : due.toLocaleString('zh-CN', {
              month: 'numeric',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            })
        : '';
      return {
        title: action.title || action.matchTitle || '更新提醒',
        detail: [timeStr, action.note].filter(Boolean).join(' · ') || '已更新提醒内容',
        buttonLabel: '更新提醒',
      };
    }
    case 'remind_complete':
      return {
        title: action.title || action.id || '提醒',
        detail: '标记已完成',
        buttonLabel: '完成提醒',
      };
    case 'remind_delete':
      return {
        title: action.title || action.id || '提醒',
        detail: '已从近期惦记移除',
        buttonLabel: '删除提醒',
      };
    case 'plan_add':
      return {
        title: action.title,
        detail: [action.timeframe, action.note].filter(Boolean).join(' · '),
        buttonLabel: '加入计划',
      };
    case 'plan_update':
      return {
        title: action.title || action.matchTitle || '更新计划',
        detail: [action.timeframe, action.note].filter(Boolean).join(' · ') || '已更新计划',
        buttonLabel: '更新计划',
      };
    case 'plan_complete':
      return {
        title: action.title,
        detail: '标记已完成',
        buttonLabel: '完成计划',
      };
    case 'plan_delete':
      return {
        title: action.title || action.id || '计划',
        detail: '已从近期计划移除',
        buttonLabel: '删除计划',
      };
    case 'pickup_add': {
      const codeTitle = action.pickupCode
        ? `${action.kind === 'food' ? '取餐码' : '取件码'} ${action.pickupCode}`
        : (action.label || action.carrierName || action.trackingNo || '快递记录');
      const detail = [
        action.carrierName,
        action.station,
        action.deadline,
        action.pickupCode ? action.label : action.trackingNo,
        action.note,
      ].filter(Boolean).join(' · ');
      return {
        title: codeTitle,
        detail,
        buttonLabel: '加入快递',
      };
    }
    case 'pickup_collect':
      return {
        title: action.pickupCode ? `取件码 ${action.pickupCode}` : action.trackingNo || action.id || '包裹',
        detail: '已标记取件',
        buttonLabel: '已取件',
      };
    case 'proactive_config':
      return {
        title: action.summary || '更新主动关怀设置',
        detail: action.weatherCity ? `城市：${action.weatherCity}` : '已按你的话同步本机定时提醒',
        buttonLabel: '应用',
      };
    case 'amap_route': {
      const modeLabels: Record<string, string> = {
        driving: '驾车',
        transit: '公交地铁',
        walking: '步行',
        bicycling: '骑行',
      };
      const modeLabel = modeLabels[action.mode || 'driving'] || '驾车';
      return {
        title: action.label || `高德${modeLabel} · ${action.destination}`,
        detail: action.detail || (action.origin ? `${action.origin} → ${action.destination}` : `导航至 ${action.destination}`),
        buttonLabel: '高德导航',
      };
    }
    case 'ride_hail': {
      const provLabel = action.provider === 'amap' ? '高德打车' : '滴滴打车';
      return {
        title: action.label || `${provLabel} · ${action.destination}`,
        detail: action.detail || (action.origin ? `${action.origin} → ${action.destination}` : `叫车前往 ${action.destination}`),
        buttonLabel: `拉起${provLabel}`,
      };
    }
    case 'media_control': {
      const actLabels: Record<string, string> = {
        play: '播放音乐',
        pause: '暂停播放',
        toggle: '播放 / 暂停',
        next: '下一首',
        previous: '上一首',
        open_netease: '打开网易云音乐',
      };
      return {
        title: action.label || actLabels[action.action] || '音乐控制',
        detail: action.detail || (action.query ? `搜索：${action.query}` : '网易云音乐'),
        buttonLabel: action.action === 'open_netease' ? '打开网易云' : '执行',
      };
    }
    case 'phone_order': {
      const summary = [action.store, action.item, action.specs].filter(Boolean).join(' · ');
      return {
        title: action.label || `代点单 · ${action.brand}`,
        detail: action.detail || `${summary || action.item} · 结算页交由你付款`,
        buttonLabel: '开始代点单',
      };
    }
    case 'phone_task': {
      return {
        title: action.label || `AI 代操作 · ${action.appName || '目标应用'}`,
        detail: action.detail || `${action.goal} · 确认/付款前交回给你`,
        buttonLabel: '开始代操作',
      };
    }
    case 'memory_save': {
      return {
        title: '记住一条信息',
        detail: action.content,
        buttonLabel: '记下',
      };
    }
    case 'memory_forget': {
      return {
        title: '忘记相关记忆',
        detail: action.query,
        buttonLabel: '移除',
      };
    }
    case 'plugin_save': {
      return {
        title: `生成小工具 · ${action.name}`,
        detail: action.description || '点击保存到「更多 → 微插件」',
        buttonLabel: '保存插件',
      };
    }
    case 'ledger_add': {
      const sign = action.direction === 'income' ? '+' : '-';
      return {
        title: `记一笔 · ${action.merchant || action.category || '账单'}`,
        detail: `${sign}¥${Number(action.amount || 0).toFixed(2)} · ${action.category || '自动分类'}${action.note ? ` · ${action.note}` : ''}`,
        buttonLabel: '记账',
      };
    }
    case 'agenda_publish': {
      const items = Array.isArray(action.items) ? action.items : [];
      const preview = items
        .slice(0, 2)
        .map((it) => [it.startTime, it.title].filter(Boolean).join(' '))
        .filter(Boolean)
        .join(' · ');
      return {
        title: `今日安排（${items.length} 项）`,
        detail: preview ? `${preview}${items.length > 2 ? ' 等' : ''}` : '加入今日安排并自动排期提醒',
        buttonLabel: '加入今日安排',
      };
    }
    case 'plugin_delete': {
      return {
        title: `删除小工具 · ${action.id}`,
        detail: '从本地微插件列表移除',
        buttonLabel: '删除',
      };
    }
  }
}

function buildDirectPhoneModels(settings?: CcaSettings) {
  if (!settings) return { normalModel: undefined, advancedModel: undefined };
  const normal = resolveNormalVisionLlm(settings);
  const adv = resolveAdvancedPhoneLlm(settings);
  return {
    normalModel: normal
      ? {
          baseUrl: normal.baseUrl,
          apiKey: normal.apiKey || undefined,
          model: normal.model,
          protocol: normal.protocol || 'som',
        }
      : undefined,
    advancedModel: adv,
  };
}

export async function executeCcaAction(
  action: CcaAction,
  settings?: CcaSettings,
  options?: { openUi?: boolean }
): Promise<string> {
  switch (action.type) {
    case 'alarm': {
      const { hour, minute } = parseAlarmTime(action.hour, action.minute);
      const hh = String(hour).padStart(2, '0');
      const mm = String(minute).padStart(2, '0');
      const days = normalizeAlarmDays(action.days);
      const message = (action.message || 'CCA 闹钟').trim();
      const skipUi = options?.openUi ? false : (action.skipUi ?? true);
      const res = await ccaBridge.setAlarm({
        hour,
        minute,
        message,
        days,
        skipUi,
      });
      if (!res.ok) throw new Error('无法拉起系统闹钟');
      const label = message ? `：${message}` : '';
      return skipUi && res.skippedUi !== false
        ? `已创建 ${hh}:${mm} 闹钟${label}`
        : `已拉起 ${hh}:${mm} 系统闹钟${label}`;
    }
    case 'timer': {
      const res = await ccaBridge.setTimer({
        seconds: Math.max(1, Math.round(action.seconds)),
        message: action.message || 'CCA 倒计时',
        skipUi: false,
      });
      if (!res.ok) throw new Error('无法启动系统倒计时');
      return '已启动系统倒计时';
    }
    case 'calendar_create': {
      const startMs = new Date(action.startIso).getTime();
      if (Number.isNaN(startMs)) throw new Error('日程时间格式无效');
      const parsedEnd = action.endIso ? new Date(action.endIso).getTime() : NaN;
      const endMs = Number.isNaN(parsedEnd) ? startMs + 3600_000 : parsedEnd;
      const res = await ccaBridge.createCalendarEvent({
        title: action.title,
        description: action.description,
        location: action.location,
        startMs,
        endMs: Math.max(endMs, startMs + 15 * 60_000),
      });
      if (!res.created) throw new Error('写入日历失败，请先授权日历权限');
      return '已写入系统日历';
    }
    case 'notify': {
      const id = Math.floor(Date.now() % 1_000_000);
      await ccaBridge.scheduleNotification({
        id,
        title: action.title,
        body: action.body,
        delaySeconds: Math.max(0, Math.round((action.delayMinutes ?? 0) * 60)),
        urgent: Boolean(action.urgent),
        deepLinkUrl: action.deepLinkUrl,
        deepLinkLabel: action.deepLinkLabel,
      });
      return action.delayMinutes ? `已预约 ${action.delayMinutes} 分钟后锁屏提醒` : '已发送锁屏提醒';
    }
    case 'deeplink': {
      const res = await ccaBridge.openDeepLink({
        url: action.url,
        fallbackUrl: action.fallbackUrl,
      });
      if (!res.opened) throw new Error('未找到对应应用或网页兜底');
      return res.usedFallback ? '未安装客户端，已打开网页版' : `已打开 ${action.label}`;
    }
    case 'remind_track': {
      const dueMs = new Date(action.dueAt).getTime();
      if (Number.isNaN(dueMs)) throw new Error('提醒时间格式无效');
      let updated = false;
      if (settings) {
        const res = await upsertReminderByTitle(settings, {
          title: action.title,
          dueAt: dueMs,
          leadMinutes: action.leadMinutes ?? [1440, 60, 15],
          source: 'chat',
          category: action.category,
          repeat: action.repeat,
          note: action.note,
          urgent: action.urgent,
        }).catch(() => null);
        updated = Boolean(res?.updated);
      }
      // Schedule a local notification fallback if within the next 7 days
      const now = Date.now();
      const leadMin = (action.leadMinutes && action.leadMinutes.length > 0)
        ? action.leadMinutes[action.leadMinutes.length - 1]
        : 15;
      const fireAt = dueMs - leadMin * 60_000;
      const targetAt = fireAt > now + 10_000 ? fireAt : dueMs;
      if (targetAt > now + 5_000 && targetAt - now <= 7 * 24 * 3600_000) {
        const delaySeconds = Math.round((targetAt - now) / 1000);
        await ccaBridge.scheduleNotification({
          id: 4_000_000 + Math.floor(Math.random() * 500_000),
          title: targetAt < dueMs ? `快到点了：${action.title}` : `提醒：${action.title}`,
          body: action.note || `记得处理「${action.title}」～`,
          delaySeconds,
          urgent: Boolean(action.urgent),
        }).catch(() => {});
      }
      return updated ? `已更新「${action.title}」提醒时间` : `已记下「${action.title}」，临近前会提醒你`;
    }
    case 'remind_update': {
      const patch: Parameters<typeof updateReminder>[2] = {};
      if (action.title) patch.title = action.title;
      if (action.dueAt) {
        const dueMs = new Date(action.dueAt).getTime();
        if (Number.isNaN(dueMs)) throw new Error('提醒时间格式无效');
        patch.dueAt = dueMs;
      }
      if (action.leadMinutes !== undefined) patch.leadMinutes = action.leadMinutes;
      if (action.note !== undefined) patch.note = action.note;
      if (action.urgent !== undefined) patch.urgent = action.urgent;
      if (action.repeat !== undefined) patch.repeat = action.repeat;
      if (action.category !== undefined) patch.category = action.category;
      if (settings) {
        const res = await updateReminder(
          settings,
          { id: action.id, matchTitle: action.matchTitle || action.title },
          patch
        );
        if (!res.ok) throw new Error('未找到对应的提醒记录');
        if (patch.dueAt) {
          const now = Date.now();
          if (patch.dueAt > now + 5_000 && patch.dueAt - now <= 7 * 24 * 3600_000) {
            await ccaBridge.scheduleNotification({
              id: 4_000_000 + Math.floor(Math.random() * 500_000),
              title: `提醒：${res.item?.title || action.title || action.matchTitle || ''}`,
              body: res.item?.note || '到了你更新的时间啦～',
              delaySeconds: Math.round((patch.dueAt - now) / 1000),
              urgent: Boolean(res.item?.urgent),
            }).catch(() => {});
          }
        }
        return `已更新提醒「${res.item?.title || action.title || action.matchTitle || ''}」`;
      }
      return '已更新提醒';
    }
    case 'remind_complete': {
      if (settings) {
        await completeReminder(settings, action.id || action.title || '', true);
      }
      return `已完成提醒「${action.title || action.id || ''}」`;
    }
    case 'remind_delete': {
      if (settings) {
        await deleteReminder(settings, action.id || action.title || '');
      }
      return `已删除提醒「${action.title || action.id || ''}」`;
    }
    case 'plan_add': {
      const title = (action.title || '').trim();
      if (!title) throw new Error('计划标题不能为空');
      if (settings) {
        await createPlan(settings, {
          title,
          timeframe: action.timeframe,
          note: action.note,
          priority: action.priority,
          source: 'chat',
        });
      }
      return `已加入近期计划：「${title}」`;
    }
    case 'plan_update': {
      if (settings) {
        const res = await updatePlan(
          settings,
          { id: action.id, matchTitle: action.matchTitle || action.title },
          {
            title: action.title,
            timeframe: action.timeframe,
            note: action.note,
            priority: action.priority,
          }
        );
        if (!res.ok) throw new Error('未找到对应的计划');
        return `已更新计划：「${res.item?.title || action.title || action.matchTitle || ''}」`;
      }
      return '已更新计划';
    }
    case 'plan_complete': {
      const title = (action.title || '').trim();
      if (settings) {
        await completePlanByTitle(settings, {
          id: action.id,
          title,
        });
      }
      return `已完成近期计划：「${title || '计划'}」`;
    }
    case 'plan_delete': {
      if (settings) {
        await deletePlanByMatch(settings, { id: action.id, title: action.title });
      }
      return `已删除近期计划：「${action.title || action.id || '计划'}」`;
    }
    case 'pickup_add': {
      if (settings) {
        await addShipment(settings, {
          trackingNo: action.trackingNo,
          pickupCode: action.pickupCode,
          carrierName: action.carrierName,
          station: action.station,
          deadline: action.deadline,
          label: action.label,
          kind: action.kind,
          note: action.note,
          source: 'chat',
        });
      }
      if (action.pickupCode) {
        return `已添加${action.kind === 'food' ? '取餐码' : '取件码'} ${action.pickupCode}`;
      }
      return `已添加快递：${action.label || action.carrierName || action.trackingNo}`;
    }
    case 'pickup_collect': {
      if (settings) {
        await markPickupCollectedHub(settings, {
          eventId: action.id,
          pickupCode: action.pickupCode,
          trackingNo: action.trackingNo,
        });
      }
      return `已标记取件：${action.pickupCode || action.trackingNo || action.id || '包裹'}`;
    }
    case 'proactive_config': {
      const patch: Record<string, unknown> = {};
      const keys = [
        'enabled', 'quietHoursEnabled', 'quietStart', 'quietEnd',
        'morningWeatherEnabled', 'morningWeatherTime', 'weatherCity',
        'rainAlertEnabled', 'coldFrontEnabled', 'departureAlertEnabled',
        'bedtimeEnabled', 'bedtimeTime', 'lunchEnabled', 'lunchTime',
        'anniversaryEnabled', 'parcelInstantEnabled', 'parcelFollowupEnabled',
        'parcelFollowupTime', 'hydrationEnabled', 'hydrationIntervalMinutes',
        'hydrationStart', 'hydrationEnd',
      ] as const;
      for (const k of keys) {
        if (action[k] !== undefined) patch[k] = action[k];
      }
      if (Object.keys(patch).length > 0 && settings) {
        await saveProactiveConfig(settings, patch);
      }
      const bPatch: Record<string, unknown> = {};
      if (action.briefingEnabled !== undefined) bPatch.enabled = action.briefingEnabled;
      if (action.briefingMorningTime !== undefined) bPatch.morningTime = action.briefingMorningTime;
      if (action.briefingEveningTime !== undefined) bPatch.eveningTime = action.briefingEveningTime;
      if (Object.keys(bPatch).length > 0 && settings) {
        await saveBriefingConfig(settings, bPatch);
      }
      return action.summary || '已按你的要求更新主动关怀安排';
    }
    case 'amap_route': {
      const modeMap: Record<string, { t: number; uriMode: string }> = {
        driving: { t: 0, uriMode: 'car' },
        transit: { t: 1, uriMode: 'bus' },
        walking: { t: 2, uriMode: 'walk' },
        bicycling: { t: 3, uriMode: 'ride' },
      };
      const m = modeMap[action.mode || 'driving'] || modeMap.driving;
      const hasDest = typeof action.dlat === 'number' && typeof action.dlon === 'number'
        && Number.isFinite(action.dlat) && Number.isFinite(action.dlon);
      const hasOrig = typeof action.slat === 'number' && typeof action.slon === 'number'
        && Number.isFinite(action.slat) && Number.isFinite(action.slon);
      const dname = encodeURIComponent(action.destination || '目的地');
      const url = hasDest
        ? `androidamap://route/plan/?sourceApplication=CCA${hasOrig ? `&slat=${action.slat}&slon=${action.slon}&sname=${encodeURIComponent(action.origin || '当前位置')}` : ''}&dlat=${action.dlat}&dlon=${action.dlon}&dname=${dname}&dev=0&t=${m.t}`
        : `androidamap://poi?sourceApplication=CCA&keywords=${dname}`;
      const fallbackUrl = hasDest
        ? `https://uri.amap.com/navigation?to=${action.dlon},${action.dlat},${dname}&mode=${m.uriMode}${hasOrig ? `&from=${action.slon},${action.slat},${encodeURIComponent(action.origin || '当前位置')}` : ''}&src=CCA&coordinate=gaode&callnative=1`
        : `https://uri.amap.com/search?keyword=${dname}&src=CCA&callnative=1`;
      const res = await ccaBridge.openDeepLink({ url, fallbackUrl });
      if (!res.opened) throw new Error('未找到高德地图客户端或网页版');
      return res.usedFallback ? '未安装高德，已打开网页版导航' : `已拉起高德前往 ${action.destination}`;
    }
    case 'ride_hail': {
      const hasDest = typeof action.dlat === 'number' && typeof action.dlon === 'number'
        && Number.isFinite(action.dlat) && Number.isFinite(action.dlon);
      const dname = encodeURIComponent(action.destination || '目的地');
      const useAgent = action.mode === 'agent';

      if (useAgent) {
        const status = await ccaBridge.isAccessibilityEnabled();
        if (!status.running) {
          await ccaBridge.openAccessibilitySettings().catch(() => {});
          if (!status.enabled) {
            throw new Error('请先开启「CCA 代操作助手」无障碍服务');
          }
          throw new Error('无障碍服务未就绪，请在系统设置中重新开关「CCA 代操作助手」');
        }
        const platform = action.platform || (action.provider === 'amap' ? 'amap_taxi' : 'didi');
        const rideLabels: Record<string, string> = {
          didi: '滴滴出行',
          amap_taxi: '高德打车',
          meituan_taxi: '美团打车',
          t3: 'T3出行',
          caocao: '曹操出行',
          wechat_didi: '微信滴滴',
        };
        const label = rideLabels[platform] || '打车软件';
        const { normalModel, advancedModel } = buildDirectPhoneModels(settings);
        const res = await ccaBridge.startPhoneAgent({
          normalModel,
          advancedModel,
          taskType: 'ride_hail',
          brand: label,
          item: action.destination,
          destination: action.destination,
          origin: action.origin,
          rideType: action.rideType,
          dlat: action.dlat,
          dlon: action.dlon,
          platform,
          miniProgramName: platform === 'wechat_didi' ? '滴滴出行' : undefined,
          maxSteps: action.maxSteps,
        });
        if (!res.ok) {
          if (res.needsAccessibility) {
            await ccaBridge.openAccessibilitySettings().catch(() => {});
          }
          throw new Error(res.message || '无法启动 AI 代叫车');
        }
        return `已开始用「${label}」代填目的地，停在呼叫页交由你确认`;
      }

      const isAmap = action.platform === 'amap_taxi' || action.provider === 'amap';
      const url = isAmap
        ? hasDest
          ? `androidamap://openFeature?featureName=Taxi&sourceApplication=CCA&dlat=${action.dlat}&dlon=${action.dlon}&dname=${dname}&dev=0`
          : `androidamap://openFeature?featureName=Taxi&sourceApplication=CCA&dname=${dname}`
        : 'diditaxi://';
      const fallbackUrl = isAmap
        ? `https://uri.amap.com/navigation?to=${hasDest ? `${action.dlon},${action.dlat},` : ''}${dname}&mode=car&src=CCA&callnative=1`
        : 'https://common.diditaxi.com.cn/general/webEntry';
      const res = await ccaBridge.openDeepLink({ url, fallbackUrl });
      if (!res.opened) throw new Error('未找到打车应用或网页版');
      return res.usedFallback ? '已打开网页版打车' : `已拉起${isAmap ? '高德打车' : '滴滴'}`;
    }
    case 'media_control': {
      if (action.action === 'open_netease') {
        const q = (action.query || '').trim();
        const url = q ? `orpheus://search?keyword=${encodeURIComponent(q)}` : 'orpheus://';
        const fallbackUrl = q
          ? `https://music.163.com/#/search/m/?s=${encodeURIComponent(q)}`
          : 'https://music.163.com';
        const res = await ccaBridge.openDeepLink({ url, fallbackUrl });
        if (!res.opened) throw new Error('未找到网易云音乐');
        return res.usedFallback ? '已打开网页版网易云音乐' : '已打开网易云音乐';
      }
      const res = await ccaBridge.controlMedia({ action: action.action });
      if (!res.ok) throw new Error(res.error || '无法控制播放');
      return '已执行媒体控制';
    }
    case 'phone_order': {
      const status = await ccaBridge.isAccessibilityEnabled();
      if (!status.running) {
        await ccaBridge.openAccessibilitySettings().catch(() => {});
        if (!status.enabled) {
          throw new Error('请先开启「Zest 代操作助手」无障碍服务（小米/OPPO 侧载安装需先在应用信息里允许受限设置）');
        }
        throw new Error('无障碍服务未就绪，请在系统设置中重新开关「Zest 代操作助手」');
      }
      const { normalModel, advancedModel } = buildDirectPhoneModels(settings);
      const res = await ccaBridge.startPhoneAgent({
        normalModel,
        advancedModel,
        brand: action.brand,
        store: action.store,
        item: action.item,
        specs: action.specs,
        channel: action.channel || 'auto',
        platform: action.platform,
        miniProgramName: action.miniProgramName || action.brand,
        appPackage: action.appPackage,
        deepLinkUrl: action.deepLinkUrl,
        maxSteps: action.maxSteps,
      });
      if (!res.ok) {
        if (res.needsAccessibility) {
          await ccaBridge.openAccessibilitySettings().catch(() => {});
        }
        throw new Error(res.message || '无法启动代点单');
      }
      const platformLabels: Record<string, string> = {
        meituan: '美团',
        meituan_waimai: '美团外卖',
        taobao_flash: '淘宝闪购',
        eleme: '饿了么',
        brand_app: '品牌App',
        wechat_miniprogram: '微信小程序',
      };
      const viaLabel = action.platform && platformLabels[action.platform]
        ? `（${platformLabels[action.platform]}）`
        : '';
      return `已开始代点「${action.brand}」${viaLabel}，防误触已开启，点顶部「我要接管」可随时手动操作`;
    }
    case 'phone_task': {
      const status = await ccaBridge.isAccessibilityEnabled();
      if (!status.running) {
        await ccaBridge.openAccessibilitySettings().catch(() => {});
        if (!status.enabled) {
          throw new Error('请先开启「Zest 代操作助手」无障碍服务');
        }
        throw new Error('无障碍服务未就绪，请在系统设置中重新开关「Zest 代操作助手」');
      }
      const { normalModel, advancedModel } = buildDirectPhoneModels(settings);
      const res = await ccaBridge.startPhoneAgent({
        normalModel,
        advancedModel,
        taskType: 'general',
        brand: action.appName || '目标应用',
        item: action.goal,
        goal: action.goal,
        platform: action.platform,
        appPackage: action.appPackage,
        deepLinkUrl: action.deepLinkUrl,
        miniProgramName: action.miniProgramName,
        maxSteps: action.maxSteps,
      });
      if (!res.ok) {
        if (res.needsAccessibility) {
          await ccaBridge.openAccessibilitySettings().catch(() => {});
        }
        throw new Error(res.message || '无法启动 AI 代操作');
      }
      return `已开始代操作「${action.appName || action.goal}」，关键确认/付款前会交回给你`;
    }
    case 'memory_save': {
      const cur = loadMemoryStore();
      const { store, fact, updated } = upsertMemoryFact(cur, {
        content: action.content,
        category: action.category,
        key: action.key,
        pinned: action.pinned,
        source: 'chat',
      });
      saveMemoryStore(store);
      syncMemoryFactToNative(fact);
      return updated ? `已更新记忆：${action.content}` : `Zest 记住啦：${action.content}`;
    }
    case 'memory_forget': {
      const cur = loadMemoryStore();
      const { store, removedCount } = forgetMemoryFact(cur, action.query, action.id);
      saveMemoryStore(store);
      deleteMemoryFactFromNative(action.query, action.id);
      return removedCount > 0 ? `已移除 ${removedCount} 条相关记忆` : '未找到匹配的记忆条';
    }
    case 'plugin_save': {
      const rawHtml = typeof action.html === 'string' ? action.html.trim() : '';
      if (!rawHtml) {
        throw new Error('插件 HTML 内容为空，无法保存');
      }
      const id = String(action.id || '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || `tool-${Date.now()}`;
      upsertLocalPluginSync({
        id,
        name: action.name || id,
        description: action.description || 'Zest 为你生成的本地微工具',
        version: action.version || '1.0.0',
        placement: action.placement || 'page',
        permissions: sanitizePluginPermissions(action.permissions),
        icon: action.icon || '🍊',
        author: 'Zest',
        updatedAt: Date.now(),
        html: rawHtml,
      });
      return `已保存本地插件「${action.name || id}」，打开左上角菜单 → 更多即可使用`;
    }
    case 'ledger_add': {
      let occurredAt = Date.now();
      if (typeof action.occurredAt === 'number' && Number.isFinite(action.occurredAt)) {
        occurredAt = action.occurredAt;
      } else if (typeof action.occurredAt === 'string' && action.occurredAt.trim()) {
        const parsed = Date.parse(action.occurredAt);
        if (Number.isFinite(parsed)) occurredAt = parsed;
      }
      const res = await addLedgerEntry(
        {
          direction: action.direction === 'income' ? 'income' : 'expense',
          amount: Number(action.amount) || 0,
          merchant: action.merchant,
          category: action.category,
          account: action.account,
          note: action.note,
          source: 'chat',
          occurredAt,
        },
        false
      );
      if (!res.ok || !res.entry) return '记账失败：金额需大于 0';
      const sign = res.entry.direction === 'income' ? '+' : '-';
      return `已记一笔：${res.entry.merchant}（${res.entry.category}）${sign}¥${res.entry.amount.toFixed(2)}`;
    }
    case 'agenda_publish': {
      const items = Array.isArray(action.items) ? action.items : [];
      if (items.length === 0) throw new Error('今日安排条目不能为空');
      const res = publishAgenda('chat', items, {
        source: 'chat',
        label: '聊天安排',
        replace: Boolean(action.replace),
      });
      dispatchBusEvent('agenda.changed', { bucket: 'chat', action: 'publish' }, 'user');
      if (settings) {
        await runProactivePlanner(settings, { force: true, reason: 'chat_publish' }).catch(() => {});
      }
      return `已加入今日安排（${res.accepted} 项），并自动排好提醒`;
    }
    case 'plugin_delete': {
      await deleteRemotePlugin({ hubUrl: '', token: '' }, action.id);
      return `已移除本地小工具「${action.id}」`;
    }
  }
}

export interface PickupInfo {
  code: string;
  carrier: string;
  station: string;
  deadline: string;
  kind: 'parcel' | 'locker' | 'food';
}

const FOOD_BRAND_RE = /瑞幸|luckin|霸王茶姬|CHAGEE|星巴克|Starbucks|肯德基|KFC|麦当劳|McDonald|喜茶|HEYTEA|奈雪|茶百道|古茗|沪上阿姨|库迪|COTTI|蜜雪冰城|汉堡王|必胜客|塔斯汀|一点点|书亦烧仙草|CoCo|茶颜悦色|Manner|M Stand|皮爷|挪瓦|华莱士|德克士|饿了么|美团外卖/i;
const FOOD_CODE_RE = /(?:取餐码|取茶码|取茶号|取杯码|取杯号|出品号|排号|取单号|取餐号|取饮码|凭码取餐|餐号)[:：\s为是「【“”"『#]*([A-Za-z]{1,2}-?\d{1,6}|\d{2,6})/;
const FOOD_EXPLICIT_HINT_RE = /取餐码|取茶码|取茶号|取杯码|取杯号|出品号|取单号|取餐号|取饮码|凭码取餐/;
const FOOD_DONE_NOISE_RE = /已取餐|已取茶|已核销|订单已完成|已送达评价/;

const PICKUP_NOISE_RE =
  /验证码|动态密码|动态码|校验码|verification code|OTP|未支付运费|已完成上门取件|先用后付|取消.*号源|预约.*号源|已取件|已签收|已取出/i;

const PICKUP_EXPLICIT_RE =
  /(?:取件码|提货码|取货码|取件号|取餐码|开箱码|开柜码|凭码|取件密码|取货密码|包裹码|快递码)[:：\s为是「【]*([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+|[A-Za-z]?[0-9]{4,8})/;

const PICKUP_PING_RE =
  /凭[:：\s]*([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+|[A-Za-z]?[0-9]{4,8})(?:来取|取件|取货|领取|开柜|开箱)/;

const PICKUP_HINT_RE =
  /包裹|快递|驿站|快递柜|外卖柜|货架|菜鸟|丰巢|兔喜|顺丰|中通|圆通|申通|韵达|极兔|驿小哥|快递超市/;

const PICKUP_HYPHEN_FALLBACK_RE = /(?<![0-9-])(\d{1,4}-\d{1,4}(?:-\d{2,5})?)(?![0-9-])/;

export function extractPickupCodes(text: string): PickupInfo | null {
  const s = String(text || '');
  if (!s.trim() || PICKUP_NOISE_RE.test(s)) return null;

  // Check food / drink pickup codes first (瑞幸 / 霸王茶姬 / 星巴克 / 肯德基 / 饿了么 / 微信小程序等)
  const foodCodeM = s.match(FOOD_CODE_RE);
  const foodBrandM = s.match(FOOD_BRAND_RE);
  if (foodCodeM && (foodBrandM || FOOD_EXPLICIT_HINT_RE.test(s)) && !FOOD_DONE_NOISE_RE.test(s)) {
    const storeM = s.match(/(?:门店|店铺|地址|前往|在|至)[:：\s]*([^，。,;\n（(]{2,22}(?:店|门店|外卖柜|柜))/);
    return {
      code: foodCodeM[1].toUpperCase(),
      carrier: foodBrandM ? foodBrandM[0] : '餐饮取餐',
      station: storeM?.[1]?.trim() ?? '',
      deadline: '',
      kind: 'food',
    };
  }

  let code = '';
  const explicitMatch = s.match(PICKUP_EXPLICIT_RE);
  if (explicitMatch) {
    code = explicitMatch[1];
  } else {
    const pingMatch = s.match(PICKUP_PING_RE);
    if (pingMatch) {
      code = pingMatch[1];
    } else if (PICKUP_HINT_RE.test(s)) {
      const fb = s.match(PICKUP_HYPHEN_FALLBACK_RE);
      if (fb && !/^20\d{2}-/.test(fb[1])) {
        code = fb[1];
      }
    }
  }
  if (!code) return null;

  const carrierMatch = s.match(/【([^】]{2,14})】/);
  const carrier = carrierMatch?.[1]?.trim() ?? '';

  let station = '';
  const addrMatch = s.match(/地址[:：]\s*([^，。,;\n]{2,30})/);
  if (addrMatch) {
    station = addrMatch[1].trim();
  } else {
    const lockerMatch = s.match(
      /([^，。,.\s\n]{2,22}(?:外卖柜|快递柜|智能柜|丰巢柜?))(?:的?\s*(\d+号?格口))?/
    );
    if (lockerMatch) {
      const lockerName = lockerMatch[1]
        .replace(/^(?:【[^】]*】|\s|订单|包裹|您的|已存|存放在|已到达|已到|位于|在)+/, '')
        .trim();
      const slot = lockerMatch[2]?.trim() ?? '';
      station = [lockerName, slot].filter(Boolean).join(' ');
    } else {
      const generalMatch = s.match(
        /(?:已到达|到达|已到|已暂存|暂存|存放在|已存|送达|放至|至|到)([^，。,.\s\n]{2,26}(?:驿站|快递柜|外卖柜|丰巢|菜鸟|兔喜|快递超市|超市|货架|门店|代收点|快递|南门|东门|西门|北门|东二门|楼下|便利店|店))/
      );
      if (generalMatch) {
        station = generalMatch[1].trim();
      }
    }
  }

  const deadlineMatch = s.match(
    /(?:请(?:于)?\s*)?((?:今天|今日|明天|明日)?\s*\d{1,2}[:：点]\d{0,2}分?前|\d+\s*小时内)/
  );
  const deadline = deadlineMatch?.[1]?.replace(/\s+/g, '') ?? '';

  const kind: 'parcel' | 'locker' = /外卖柜|闪购|取餐码|美团外卖|饿了么/.test(s)
    ? 'locker'
    : 'parcel';

  return {
    code,
    carrier,
    station,
    deadline,
    kind,
  };
}

export interface AggregatedPickupItem {
  id: string;
  eventId: string;
  code?: string;
  trackingNo?: string;
  carrier: string;
  station: string;
  deadline: string;
  label?: string;
  kind: 'parcel' | 'locker' | 'food' | 'shipment';
  statusLabel?: string;
  source: 'sms' | 'shipment';
  timestamp: number;
}

const AGG_LOCKER_EXPIRE_MS = 18 * 3600_000;
const AGG_PARCEL_EXPIRE_MS = 14 * 24 * 3600_000;

function formatAggDayBucket(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * Unified pickup aggregator shared by FeedView, LLM dynamic context, and builtin tools
 * so the model always sees the exact same pickup codes/shipments as the UI.
 */
export function aggregateActivePickups(
  events: CapturedEvent[],
  shipments: ShipmentItem[] = [],
  collectedPickups: string[] = [],
  nowMs = Date.now()
): AggregatedPickupItem[] {
  const collectedSet = new Set(collectedPickups.map((x) => String(x || '').trim()));
  const collectedUpper = new Set(collectedPickups.map((x) => String(x || '').trim().toUpperCase()));
  const items: AggregatedPickupItem[] = [];
  const seenKeys = new Set<string>();
  const seenCodes = new Set<string>();

  const sortedEvents = [...events]
    .filter((ev) => !isWeChatEvent(ev) && !collectedSet.has(ev.id))
    .sort((a, b) => b.timestamp - a.timestamp);

  for (const ev of sortedEvents) {
    const parsed = extractPickupCodes(`${ev.title} ${ev.body}`);
    if (!parsed) continue;
    const codeUpper = parsed.code.trim().toUpperCase();
    if (collectedUpper.has(`PICKUP-${codeUpper}`) || collectedUpper.has(codeUpper)) continue;
    const age = nowMs - ev.timestamp;
    if ((parsed.kind === 'locker' || parsed.kind === 'food') && age > AGG_LOCKER_EXPIRE_MS) continue;
    if (parsed.kind === 'parcel' && age > AGG_PARCEL_EXPIRE_MS) continue;
    const dedupKey = `${parsed.kind}|${parsed.code.toLowerCase()}|${parsed.station.trim().toLowerCase()}|${formatAggDayBucket(ev.timestamp)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    seenCodes.add(parsed.code.trim().toLowerCase());
    items.push({
      id: ev.id,
      eventId: ev.id,
      code: parsed.code,
      carrier: parsed.carrier || ev.app || '快递',
      station: parsed.station || '',
      deadline: parsed.deadline || '',
      kind: parsed.kind,
      statusLabel: parsed.kind === 'food' ? '待取餐' : '待取件',
      source: 'sms',
      timestamp: ev.timestamp,
    });
  }

  for (const s of shipments) {
    if (s.status === 'signed') continue;
    if (collectedSet.has(s.id) || collectedSet.has(s.trackingNo) || collectedUpper.has(s.trackingNo.toUpperCase())) {
      continue;
    }
    if (s.pickupCode) {
      const codeKey = s.pickupCode.trim().toLowerCase();
      if (collectedUpper.has(`PICKUP-${codeKey.toUpperCase()}`) || seenCodes.has(codeKey)) continue;
      seenCodes.add(codeKey);
      items.push({
        id: s.id,
        eventId: s.smsEventId || s.id,
        code: s.pickupCode,
        trackingNo: s.trackingNo,
        carrier: s.carrierName || '快递',
        station: s.station || '',
        deadline: s.deadline || '',
        label: s.label,
        kind: s.kind === 'food' || s.kind === 'locker' ? s.kind : 'parcel',
        statusLabel: s.statusLabel || '待取件',
        source: 'shipment',
        timestamp: s.updatedAt || s.createdAt,
      });
    } else if (!s.trackingNo.startsWith('PICKUP-')) {
      items.push({
        id: s.id,
        eventId: s.smsEventId || s.id,
        trackingNo: s.trackingNo,
        carrier: s.carrierName || '快递',
        station: s.station || '',
        deadline: s.deadline || '',
        label: s.label || s.latestTrace,
        kind: 'shipment',
        statusLabel: s.statusLabel || '运输中',
        source: 'shipment',
        timestamp: s.updatedAt || s.createdAt,
      });
    }
  }

  items.sort((a, b) => b.timestamp - a.timestamp);
  return items;
}

export function extractUrlsFromText(text: string): string[] {
  const matches = String(text || '').match(/https?:\/\/[^\s<>"'\]）】》]+/gi);
  if (!matches) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const cleaned = raw.replace(/[,.。，！？!?;；：:）)】』」'"]+$/, '');
    if (!cleaned || seen.has(cleaned)) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
    } catch {
      continue;
    }
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 3) break;
  }
  return out;
}

export function matchesKeywords(
  text: string,
  keywords: string[],
  filterOtp: boolean
): string[] {
  if (filterOtp && /验证码|动态密码|动态码|校验码|verification code|OTP/i.test(text)) {
    return [];
  }
  const lower = text.toLowerCase();
  return keywords.filter((kw) => kw.trim() && lower.includes(kw.trim().toLowerCase()));
}
