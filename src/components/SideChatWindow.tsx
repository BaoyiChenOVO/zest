import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowLeft,
  Eraser,
  Menu,
  MoreHorizontal,
  SquarePen,
  Trash2,
} from 'lucide-react';
import type {
  CalendarEventItem,
  CapturedEvent,
  ChatAttachment,
  ChatMessage,
  ChatReplyQuote,
  CompanionMood,
  CcaAction,
  CcaSettings,
  InstalledPlugin,
  SideChatThread,
} from '../types/cca';
import { buildFollowUpExcerpt } from '../services/messageActions';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { useSmartAutoScroll } from '../hooks/useSmartAutoScroll';
import { CompanionOrb } from './CompanionOrb';
import {
  ChatComposerForm,
  ChatMessageStream,
  MAX_ATTACHMENTS,
  formatShortTime,
  prepareAttachmentFiles,
  type SendMessageOptions,
} from './ChatThreadParts';

interface SideChatWindowProps {
  sideChat: SideChatThread | null;
  isStreaming: boolean;
  canEscapeClose: boolean;
  events: CapturedEvent[];
  calendarEvents: CalendarEventItem[];
  settings: CcaSettings;
  activeModelLabel: string;
  onClose: () => void;
  onOpenDrawer: () => void;
  onNewSideChat: () => void;
  onDeleteSideChat: (id: string) => void;
  onClearMessages: (id: string) => void;
  onSendMessage: (
    sideId: string,
    text: string,
    opts?: Omit<SendMessageOptions, 'sideChatId'>
  ) => void;
  onAbortStream: (sideId: string) => void;
  onMarkActionExecuted: (sideId: string, msgId: string, actionKey: string) => void;
  onRejectAction?: (sideId: string, msgId: string, actionKey: string) => void;
  onActionExecutedSuccess?: (action: CcaAction) => void;
  onRecallMessage?: (sideId: string, messageId: string) => void;
  onRegenerateMessage?: (sideId: string, assistantMessageId: string) => void;
  onEditResendMessage?: (
    sideId: string,
    userMessageId: string,
    newText: string,
    attachments?: ChatAttachment[],
    replyTo?: ChatReplyQuote
  ) => void;
  onMessageMenuOpenChange?: (open: boolean) => void;
  closeMessageMenuSignal?: number;
  installedPlugins?: InstalledPlugin[];
  onOpenPlugin?: (plugin: InstalledPlugin) => void;
  onApproveAndOpenPlugin?: (pluginId: string) => void;
  onContinueTruncated?: (sideId: string, assistantMessageId: string) => void;
  onPreviewImage: (url: string, alt?: string) => void;
  onOpenModelPicker: () => void;
  onToast: (msg: string) => void;
}

interface SideChatBodyProps {
  sideChat: SideChatThread;
  draft: string;
  onDraftChange: (value: string) => void;
  isStreaming: boolean;
  composerMenuOpen: boolean;
  onComposerMenuOpenChange: (open: boolean) => void;
  events: CapturedEvent[];
  calendarEvents: CalendarEventItem[];
  settings: CcaSettings;
  activeModelLabel: string;
  onSendMessage: (
    sideId: string,
    text: string,
    opts?: Omit<SendMessageOptions, 'sideChatId'>
  ) => void;
  onAbortStream: (sideId: string) => void;
  onClearMessages: (sideId: string) => void;
  onMarkActionExecuted: (sideId: string, msgId: string, actionKey: string) => void;
  onRejectAction?: (sideId: string, msgId: string, actionKey: string) => void;
  onActionExecutedSuccess?: (action: CcaAction) => void;
  onRecallMessage?: (sideId: string, messageId: string) => void;
  onRegenerateMessage?: (sideId: string, assistantMessageId: string) => void;
  onEditResendMessage?: (
    sideId: string,
    userMessageId: string,
    newText: string,
    attachments?: ChatAttachment[],
    replyTo?: ChatReplyQuote
  ) => void;
  onMessageMenuOpenChange?: (open: boolean) => void;
  closeMessageMenuSignal?: number;
  installedPlugins?: InstalledPlugin[];
  onOpenPlugin?: (plugin: InstalledPlugin) => void;
  onApproveAndOpenPlugin?: (pluginId: string) => void;
  onContinueTruncated?: (sideId: string, assistantMessageId: string) => void;
  onPreviewImage: (url: string, alt?: string) => void;
  onOpenModelPicker: () => void;
  onToast: (msg: string) => void;
  onHappyChange: (happy: boolean) => void;
}

