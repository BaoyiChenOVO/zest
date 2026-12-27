import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Bell,
  Calendar,
  Car,
  Check,
  Clock,
  CloudSun,
  Copy,
  CornerDownRight,
  Cpu,
  Droplets,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  MessageSquareText,
  Monitor,
  Moon,
  Music,
  Navigation,
  Package,
  Paperclip,
  Plane,
  Play,
  Plus,
  ShoppingBag,
  Square,
  SquarePen,
  Target,
  Utensils,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import type {
  ChatAttachment,
  ChatMessage,
  CompanionMood,
  CcaAction,
  CcaSettings,
  OrbSkinId,
  PhoneOrderPlatform,
  ThemeMode,
} from '../types/cca';
import { describeCcaAction, executeCcaAction } from '../services/actions';
import { stripIncompleteActionFence } from '../services/openclaw';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { useSmoothStream } from '../hooks/useSmoothStream';
import { CompanionOrb } from './CompanionOrb';
import { MarkdownContent, copyToClipboard } from './MarkdownContent';
import { ThinkingBlock } from './ThinkingBlock';

export interface SendMessageOptions {
  attachments?: ChatAttachment[];
  interject?: boolean;
  sideChatId?: string | null;
}

export const MAX_ATTACHMENTS = 4;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_DIM = 1600;

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

async function prepareImageAttachment(file: File): Promise<ChatAttachment> {
  const rawUrl = await readFileAsDataUrl(file);
  let finalUrl = rawUrl;
  let finalMime = file.type || 'image/jpeg';
  let finalSize = file.size;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode failed'));
      el.src = rawUrl;
    });
    const maxSide = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const shouldResize = maxSide > MAX_IMAGE_DIM || file.size > 450 * 1024;
    if (shouldResize && maxSide > 0) {
      const scale = Math.min(1, MAX_IMAGE_DIM / maxSide);
      const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, w, h);
        const compressed = canvas.toDataURL('image/jpeg', 0.85);
        if (compressed.length < rawUrl.length || maxSide > MAX_IMAGE_DIM) {
          finalUrl = compressed;
          finalMime = 'image/jpeg';
          finalSize = Math.round((compressed.length * 3) / 4);
        }
      }
    }
  } catch {
    // Keep original image dataUrl if canvas compression fails
  }

  return {
    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: file.name || `图片-${Date.now()}.jpg`,
    mimeType: finalMime,
    size: finalSize,
    kind: 'image',
    dataUrl: finalUrl,
    previewUrl: finalUrl,
  };
}

async function prepareFileAttachment(file: File): Promise<ChatAttachment> {
  if (file.type && file.type.startsWith('image/')) {
    return prepareImageAttachment(file);
  }
  const dataUrl = await readFileAsDataUrl(file);
  return {
    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: file.name || '未命名文件',
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    kind: 'file',
    dataUrl,
  };
}

export async function prepareAttachmentFiles(
  files: FileList | File[],
  currentCount: number,
  onToast: (msg: string) => void
): Promise<ChatAttachment[]> {
  const list = Array.from(files);
  if (list.length === 0) return [];
  const remain = MAX_ATTACHMENTS - currentCount;
  if (remain <= 0) {
    onToast(`一次最多附带 ${MAX_ATTACHMENTS} 个文件`);
    return [];
  }
  const chosen = list.slice(0, remain);
  if (list.length > remain) {
    onToast(`最多附带 ${MAX_ATTACHMENTS} 个，已选前 ${remain} 个`);
  }
  const prepared: ChatAttachment[] = [];
  for (const file of chosen) {
    if (!file.type?.startsWith('image/') && file.size > MAX_FILE_BYTES) {
      onToast(`「${file.name}」超过 10MB 限制`);
      continue;
    }
    try {
      prepared.push(await prepareFileAttachment(file));
    } catch {
      onToast(`无法读取「${file.name}」`);
    }
  }
  return prepared;
}

export function formatShortTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

interface ChatMessageStreamProps {
  messages: ChatMessage[];
  animateMsgIds: Set<string>;
  lastAssistantIdx: number;
  orbSkin: OrbSkinId;
  showFace: boolean;
  happyActive: boolean;
  isListening: boolean;
  onPoke?: () => void;
  settings: CcaSettings;
  onPreviewImage: (url: string, alt?: string) => void;
  onOpenLinkInVm: (url: string) => void;
  onMarkActionExecuted: (messageId: string, actionKey: string) => void;
  onToast: (msg: string) => void;
}

interface AssistantMessageBubbleProps {
  msg: ChatMessage;
  isLatestAssistant: boolean;
  orbSkin: OrbSkinId;
  showFace: boolean;
  happyActive: boolean;
  isListening: boolean;
  onPoke?: () => void;
  settings: CcaSettings;
  onOpenLinkInVm: (url: string) => void;
  onMarkActionExecuted: (messageId: string, actionKey: string) => void;
  executingKey: string | null;
  onAction: (msgId: string, idx: number, action: CcaAction, openUi?: boolean) => void;
}

