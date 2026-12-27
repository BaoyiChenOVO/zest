import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  Check,
  ChevronDown,
  Copy,
  XCircle,
} from 'lucide-react';
import type { ThinkingStep } from '../types/cca';
import { useSmoothStream } from '../hooks/useSmoothStream';
import { prefersReducedMotion } from '../hooks/useAnimatedPresence';
import { MarkdownContent, copyToClipboard } from './MarkdownContent';

interface ThinkingBlockProps {
  thinking?: string;
  steps?: ThinkingStep[];
  startedAt?: number;
  durationMs?: number;
  streaming?: boolean;
  thinkingDone?: boolean;
  interrupted?: boolean;
  statusHint?: string;
}

function formatSeconds(ms: number): string {
  const sec = Math.max(0.1, ms / 1000);
  if (sec < 10) return `${sec.toFixed(1)}s`;
  return `${Math.round(sec)}s`;
}

function extractLatestThoughtHeadline(text: string): string | null {
  if (!text) return null;
  const lines = text.split('\n');
  let latest: string | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    // Standalone bold heading: **分析用户需求**
    const boldLine = trimmed.match(/^\*\*([^*]{2,36})\*\*\s*$/);
    if (boldLine) {
      latest = boldLine[1].trim();
      continue;
    }

    // Markdown heading: ### 整理要点
    const headingLine = trimmed.match(/^#{1,4}\s+(.+?)\s*$/);
    if (headingLine) {
      const cleaned = headingLine[1].replace(/\*\*/g, '').trim();
      if (cleaned.length >= 2 && cleaned.length <= 36) {
        latest = cleaned;
        continue;
      }
    }

    // Bold lead-in: **判断意图：** ...
    const leadIn = trimmed.match(/^\*\*([^*]{2,36})\*\*[:：]/);
    if (leadIn) {
      latest = leadIn[1].trim();
    }
  }
  return latest;
}

const GeminiSparkle: React.FC<{ active?: boolean }> = ({ active }) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={`cca-gemini-sparkle ${active ? 'is-active' : ''}`}
  >
    <path
      d="M12 2C12.35 7.45 16.55 11.65 22 12C16.55 12.35 12.35 16.55 12 22C11.65 16.55 7.45 12.35 2 12C7.45 11.65 11.65 7.45 12 2Z"
      fill="currentColor"
    />
  </svg>
);

