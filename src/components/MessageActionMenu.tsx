import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  CornerDownRight,
  Pencil,
  RotateCcw,
  TextSelect,
  Undo2,
  X,
} from 'lucide-react';
import { ccaBridge } from '../bridge/ccaBridge';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import type { ChatMessage } from '../types/cca';
import { copyToClipboard } from './MarkdownContent';

export function triggerHaptic(style: 'light' | 'medium' | 'heavy' = 'light'): void {
  try {
    void ccaBridge.hapticFeedback?.({ style }).catch(() => {});
  } catch {
    // Non-blocking best-effort haptic
  }
}

export interface MessageMenuTarget {
  message: ChatMessage;
  displayText: string;
  rect: DOMRect;
  canRegenerate: boolean;
}

interface MessageActionMenuProps {
  target: MessageMenuTarget | null;
  onClose: () => void;
  onCopy: (text: string) => void;
  onFollowUp: (msg: ChatMessage, displayText: string) => void;
  onEdit: (msg: ChatMessage) => void;
  onRegenerate: (msg: ChatMessage) => void;
  onSelectText: (msg: ChatMessage, displayText: string) => void;
  onRecall: (msg: ChatMessage) => void;
}

interface MenuItemSpec {
  id: string;
  label: string;
  Icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  danger?: boolean;
  onSelect: () => void;
}

const SUPPORTS_POPOVER =
  typeof HTMLElement !== 'undefined' &&
  Object.prototype.hasOwnProperty.call(HTMLElement.prototype, 'popover');

