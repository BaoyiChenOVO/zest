import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  Share2,
  ShieldAlert,
  X,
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
  ProactiveResolvedAction,
  SharedItem,
  TabId,
} from '../types/cca';
import { buildFollowUpExcerpt } from '../services/messageActions';
import { useSmartAutoScroll } from '../hooks/useSmartAutoScroll';
import { CompanionOrb } from './CompanionOrb';
import { MusicOrbBar } from './MusicOrbBar';
import {
  ChatComposerForm,
  ChatMessageStream,
  MAX_ATTACHMENTS,
  formatShortTime,
  prepareAttachmentFiles,
  type SendMessageOptions,
} from './ChatThreadParts';

export type { SendMessageOptions };

interface HomeViewProps {
  messages: ChatMessage[];
  draft: string;
  onDraftChange: (value: string) => void;
  pendingAttachments: ChatAttachment[];
  onPendingAttachmentsChange: React.Dispatch<React.SetStateAction<ChatAttachment[]>>;
  onNativePickMedia?: (source: 'camera' | 'gallery' | 'file') => void;
  quickChips?: string[];
  onQuickChipClick?: (chip: string) => void;
  onDismissQuickChips?: () => void;
  taskMode: boolean;
  onTaskModeChange: (v: boolean) => void;
  isStreaming: boolean;
  runningTasksCount: number;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onPreviewImage: (url: string, alt?: string) => void;
  onSendMessage: (text: string, opts?: SendMessageOptions) => void;
  onCreateMission: (goal: string) => void;
  onAbortStream: () => void;
  onClearMessages: () => void;
  onMarkActionExecuted: (messageId: string, actionKey: string) => void;
  onRejectAction?: (messageId: string, actionKey: string) => void;
  onActionExecutedSuccess?: (action: CcaAction) => void;
  onProactiveAction?: (messageId: string, action: ProactiveResolvedAction) => void;
  onRecallMessage?: (messageId: string) => void;
  onRegenerateMessage?: (assistantMessageId: string) => void;
  onEditResendMessage?: (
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
  onContinueTruncated?: (assistantMessageId: string) => void;
  events: CapturedEvent[];
  calendarEvents: CalendarEventItem[];
  pendingShare: SharedItem | null;
  onDismissShare: () => void;
  onJumpTab: (tab: TabId, section?: string) => void;
  pendingApprovalsCount: number;
  settings: CcaSettings;
  activeModelLabel: string;
  onOpenModelPicker: () => void;
  neteaseEnabled?: boolean;
  onOpenNotificationSettings?: () => void;
  onToast: (msg: string) => void;
}

function getContextualWhispers(runningTasksCount: number, pendingApprovalsCount: number): string[] {
  const hour = new Date().getHours();
  const base: string[] = [];
  if (hour >= 23 || hour < 6) {
    base.push('夜深啦，早点休息，剩下的交给我');
    base.push('还在忙吗？我安静陪着你');
  } else if (hour < 11) {
    base.push('早安呀，今天想先搞定什么？');
    base.push('新的一天，我在随时待命');
  } else if (hour < 14) {
    base.push('午间慢一点，有什么事顺手丢给我');
    base.push('吃点好吃的，别一直盯着屏幕啦');
  } else if (hour < 19) {
    base.push('下午茶时间？需要我帮你查什么随时说');
    base.push('我在呢，有想法随时戳我');
  } else {
    base.push('晚上好呀，今天辛苦啦');
    base.push('想聊聊天还是让我帮你做点什么？');
  }
  if (runningTasksCount > 0) base.unshift(`后台有 ${runningTasksCount} 个目标正在跑着呢`);
  if (pendingApprovalsCount > 0) base.unshift(`有 ${pendingApprovalsCount} 件事等你点头确认一下`);
  base.push('嘿嘿，再戳我一下我会更开心～');
  return base;
}

export const HomeView: React.FC<HomeViewProps> = ({
  messages,
  draft,
  onDraftChange,
  pendingAttachments,
  onPendingAttachmentsChange,
  onNativePickMedia,
  quickChips,
  onQuickChipClick,
  onDismissQuickChips,
  taskMode,
  onTaskModeChange,
  isStreaming,
  runningTasksCount,
  menuOpen,
  onMenuOpenChange,
  onPreviewImage,
  onSendMessage,
  onCreateMission,
  onAbortStream,
  onClearMessages,
  onMarkActionExecuted,
  onRejectAction,
  onActionExecutedSuccess,
  onProactiveAction,
  onRecallMessage,
  onRegenerateMessage,
  onEditResendMessage,
  onMessageMenuOpenChange,
  closeMessageMenuSignal,
  installedPlugins,
  onOpenPlugin,
  onApproveAndOpenPlugin,
  onContinueTruncated,
  events,
  calendarEvents,
  pendingShare,
  onDismissShare,
  onJumpTab,
  pendingApprovalsCount,
  settings,
  activeModelLabel,
  onOpenModelPicker,
  neteaseEnabled = true,
  onOpenNotificationSettings,
  onToast,
}) => {
  const input = draft;
  const setInput = onDraftChange;
  const setTaskMode = onTaskModeChange;
  const setPendingAttachments = onPendingAttachmentsChange;
  const [happyActive, setHappyActive] = useState(false);
  const [whisperIdx, setWhisperIdx] = useState(0);
  const [replyToQuote, setReplyToQuote] = useState<ChatReplyQuote | null>(null);
  const [editingMessage, setEditingMessage] = useState<{
    id: string;
    excerpt: string;
    replyTo?: ChatReplyQuote;
  } | null>(null);
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);
  const happyTimerRef = useRef<number | null>(null);
  const prevStreamingRef = useRef(isStreaming);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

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