export const ThinkingBlock: React.FC<ThinkingBlockProps> = ({
  thinking,
  steps,
  startedAt,
  durationMs,
  streaming,
  thinkingDone,
  interrupted,
  statusHint,
}) => {
  const panelId = useId();
  const isActivelyThinking = Boolean(streaming && !thinkingDone);
  const rawThinking = thinking ?? '';
  const hasThinkingText = rawThinking.trim().length > 0;
  const stepList = steps ?? [];
  const hasSteps = stepList.length > 0;
  const hasDetails = hasThinkingText || hasSteps;

  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showFollowBtn, setShowFollowBtn] = useState(false);
  const userToggledRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);
  const tickerRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const stickBodyToBottomRef = useRef(true);

  const [elapsedMs, setElapsedMs] = useState<number>(() => {
    if (typeof durationMs === 'number' && durationMs > 0) return durationMs;
    if (isActivelyThinking && startedAt) return Math.max(0, Date.now() - startedAt);
    return 0;
  });

  // Live timer while thinking
  useEffect(() => {
    if (!isActivelyThinking || !startedAt) {
      if (typeof durationMs === 'number' && durationMs >= 0) {
        setElapsedMs(durationMs);
      }
      return;
    }
    const tick = () => setElapsedMs(Math.max(0, Date.now() - startedAt));
    tick();
    const id = window.setInterval(tick, 120);
    return () => window.clearInterval(id);
  }, [isActivelyThinking, startedAt, durationMs]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Auto-collapse smoothly once thinking finishes unless user manually opened/toggled it
  const prevThinkingRef = useRef(isActivelyThinking);
  useEffect(() => {
    if (prevThinkingRef.current && !isActivelyThinking && !userToggledRef.current) {
      setExpanded(false);
    }
    if (!isActivelyThinking) {
      setShowFollowBtn(false);
    }
    prevThinkingRef.current = isActivelyThinking;
  }, [isActivelyThinking]);

  const { text: displayedThinking, isRevealing: isThinkingRevealing } = useSmoothStream(
    rawThinking,
    isActivelyThinking,
    {
      minCharsPerSec: 58,
      catchUpRate: 7.0,
      finishMinCharsPerSec: 180,
      finishCatchUpRate: 16,
      immediateSnap: Boolean(interrupted || (!isActivelyThinking && !expanded)),
    }
  );

  const trimmedDisplayed = displayedThinking.trim();

  // Keep live 2-line ticker smoothly scrolled to latest thought line
  useEffect(() => {
    if (!isActivelyThinking || expanded) return;
    const el = tickerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [trimmedDisplayed, isActivelyThinking, expanded]);

  // Keep expanded thinking panel pinned to bottom while streaming unless user scrolled up
  useEffect(() => {
    if (!expanded || !isActivelyThinking) return;
    const el = bodyScrollRef.current;
    if (!el || !stickBodyToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [trimmedDisplayed, stepList.length, expanded, isActivelyThinking]);

  const handleBodyScroll = () => {
    const el = bodyScrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance <= 32) {
      stickBodyToBottomRef.current = true;
      setShowFollowBtn(false);
    } else if (distance > 52) {
      stickBodyToBottomRef.current = false;
      if (isActivelyThinking) setShowFollowBtn(true);
    }
  };

  const handleFollowLatest = () => {
    stickBodyToBottomRef.current = true;
    setShowFollowBtn(false);
    const el = bodyScrollRef.current;
    if (!el) return;
    if (prefersReducedMotion()) {
      el.scrollTop = el.scrollHeight;
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  };

  const extractedHeadline = useMemo(
    () => (isActivelyThinking ? extractLatestThoughtHeadline(trimmedDisplayed) : null),
    [isActivelyThinking, trimmedDisplayed]
  );

  // Nothing to render for old/empty messages
  if (!isActivelyThinking && !hasDetails && !(durationMs && durationMs >= 200)) {
    return null;
  }

  const activeStep = [...stepList].reverse().find((s) => s.status === 'running');
  const displayMs = isActivelyThinking ? elapsedMs : (durationMs ?? elapsedMs);
  const secLabel = displayMs >= 100 ? formatSeconds(displayMs) : '';

  const liveHeadline = (() => {
    if (activeStep?.label) return activeStep.label;
    if (extractedHeadline) return extractedHeadline;
    if (statusHint) return statusHint;
    if (elapsedMs >= 25000) return '内容较丰富，持续生成中…';
    if (elapsedMs >= 12000) return '正在深入构思细节…';
    if (elapsedMs >= 4000) return '正在梳理思路与方案…';
    return '正在理解你的需求…';
  })();

  const doneLabel = (() => {
    if (interrupted) {
      return secLabel ? `已打断 · 思考 ${secLabel}` : '已打断';
    }
    if (expanded) {
      return secLabel ? `隐藏思路 · ${secLabel}` : '隐藏思路';
    }
    return secLabel ? `显示思路 · ${secLabel}` : '显示思路';
  })();

  const headerLabel = isActivelyThinking ? liveHeadline : doneLabel;
  const isInteractive = hasDetails || isActivelyThinking;
  const showPreview = isActivelyThinking && !expanded;

  const handleToggle = () => {
    if (!isInteractive) return;
    userToggledRef.current = true;
    setExpanded((prev) => {
      const next = !prev;
      if (next) {
        stickBodyToBottomRef.current = true;
        setShowFollowBtn(false);
      }
      return next;
    });
  };

  const handleCopyThoughts = async () => {
    const text = rawThinking.trim();
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
  };

  const charCount = rawThinking.trim().length;

  // Compact passive state (duration recorded, no expandable details)
  if (!isInteractive) {
    return (
      <div
        className="cca-gemini-think mb-2"
        data-thinking="false"
        data-expanded="false"
        data-has-details="false"
      >
        <div className="cca-gemini-trigger is-passive" role="status">
          <span className="cca-gemini-trigger-lead">
            <GeminiSparkle active={false} />
            <span className="cca-gemini-label">{headerLabel}</span>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="cca-gemini-think mb-2.5"
      data-thinking={isActivelyThinking ? 'true' : 'false'}
      data-expanded={expanded ? 'true' : 'false'}
      data-has-details={hasDetails ? 'true' : 'false'}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={handleToggle}
        className="cca-gemini-trigger"
      >
        <span className="cca-gemini-trigger-lead">
          <GeminiSparkle active={isActivelyThinking} />
          <span className="cca-gemini-label-wrap">
            <span
              key={isActivelyThinking ? liveHeadline : (expanded ? 'hide' : 'show')}
              className={`cca-gemini-label ${
                isActivelyThinking
                  ? 'cca-think-shimmer cca-think-headline-swap'
                  : ''
              }`}
            >
              {headerLabel}
            </span>
          </span>
          <ChevronDown
            size={14}
            className={`cca-gemini-chevron ${expanded ? 'is-open' : ''}`}
            aria-hidden="true"
          />
          {isActivelyThinking && secLabel ? (
            <span className="cca-gemini-elapsed tabular">{secLabel}</span>
          ) : null}
        </span>
      </button>

      {/* Smooth collapsible Gemini Web-style vertical live progress rail */}
      <div
        className="cca-accordion cca-gemini-accordion"
        data-open={showPreview ? 'true' : 'false'}
        aria-hidden={!showPreview}
      >
        <div className="cca-accordion-inner">
          <div
            className="cca-gemini-preview"
            role="status"
            aria-live="polite"
            onClick={handleToggle}
          >
            <div className="cca-gemini-live-rail">
              {hasSteps && (
                <div className="cca-gemini-steps cca-gemini-steps-live">
                  {stepList.slice(-4).map((s) => {
                    const stepDur =
                      typeof s.endedAt === 'number' && s.endedAt > s.startedAt
                        ? formatSeconds(s.endedAt - s.startedAt)
                        : '';
                    return (
                      <div key={s.id} className="cca-gemini-step-row" data-status={s.status}>
                        <span className="cca-gemini-step-node" aria-hidden="true">
                          {s.status === 'running' ? (
                            <span className="cca-gemini-step-dot" />
                          ) : s.status === 'interrupted' ? (
                            <XCircle size={11} className="text-[var(--text-faint)]" />
                          ) : (
                            <Check size={10.5} className="text-[var(--ok)]" strokeWidth={2.6} />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 flex items-baseline gap-1.5">
                          <span className={`truncate ${s.status === 'running' ? 'text-[var(--text)] font-medium' : 'text-[var(--text-muted)]'}`}>
                            {s.label}
                          </span>
                          {s.detail && (
                            <span className="text-[var(--text-faint)] truncate text-[11px]">
                              {s.detail}
                            </span>
                          )}
                        </span>
                        {stepDur && (
                          <span className="text-[11px] text-[var(--text-faint)] tabular shrink-0">
                            {stepDur}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {trimmedDisplayed ? (
                <div ref={tickerRef} className="cca-gemini-ticker">
                  {trimmedDisplayed}
                </div>
              ) : !hasSteps ? (
                <div className="cca-gemini-preview-hint">正在分析上下文并组织思路…</div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {/* Expandable full thinking drawer */}
      <div
        id={panelId}
        className="cca-accordion cca-gemini-accordion"
        data-open={expanded ? 'true' : 'false'}
        aria-hidden={!expanded}
      >
        <div className="cca-accordion-inner">
          <div className="cca-gemini-body">
            <div className="cca-gemini-scroll-wrap">
              <div
                ref={bodyScrollRef}
                className="cca-gemini-scroll"
                onScroll={handleBodyScroll}
              >
                <div className="cca-gemini-rail">
                  {hasSteps && (
                    <div className="cca-gemini-steps">
                      {stepList.map((s) => {
                        const stepDur =
                          typeof s.endedAt === 'number' && s.endedAt > s.startedAt
                            ? formatSeconds(s.endedAt - s.startedAt)
                            : '';
                        return (
                          <div key={s.id} className="cca-gemini-step-row" data-status={s.status}>
                            <span className="cca-gemini-step-node" aria-hidden="true">
                              {s.status === 'running' ? (
                                <span className="cca-gemini-step-dot" />
                              ) : s.status === 'interrupted' ? (
                                <XCircle size={11.5} className="text-[var(--text-faint)]" />
                              ) : (
                                <Check size={11} className="text-[var(--ok)]" strokeWidth={2.5} />
                              )}
                            </span>
                            <span className="min-w-0 flex-1 flex items-baseline gap-1.5">
                              <span className="truncate text-[var(--text)]/90 font-medium">
                                {s.label}
                              </span>
                              {s.detail && (
                                <span className="text-[var(--text-faint)] truncate text-[11.5px]">
                                  {s.detail}
                                </span>
                              )}
                            </span>
                            {stepDur && (
                              <span className="text-[11px] text-[var(--text-faint)] tabular shrink-0">
                                {stepDur}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {trimmedDisplayed ? (
                    <MarkdownContent
                      content={displayedThinking}
                      compact
                      streaming={isActivelyThinking || isThinkingRevealing}
                      className="cca-gemini-md"
                    />
                  ) : isActivelyThinking && !hasSteps ? (
                    <div className="cca-gemini-preview-hint py-1">正在理清思路…</div>
                  ) : null}
                </div>
              </div>

              {showFollowBtn && isActivelyThinking && (
                <button
                  type="button"
                  onClick={handleFollowLatest}
                  className="cca-gemini-follow-btn"
                >
                  <ArrowDown size={11} />
                  <span>跟随最新</span>
                </button>
              )}
            </div>

            {hasThinkingText && (
              <div className="cca-gemini-footer">
                <span className="text-[11px] text-[var(--text-faint)] tabular">
                  {charCount} 字{secLabel ? ` · ${secLabel}` : ''}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleCopyThoughts}
                    className="cca-gemini-footer-btn"
                    aria-label={copied ? '已复制思路' : '复制思路'}
                  >
                    {copied ? <Check size={11.5} /> : <Copy size={11.5} />}
                    <span>{copied ? '已复制' : '复制思路'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleToggle}
                    className="cca-gemini-footer-btn"
                  >
                    收起
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
