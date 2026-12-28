import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUp,
  Bell,
  Calendar,
  CalendarClock,
  Camera,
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
  Moon,
  MoreHorizontal,
  Music,
  Navigation,
  Package,
  Paperclip,
  Pencil,
  Plane,
  Play,
  Plus,
  Puzzle,
  RotateCcw,
  ShoppingBag,
  SlidersHorizontal,
  Square,
  SquarePen,
  Target,
  Timer,
  Undo2,
  Utensils,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import type {
  ChatAttachment,
  ChatMessage,
  ChatReplyQuote,
  CompanionMood,
  CcaAction,
  CcaSettings,
  InstalledPlugin,
  OrbSkinId,
  PhoneOrderPlatform,
  ThemeMode,
} from '../types/cca';
import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import { describeCcaAction, executeCcaAction } from '../services/actions';
import {
  buildApprovalCardFromAction,
  isCreationApprovalAction,
  type ApprovalCardKind,
} from '../services/approvalCards';
import { buildFollowUpExcerpt, hasPrecedingUserMessage } from '../services/messageActions';
import { stripIncompleteActionFence } from '../services/openclaw';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { useSmoothStream } from '../hooks/useSmoothStream';
import { CompanionOrb } from './CompanionOrb';
import { MarkdownContent, copyToClipboard } from './MarkdownContent';
import {
  MessageActionMenu,
  MessageSelectTextSheet,
  triggerHaptic,
  type MessageMenuTarget,
} from './MessageActionMenu';
import { ThinkingBlock } from './ThinkingBlock';