const SideChatBody: React.FC<SideChatBodyProps> = ({
  sideChat,
  draft,
  onDraftChange,
  isStreaming,
  composerMenuOpen,
  onComposerMenuOpenChange,
  events,
  calendarEvents,
  settings,
  activeModelLabel,
  onSendMessage,
  onAbortStream,
  onClearMessages,
  onMarkActionExecuted,
  onRejectAction,
  onActionExecutedSuccess,
  onRecallMessage,
  onRegenerateMessage,
  onEditResendMessage,
  onMessageMenuOpenChange,
  closeMessageMenuSignal,
  installedPlugins,
  onOpenPlugin,
  onApproveAndOpenPlugin,
  onContinueTruncated,
  onPreviewImage,
  onOpenModelPicker,
  onToast,
  onHappyChange,
}) => {
  const { messages } = sideChat;
  const input = draft;
  const setInput = onDraftChange;
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [replyToQuote, setReplyToQuote] = useState<ChatReplyQuote | null>(null);
  const [editingMessage, setEditingMessage] = useState<{
    id: string;
    excerpt: string;
    replyTo?: ChatReplyQuote;
  } | null>(null);
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);
  const [happyActive, setHappyActive] = useState(false);

  useEffect(() => {
    if (messages.length === 0) {
      setReplyToQuote(null);
      setEditingMessage(null);
      return;
    }
    if (editingMessage && !messages.some((m) => m.id === editingMessage.id)) {
      setEditingMessage(null);
    }
  }, [messages, editingMessage]);
  const happyTimerRef = useRef<number | null>(null);
  const prevStreamingRef = useRef(isStreaming);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const seenMsgIdsRef = useRef<Set<string>>(new Set(messages.map((m) => m.id)));
  const animateMsgIdsRef = useRef<Set<string>>(new Set());

  const orbSkin = settings.orbSkin || 'azure';
  const showFace = settings.companionFace ?? true;

  const triggerHappy = (durationMs = 1500) => {
    setHappyActive(true);
    onHappyChange(true);
    if (happyTimerRef.current !== null) window.clearTimeout(happyTimerRef.current);
    happyTimerRef.current = window.setTimeout(() => {
      setHappyActive(false);
      onHappyChange(false);
    }, durationMs);
  };

  useEffect(() => {
    return () => {
      if (happyTimerRef.current !== null) window.clearTimeout(happyTimerRef.current);
      onHappyChange(false);
    };
  }, [onHappyChange]);

  useEffect(() => {
    if (prevStreamingRef.current && !isStreaming) {
      const last = messages[messages.length - 1];
      if (last && last.role === 'assistant' && !last.error) {
        triggerHappy(1400);
      }
    }
    prevStreamingRef.current = isStreaming;
  }, [isStreaming, messages]);

  if (messages.length === 0 && seenMsgIdsRef.current.size > 0) {
    seenMsgIdsRef.current.clear();
    animateMsgIdsRef.current.clear();
  } else {
    for (const m of messages) {
      if (!seenMsgIdsRef.current.has(m.id)) {
        seenMsgIdsRef.current.add(m.id);
        animateMsgIdsRef.current.add(m.id);
      }
    }
  }

  const lastMessageRole = messages[messages.length - 1]?.role;
  const { showScrollToBottom, scrollToBottom } = useSmartAutoScroll({
    scrollRef,
    contentRef,
    messageCount: messages.length,
    lastMessageRole,
    isStreaming,
  });

  let lastAssistantIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'assistant') {
      lastAssistantIdx = i;
      break;
    }
  }

  const handleAddFiles = async (files: FileList | File[]) => {
    const prepared = await prepareAttachmentFiles(files, pendingAttachments.length, onToast);
    if (prepared.length > 0) {
      setPendingAttachments((prev) => [...prev, ...prepared].slice(0, MAX_ATTACHMENTS));
    }
  };

  const handleFollowUp = (quote: ChatReplyQuote) => {
    setEditingMessage(null);
    setReplyToQuote(quote);
    setComposerFocusSignal((n) => n + 1);
  };

  const handleStartEdit = (msg: ChatMessage) => {
    setReplyToQuote(null);
    setEditingMessage({
      id: msg.id,
      excerpt: buildFollowUpExcerpt(msg.content) || (msg.attachments?.length ? '含附件消息' : ''),
      replyTo: msg.replyTo,
    });
    setInput(msg.content);
    setPendingAttachments(msg.attachments ? [...msg.attachments] : []);
    setComposerFocusSignal((n) => n + 1);
  };

  const handleCancelEdit = () => {
    setEditingMessage(null);
    setInput('');
    setPendingAttachments([]);
  };

  const handleSubmit = () => {
    const trimmed = input.trim();
    const atts = pendingAttachments;
    if (!trimmed && atts.length === 0) return;
    onComposerMenuOpenChange(false);
    if (editingMessage) {
      const targetEdit = editingMessage;
      setEditingMessage(null);
      setInput('');
      setPendingAttachments([]);
      if (onEditResendMessage) {
        onEditResendMessage(
          sideChat.id,
          targetEdit.id,
          trimmed,
          atts.length > 0 ? atts : undefined,
          targetEdit.replyTo
        );
      } else {
        onSendMessage(sideChat.id, trimmed, {
          attachments: atts.length > 0 ? atts : undefined,
          replyTo: targetEdit.replyTo,
        });
      }
      return;
    }
    const currentQuote = replyToQuote ?? undefined;
    if (isStreaming) {
      onSendMessage(sideChat.id, trimmed, {
        attachments: atts.length > 0 ? atts : undefined,
        interject: true,
        replyTo: currentQuote,
        onConfirmInterject: () => {
          setInput('');
          setPendingAttachments([]);
          setReplyToQuote(null);
        },
      });
      return;
    }
    setInput('');
    setPendingAttachments([]);
    setReplyToQuote(null);
    onSendMessage(sideChat.id, trimmed, {
      attachments: atts.length > 0 ? atts : undefined,
      replyTo: currentQuote,
    });
  };

  const handleInsertContext = (kind: 'calendar' | 'inbox') => {
    onComposerMenuOpenChange(false);
    if (kind === 'calendar') {
      if (calendarEvents.length === 0) {
        onToast('暂无日程');
        return;
      }
      const lines = calendarEvents
        .slice(0, 5)
        .map((e) => `- ${formatShortTime(e.startMs)} ${e.title}${e.location ? `（${e.location}）` : ''}`)
        .join('\n');
      setInput([input.trim(), `我的日程：\n${lines}`].filter(Boolean).join('\n\n'));
    } else {
      if (events.length === 0) {
        onToast('暂无短信');
        return;
      }
      const lines = events
        .slice(0, 5)
        .map((e) => `- [短信] ${e.body}`)
        .join('\n');
      setInput([input.trim(), `最近短信：\n${lines}`].filter(Boolean).join('\n\n'));
    }
  };

  const heroMood: CompanionMood = happyActive
    ? 'happy'
    : input.trim().length > 0
      ? 'listening'
      : 'idle';

  return (
    <>
      <div
        ref={scrollRef}
        className="cca-scroll flex-1 min-h-0 px-4 pt-2 pb-4 flex flex-col"
        onClick={() => composerMenuOpen && onComposerMenuOpenChange(false)}
      >
        {messages.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center py-10 px-4 select-none gap-3 text-center">
            <CompanionOrb
              size="hero"
              mood={heroMood}
              skin={orbSkin}
              showFace={showFace}
              interactive
              onPoke={() => triggerHappy(1500)}
              ariaLabel="旁聊助手"
            />
            <div className="flex items-center justify-center gap-2 max-w-full">
              <span className="cca-sidechat-badge">旁聊</span>
              <span className="font-semibold text-[16px] text-[var(--text)] truncate max-w-[240px]">
                {sideChat.title || '新旁聊'}
              </span>
            </div>
            <p className="text-[13px] text-[var(--text-muted)] m-0">
              独立旁聊窗口 · 与主聊天互不干扰
            </p>
          </div>
        ) : (
          <div ref={contentRef}>
            <ChatMessageStream
              messages={messages}
              animateMsgIds={animateMsgIdsRef.current}
              lastAssistantIdx={lastAssistantIdx}
              orbSkin={orbSkin}
              showFace={showFace}
              happyActive={happyActive}
              isListening={input.trim().length > 0}
              onPoke={() => triggerHappy(1500)}
              settings={settings}
              onPreviewImage={onPreviewImage}
              onMarkActionExecuted={(msgId, actionKey) =>
                onMarkActionExecuted(sideChat.id, msgId, actionKey)
              }
              onRejectAction={
                onRejectAction
                  ? (msgId, actionKey) => onRejectAction(sideChat.id, msgId, actionKey)
                  : undefined
              }
              onActionExecutedSuccess={onActionExecutedSuccess}
              onFollowUp={handleFollowUp}
              onRecallMessage={
                onRecallMessage ? (msgId) => onRecallMessage(sideChat.id, msgId) : undefined
              }
              onRegenerateMessage={
                onRegenerateMessage
                  ? (msgId) => onRegenerateMessage(sideChat.id, msgId)
                  : undefined
              }
              onEditMessage={handleStartEdit}
              onMenuOpenChange={onMessageMenuOpenChange}
              closeMenuSignal={closeMessageMenuSignal}
              installedPlugins={installedPlugins}
              onOpenPlugin={onOpenPlugin}
              onApproveAndOpenPlugin={onApproveAndOpenPlugin}
              onContinueTruncated={
                onContinueTruncated ? (msgId) => onContinueTruncated(sideChat.id, msgId) : undefined
              }
              onToast={onToast}
            />
          </div>
        )}
      </div>

      {showScrollToBottom && messages.length > 0 && (
        <div className="cca-scroll-bottom-anchor is-sidechat">
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label={isStreaming ? '回到最新回复' : '回到底部'}
            className={`cca-scroll-bottom-btn ${isStreaming ? 'is-with-label' : ''}`}
          >
            <ArrowDown size={15} strokeWidth={2.2} />
            {isStreaming && <span>回到最新</span>}
          </button>
        </div>
      )}

      <div className="cca-sidechat-composer flex justify-center" data-menu-open={composerMenuOpen ? 'true' : undefined}>
        <ChatComposerForm
          input={input}
          onInputChange={setInput}
          pendingAttachments={pendingAttachments}
          onAddFiles={(files) => {
            void handleAddFiles(files);
          }}
          onRemoveAttachment={(id) =>
            setPendingAttachments((prev) => prev.filter((item) => item.id !== id))
          }
          menuOpen={composerMenuOpen}
          onMenuOpenChange={onComposerMenuOpenChange}
          isStreaming={isStreaming}
          placeholder={isStreaming ? '回复中，发送前会询问是否插话…' : '在旁聊中发消息…'}
          showTaskMode={false}
          onSubmit={handleSubmit}
          onAbortStream={() => onAbortStream(sideChat.id)}
          onInsertContext={handleInsertContext}
          activeModelLabel={activeModelLabel}
          onOpenModelPicker={onOpenModelPicker}
          canClear={messages.length > 0}
          clearLabel="清空当前旁聊"
          onClearMessages={() => onClearMessages(sideChat.id)}
          replyTo={replyToQuote}
          onClearReplyTo={() => setReplyToQuote(null)}
          editingMessage={editingMessage}
          onCancelEdit={handleCancelEdit}
          focusSignal={composerFocusSignal}
          theme={settings.theme}
        />
      </div>
    </>
  );
};