  const addSelectedFiles = async (files: FileList | File[]) => {
    const prepared = await prepareAttachmentFiles(files, pendingAttachments.length, onToast);
    if (prepared.length > 0) {
      setPendingAttachments((prev) => [...prev, ...prepared].slice(0, MAX_ATTACHMENTS));
    }
  };

  const orbSkin = settings.orbSkin || 'azure';
  const showFace = settings.companionFace ?? true;
  const whispers = getContextualWhispers(runningTasksCount, pendingApprovalsCount);
  const currentWhisper = whispers[whisperIdx % whispers.length];

  const triggerHappy = (durationMs = 1800) => {
    setHappyActive(true);
    if (happyTimerRef.current !== null) window.clearTimeout(happyTimerRef.current);
    happyTimerRef.current = window.setTimeout(() => setHappyActive(false), durationMs);
  };

  useEffect(() => {
    return () => {
      if (happyTimerRef.current !== null) window.clearTimeout(happyTimerRef.current);
    };
  }, []);

  // Celebrate briefly when a reply finishes cleanly
  useEffect(() => {
    if (prevStreamingRef.current && !isStreaming) {
      const last = messages[messages.length - 1];
      if (last && last.role === 'assistant' && !last.error) {
        triggerHappy(1600);
      }
    }
    prevStreamingRef.current = isStreaming;
  }, [isStreaming, messages]);

  const handlePoke = () => {
    triggerHappy(1800);
    setWhisperIdx((n) => (n + 1) % whispers.length);
  };