const PHONE_ORDER_PLATFORM_STORAGE_KEY = 'cca_phone_order_platform_v1';
const RIDE_HAIL_PLATFORM_STORAGE_KEY = 'cca_ride_hail_platform_v1';

const RIDE_HAIL_PLATFORMS: Array<{ id: PhoneOrderPlatform; label: string }> = [
  { id: 'didi', label: '滴滴出行' },
  { id: 'amap_taxi', label: '高德打车' },
  { id: 'meituan_taxi', label: '美团打车' },
  { id: 't3', label: 'T3出行' },
  { id: 'caocao', label: '曹操出行' },
  { id: 'wechat_didi', label: '微信滴滴' },
];

const VALID_RIDE_PLATFORM_IDS = new Set<PhoneOrderPlatform>(RIDE_HAIL_PLATFORMS.map((p) => p.id));

const PHONE_TASK_PLATFORMS: Array<{ id: PhoneOrderPlatform; label: string }> = [
  { id: 'meituan', label: '美团' },
  { id: 'taobao', label: '淘宝' },
  { id: 'jd', label: '京东' },
  { id: 'ctrip', label: '携程' },
  { id: '12306', label: '12306' },
  { id: 'dianping', label: '大众点评' },
  { id: 'amap', label: '高德地图' },
  { id: 'wechat_miniprogram', label: '微信小程序' },
];

const VALID_TASK_PLATFORM_IDS = new Set<PhoneOrderPlatform>(PHONE_TASK_PLATFORMS.map((p) => p.id));