export const MessageActionMenu: React.FC<MessageActionMenuProps> = ({
  target,
  onClose,
  onCopy,
  onFollowUp,
  onEdit,
  onRegenerate,
  onSelectText,
  onRecall,
}) => {
  const { mounted, active } = useAnimatedPresence(Boolean(target), 170);
  const [renderedTarget, setRenderedTarget] = useState<MessageMenuTarget | null>(target);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<{
    left: number;
    top: number;
    placement: 'above' | 'below';
    originX: string;
  }>({ left: 16, top: 80, placement: 'above', originX: '50%' });

  useEffect(() => {
    if (target) setRenderedTarget(target);
  }, [target]);

  useEffect(() => {
    if (!mounted) return;
    const el = menuRef.current;
    if (!el || !SUPPORTS_POPOVER) return;
    const popEl = el as HTMLDivElement & {
      showPopover?: () => void;
      hidePopover?: () => void;
    };
    if (target) {
      try {
        if (!el.matches(':popover-open')) {
          popEl.showPopover?.();
        }
      } catch {
        // Fallback fixed z-index still displays menu cleanly
      }
    }
    return () => {
      try {
        if (el.matches(':popover-open')) {
          popEl.hidePopover?.();
        }
      } catch {
        // ignore
      }
    };
  }, [mounted, target]);

  useLayoutEffect(() => {
    if (!mounted || !renderedTarget) return;
    const el = menuRef.current;
    if (!el) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = renderedTarget.rect;
    const menuWidth = el.offsetWidth || 260;
    const menuHeight = el.offsetHeight || 58;
    const isUser = renderedTarget.message.role === 'user';

    let placement: 'above' | 'below' = 'above';
    let top = rect.top - menuHeight - 10;
    if (top < 64) {
      placement = 'below';
      top = rect.bottom + 10;
    }
    top = Math.max(60, Math.min(vh - menuHeight - 16, top));

    let left = isUser ? rect.right - menuWidth : rect.left;
    left = Math.max(12, Math.min(vw - menuWidth - 12, left));

    const anchorCenterX = rect.left + rect.width / 2;
    const originPx = Math.max(20, Math.min(menuWidth - 20, anchorCenterX - left));

    setLayout({
      left: Math.round(left),
      top: Math.round(top),
      placement,
      originX: `${Math.round(originPx)}px`,
    });
  }, [mounted, renderedTarget]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const buttons = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]') ?? []
        );
        if (buttons.length === 0) return;
        e.preventDefault();
        const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const nextIdx =
          e.key === 'ArrowRight'
            ? (idx + 1) % buttons.length
            : (idx - 1 + buttons.length) % buttons.length;
        buttons[nextIdx]?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  if (!mounted || !renderedTarget || typeof document === 'undefined') return null;

  const { message, displayText, canRegenerate } = renderedTarget;
  const trimmed = displayText.trim();
  const isUser = message.role === 'user';
  const hasAttachments = (message.attachments?.length ?? 0) > 0;

  const runAction = (fn: () => void) => {
    triggerHaptic('light');
    onClose();
    fn();
  };

  const items: MenuItemSpec[] = [];
  if (isUser) {
    if (trimmed) {
      items.push({
        id: 'copy',
        label: '复制',
        Icon: Copy,
        onSelect: () => onCopy(trimmed),
      });
      items.push({
        id: 'followup',
        label: '追问',
        Icon: CornerDownRight,
        onSelect: () => onFollowUp(message, trimmed),
      });
    }
    if (trimmed || hasAttachments) {
      items.push({
        id: 'edit',
        label: '编辑',
        Icon: Pencil,
        onSelect: () => onEdit(message),
      });
    }
    if (trimmed) {
      items.push({
        id: 'select',
        label: '选择',
        Icon: TextSelect,
        onSelect: () => onSelectText(message, trimmed),
      });
    }
    items.push({
      id: 'recall',
      label: '撤回',
      Icon: Undo2,
      danger: true,
      onSelect: () => onRecall(message),
    });
  } else {
    if (trimmed) {
      items.push({
        id: 'copy',
        label: '复制',
        Icon: Copy,
        onSelect: () => onCopy(trimmed),
      });
      if (!message.error) {
        items.push({
          id: 'followup',
          label: '追问',
          Icon: CornerDownRight,
          onSelect: () => onFollowUp(message, trimmed),
        });
      }
    }
    if (canRegenerate) {
      items.push({
        id: 'regenerate',
        label: message.error || message.interrupted ? '重试' : '重答',
        Icon: RotateCcw,
        onSelect: () => onRegenerate(message),
      });
    }
    if (trimmed) {
      items.push({
        id: 'select',
        label: '选择',
        Icon: TextSelect,
        onSelect: () => onSelectText(message, trimmed),
      });
    }
    items.push({
      id: 'recall',
      label: '撤回',
      Icon: Undo2,
      danger: true,
      onSelect: () => onRecall(message),
    });
  }

  return createPortal(
    <>
      <div
        className="cca-msg-context-backdrop"
        data-state={active ? 'open' : 'closed'}
        aria-hidden="true"
        onPointerDown={(e) => {
          e.preventDefault();
          onClose();
        }}
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={menuRef}
        role="menu"
        aria-label="消息操作"
        {...(SUPPORTS_POPOVER ? ({ popover: 'manual' } as Record<string, string>) : {})}
        className="cca-msg-context-menu"
        data-state={active ? 'open' : 'closed'}
        data-placement={layout.placement}
        data-side={isUser ? 'user' : 'assistant'}
        style={{
          left: `${layout.left}px`,
          top: `${layout.top}px`,
          transformOrigin: `${layout.originX} ${layout.placement === 'above' ? 'bottom' : 'top'}`,
        }}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        {items.map((item) => {
          const IconComp = item.Icon;
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={`cca-msg-context-item${item.danger ? ' is-danger' : ''}`}
              onClick={() => runAction(item.onSelect)}
            >
              <IconComp size={17} strokeWidth={1.9} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </>,
    document.body
  );
};

interface MessageSelectTextSheetProps {
  target: { text: string; role: 'user' | 'assistant' } | null;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const MessageSelectTextSheet: React.FC<MessageSelectTextSheetProps> = ({
  target,
  onClose,
  onToast,
}) => {
  const { mounted, active } = useAnimatedPresence(Boolean(target), 200);
  const [renderedTarget, setRenderedTarget] = useState(target);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (target) {
      setRenderedTarget(target);
      setCopied(false);
    }
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  if (!mounted || !renderedTarget || typeof document === 'undefined') return null;

  const handleCopyAll = async () => {
    triggerHaptic('light');
    const ok = await copyToClipboard(renderedTarget.text);
    if (ok) {
      setCopied(true);
      onToast('已复制全部文字');
      window.setTimeout(() => setCopied(false), 1600);
    } else {
      onToast('复制失败');
    }
  };

  return createPortal(
    <div
      className="cca-msg-select-backdrop"
      data-state={active ? 'open' : 'closed'}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="自由选择文字"
        className="cca-msg-select-sheet"
        data-state={active ? 'open' : 'closed'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cca-msg-select-header">
          <span className="font-semibold text-[15px] text-[var(--text)]">
            {renderedTarget.role === 'user' ? '选择我的消息文字' : '选择回复文字'}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="cca-btn-ghost py-1.5 px-2.5 text-[12.5px]"
              onClick={handleCopyAll}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? '已复制' : '复制全部'}</span>
            </button>
            <button
              type="button"
              aria-label="关闭"
              className="cca-icon-btn w-8 h-8"
              onClick={onClose}
            >
              <X size={17} />
            </button>
          </div>
        </div>
        <div className="cca-msg-select-hint">长按下方文字可自由拖选部分内容</div>
        <div className="cca-msg-select-body">{renderedTarget.text}</div>
      </div>
    </div>,
    document.body
  );
};
