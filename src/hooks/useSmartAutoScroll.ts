import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './useAnimatedPresence';

interface UseSmartAutoScrollOptions {
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  messageCount: number;
  lastMessageRole?: string;
  isStreaming: boolean;
}

const STICK_ENTER_PX = 64;
const STICK_EXIT_PX = 88;

export function useSmartAutoScroll({
  scrollRef,
  contentRef,
  messageCount,
  lastMessageRole,
  isStreaming,
}: UseSmartAutoScrollOptions): {
  showScrollToBottom: boolean;
  scrollToBottom: () => void;
} {
  const stickToBottomRef = useRef<boolean>(true);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const prevCountRef = useRef<number>(messageCount);
  const rafRef = useRef<number | null>(null);

  const scheduleSnapToBottom = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const el = scrollRef.current;
      if (!el || !stickToBottomRef.current) return;
      el.scrollTop = el.scrollHeight;
    });
  }, [scrollRef]);

  const scrollToBottom = useCallback(() => {
    stickToBottomRef.current = true;
    setShowScrollToBottom(false);
    const el = scrollRef.current;
    if (!el) return;
    if (prefersReducedMotion()) {
      el.scrollTop = el.scrollHeight;
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [scrollRef]);

  // Passive scroll listener to detect manual scroll-up vs bottom-docking
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const onScroll = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distance <= STICK_ENTER_PX) {
        if (!stickToBottomRef.current) {
          stickToBottomRef.current = true;
        }
        setShowScrollToBottom(false);
      } else if (distance > STICK_EXIT_PX) {
        if (stickToBottomRef.current) {
          stickToBottomRef.current = false;
        }
        setShowScrollToBottom(true);
      }
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
    };
  }, [scrollRef, messageCount]);

  // Track inner content growth at 60fps via ResizeObserver without fighting user scroll
  useEffect(() => {
    const contentEl = contentRef.current;
    if (!contentEl || typeof ResizeObserver === 'undefined') return;

    const ro = new ResizeObserver(() => {
      if (stickToBottomRef.current) {
        scheduleSnapToBottom();
      }
    });
    ro.observe(contentEl);

    return () => {
      ro.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [contentRef, messageCount, scheduleSnapToBottom]);

  // Scroll when new messages arrive or chat resets
  useEffect(() => {
    const el = scrollRef.current;
    if (messageCount === 0) {
      prevCountRef.current = 0;
      stickToBottomRef.current = true;
      setShowScrollToBottom(false);
      return;
    }

    const grew = messageCount > prevCountRef.current;
    prevCountRef.current = messageCount;

    if (!el) return;

    if (grew) {
      if (lastMessageRole === 'user' || stickToBottomRef.current) {
        stickToBottomRef.current = true;
        setShowScrollToBottom(false);
        if (prefersReducedMotion()) {
          el.scrollTop = el.scrollHeight;
        } else {
          el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        }
      }
    } else if (isStreaming && stickToBottomRef.current) {
      scheduleSnapToBottom();
    }
  }, [messageCount, lastMessageRole, isStreaming, scrollRef, scheduleSnapToBottom]);

  return { showScrollToBottom, scrollToBottom };
}