export const SideChatWindow: React.FC<SideChatWindowProps> = ({
  sideChat,
  isStreaming,
  canEscapeClose,
  events,
  calendarEvents,
  settings,
  activeModelLabel,
  onClose,
  onOpenDrawer,
  onNewSideChat,
  onDeleteSideChat,
  onClearMessages,
  onSendMessage,
  onAbortStream,
  onMarkActionExecuted,
  onRejectAction,
  onActionExecutedSuccess,
  onRecallMessage,
  onRegenerateMessage,
  onEditResendMessage,
  onMessageMenuOpenChange,
  closeMessageMenuSignal,
  installedPlugins,
  onOpenPlugin,
  onApproveAndOpenPlugin,
  onContinueTruncated,
  onPreviewImage,
  onOpenModelPicker,
  onToast,
}) => {
  const { mounted, active } = useAnimatedPresence(Boolean(sideChat), 220);
  const [renderedChat, setRenderedChat] = useState<SideChatThread | null>(sideChat);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [composerMenuOpen, setComposerMenuOpen] = useState(false);
  const [happyActive, setHappyActive] = useState(false);
  const [draftsById, setDraftsById] = useState<Record<string, string>>({});

  const { mounted: headerMenuMounted, active: headerMenuActive } = useAnimatedPresence(
    headerMenuOpen,
    170
  );

  useEffect(() => {
    if (sideChat) {
      setRenderedChat(sideChat);
    }
  }, [sideChat]);

  useEffect(() => {
    setHeaderMenuOpen(false);
    setComposerMenuOpen(false);
  }, [sideChat?.id]);

  useEffect(() => {
    if (!sideChat || !canEscapeClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (headerMenuOpen) {
        setHeaderMenuOpen(false);
        return;
      }
      if (composerMenuOpen) {
        setComposerMenuOpen(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sideChat, canEscapeClose, headerMenuOpen, composerMenuOpen, onClose]);

  if (!mounted || !renderedChat) return null;

  const latestMsg = renderedChat.messages[renderedChat.messages.length - 1];
  const isWaitingFirstToken = Boolean(
    isStreaming &&
      latestMsg &&
      latestMsg.role === 'assistant' &&
      !latestMsg.content.trim()
  );
  const mood: CompanionMood = isStreaming
    ? isWaitingFirstToken
      ? 'thinking'
      : 'speaking'
    : happyActive
      ? 'happy'
      : 'idle';

  const orbSkin = settings.orbSkin || 'azure';
  const showFace = settings.companionFace ?? true;

  return (
    <div
      className="cca-sidechat-window"
      role="dialog"
      aria-modal="true"
      aria-label={`旁聊：${renderedChat.title || '新旁聊'}`}
      data-state={active ? 'open' : 'closed'}
    >
      <div className="cca-sidechat-shell">
        <header
          className="cca-topbar cca-sidechat-topbar"
          data-menu-open={headerMenuOpen ? 'true' : undefined}
          onClick={() => headerMenuOpen && setHeaderMenuOpen(false)}
        >
          <button
            type="button"
            aria-label="返回主聊天"
            className="cca-circle-btn"
            onClick={(e) => {
              e.stopPropagation();
              setHeaderMenuOpen(false);
              setComposerMenuOpen(false);
              onClose();
            }}
          >
            <ArrowLeft size={18} strokeWidth={2.1} />
          </button>

          <div className="flex-1 min-w-0 flex items-center justify-center px-2">
            <div className="flex items-center gap-1.5 min-w-0 max-w-full">
              <CompanionOrb
                size="sm"
                mood={mood}
                skin={orbSkin}
                showFace={showFace}
                calm={mood === 'idle'}
              />
              <span className="cca-sidechat-badge">旁聊</span>
              <span className="font-semibold text-[15px] text-[var(--text)] truncate">
                {renderedChat.title || '新旁聊'}
              </span>
              {isStreaming && (
                <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[10.5px] font-medium shrink-0">
                  {isWaitingFirstToken ? '思考中' : '回复中'}
                </span>
              )}
            </div>
          </div>

          <div className="relative flex items-center justify-end min-w-[38px]">
            <button
              type="button"
              aria-label="旁聊操作"
              className="cca-circle-btn"
              onClick={(e) => {
                e.stopPropagation();
                setComposerMenuOpen(false);
                setHeaderMenuOpen((v) => !v);
              }}
            >
              <MoreHorizontal size={18} />
            </button>
            {headerMenuMounted && (
              <>
                {typeof document !== 'undefined' && createPortal(
                  <div
                    className="fixed inset-0 z-[70] bg-transparent pointer-events-auto"
                    aria-hidden="true"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      setHeaderMenuOpen(false);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setHeaderMenuOpen(false);
                    }}
                  />,
                  document.body
                )}
                <div
                  className="cca-card cca-popover p-1.5 min-w-[160px] flex flex-col absolute right-0 top-[44px] z-[85]"
                  data-origin="top-right"
                  data-state={headerMenuActive ? 'open' : 'closed'}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      onOpenDrawer();
                    }}
                  >
                    <Menu size={15} className="text-[var(--text-muted)]" />
                    全部旁聊 / 菜单
                  </button>
                  <button
                    type="button"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      onNewSideChat();
                    }}
                  >
                    <SquarePen size={15} className="text-[var(--text-muted)]" />
                    新建旁聊
                  </button>
                  {renderedChat.messages.length > 0 && (
                    <button
                      type="button"
                      className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--text)] cca-card-press"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        onClearMessages(renderedChat.id);
                      }}
                    >
                      <Eraser size={15} className="text-[var(--text-muted)]" />
                      清空当前旁聊
                    </button>
                  )}
                  <button
                    type="button"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[var(--surface-elevated)] bg-transparent border-0 text-left text-[var(--danger)] border-t border-[var(--border)] mt-1 pt-2.5 cca-card-press"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      onDeleteSideChat(renderedChat.id);
                    }}
                  >
                    <Trash2 size={15} />
                    删除此旁聊
                  </button>
                </div>
              </>
            )}
          </div>
        </header>

        <SideChatBody
          key={renderedChat.id}
          sideChat={renderedChat}
          draft={draftsById[renderedChat.id] || ''}
          onDraftChange={(val) =>
            setDraftsById((prev) => (prev[renderedChat.id] === val ? prev : { ...prev, [renderedChat.id]: val }))
          }
          isStreaming={isStreaming}
          composerMenuOpen={composerMenuOpen}
          onComposerMenuOpenChange={setComposerMenuOpen}
          events={events}
          calendarEvents={calendarEvents}
          settings={settings}
          activeModelLabel={activeModelLabel}
          onSendMessage={onSendMessage}
          onAbortStream={onAbortStream}
          onClearMessages={onClearMessages}
          onMarkActionExecuted={onMarkActionExecuted}
          onRejectAction={onRejectAction}
          onActionExecutedSuccess={onActionExecutedSuccess}
          onRecallMessage={onRecallMessage}
          onRegenerateMessage={onRegenerateMessage}
          onEditResendMessage={onEditResendMessage}
          onMessageMenuOpenChange={onMessageMenuOpenChange}
          closeMessageMenuSignal={closeMessageMenuSignal}
          installedPlugins={installedPlugins}
          onOpenPlugin={onOpenPlugin}
          onApproveAndOpenPlugin={onApproveAndOpenPlugin}
          onContinueTruncated={onContinueTruncated}
          onPreviewImage={onPreviewImage}
          onOpenModelPicker={onOpenModelPicker}
          onToast={onToast}
          onHappyChange={setHappyActive}
        />
      </div>
    </div>
  );
};