export interface SendMessageOptions {
  attachments?: ChatAttachment[];
  interject?: boolean;
  confirmedInterject?: boolean;
  sideChatId?: string | null;
  onConfirmInterject?: () => void;
  replyTo?: ChatReplyQuote;
  baseMessagesOverride?: ChatMessage[];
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
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  let extractedText: string | undefined;
  let pageCount: number | undefined;
  let ocrUsed: boolean | undefined;
  if (isPdf && isNativeAndroid && ccaBridge.extractPdfText) {
    try {
      const pdfRes = await ccaBridge.extractPdfText({ dataUrl, maxPages: 25 });
      if (pdfRes?.ok && pdfRes.text) {
        extractedText = pdfRes.text;
        pageCount = pdfRes.pageCount;
        ocrUsed = Boolean(pdfRes.ocrPages && pdfRes.ocrPages > 0);
      }
    } catch {}
  }
  return {
    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: file.name || '未命名文件',
    mimeType: file.type || (isPdf ? 'application/pdf' : 'application/octet-stream'),
    size: file.size,
    kind: 'file',
    dataUrl,
    ...(extractedText ? { extractedText } : {}),
    ...(pageCount ? { pageCount } : {}),
    ...(ocrUsed ? { ocrUsed } : {}),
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
  onMarkActionExecuted: (messageId: string, actionKey: string) => void;
  onRejectAction?: (messageId: string, actionKey: string) => void;
  onActionExecutedSuccess?: (action: CcaAction) => void;
  onFollowUp?: (quote: ChatReplyQuote) => void;
  onRecallMessage?: (messageId: string) => void;
  onRegenerateMessage?: (assistantMessageId: string) => void;
  onEditMessage?: (message: ChatMessage) => void;
  onMenuOpenChange?: (open: boolean) => void;
  closeMenuSignal?: number;
  installedPlugins?: InstalledPlugin[];
  onOpenPlugin?: (plugin: InstalledPlugin) => void;
  onApproveAndOpenPlugin?: (pluginId: string) => void;
  onContinueTruncated?: (assistantMessageId: string) => void;
  onToast: (msg: string) => void;
}

interface MessageTouchHandlers {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onContextMenu: (e: React.MouseEvent<HTMLElement>) => void;
  onClickCapture: (e: React.MouseEvent<HTMLElement>) => void;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('button, a, input, textarea, [data-no-longpress]'))
  );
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
  onMarkActionExecuted: (messageId: string, actionKey: string) => void;
  onRejectAction?: (messageId: string, actionKey: string) => void;
  executingKey: string | null;
  onAction: (msgId: string, idx: number, action: CcaAction, openUi?: boolean) => void;
  canRegenerate: boolean;
  isPressing: boolean;
  isMenuOpen: boolean;
  touchHandlers: MessageTouchHandlers;
  onOpenMenu: (rect: DOMRect, displayText: string) => void;
  onFollowUp?: (quote: ChatReplyQuote) => void;
  onRecallMessage?: (messageId: string) => void;
  onRegenerateMessage?: (assistantMessageId: string) => void;
  installedPlugins?: InstalledPlugin[];
  onOpenPlugin?: (plugin: InstalledPlugin) => void;
  onApproveAndOpenPlugin?: (pluginId: string) => void;
  onContinueTruncated?: (assistantMessageId: string) => void;
  onToast: (msg: string) => void;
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
  rejected: boolean;
  disabled: boolean;
  onLaunch: (chosen: PhoneOrderPlatform, mode: 'agent' | 'deeplink') => void;
  onReject?: () => void;
}> = ({ action, meta, done, rejected, disabled, onLaunch, onReject }) => {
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

  const isPending = !done && !rejected;
  const statusBadge = done
    ? { label: '已同意执行', bg: 'var(--ok-soft)', color: 'var(--ok)' }
    : rejected
      ? { label: '已拒绝', bg: 'var(--surface-elevated)', color: 'var(--text-muted)' }
      : { label: '待确认', bg: 'var(--amber-soft)', color: 'var(--amber)' };

  return (
    <div
      className="cca-card px-4 py-3.5 flex flex-col gap-2.5"
      style={{ borderColor: isPending ? 'rgba(217, 119, 6, 0.28)' : 'var(--border)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
            style={{
              background: rejected && !done ? 'var(--surface-elevated)' : 'var(--accent-soft)',
              color: rejected && !done ? 'var(--text-muted)' : 'var(--accent)',
            }}
          >
            <Car size={15} />
          </span>
          <span className="text-[13px] font-semibold text-[var(--text)] truncate">打车出行</span>
        </div>
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
          style={{ background: statusBadge.bg, color: statusBadge.color }}
        >
          {done ? <Check size={11} /> : null}
          <span>{statusBadge.label}</span>
        </span>
      </div>

      <div className="rounded-xl bg-[var(--surface-elevated)] px-3 py-2.5 flex flex-col gap-2">
        <div className="min-w-0">
          <div
            className="text-[14px] font-semibold truncate"
            style={{ color: rejected && !done ? 'var(--text-muted)' : 'var(--text)' }}
          >
            {action.destination || meta.title}
          </div>
          <div className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">
            {meta.detail}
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
                  background: active ? 'var(--ink-primary)' : 'var(--surface)',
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

      {isPending ? (
        <div className="flex items-center gap-2 pt-0.5">
          {onReject && (
            <button
              type="button"
              disabled={disabled}
              className="cca-btn-ghost py-1.5 px-3 text-[12.5px] text-[var(--danger)]"
              onClick={onReject}
            >
              拒绝
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost py-1.5 px-3 text-[12px]"
            onClick={() => onLaunch(chosen, 'deeplink')}
          >
            直接打开
          </button>
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-primary flex-1 py-1.5 text-[12.5px]"
            onClick={() => onLaunch(chosen, 'agent')}
          >
            <Check size={13.5} />
            <span>同意叫车</span>
          </button>
        </div>
      ) : done ? (
        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost py-1 px-3 text-[12px]"
            onClick={() => onLaunch(chosen, 'deeplink')}
          >
            直接打开
          </button>
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost py-1 px-3 text-[12px] text-[var(--ok)]"
            onClick={() => onLaunch(chosen, 'agent')}
          >
            再次叫车
          </button>
        </div>
      ) : (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost py-1 px-3 text-[12px]"
            onClick={() => onLaunch(chosen, 'agent')}
          >
            改为执行
          </button>
        </div>
      )}
    </div>
  );
};

const PhoneTaskActionCard: React.FC<{
  action: Extract<CcaAction, { type: 'phone_task' }>;
  meta: { title: string; detail: string; buttonLabel: string };
  done: boolean;
  rejected: boolean;
  disabled: boolean;
  onStart: (chosen: PhoneOrderPlatform) => void;
  onReject?: () => void;
}> = ({ action, meta, done, rejected, disabled, onStart, onReject }) => {
  const [chosen, setChosen] = useState<PhoneOrderPlatform>(() => {
    if (action.platform && VALID_TASK_PLATFORM_IDS.has(action.platform)) {
      return action.platform;
    }
    return 'meituan';
  });

  const isPending = !done && !rejected;
  const statusBadge = done
    ? { label: '已同意执行', bg: 'var(--ok-soft)', color: 'var(--ok)' }
    : rejected
      ? { label: '已拒绝', bg: 'var(--surface-elevated)', color: 'var(--text-muted)' }
      : { label: '待确认', bg: 'var(--amber-soft)', color: 'var(--amber)' };

  return (
    <div
      className="cca-card px-4 py-3.5 flex flex-col gap-2.5"
      style={{ borderColor: isPending ? 'rgba(217, 119, 6, 0.28)' : 'var(--border)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
            style={{
              background: rejected && !done ? 'var(--surface-elevated)' : 'var(--accent-soft)',
              color: rejected && !done ? 'var(--text-muted)' : 'var(--accent)',
            }}
          >
            <Zap size={15} />
          </span>
          <span className="text-[13px] font-semibold text-[var(--text)] truncate">AI 代操作</span>
        </div>
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
          style={{ background: statusBadge.bg, color: statusBadge.color }}
        >
          {done ? <Check size={11} /> : null}
          <span>{statusBadge.label}</span>
        </span>
      </div>

      <div className="rounded-xl bg-[var(--surface-elevated)] px-3 py-2.5 flex flex-col gap-2">
        <div className="min-w-0">
          <div
            className="text-[13.5px] font-semibold leading-snug break-words"
            style={{ color: rejected && !done ? 'var(--text-muted)' : 'var(--text)' }}
          >
            {action.goal || meta.title}
          </div>
          <div className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">
            {meta.detail}
          </div>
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
                  background: active ? 'var(--ink-primary)' : 'var(--surface)',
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

      {isPending ? (
        <div className="flex gap-2 pt-0.5">
          {onReject && (
            <button
              type="button"
              disabled={disabled}
              className="cca-btn-ghost flex-1 py-1.5 text-[12.5px] text-[var(--danger)]"
              onClick={onReject}
            >
              拒绝
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-primary flex-[1.4] py-1.5 text-[12.5px]"
            onClick={() => onStart(chosen)}
          >
            <Check size={13.5} />
            <span>同意开始</span>
          </button>
        </div>
      ) : done ? (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost py-1 px-3 text-[12px] text-[var(--ok)]"
            onClick={() => onStart(chosen)}
          >
            再次执行
          </button>
        </div>
      ) : (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost py-1 px-3 text-[12px]"
            onClick={() => onStart(chosen)}
          >
            改为执行
          </button>
        </div>
      )}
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
  rejected: boolean;
  disabled: boolean;
  onStart: (chosen: PhoneOrderPlatform) => void;
  onReject?: () => void;
}> = ({ action, meta, done, rejected, disabled, onStart, onReject }) => {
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

  const isPending = !done && !rejected;
  const statusBadge = done
    ? { label: '已同意执行', bg: 'var(--ok-soft)', color: 'var(--ok)' }
    : rejected
      ? { label: '已拒绝', bg: 'var(--surface-elevated)', color: 'var(--text-muted)' }
      : { label: '待确认', bg: 'var(--amber-soft)', color: 'var(--amber)' };

  return (
    <div
      className="cca-card px-4 py-3.5 flex flex-col gap-2.5"
      style={{ borderColor: isPending ? 'rgba(217, 119, 6, 0.28)' : 'var(--border)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
            style={{
              background: rejected && !done ? 'var(--surface-elevated)' : 'var(--accent-soft)',
              color: rejected && !done ? 'var(--text-muted)' : 'var(--accent)',
            }}
          >
            <ShoppingBag size={15} />
          </span>
          <span className="text-[13px] font-semibold text-[var(--text)] truncate">AI 代点单</span>
        </div>
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
          style={{ background: statusBadge.bg, color: statusBadge.color }}
        >
          {done ? <Check size={11} /> : null}
          <span>{statusBadge.label}</span>
        </span>
      </div>

      <div className="rounded-xl bg-[var(--surface-elevated)] px-3 py-2.5 flex flex-col gap-2">
        <div className="min-w-0">
          <div
            className="text-[13.5px] font-semibold truncate"
            style={{ color: rejected && !done ? 'var(--text-muted)' : 'var(--text)' }}
          >
            {[action.brand, action.item].filter(Boolean).join(' · ') || meta.title}
          </div>
          <div className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">
            {meta.detail}
          </div>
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
                  background: active ? 'var(--ink-primary)' : 'var(--surface)',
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

      {isPending ? (
        <div className="flex gap-2 pt-0.5">
          {onReject && (
            <button
              type="button"
              disabled={disabled}
              className="cca-btn-ghost flex-1 py-1.5 text-[12.5px] text-[var(--danger)]"
              onClick={onReject}
            >
              拒绝
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-primary flex-[1.4] py-1.5 text-[12.5px]"
            onClick={() => onStart(chosen)}
          >
            <Check size={13.5} />
            <span>同意代点单</span>
          </button>
        </div>
      ) : done ? (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost py-1 px-3 text-[12px] text-[var(--ok)]"
            onClick={() => onStart(chosen)}
          >
            再次代点
          </button>
        </div>
      ) : (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost py-1 px-3 text-[12px]"
            onClick={() => onStart(chosen)}
          >
            改为执行
          </button>
        </div>
      )}
    </div>
  );
};

const CreationActionIcon: React.FC<{ kind: ApprovalCardKind }> = ({ kind }) => {
  switch (kind) {
    case 'alarm':
      return <Clock size={15} />;
    case 'timer':
      return <Timer size={15} />;
    case 'agenda':
      return <CalendarClock size={15} />;
    case 'calendar':
      return <Calendar size={15} />;
    case 'plan':
      return <Target size={15} />;
    case 'route':
      return <Navigation size={15} />;
    case 'deeplink':
      return <ExternalLink size={15} />;
    case 'media':
      return <Music size={15} />;
    case 'pickup':
      return <Package size={15} />;
    case 'ledger':
      return <Wallet size={15} />;
    case 'proactive':
      return <SlidersHorizontal size={15} />;
    case 'ride':
      return <Car size={15} />;
    case 'order':
      return <ShoppingBag size={15} />;
    case 'phone_task':
      return <Zap size={15} />;
    case 'notify':
    case 'reminder':
    default:
      return <Bell size={15} />;
  }
};

const CreationActionCard: React.FC<{
  action: CcaAction;
  done: boolean;
  rejected: boolean;
  disabled: boolean;
  onApprove: () => void;
  onOpenAlarmUi?: () => void;
  onReject?: () => void;
}> = ({ action, done, rejected, disabled, onApprove, onOpenAlarmUi, onReject }) => {
  const card = buildApprovalCardFromAction(action);
  const isPending = !done && !rejected;
  const isAlarm = action.type === 'alarm';
  const isRepeatLaunch =
    action.type === 'amap_route' || action.type === 'deeplink' || action.type === 'media_control';
  const isExecKind =
    card.kind === 'ride' ||
    card.kind === 'order' ||
    card.kind === 'phone_task' ||
    card.kind === 'route' ||
    card.kind === 'deeplink' ||
    card.kind === 'media';
  const showHeroClock =
    card.kind === 'alarm' ||
    card.kind === 'timer' ||
    card.kind === 'pickup' ||
    card.kind === 'ledger';
  const isLedgerIncome =
    card.kind === 'ledger' && action.type === 'ledger_add' && action.direction === 'income';

  const doneLabel = isExecKind
    ? '已同意执行'
    : card.kind === 'proactive'
      ? '已同意应用'
      : '已同意创建';
  const statusBadge = done
    ? { label: doneLabel, bg: 'var(--ok-soft)', color: 'var(--ok)' }
    : rejected
      ? { label: '已拒绝', bg: 'var(--surface-elevated)', color: 'var(--text-muted)' }
      : { label: '待确认', bg: 'var(--amber-soft)', color: 'var(--amber)' };

  return (
    <div
      className="cca-card px-4 py-3.5 flex flex-col gap-2.5"
      style={{
        borderColor: isPending ? 'rgba(217, 119, 6, 0.28)' : 'var(--border)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
            style={{
              background: rejected && !done ? 'var(--surface-elevated)' : 'var(--accent-soft)',
              color: rejected && !done ? 'var(--text-muted)' : 'var(--accent)',
            }}
          >
            <CreationActionIcon kind={card.kind} />
          </span>
          <span className="text-[13px] font-semibold text-[var(--text)] truncate">
            {card.categoryLabel}
          </span>
        </div>
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
          style={{ background: statusBadge.bg, color: statusBadge.color }}
        >
          {done ? <Check size={11} /> : null}
          <span>{statusBadge.label}</span>
        </span>
      </div>

      {showHeroClock ? (
        <div className="rounded-xl bg-[var(--surface-elevated)] px-3 py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2 flex-wrap">
              <span
                className="text-[22px] font-bold tracking-[-0.03em] tabular leading-none"
                style={{
                  color:
                    rejected && !done
                      ? 'var(--text-muted)'
                      : isLedgerIncome
                        ? 'var(--ok)'
                        : 'var(--text)',
                }}
              >
                {card.heroTime}
              </span>
              {card.repeatLabel && (
                <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                  {card.repeatLabel}
                </span>
              )}
            </div>
            <div className="text-[12.5px] text-[var(--text-muted)] truncate mt-1">
              {card.headline}
            </div>
          </div>
        </div>
      ) : card.kind === 'agenda' && card.agendaItems ? (
        <div className="rounded-xl bg-[var(--surface-elevated)] p-2.5 flex flex-col gap-1.5">
          <div className="text-[12px] font-medium text-[var(--text-muted)] px-1">
            {card.headline}
          </div>
          {card.agendaItems.slice(0, 4).map((it, idx) => (
            <div
              key={`${it.time}-${it.title}-${idx}`}
              className="flex items-start gap-2 pl-2 border-l-2 border-[var(--accent)] text-[12.5px]"
            >
              <span className="font-semibold text-[var(--accent)] tabular shrink-0">
                {it.time}
              </span>
              <span className="text-[var(--text)] truncate min-w-0 flex-1">{it.title}</span>
            </div>
          ))}
          {card.agendaItems.length > 4 && (
            <div className="text-[11px] text-[var(--text-faint)] pl-2">
              还有 {card.agendaItems.length - 4} 项安排…
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl bg-[var(--surface-elevated)] px-3 py-2.5 flex flex-col gap-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className="text-[13.5px] font-semibold leading-snug break-words"
              style={{ color: rejected && !done ? 'var(--text-muted)' : 'var(--text)' }}
            >
              {card.headline}
            </span>
            {card.urgent && (
              <span className="px-1.5 py-0.5 rounded-full bg-[var(--danger-soft)] text-[var(--danger)] text-[10.5px] font-semibold shrink-0">
                {card.kind === 'plan' ? '高优' : '紧急'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap text-[12px] text-[var(--text-muted)]">
            {card.heroTime && <span className="tabular font-medium text-[var(--accent)]">{card.heroTime}</span>}
            {card.heroTime && card.repeatLabel && <span>·</span>}
            {card.repeatLabel && <span>{card.repeatLabel}</span>}
            {card.fields
              .filter((f) => f.label !== '重复' && f.label !== '优先级')
              .slice(0, 1)
              .map((f) => (
                <React.Fragment key={f.label}>
                  {(card.heroTime || card.repeatLabel) && <span>·</span>}
                  <span className="truncate">{f.value}</span>
                </React.Fragment>
              ))}
          </div>
        </div>
      )}

      {isPending && (
        <div className="flex gap-2 pt-0.5">
          {onReject && (
            <button
              type="button"
              disabled={disabled}
              className="cca-btn-ghost flex-1 py-1.5 text-[12.5px] text-[var(--danger)]"
              onClick={onReject}
            >
              拒绝
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-primary flex-[1.4] py-1.5 text-[12.5px]"
            onClick={onApprove}
          >
            <Check size={13.5} />
            <span>{card.confirmLabel}</span>
          </button>
        </div>
      )}

      {done && isAlarm && onOpenAlarmUi && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost py-1 px-3 text-[12px]"
            onClick={onOpenAlarmUi}
          >
            打开时钟调整
          </button>
        </div>
      )}

      {done && isRepeatLaunch && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost py-1 px-3 text-[12px] text-[var(--ok)]"
            onClick={onApprove}
          >
            {action.type === 'media_control' ? '再次执行' : '再次打开'}
          </button>
        </div>
      )}

      {rejected && !done && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={disabled}
            className="cca-btn-ghost py-1 px-3 text-[12px]"
            onClick={onApprove}
          >
            {isExecKind ? '改为执行' : '改为创建'}
          </button>
        </div>
      )}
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
  executingKey,
  onAction,
  onRejectAction,
  canRegenerate,
  isPressing,
  isMenuOpen,
  touchHandlers,
  onOpenMenu,
  onFollowUp,
  onRecallMessage,
  onRegenerateMessage,
  installedPlugins,
  onOpenPlugin,
  onApproveAndOpenPlugin,
  onContinueTruncated,
  onToast,
}) => {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);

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
    triggerHaptic('light');
    const ok = await copyToClipboard(text);
    if (!ok) {
      onToast('复制失败');
      return;
    }
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
  };

  const handleFollowUpClick = () => {
    const excerpt = buildFollowUpExcerpt(displayedContent);
    if (!excerpt || !onFollowUp) return;
    triggerHaptic('light');
    onFollowUp({
      messageId: msg.id,
      role: 'assistant',
      excerpt,
    });
  };

  const handleRegenerateClick = () => {
    if (!onRegenerateMessage) return;
    triggerHaptic('light');
    onRegenerateMessage(msg.id);
  };

  const handleRecallClick = () => {
    if (!onRecallMessage) return;
    triggerHaptic('light');
    onRecallMessage(msg.id);
  };

  const trimmedContent = displayedContent.trim();
  const showInlineActions = !msg.streaming && !isRevealing;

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
        <div
          ref={bubbleRef}
          className="cca-msg-touch-surface is-assistant"
          data-pressing={isPressing ? 'true' : undefined}
          data-menu-open={isMenuOpen ? 'true' : undefined}
          onPointerDown={touchHandlers.onPointerDown}
          onPointerMove={touchHandlers.onPointerMove}
          onPointerUp={touchHandlers.onPointerUp}
          onPointerCancel={touchHandlers.onPointerCancel}
          onContextMenu={touchHandlers.onContextMenu}
          onClickCapture={touchHandlers.onClickCapture}
        >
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
          {msg.truncated && !msg.streaming && !isRevealing && onContinueTruncated ? (
            <div className="mt-2" data-no-longpress="true">
              <button
                type="button"
                className="cca-btn-ghost py-1 px-2.5 text-[12px] inline-flex items-center gap-1.5 text-[var(--accent)]"
                onClick={() => onContinueTruncated(msg.id)}
              >
                <RotateCcw size={12} />
                <span>继续说完</span>
              </button>
            </div>
          ) : null}
        </div>

        {msg.actions && msg.actions.length > 0 && (
          <div className="flex flex-col gap-2 mt-3">
            {msg.actions.map((action, idx) => {
              const meta = describeCcaAction(action);
              const execKey = `${msg.id}-${idx}`;
              const done = msg.executedActionKeys?.includes(String(idx));
              const rejected = msg.rejectedActionKeys?.includes(String(idx));
              if (action.type === 'phone_order') {
                return (
                  <PhoneOrderActionCard
                    key={execKey}
                    action={action}
                    meta={meta}
                    done={Boolean(done)}
                    rejected={Boolean(rejected)}
                    disabled={executingKey === execKey}
                    onStart={(chosenPlatform) => {
                      onAction(msg.id, idx, { ...action, platform: chosenPlatform }, false);
                    }}
                    onReject={
                      onRejectAction ? () => onRejectAction(msg.id, String(idx)) : undefined
                    }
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
                    rejected={Boolean(rejected)}
                    disabled={executingKey === execKey}
                    onLaunch={(chosenPlatform, mode) => {
                      onAction(msg.id, idx, { ...action, platform: chosenPlatform, mode }, false);
                    }}
                    onReject={
                      onRejectAction ? () => onRejectAction(msg.id, String(idx)) : undefined
                    }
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
                    rejected={Boolean(rejected)}
                    disabled={executingKey === execKey}
                    onStart={(chosenPlatform) => {
                      onAction(msg.id, idx, { ...action, platform: chosenPlatform }, false);
                    }}
                    onReject={
                      onRejectAction ? () => onRejectAction(msg.id, String(idx)) : undefined
                    }
                  />
                );
              }
              if (isCreationApprovalAction(action)) {
                return (
                  <CreationActionCard
                    key={execKey}
                    action={action}
                    done={Boolean(done)}
                    rejected={Boolean(rejected)}
                    disabled={executingKey === execKey}
                    onApprove={() => onAction(msg.id, idx, action, false)}
                    onOpenAlarmUi={
                      action.type === 'alarm'
                        ? () => onAction(msg.id, idx, action, true)
                        : undefined
                    }
                    onReject={
                      onRejectAction ? () => onRejectAction(msg.id, String(idx)) : undefined
                    }
                  />
                );
              }
              if (action.type === 'plugin_save') {
                const matched = installedPlugins?.find((p) => p.id === action.id);
                const isPending = matched?.status === 'pending';
                const reqPerms = matched?.permissions || action.permissions || [];
                return (
                  <div key={execKey} className="cca-card px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
                        <Puzzle size={15} className="text-[var(--accent)] shrink-0" />
                        <span className="truncate">{matched?.name || action.name || meta.title}</span>
                        {isPending && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[var(--amber-soft)] text-[var(--amber)] text-[10.5px] font-medium shrink-0">
                            待批准
                          </span>
                        )}
                      </div>
                      <div className="t-meta truncate mt-0.5">
                        {isPending
                          ? `申请权限：${reqPerms.join('、')}`
                          : matched?.description || action.description || '已保存到本地微插件'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="cca-btn-primary shrink-0"
                      onClick={() => {
                        if (isPending && onApproveAndOpenPlugin) {
                          onApproveAndOpenPlugin(action.id);
                        } else if (matched && onOpenPlugin) {
                          onOpenPlugin(matched);
                        } else {
                          onAction(msg.id, idx, action, false);
                        }
                      }}
                    >
                      {isPending ? '批准并打开' : matched ? '立即打开' : meta.buttonLabel}
                    </button>
                  </div>
                );
              }
              if (
                action.type === 'remind_update' ||
                action.type === 'remind_complete' ||
                action.type === 'remind_delete' ||
                action.type === 'plan_update' ||
                action.type === 'plan_complete' ||
                action.type === 'plan_delete' ||
                action.type === 'pickup_collect'
              ) {
                const prefixMap: Record<string, string> = {
                  remind_update: '已更新近期惦记',
                  remind_complete: '已完成提醒',
                  remind_delete: '已删除提醒',
                  plan_update: '已更新近期计划',
                  plan_complete: '已完成近期计划',
                  plan_delete: '已删除近期计划',
                  pickup_collect: '已标记取件',
                };
                return (
                  <div
                    key={execKey}
                    className="px-3.5 py-2.5 rounded-2xl bg-[var(--accent-soft)] flex items-center gap-2.5 text-[var(--text-meta)]"
                  >
                    <Check size={14} className="text-[var(--accent)] shrink-0" />
                    <span className="text-[var(--text)] truncate">
                      {prefixMap[action.type]} · <strong>{meta.title}</strong>
                      {meta.detail ? ` · ${meta.detail}` : ''}
                    </span>
                  </div>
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
                      onAction(msg.id, idx, action, done && action.type === 'alarm');
                    }}
                  >
                    {done ? <Check size={14} /> : null}
                    {done
                      ? action.type === 'alarm'
                        ? '已创建 · 调整'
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

        {showInlineActions && (
          <div className="cca-msg-actions" data-no-longpress="true">
            {trimmedContent && (
              <button
                type="button"
                className="cca-msg-action-btn"
                onClick={handleCopyReply}
                aria-label={copied ? '已复制回复' : '复制回复'}
              >
                {copied ? <Check size={12.5} /> : <Copy size={12.5} />}
                <span>{copied ? '已复制' : '复制'}</span>
              </button>
            )}
            {trimmedContent && !msg.error && onFollowUp && (
              <button
                type="button"
                className="cca-msg-action-btn"
                onClick={handleFollowUpClick}
                aria-label="追问这条回复"
              >
                <CornerDownRight size={12.5} />
                <span>追问</span>
              </button>
            )}
            {canRegenerate && onRegenerateMessage && (
              <button
                type="button"
                className="cca-msg-action-btn"
                onClick={handleRegenerateClick}
                aria-label={msg.error || msg.interrupted ? '重试这条回复' : '重新回答'}
              >
                <RotateCcw size={12.5} />
                <span>{msg.error || msg.interrupted ? '重试' : '重答'}</span>
              </button>
            )}
            {onRecallMessage && (
              <button
                type="button"
                className="cca-msg-action-btn is-danger"
                onClick={handleRecallClick}
                aria-label="撤回这条回复"
              >
                <Undo2 size={12.5} />
                <span>撤回</span>
              </button>
            )}
            <button
              type="button"
              className="cca-msg-action-btn"
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              aria-label="更多消息操作"
              onClick={(e) => {
                triggerHaptic('light');
                const rect =
                  bubbleRef.current?.getBoundingClientRect() ??
                  e.currentTarget.getBoundingClientRect();
                onOpenMenu(rect, rawDisplayContent);
              }}
            >
              <MoreHorizontal size={13.5} />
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
  onMarkActionExecuted,
  onRejectAction,
  onActionExecutedSuccess,
  onFollowUp,
  onRecallMessage,
  onRegenerateMessage,
  onEditMessage,
  onMenuOpenChange,
  closeMenuSignal,
  installedPlugins,
  onOpenPlugin,
  onApproveAndOpenPlugin,
  onContinueTruncated,
  onToast,
}) => {
  const [executingKey, setExecutingKey] = useState<string | null>(null);
  const [menuTarget, setMenuTarget] = useState<MessageMenuTarget | null>(null);
  const [selectTextTarget, setSelectTextTarget] = useState<{
    text: string;
    role: 'user' | 'assistant';
  } | null>(null);
  const [pressingMsgId, setPressingMsgId] = useState<string | null>(null);

  const pressTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const flashTimerRef = useRef<number | null>(null);

  const clearLongPressTimers = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pointerStartRef.current = null;
    setPressingMsgId(null);
  };

  useEffect(() => {
    return () => {
      clearLongPressTimers();
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  useEffect(() => {
    onMenuOpenChange?.(Boolean(menuTarget || selectTextTarget));
  }, [menuTarget, selectTextTarget, onMenuOpenChange]);

  useEffect(() => {
    if (!closeMenuSignal) return;
    setMenuTarget(null);
    setSelectTextTarget(null);
  }, [closeMenuSignal]);

  useEffect(() => {
    if (!menuTarget) return;
    const closeOnScroll = () => setMenuTarget(null);
    window.addEventListener('scroll', closeOnScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener('scroll', closeOnScroll, { capture: true });
    };
  }, [menuTarget]);

  const openMenuForMessage = (
    msg: ChatMessage,
    displayText: string,
    rect: DOMRect,
    canRegenerate: boolean
  ) => {
    setMenuTarget({
      message: msg,
      displayText,
      rect,
      canRegenerate,
    });
  };

  const makeTouchHandlers = (
    msg: ChatMessage,
    displayText: string,
    canRegenerate: boolean
  ): MessageTouchHandlers => ({
    onPointerDown: (e) => {
      if (e.button === 2 || isInteractiveTarget(e.target)) return;
      if (msg.streaming) return;
      const el = e.currentTarget;
      pointerStartRef.current = { x: e.clientX, y: e.clientY };
      if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);

      pressTimerRef.current = window.setTimeout(() => {
        setPressingMsgId(msg.id);
      }, 90);

      longPressTimerRef.current = window.setTimeout(() => {
        triggerHaptic('medium');
        try {
          window.getSelection?.()?.removeAllRanges();
        } catch {}
        suppressClickUntilRef.current = Date.now() + 450;
        const rect = el.getBoundingClientRect();
        openMenuForMessage(msg, displayText, rect, canRegenerate);
        clearLongPressTimers();
      }, 360);
    },
    onPointerMove: (e) => {
      const start = pointerStartRef.current;
      if (!start) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
        clearLongPressTimers();
      }
    },
    onPointerUp: () => {
      clearLongPressTimers();
    },
    onPointerCancel: () => {
      clearLongPressTimers();
    },
    onContextMenu: (e) => {
      e.preventDefault();
      if (msg.streaming) return;
      if (Date.now() < suppressClickUntilRef.current) return;
      if (isInteractiveTarget(e.target)) return;
      clearLongPressTimers();
      triggerHaptic('medium');
      try {
        window.getSelection?.()?.removeAllRanges();
      } catch {}
      const rect = e.currentTarget.getBoundingClientRect();
      openMenuForMessage(msg, displayText, rect, canRegenerate);
    },
    onClickCapture: (e) => {
      if (Date.now() < suppressClickUntilRef.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
  });

  const handleAction = async (msgId: string, idx: number, action: CcaAction, openUi = false) => {
    const key = `${msgId}-${idx}`;
    setExecutingKey(key);
    try {
      const feedback = await executeCcaAction(action, settings, { openUi });
      onMarkActionExecuted(msgId, String(idx));
      onActionExecutedSuccess?.(action);
      onToast(feedback);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '执行失败');
    } finally {
      setExecutingKey(null);
    }
  };

  const handleJumpToMessage = (targetId: string) => {
    const node = document.querySelector<HTMLElement>(`[data-msg-id="${targetId}"]`);
    if (!node) {
      onToast('原消息已不在当前视图');
      return;
    }
    triggerHaptic('light');
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    node.classList.remove('cca-msg-flash-highlight');
    // Force reflow so rapid repeat clicks replay animation
    void node.offsetWidth;
    node.classList.add('cca-msg-flash-highlight');
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      node.classList.remove('cca-msg-flash-highlight');
    }, 1200);
  };

  const handleMenuCopy = async (text: string) => {
    const ok = await copyToClipboard(text);
    onToast(ok ? '已复制' : '复制失败');
  };

  const handleMenuFollowUp = (msg: ChatMessage, displayText: string) => {
    if (!onFollowUp) return;
    const excerpt = buildFollowUpExcerpt(displayText);
    if (!excerpt) return;
    onFollowUp({
      messageId: msg.id,
      role: msg.role === 'user' ? 'user' : 'assistant',
      excerpt,
    });
  };

  return (
    <div className="flex flex-col gap-4 pt-2">
      {messages.map((msg, msgIdx) => {
        const isUser = msg.role === 'user';
        const displayContent = isUser
          ? (msg.streaming ? stripIncompleteActionFence(msg.content) : msg.content)
          : (msg.streaming ? stripIncompleteActionFence(msg.content) : msg.content);
        const isLatestAssistant = !isUser && msgIdx === lastAssistantIdx;
        const canRegenerate = !isUser && !msg.streaming && hasPrecedingUserMessage(messages, msgIdx);
        const shouldAnimate = animateMsgIds.has(msg.id);
        const enterClass = shouldAnimate
          ? isUser
            ? 'cca-msg-user-enter'
            : 'cca-msg-assistant-enter'
          : '';
        const touchHandlers = makeTouchHandlers(msg, displayContent, canRegenerate);
        const isMenuOpen = menuTarget?.message.id === msg.id;
        return (
          <div
            key={msg.id}
            data-msg-id={msg.id}
            className={`flex flex-col ${enterClass} ${isUser ? 'items-end' : 'items-start'}`}
          >
            {isUser ? (
              <>
                {msg.interjected && (
                  <div className="text-[11px] text-[var(--accent)] font-medium mb-1 flex items-center gap-1 pr-1">
                    <CornerDownRight size={11} />
                    <span>插话</span>
                  </div>
                )}
                {msg.replyTo && (
                  <button
                    type="button"
                    className="cca-msg-quote-chip"
                    onClick={() => handleJumpToMessage(msg.replyTo!.messageId)}
                    aria-label={`查看引用的${msg.replyTo.role === 'assistant' ? '回复' : '消息'}`}
                  >
                    <CornerDownRight size={11} className="shrink-0" />
                    <span className="truncate">{msg.replyTo.excerpt}</span>
                  </button>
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
                  <div className="cca-user-msg-row">
                    <button
                      type="button"
                      className="cca-user-msg-more-btn"
                      aria-haspopup="menu"
                      aria-expanded={isMenuOpen}
                      aria-label="消息操作"
                      data-no-longpress="true"
                      onClick={(e) => {
                        triggerHaptic('light');
                        const row = e.currentTarget.parentElement;
                        const bubble = row?.querySelector('.cca-msg-touch-surface');
                        const rect =
                          bubble?.getBoundingClientRect() ??
                          e.currentTarget.getBoundingClientRect();
                        openMenuForMessage(msg, displayContent, rect, false);
                      }}
                    >
                      <MoreHorizontal size={15} />
                    </button>
                    <div
                      className="cca-msg-touch-surface is-user max-w-[82%] rounded-[20px] rounded-br-[6px] px-4 py-2.5 bg-[var(--accent)] text-[var(--accent-ink)] whitespace-pre-wrap break-words shadow-sm"
                      data-pressing={pressingMsgId === msg.id ? 'true' : undefined}
                      data-menu-open={isMenuOpen ? 'true' : undefined}
                      onPointerDown={touchHandlers.onPointerDown}
                      onPointerMove={touchHandlers.onPointerMove}
                      onPointerUp={touchHandlers.onPointerUp}
                      onPointerCancel={touchHandlers.onPointerCancel}
                      onContextMenu={touchHandlers.onContextMenu}
                      onClickCapture={touchHandlers.onClickCapture}
                    >
                      {displayContent}
                    </div>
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
                                  {lk.error || '点击打开原链接查看'}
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
                onMarkActionExecuted={onMarkActionExecuted}
                onRejectAction={onRejectAction}
                executingKey={executingKey}
                onAction={handleAction}
                canRegenerate={canRegenerate}
                isPressing={pressingMsgId === msg.id}
                isMenuOpen={isMenuOpen}
                touchHandlers={touchHandlers}
                onOpenMenu={(rect, text) => openMenuForMessage(msg, text, rect, canRegenerate)}
                onFollowUp={onFollowUp}
                onRecallMessage={onRecallMessage}
                onRegenerateMessage={onRegenerateMessage}
                installedPlugins={installedPlugins}
                onOpenPlugin={onOpenPlugin}
                onApproveAndOpenPlugin={onApproveAndOpenPlugin}
                onContinueTruncated={onContinueTruncated}
                onToast={onToast}
              />
            )}
          </div>
        );
      })}

      <MessageActionMenu
        target={menuTarget}
        onClose={() => setMenuTarget(null)}
        onCopy={(text) => {
          void handleMenuCopy(text);
        }}
        onFollowUp={handleMenuFollowUp}
        onEdit={(msg) => onEditMessage?.(msg)}
        onRegenerate={(msg) => onRegenerateMessage?.(msg.id)}
        onSelectText={(msg, text) =>
          setSelectTextTarget({
            text,
            role: msg.role === 'user' ? 'user' : 'assistant',
          })
        }
        onRecall={(msg) => onRecallMessage?.(msg.id)}
      />

      <MessageSelectTextSheet
        target={selectTextTarget}
        onClose={() => setSelectTextTarget(null)}
        onToast={onToast}
      />
    </div>
  );
};

interface ChatComposerFormProps {
  input: string;
  onInputChange: (value: string) => void;
  pendingAttachments: ChatAttachment[];
  onAddFiles: (files: FileList | File[]) => void;
  onNativePickMedia?: (source: 'camera' | 'gallery' | 'file') => void;
  quickChips?: string[];
  onQuickChipClick?: (chip: string) => void;
  onDismissQuickChips?: () => void;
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
  replyTo?: ChatReplyQuote | null;
  onClearReplyTo?: () => void;
  editingMessage?: { id: string; excerpt: string } | null;
  onCancelEdit?: () => void;
  focusSignal?: number;
  theme: ThemeMode;
}

export const ChatComposerForm: React.FC<ChatComposerFormProps> = ({
  input,
  onInputChange,
  pendingAttachments,
  onAddFiles,
  onNativePickMedia,
  quickChips,
  onQuickChipClick,
  onDismissQuickChips,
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
  replyTo,
  onClearReplyTo,
  editingMessage,
  onCancelEdit,
  focusSignal,
  theme,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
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

  useEffect(() => {
    if (!focusSignal) return;
    const el = textareaRef.current;
    if (!el) return;
    const id = window.requestAnimationFrame(() => {
      el.focus();
      const len = el.value.length;
      try {
        el.setSelectionRange(len, len);
      } catch {}
    });
    return () => window.cancelAnimationFrame(id);
  }, [focusSignal]);

  const hasPayload = Boolean(input.trim() || pendingAttachments.length > 0);
  const effectiveTaskMode = showTaskMode && taskMode;

  return (
    <>
      {menuOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[70] bg-transparent pointer-events-auto"
          aria-hidden="true"
          onPointerDown={(e) => {
            e.preventDefault();
            onMenuOpenChange(false);
          }}
          onClick={() => onMenuOpenChange(false)}
        />,
        document.body
      )}

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />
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
                if (isNativeAndroid && onNativePickMedia) {
                  onNativePickMedia('camera');
                } else {
                  cameraInputRef.current?.click();
                }
              }}
            >
              <Camera size={15} className="text-[var(--accent)]" />
              拍照识图
            </button>
            <button
              type="button"
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
              onClick={() => {
                onMenuOpenChange(false);
                if (isNativeAndroid && onNativePickMedia) {
                  onNativePickMedia('gallery');
                } else {
                  imageInputRef.current?.click();
                }
              }}
            >
              <ImageIcon size={15} className="text-[var(--accent)]" />
              相册选图
            </button>
            <button
              type="button"
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
              onClick={() => {
                onMenuOpenChange(false);
                if (isNativeAndroid && onNativePickMedia) {
                  onNativePickMedia('file');
                } else {
                  fileInputRef.current?.click();
                }
              }}
            >
              <Paperclip size={15} className="text-[var(--accent)]" />
              发 PDF / 文件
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

        {quickChips && quickChips.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {quickChips.map((chip) => (
              <button
                key={chip}
                type="button"
                className="px-3 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[12px] text-[var(--text)] shrink-0 cca-card-press hover:bg-[var(--surface-elevated)]"
                onClick={() => onQuickChipClick?.(chip)}
              >
                {chip}
              </button>
            ))}
            {onDismissQuickChips && (
              <button
                type="button"
                aria-label="收起快捷建议"
                className="w-6 h-6 rounded-full bg-[var(--surface-elevated)] border-0 flex items-center justify-center text-[var(--text-faint)] shrink-0"
                onClick={onDismissQuickChips}
              >
                <X size={12} />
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
                    <div className="text-[10.5px] text-[var(--text-faint)] tabular">
                      {att.pageCount ? `${att.pageCount} 页` : formatFileSize(att.size)}
                      {att.ocrUsed ? ' · OCR' : att.extractedText ? ' · 已解析' : ''}
                    </div>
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

        {(editingMessage || replyTo) && (
          <div className={`cca-composer-context-bar${editingMessage ? ' is-edit' : ''}`}>
            <div className="min-w-0 flex-1 flex items-center gap-2">
              {editingMessage ? (
                <Pencil size={13.5} className="text-[var(--accent)] shrink-0" />
              ) : (
                <CornerDownRight size={13.5} className="text-[var(--accent)] shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-[var(--accent)] leading-tight">
                  {editingMessage
                    ? '正在编辑消息'
                    : `追问 ${replyTo?.role === 'assistant' ? 'Zest' : '自己'}`}
                </div>
                <div className="text-[12px] text-[var(--text-muted)] truncate leading-snug">
                  {editingMessage ? editingMessage.excerpt : replyTo?.excerpt}
                </div>
              </div>
            </div>
            <button
              type="button"
              aria-label={editingMessage ? '取消编辑' : '取消追问'}
              className="w-6 h-6 rounded-full bg-transparent hover:bg-[var(--surface-hover)] border-0 flex items-center justify-center text-[var(--text-muted)] shrink-0"
              onClick={() => {
                triggerHaptic('light');
                if (editingMessage) onCancelEdit?.();
                else onClearReplyTo?.();
              }}
            >
              <X size={13.5} />
            </button>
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