const RideHailActionCard: React.FC<{
  action: Extract<CcaAction, { type: 'ride_hail' }>;
  meta: { title: string; detail: string; buttonLabel: string };
  done: boolean;
  disabled: boolean;
  onLaunch: (chosen: PhoneOrderPlatform, mode: 'agent' | 'deeplink') => void;
}> = ({ action, meta, done, disabled, onLaunch }) => {
  const [chosen, setChosen] = useState<PhoneOrderPlatform>(() => {
    if (action.platform && VALID_RIDE_PLATFORM_IDS.has(action.platform)) {
      return action.platform;
    }
    if (action.provider === 'amap') return 'amap_taxi';
    try {
      const saved = window.localStorage.getItem(RIDE_HAIL_PLATFORM_STORAGE_KEY) as PhoneOrderPlatform | null;
      if (saved && VALID_RIDE_PLATFORM_IDS.has(saved)) return saved;
    } catch {
      // ignore storage failure
    }
    return 'didi';
  });

  const handleSelect = (id: PhoneOrderPlatform) => {
    setChosen(id);
    try {
      window.localStorage.setItem(RIDE_HAIL_PLATFORM_STORAGE_KEY, id);
    } catch {
      // ignore storage failure
    }
  };

  return (
    <div className="cca-card px-4 py-3 flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
            <Car size={15} className="text-[var(--accent)] shrink-0" />
            <span className="truncate">{meta.title}</span>
          </div>
          <div className="t-meta truncate mt-0.5">{meta.detail}</div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost text-[12px]"
            onClick={() => onLaunch(chosen, 'deeplink')}
          >
            直接打开
          </button>
          <button
            type="button"
            disabled={disabled}
            className={done ? 'cca-btn-ghost text-[var(--ok)]' : 'cca-btn-primary'}
            onClick={() => onLaunch(chosen, 'agent')}
          >
            {done ? <Check size={14} /> : null}
            {done ? '再次叫车' : 'AI 代叫车'}
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {RIDE_HAIL_PLATFORMS.map((p) => {
          const active = chosen === p.id;
          return (
            <button
              key={p.id}
              type="button"
              className="px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-colors"
              style={{
                background: active ? 'var(--ink-primary)' : 'var(--surface-elevated)',
                color: active ? '#fff' : 'var(--text-muted)',
                borderColor: active ? 'var(--ink-primary)' : 'var(--border)',
              }}
              onClick={() => handleSelect(p.id)}
            >
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const PhoneTaskActionCard: React.FC<{
  action: Extract<CcaAction, { type: 'phone_task' }>;
  meta: { title: string; detail: string; buttonLabel: string };
  done: boolean;
  disabled: boolean;
  onStart: (chosen: PhoneOrderPlatform) => void;
}> = ({ action, meta, done, disabled, onStart }) => {
  const [chosen, setChosen] = useState<PhoneOrderPlatform>(() => {
    if (action.platform && VALID_TASK_PLATFORM_IDS.has(action.platform)) {
      return action.platform;
    }
    return 'meituan';
  });

  return (
    <div className="cca-card px-4 py-3 flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
            <Zap size={15} className="text-[var(--accent)] shrink-0" />
            <span className="truncate">{meta.title}</span>
          </div>
          <div className="t-meta truncate mt-0.5">{meta.detail}</div>
        </div>
        <button
          type="button"
          disabled={disabled}
          className={done ? 'cca-btn-ghost text-[var(--ok)] shrink-0' : 'cca-btn-primary shrink-0'}
          onClick={() => onStart(chosen)}
        >
          {done ? <Check size={14} /> : null}
          {done ? '再次执行' : meta.buttonLabel}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {PHONE_TASK_PLATFORMS.map((p) => {
          const active = chosen === p.id;
          return (
            <button
              key={p.id}
              type="button"
              className="px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-colors"
              style={{
                background: active ? 'var(--ink-primary)' : 'var(--surface-elevated)',
                color: active ? '#fff' : 'var(--text-muted)',
                borderColor: active ? 'var(--ink-primary)' : 'var(--border)',
              }}
              onClick={() => setChosen(p.id)}
            >
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const PHONE_ORDER_PLATFORMS: Array<{ id: PhoneOrderPlatform; label: string }> = [
  { id: 'taobao_flash', label: '淘宝闪购' },
  { id: 'meituan', label: '美团' },
  { id: 'meituan_waimai', label: '美团外卖' },
  { id: 'eleme', label: '饿了么' },
  { id: 'brand_app', label: '品牌App' },
  { id: 'wechat_miniprogram', label: '微信小程序' },
];

const VALID_PLATFORM_IDS = new Set<PhoneOrderPlatform>(PHONE_ORDER_PLATFORMS.map((p) => p.id));

const PhoneOrderActionCard: React.FC<{
  action: Extract<CcaAction, { type: 'phone_order' }>;
  meta: { title: string; detail: string; buttonLabel: string };
  done: boolean;
  disabled: boolean;
  onStart: (chosen: PhoneOrderPlatform) => void;
}> = ({ action, meta, done, disabled, onStart }) => {
  const [chosen, setChosen] = useState<PhoneOrderPlatform>(() => {
    if (action.platform && VALID_PLATFORM_IDS.has(action.platform)) {
      return action.platform;
    }
    if (action.channel === 'wechat_miniprogram') return 'wechat_miniprogram';
    if (action.channel === 'taobao_flash') return 'taobao_flash';
    try {
      const saved = window.localStorage.getItem(PHONE_ORDER_PLATFORM_STORAGE_KEY) as PhoneOrderPlatform | null;
      if (saved && VALID_PLATFORM_IDS.has(saved)) return saved;
    } catch {
      // ignore storage failure
    }
    return 'meituan';
  });

  const handleSelect = (id: PhoneOrderPlatform) => {
    setChosen(id);
    try {
      window.localStorage.setItem(PHONE_ORDER_PLATFORM_STORAGE_KEY, id);
    } catch {
      // ignore storage failure
    }
  };

  return (
    <div className="cca-card px-4 py-3 flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
            <ShoppingBag size={15} className="text-[var(--accent)] shrink-0" />
            <span className="truncate">{meta.title}</span>
          </div>
          <div className="t-meta truncate mt-0.5">{meta.detail}</div>
        </div>
        <button
          type="button"
          disabled={disabled}
          className={done ? 'cca-btn-ghost text-[var(--ok)] shrink-0' : 'cca-btn-primary shrink-0'}
          onClick={() => onStart(chosen)}
        >
          {done ? <Check size={14} /> : null}
          {done ? '再次代点' : meta.buttonLabel}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {PHONE_ORDER_PLATFORMS.map((p) => {
          const active = chosen === p.id;
          return (
            <button
              key={p.id}
              type="button"
              className="px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-colors"
              style={{
                background: active ? 'var(--ink-primary)' : 'var(--surface-elevated)',
                color: active ? '#fff' : 'var(--text-muted)',
                borderColor: active ? 'var(--ink-primary)' : 'var(--border)',
              }}
              onClick={() => handleSelect(p.id)}
            >
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const AssistantMessageBubble: React.FC<AssistantMessageBubbleProps> = ({
  msg,
  isLatestAssistant,
  orbSkin,
  showFace,
  happyActive,
  isListening,
  onPoke,
  onOpenLinkInVm,
  onMarkActionExecuted,
  executingKey,
  onAction,
}) => {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const rawDisplayContent = msg.streaming
    ? stripIncompleteActionFence(msg.content)
    : msg.content;

  const { text: displayedContent, isRevealing } = useSmoothStream(
    rawDisplayContent,
    Boolean(msg.streaming && !msg.error),
    {
      minCharsPerSec: 46,
      catchUpRate: 5.5,
      immediateSnap: Boolean(msg.interrupted || msg.error),
    }
  );

  const orbMood: CompanionMood = msg.error
    ? 'error'
    : (msg.streaming || isRevealing) && !displayedContent
      ? 'thinking'
      : msg.streaming || isRevealing
        ? 'speaking'
        : isLatestAssistant && happyActive
          ? 'happy'
          : isLatestAssistant && isListening
            ? 'listening'
            : 'idle';

  const handleCopyReply = async () => {
    const text = displayedContent.trim();
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="w-full min-w-0 flex items-start gap-2.5">
      <div className="pt-0.5 shrink-0">
        <CompanionOrb
          size="sm"
          mood={orbMood}
          skin={orbSkin}
          showFace={showFace}
          calm={!isLatestAssistant && !msg.streaming && !isRevealing}
          interactive={Boolean(isLatestAssistant && onPoke)}
          onPoke={isLatestAssistant ? onPoke : undefined}
        />
      </div>
      <div className="min-w-0 flex-1">
        {msg.proactive && (() => {
          const catMeta: Record<string, { label: string; Icon: React.ComponentType<{ size?: number }> }> = {
            weather: { label: '天气关怀', Icon: CloudSun },
            sleep: { label: '早睡提醒', Icon: Moon },
            parcel: { label: '取件提醒', Icon: Package },
            health: { label: '健康关怀', Icon: Droplets },
            bill: { label: '账单提醒', Icon: Wallet },
            travel: { label: '行程提醒', Icon: Plane },
            food: { label: '取餐提醒', Icon: Utensils },
            schedule: { label: '日程提醒', Icon: Calendar },
            briefing: { label: '每日简报', Icon: Bell },
          };
          const m = (msg.proactiveCategory && catMeta[msg.proactiveCategory]) || {
            label: '主动提醒',
            Icon: Bell,
          };
          const IconComp = m.Icon;
          return (
            <div className="inline-flex items-center gap-1 px-2 py-0.5 mb-1.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium">
              <IconComp size={11} />
              <span>{m.label}</span>
            </div>
          );
        })()}
        <ThinkingBlock
          thinking={msg.thinking}
          steps={msg.thinkingSteps}
          startedAt={msg.thinkingStartedAt}
          durationMs={msg.thinkingDurationMs}
          streaming={msg.streaming}
          thinkingDone={msg.thinkingDone}
          interrupted={msg.interrupted}
          statusHint={msg.statusHint}
        />
        {msg.error ? (
          <div className="whitespace-pre-wrap break-words leading-relaxed text-[var(--danger)]">
            {displayedContent}
          </div>
        ) : displayedContent ? (
          <MarkdownContent
            content={displayedContent}
            streaming={Boolean(msg.streaming || isRevealing)}
          />
        ) : msg.interrupted && !msg.streaming && !msg.thinking && !(msg.thinkingSteps?.length) ? (
          <div className="text-[13px] text-[var(--text-faint)]">已停止生成</div>
        ) : null}
        {msg.interrupted && !msg.streaming && displayedContent ? (
          <div className="text-[11.5px] text-[var(--text-faint)] mt-1">已打断</div>
        ) : null}

        {msg.actions && msg.actions.length > 0 && (
          <div className="flex flex-col gap-2 mt-3">
            {msg.actions.map((action, idx) => {
              const meta = describeCcaAction(action);
              const execKey = `${msg.id}-${idx}`;
              const done = msg.executedActionKeys?.includes(String(idx));
              if (action.type === 'remind_track') {
                return (
                  <div
                    key={execKey}
                    className="px-3.5 py-2.5 rounded-2xl bg-[var(--accent-soft)] flex items-center gap-2.5 text-[var(--text-meta)]"
                  >
                    <Check size={14} className="text-[var(--accent)] shrink-0" />
                    <span className="text-[var(--text)] truncate">
                      已记下，临近前提醒你 · <strong>{meta.title}</strong>
                      {meta.detail ? ` · ${meta.detail}` : ''}
                    </span>
                  </div>
                );
              }
              if (action.type === 'plan_add') {
                return (
                  <div
                    key={execKey}
                    className="px-3.5 py-2.5 rounded-2xl bg-[var(--accent-soft)] flex items-center gap-2.5 text-[var(--text-meta)]"
                  >
                    <Check size={14} className="text-[var(--accent)] shrink-0" />
                    <span className="text-[var(--text)] truncate">
                      已加入近期计划 · <strong>{meta.title}</strong>
                      {meta.detail ? ` · ${meta.detail}` : ''}
                    </span>
                  </div>
                );
              }
              if (action.type === 'plan_complete') {
                return (
                  <div
                    key={execKey}
                    className="px-3.5 py-2.5 rounded-2xl bg-[var(--accent-soft)] flex items-center gap-2.5 text-[var(--text-meta)]"
                  >
                    <Check size={14} className="text-[var(--accent)] shrink-0" />
                    <span className="text-[var(--text)] truncate">
                      已完成近期计划 · <strong>{meta.title}</strong>
                    </span>
                  </div>
                );
              }
              if (action.type === 'pickup_add') {
                return (
                  <div
                    key={execKey}
                    className="px-3.5 py-2.5 rounded-2xl bg-[var(--accent-soft)] flex items-center gap-2.5 text-[var(--text-meta)]"
                  >
                    <Check size={14} className="text-[var(--accent)] shrink-0" />
                    <span className="text-[var(--text)] truncate">
                      已加入取件 / 快递 · <strong>{meta.title}</strong>
                      {meta.detail ? ` · ${meta.detail}` : ''}
                    </span>
                  </div>
                );
              }
              if (action.type === 'phone_order') {
                return (
                  <PhoneOrderActionCard
                    key={execKey}
                    action={action}
                    meta={meta}
                    done={Boolean(done)}
                    disabled={executingKey === execKey}
                    onStart={(chosenPlatform) => {
                      onAction(msg.id, idx, { ...action, platform: chosenPlatform }, false);
                    }}
                  />
                );
              }
              if (action.type === 'ride_hail') {
                return (
                  <RideHailActionCard
                    key={execKey}
                    action={action}
                    meta={meta}
                    done={Boolean(done)}
                    disabled={executingKey === execKey}
                    onLaunch={(chosenPlatform, mode) => {
                      onAction(msg.id, idx, { ...action, platform: chosenPlatform, mode }, false);
                    }}
                  />
                );
              }
              if (action.type === 'phone_task') {
                return (
                  <PhoneTaskActionCard
                    key={execKey}
                    action={action}
                    meta={meta}
                    done={Boolean(done)}
                    disabled={executingKey === execKey}
                    onStart={(chosenPlatform) => {
                      onAction(msg.id, idx, { ...action, platform: chosenPlatform }, false);
                    }}
                  />
                );
              }
              return (
                <div key={execKey} className="cca-card px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
                      {action.type === 'alarm' || action.type === 'timer' ? (
                        <Clock size={15} className="text-[var(--accent)] shrink-0" />
                      ) : action.type === 'calendar_create' ? (
                        <Calendar size={15} className="text-[var(--accent)] shrink-0" />
                      ) : action.type === 'notify' ? (
                        <Bell size={15} className="text-[var(--accent)] shrink-0" />
                      ) : action.type === 'open_vm' ? (
                        <Monitor size={15} className="text-[var(--accent)] shrink-0" />
                      ) : action.type === 'amap_route' ? (
                        <Navigation size={15} className="text-[var(--accent)] shrink-0" />
                      ) : action.type === 'media_control' ? (
                        <Music size={15} className="text-[var(--accent)] shrink-0" />
                      ) : (
                        <Zap size={15} className="text-[var(--accent)] shrink-0" />
                      )}
                      <span className="truncate">{meta.title}</span>
                    </div>
                    <div className="t-meta truncate mt-0.5">{meta.detail}</div>
                  </div>
                  <button
                    type="button"
                    disabled={executingKey === execKey}
                    className={done ? 'cca-btn-ghost text-[var(--ok)] shrink-0' : 'cca-btn-primary shrink-0'}
                    onClick={() => {
                      if (action.type === 'open_vm') {
                        onMarkActionExecuted(msg.id, String(idx));
                        onOpenLinkInVm(action.url || '');
                        return;
                      }
                      onAction(msg.id, idx, action, done && action.type === 'alarm');
                    }}
                  >
                    {done ? <Check size={14} /> : null}
                    {done
                      ? action.type === 'alarm'
                        ? '已创建 · 调整'
                        : action.type === 'open_vm'
                          ? '再次前往'
                          : action.type === 'amap_route' || action.type === 'deeplink'
                            ? '再次打开'
                            : action.type === 'media_control'
                              ? '再次执行'
                              : '已执行'
                      : meta.buttonLabel}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {!msg.streaming && !isRevealing && !msg.error && displayedContent.trim() && (
          <div className="cca-msg-actions">
            <button
              type="button"
              className="cca-msg-action-btn"
              onClick={handleCopyReply}
              aria-label={copied ? '已复制回复' : '复制回复'}
            >
              {copied ? <Check size={12.5} /> : <Copy size={12.5} />}
              <span>{copied ? '已复制' : '复制'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export const ChatMessageStream: React.FC<ChatMessageStreamProps> = ({
  messages,
  animateMsgIds,
  lastAssistantIdx,
  orbSkin,
  showFace,
  happyActive,
  isListening,
  onPoke,
  settings,
  onPreviewImage,
  onOpenLinkInVm,
  onMarkActionExecuted,
  onToast,
}) => {
  const [executingKey, setExecutingKey] = useState<string | null>(null);

  const handleAction = async (msgId: string, idx: number, action: CcaAction, openUi = false) => {
    const key = `${msgId}-${idx}`;
    setExecutingKey(key);
    try {
      const feedback = await executeCcaAction(action, settings, { openUi });
      onMarkActionExecuted(msgId, String(idx));
      onToast(feedback);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '执行失败');
    } finally {
      setExecutingKey(null);
    }
  };

  return (
    <div className="flex flex-col gap-4 pt-2">
      {messages.map((msg, msgIdx) => {
        const isUser = msg.role === 'user';
        const displayContent = isUser
          ? (msg.streaming ? stripIncompleteActionFence(msg.content) : msg.content)
          : msg.content;
        const isLatestAssistant = !isUser && msgIdx === lastAssistantIdx;
        const shouldAnimate = animateMsgIds.has(msg.id);
        const enterClass = shouldAnimate
          ? isUser
            ? 'cca-msg-user-enter'
            : 'cca-msg-assistant-enter'
          : '';
        return (
          <div key={msg.id} className={`flex flex-col ${enterClass} ${isUser ? 'items-end' : 'items-start'}`}>
            {isUser ? (
              <>
                {msg.interjected && (
                  <div className="text-[11px] text-[var(--accent)] font-medium mb-1 flex items-center gap-1 pr-1">
                    <CornerDownRight size={11} />
                    <span>插话</span>
                  </div>
                )}
                {msg.attachments && msg.attachments.length > 0 && (() => {
                  const imgAtts = msg.attachments.filter((a) => a.kind === 'image' && (a.previewUrl || a.dataUrl));
                  const fileAtts = msg.attachments.filter((a) => a.kind === 'file');
                  return (
                    <div className="max-w-[82%] flex flex-col items-end gap-1.5 mb-1.5">
                      {imgAtts.length > 0 && (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {imgAtts.map((img) => {
                            const src = img.previewUrl || img.dataUrl || '';
                            return (
                              <button
                                key={img.id}
                                type="button"
                                onClick={() => onPreviewImage(src, img.name)}
                                className="p-0 border border-[var(--border-strong)] rounded-2xl overflow-hidden bg-[var(--surface)] shadow-sm cca-card-press"
                                aria-label={`预览图片 ${img.name}`}
                              >
                                <img
                                  src={src}
                                  alt={img.name}
                                  className="w-28 h-28 object-cover block"
                                  loading="lazy"
                                />
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {fileAtts.map((f) => (
                        <div
                          key={f.id}
                          className="cca-card px-3 py-2 flex items-center gap-2 max-w-full text-left"
                        >
                          <div className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                            <FileText size={14} />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium text-[var(--text)] truncate max-w-[180px]">{f.name}</div>
                            <div className="text-[11px] text-[var(--text-faint)] tabular">{formatFileSize(f.size)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}
                {displayContent ? (
                  <div className="max-w-[82%] rounded-[20px] rounded-br-[6px] px-4 py-2.5 bg-[var(--accent)] text-[var(--accent-ink)] whitespace-pre-wrap break-words shadow-sm">
                    {displayContent}
                  </div>
                ) : null}
                {msg.links && msg.links.length > 0 && (
                  <div className="w-full max-w-[88%] flex flex-col gap-2 mt-2">
                    {msg.links.map((lk) => {
                      const kindLabel =
                        lk.kind === 'video'
                          ? '视频'
                          : lk.kind === 'repo'
                            ? '仓库'
                            : lk.kind === 'article'
                              ? '文章'
                              : lk.kind === 'social'
                                ? '动态'
                                : '网页';
                      const openHref = lk.finalUrl || lk.url;
                      return (
                        <div
                          key={lk.url}
                          className="cca-card p-3 flex flex-col gap-2 text-left"
                        >
                          <div className="flex items-start gap-2.5">
                            {lk.image && (
                              <div className="relative w-16 h-12 rounded-xl overflow-hidden bg-[var(--surface-elevated)] shrink-0">
                                <img
                                  src={lk.image}
                                  alt=""
                                  className="w-full h-full object-cover"
                                  loading="lazy"
                                />
                                {lk.kind === 'video' && (
                                  <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                                    <Play size={14} className="text-white fill-white" />
                                  </span>
                                )}
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                                <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium shrink-0">
                                  {lk.siteName || '网页'}
                                </span>
                                <span className="text-[11px] text-[var(--text-faint)] shrink-0">
                                  {lk.duration || kindLabel}
                                </span>
                              </div>
                              <div className="font-semibold text-[13.5px] leading-snug text-[var(--text)] line-clamp-2">
                                {lk.ok ? lk.title || lk.url : '暂无法直接读取'}
                              </div>
                              {lk.ok ? (
                                <div className="t-meta text-[12px] truncate mt-0.5">
                                  {[lk.author, lk.stats].filter(Boolean).join(' · ') || lk.description || openHref}
                                </div>
                              ) : (
                                <div className="t-meta text-[12px] truncate mt-0.5">
                                  {lk.error || '点击云端观看试试'}
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 pt-0.5">
                            <a
                              href={openHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="cca-btn-ghost py-1 px-2.5 text-[12px] no-underline"
                            >
                              <ExternalLink size={12} />
                              打开原链接
                            </a>
                            <button
                              type="button"
                              className="cca-btn-ghost py-1 px-2.5 text-[12px]"
                              onClick={() => onOpenLinkInVm(openHref)}
                            >
                              <Monitor size={12} />
                              {lk.ok ? '云端观看' : '云端打开 / 登录'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <AssistantMessageBubble
                msg={msg}
                isLatestAssistant={isLatestAssistant}
                orbSkin={orbSkin}
                showFace={showFace}
                happyActive={happyActive}
                isListening={isListening}
                onPoke={onPoke}
                settings={settings}
                onOpenLinkInVm={onOpenLinkInVm}
                onMarkActionExecuted={onMarkActionExecuted}
                executingKey={executingKey}
                onAction={handleAction}
              />
            )}
          </div>
        );
      })}
    </div>
  );
};

interface ChatComposerFormProps {
  input: string;
  onInputChange: (value: string) => void;
  pendingAttachments: ChatAttachment[];
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveAttachment: (id: string) => void;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  isStreaming: boolean;
  placeholder: string;
  showTaskMode?: boolean;
  taskMode?: boolean;
  onTaskModeChange?: (v: boolean) => void;
  onSubmit: () => void;
  onAbortStream: () => void;
  onInsertContext: (kind: 'calendar' | 'inbox') => void;
  activeModelLabel: string;
  onOpenModelPicker: () => void;
  canClear: boolean;
  clearLabel?: string;
  onClearMessages: () => void;
  theme: ThemeMode;
}

export const ChatComposerForm: React.FC<ChatComposerFormProps> = ({
  input,
  onInputChange,
  pendingAttachments,
  onAddFiles,
  onRemoveAttachment,
  menuOpen,
  onMenuOpenChange,
  isStreaming,
  placeholder,
  showTaskMode = false,
  taskMode = false,
  onTaskModeChange,
  onSubmit,
  onAbortStream,
  onInsertContext,
  activeModelLabel,
  onOpenModelPicker,
  canClear,
  clearLabel = '清空当前对话',
  onClearMessages,
  theme,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { mounted: menuMounted, active: menuActive } = useAnimatedPresence(menuOpen, 170);

  const MAX_COMPOSER_HEIGHT = 180;
  const resizeTextarea = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(MAX_COMPOSER_HEIGHT, el.scrollHeight);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > MAX_COMPOSER_HEIGHT ? 'auto' : 'hidden';
  };

  useLayoutEffect(() => {
    resizeTextarea();
  }, [input]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => resizeTextarea());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onMenuOpenChange(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen, onMenuOpenChange]);

  const hasPayload = Boolean(input.trim() || pendingAttachments.length > 0);
  const effectiveTaskMode = showTaskMode && taskMode;

  return (
    <>
      {menuOpen && (
        <div
          className="fixed inset-0 z-20 bg-transparent"
          aria-hidden="true"
          onClick={() => onMenuOpenChange(false)}
        />
      )}

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <div className="w-full max-w-[536px] pointer-events-auto flex flex-col gap-2 relative z-30">
        {menuMounted && (
          <div
            className="cca-card cca-popover p-1.5 flex flex-col self-start min-w-[184px]"
            data-origin="bottom-left"
            data-state={menuActive ? 'open' : 'closed'}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
              onClick={() => {
                onMenuOpenChange(false);
                imageInputRef.current?.click();
              }}
            >
              <ImageIcon size={15} className="text-[var(--accent)]" />
              发送图片
            </button>
            <button
              type="button"
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
              onClick={() => {
                onMenuOpenChange(false);
                fileInputRef.current?.click();
              }}
            >
              <Paperclip size={15} className="text-[var(--accent)]" />
              发送文件
            </button>
            {showTaskMode && onTaskModeChange && (
              <button
                type="button"
                className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] border-t border-[var(--border)] mt-1 pt-2.5 cca-card-press"
                onClick={() => {
                  onTaskModeChange(true);
                  onMenuOpenChange(false);
                }}
              >
                <Target size={15} className="text-[var(--text-muted)]" />
                后台任务
              </button>
            )}
            <button
              type="button"
              className={`flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press ${
                !showTaskMode ? 'border-t border-[var(--border)] mt-1 pt-2.5' : ''
              }`}
              onClick={() => onInsertContext('calendar')}
            >
              <Calendar size={15} className="text-[var(--text-muted)]" />
              插入日程
            </button>
            <button
              type="button"
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
              onClick={() => onInsertContext('inbox')}
            >
              <MessageSquareText size={15} className="text-[var(--text-muted)]" />
              插入短信
            </button>
            <button
              type="button"
              className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] border-t border-[var(--border)] mt-1 pt-2.5 cca-card-press"
              onClick={() => {
                onMenuOpenChange(false);
                onOpenModelPicker();
              }}
            >
              <span className="flex items-center gap-2.5">
                <Cpu size={15} className="text-[var(--accent)]" />
                切换模型
              </span>
              <span className="t-meta truncate max-w-[92px]">{activeModelLabel}</span>
            </button>
            {canClear && (
              <button
                type="button"
                className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
                onClick={() => {
                  onMenuOpenChange(false);
                  onClearMessages();
                }}
              >
                <SquarePen size={15} className="text-[var(--text-muted)]" />
                {clearLabel}
              </button>
            )}
          </div>
        )}

        {pendingAttachments.length > 0 && (
          <div className="cca-attach-strip no-scrollbar">
            {pendingAttachments.map((att) =>
              att.kind === 'image' && (att.previewUrl || att.dataUrl) ? (
                <div key={att.id} className="cca-attach-thumb cca-pop-in">
                  <img src={att.previewUrl || att.dataUrl} alt={att.name} />
                  <button
                    type="button"
                    aria-label={`移除 ${att.name}`}
                    className="cca-attach-remove"
                    onClick={() => onRemoveAttachment(att.id)}
                  >
                    <X size={11} />
                  </button>
                </div>
              ) : (
                <div key={att.id} className="cca-attach-chip cca-pop-in">
                  <FileText size={15} className="text-[var(--accent)] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium truncate max-w-[140px]">{att.name}</div>
                    <div className="text-[10.5px] text-[var(--text-faint)] tabular">{formatFileSize(att.size)}</div>
                  </div>
                  <button
                    type="button"
                    aria-label={`移除 ${att.name}`}
                    className="cca-attach-remove"
                    onClick={() => onRemoveAttachment(att.id)}
                  >
                    <X size={11} />
                  </button>
                </div>
              )
            )}
          </div>
        )}

        <form
          className="cca-composer"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <button
            type="button"
            aria-label="更多"
            className="w-8 h-8 mb-0.5 rounded-full bg-transparent hover:bg-[var(--surface-elevated)] border-0 flex items-center justify-center shrink-0 text-[var(--text-muted)]"
            onClick={() => onMenuOpenChange(!menuOpen)}
          >
            <Plus
              size={19}
              strokeWidth={2}
              className="transition-transform duration-200"
              style={{ transform: menuOpen ? 'rotate(45deg)' : 'rotate(0deg)' }}
            />
          </button>
          {effectiveTaskMode && onTaskModeChange && (
            <button
              type="button"
              className="px-2 py-0.5 mb-1.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] border-0 text-[var(--text-meta)] font-medium flex items-center gap-1 shrink-0 cca-pop-in cca-card-press"
              onClick={() => onTaskModeChange(false)}
            >
              后台 <X size={12} />
            </button>
          )}
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => onInputChange(e.target.value)}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData?.items ?? []);
              const imageFiles = items
                .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
                .map((it) => it.getAsFile())
                .filter((f): f is File => Boolean(f));
              if (imageFiles.length > 0) {
                onAddFiles(imageFiles);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                onSubmit();
              }
            }}
            placeholder={placeholder}
            className="cca-composer-input no-scrollbar my-0.5"
          />
          {isStreaming && !effectiveTaskMode ? (
            hasPayload ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  aria-label="停止"
                  onClick={onAbortStream}
                  className="w-8 h-8 rounded-full bg-[var(--surface-elevated)] border-0 flex items-center justify-center shrink-0 text-[var(--text)] cca-card-press"
                >
                  <Square size={12} fill="currentColor" />
                </button>
                <button
                  type="submit"
                  aria-label="插话"
                  className="cca-interject-btn cca-pop-in"
                >
                  <CornerDownRight size={14} strokeWidth={2.3} />
                  <span>插话</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label="停止"
                onClick={onAbortStream}
                className="w-9 h-9 rounded-full bg-[var(--surface-elevated)] border-0 flex items-center justify-center shrink-0 text-[var(--text)] cca-card-press cca-pop-in"
              >
                <Square size={14} fill="currentColor" />
              </button>
            )
          ) : (
            <button
              type="submit"
              aria-label="发送"
              disabled={!hasPayload}
              className="w-9 h-9 rounded-full bg-[var(--ink-primary)] border-0 flex items-center justify-center shrink-0 disabled:opacity-25 transition-opacity cca-card-press"
              style={{ color: theme === 'dark' ? '#0b0d12' : '#ffffff' }}
            >
              <ArrowUp size={18} strokeWidth={2.4} />
            </button>
          )}
        </form>
      </div>
    </>
  );
};