  let lastAssistantIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'assistant') {
      lastAssistantIdx = i;
      break;
    }
  }

  const heroMood: CompanionMood = happyActive
    ? 'happy'
    : input.trim().length > 0
      ? 'listening'
      : runningTasksCount > 0
        ? 'working'
        : 'idle';

  const seenMsgIdsRef = useRef<Set<string>>(new Set(messages.map((m) => m.id)));
  const animateMsgIdsRef = useRef<Set<string>>(new Set());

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

  const submit = () => {
    const trimmed = input.trim();
    const atts = pendingAttachments;
    if (!trimmed && atts.length === 0) return;
    onMenuOpenChange(false);
    if (editingMessage) {
      const targetEdit = editingMessage;
      setEditingMessage(null);
      setInput('');
      setPendingAttachments([]);
      if (onEditResendMessage) {
        onEditResendMessage(
          targetEdit.id,
          trimmed,
          atts.length > 0 ? atts : undefined,
          targetEdit.replyTo
        );
      } else {
        onSendMessage(trimmed, {
          attachments: atts.length > 0 ? atts : undefined,
          replyTo: targetEdit.replyTo,
        });
      }
      return;
    }
    if (taskMode) {
      if (!trimmed) return;
      setInput('');
      setTaskMode(false);
      setReplyToQuote(null);
      onCreateMission(trimmed);
      return;
    }
    const currentQuote = replyToQuote ?? undefined;
    if (isStreaming) {
      onSendMessage(trimmed, {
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
    onSendMessage(trimmed, {
      attachments: atts.length > 0 ? atts : undefined,
      replyTo: currentQuote,
    });
  };

  const insertLatestContext = (kind: 'calendar' | 'inbox') => {
    onMenuOpenChange(false);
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

  const placeholder = taskMode
    ? '输入后台任务目标…'
    : isStreaming
      ? '回复中，发送前会询问是否插话…'
      : '发消息给 Zest...';

  return (
    <div className="flex flex-col h-full min-h-0 relative">
      {/* Collapsible NetEase Cloud Music orb/bar above chat */}
      {neteaseEnabled && (
        <div className="px-4 pt-0.5 shrink-0 z-10">
          <MusicOrbBar
            enabled={neteaseEnabled}
            onOpenNotificationSettings={onOpenNotificationSettings}
            onAskAboutSong={(prompt) => onSendMessage(prompt)}
            onToast={onToast}
          />
        </div>
      )}
      <div
        ref={scrollRef}
        className="cca-scroll px-4 pt-1 cca-pb-home flex flex-col"
        onClick={() => menuOpen && onMenuOpenChange(false)}
      >
        {/* Conditional Pending Approval Banner */}
        {pendingApprovalsCount > 0 && (
          <button
            type="button"
            onClick={() => onJumpTab('approvals')}
            className="w-full cca-card-amber cca-card-press cca-pop-in px-4 py-3 mb-3 flex items-center justify-between gap-3 text-left shrink-0"
          >
            <span className="flex items-center gap-2.5 text-[var(--amber)] font-semibold">
              <ShieldAlert size={18} />
              <span>{pendingApprovalsCount} 项待确认</span>
            </span>
            <ArrowRight size={16} className="text-[var(--amber)]" />
          </button>
        )}

        {/* Incoming System Share Sheet item */}
        {pendingShare && (
          <div className="cca-card px-4 py-3.5 mb-3 shrink-0">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="flex items-center gap-1.5 font-semibold text-[var(--accent)] text-[var(--text-meta)]">
                <Share2 size={14} />
                来自系统分享
              </span>
              <button type="button" className="cca-icon-btn w-7 h-7" onClick={onDismissShare}>
                <X size={15} />
              </button>
            </div>
            <div className="t-body line-clamp-3 break-words">
              {pendingShare.subject ? `${pendingShare.subject} · ` : ''}
              {pendingShare.text}
            </div>
            <div className="flex items-center gap-2 mt-3">
              <button
                type="button"
                className="cca-btn-primary"
                onClick={() => {
                  const text = [pendingShare.subject, pendingShare.text].filter(Boolean).join('\n');
                  onDismissShare();
                  onSendMessage(`总结并处理这段分享内容：\n${text}`);
                }}
              >
                让 Zest 处理
              </button>
              <button
                type="button"
                className="cca-btn-ghost"
                onClick={() => {
                  setInput([pendingShare.subject, pendingShare.text].filter(Boolean).join('\n'));
                  onDismissShare();
                }}
              >
                填入输入
              </button>
            </div>
          </div>
        )}

        {messages.length === 0 ? (
          /* Serene Living Companion Hero: interactive orb + name pill + whisper */
          <div className="flex flex-col items-center pt-2 pb-10 select-none gap-2.5">
            <CompanionOrb
              size="hero"
              mood={heroMood}
              skin={orbSkin}
              showFace={showFace}
              interactive
              onPoke={handlePoke}
              ariaLabel="戳一戳 Zest"
            />
            <div className="cca-name-pill -mt-3.5 z-[1]">Zest</div>
            <button
              type="button"
              onClick={handlePoke}
              className="cca-companion-whisper"
            >
              {currentWhisper}
            </button>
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
              onPoke={handlePoke}
              settings={settings}
              onPreviewImage={onPreviewImage}
              onMarkActionExecuted={onMarkActionExecuted}
              onRejectAction={onRejectAction}
              onActionExecutedSuccess={onActionExecutedSuccess}
              onProactiveAction={onProactiveAction}
              onFollowUp={handleFollowUp}
              onRecallMessage={onRecallMessage}
              onRegenerateMessage={onRegenerateMessage}
              onEditMessage={handleStartEdit}
              onMenuOpenChange={onMessageMenuOpenChange}
              closeMenuSignal={closeMessageMenuSignal}
              installedPlugins={installedPlugins}
              onOpenPlugin={onOpenPlugin}
              onApproveAndOpenPlugin={onApproveAndOpenPlugin}
              onContinueTruncated={onContinueTruncated}
              onToast={onToast}
            />
          </div>
        )}
      </div>

      {/* Soft bottom fade scrim so chat text never bleeds behind composer/dock */}
      <div className="cca-bottom-scrim" aria-hidden="true" />

      {/* Floating scroll-to-bottom pill */}
      {showScrollToBottom && messages.length > 0 && (
        <div className="cca-scroll-bottom-anchor is-home">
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

      {/* Floating Single-Pill Composer above pure-icon dock */}
      <div className="cca-floating-composer" data-menu-open={menuOpen ? 'true' : undefined}>
        <ChatComposerForm
          input={input}
          onInputChange={setInput}
          pendingAttachments={pendingAttachments}
          onAddFiles={(files) => {
            void addSelectedFiles(files);
          }}
          onNativePickMedia={onNativePickMedia}
          quickChips={quickChips}
          onQuickChipClick={onQuickChipClick}
          onDismissQuickChips={onDismissQuickChips}
          onRemoveAttachment={(id) =>
            setPendingAttachments((prev) => prev.filter((item) => item.id !== id))
          }
          menuOpen={menuOpen}
          onMenuOpenChange={onMenuOpenChange}
          isStreaming={isStreaming}
          placeholder={placeholder}
          showTaskMode
          taskMode={taskMode}
          onTaskModeChange={setTaskMode}
          onSubmit={submit}
          onAbortStream={onAbortStream}
          onInsertContext={insertLatestContext}
          activeModelLabel={activeModelLabel}
          onOpenModelPicker={onOpenModelPicker}
          canClear={messages.length > 0}
          clearLabel="清空当前对话"
          onClearMessages={onClearMessages}
          replyTo={replyToQuote}
          onClearReplyTo={() => setReplyToQuote(null)}
          editingMessage={editingMessage}
          onCancelEdit={handleCancelEdit}
          focusSignal={composerFocusSignal}
          theme={settings.theme}
        />
      </div>
    </div>
  );
};
