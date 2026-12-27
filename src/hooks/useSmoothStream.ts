import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './useAnimatedPresence';

export interface SmoothStreamOptions {
  minCharsPerSec?: number;
  catchUpRate?: number;
  finishMinCharsPerSec?: number;
  finishCatchUpRate?: number;
  immediateSnap?: boolean;
}

export function useSmoothStream(
  targetText: string,
  active: boolean,
  options?: SmoothStreamOptions
): { text: string; isRevealing: boolean } {
  const minCharsPerSec = options?.minCharsPerSec ?? 46;
  const catchUpRate = options?.catchUpRate ?? 5.5;
  const finishMinCharsPerSec = options?.finishMinCharsPerSec ?? 150;
  const finishCatchUpRate = options?.finishCatchUpRate ?? 14;
  const immediateSnap = Boolean(options?.immediateSnap);

  const reduced = prefersReducedMotion();
  const shouldSnap = reduced || immediateSnap;

  const [displayLength, setDisplayLength] = useState<number>(() =>
    active && !shouldSnap ? 0 : targetText.length
  );

  const cursorRef = useRef<number>(active && !shouldSnap ? 0 : targetText.length);
  const lastCommittedRef = useRef<number>(active && !shouldSnap ? 0 : targetText.length);
  const prevTargetRef = useRef<string>(targetText);
  const wasActiveRef = useRef<boolean>(active);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);

  useEffect(() => {
    const cancelRaf = () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      lastTsRef.current = null;
    };

    const commitLength = (len: number) => {
      const clamped = Math.max(0, Math.min(targetText.length, len));
      if (clamped !== lastCommittedRef.current) {
        lastCommittedRef.current = clamped;
        setDisplayLength(clamped);
      }
    };

    const prevTarget = prevTargetRef.current;
    prevTargetRef.current = targetText;

    // Immediate snap mode (reduced motion, interrupted, error, collapsed finished thought)
    if (shouldSnap) {
      cancelRaf();
      cursorRef.current = targetText.length;
      wasActiveRef.current = active;
      commitLength(targetText.length);
      return;
    }

    // Detect target shrinking or non-prefix replacement (e.g. stripping trailing action fence)
    if (targetText.length < cursorRef.current) {
      cursorRef.current = targetText.length;
      commitLength(targetText.length);
    } else if (
      prevTarget.length > 0 &&
      targetText.length > 0 &&
      !targetText.startsWith(prevTarget.slice(0, Math.min(prevTarget.length, Math.floor(cursorRef.current))))
    ) {
      // Find common prefix length so we don't re-type unrelated edits
      let common = 0;
      const limit = Math.min(prevTarget.length, targetText.length);
      while (common < limit && prevTarget.charCodeAt(common) === targetText.charCodeAt(common)) {
        common += 1;
      }
      if (common < cursorRef.current) {
        cursorRef.current = common;
        commitLength(common);
      }
    }

    if (active) {
      wasActiveRef.current = true;
    }

    // Historical / already-settled message: sync instantly
    if (!active && !wasActiveRef.current) {
      cancelRaf();
      cursorRef.current = targetText.length;
      commitLength(targetText.length);
      return;
    }

    // Nothing left to reveal
    if (cursorRef.current >= targetText.length) {
      cancelRaf();
      if (!active) {
        wasActiveRef.current = false;
      }
      commitLength(targetText.length);
      return;
    }

    const tick = (now: number) => {
      if (lastTsRef.current === null) {
        lastTsRef.current = now;
      }
      const dt = Math.min(0.048, Math.max(0.001, (now - lastTsRef.current) / 1000));
      lastTsRef.current = now;

      const backlog = targetText.length - cursorRef.current;
      const rate = active
        ? Math.max(minCharsPerSec, backlog * catchUpRate)
        : Math.max(finishMinCharsPerSec, backlog * finishCatchUpRate);

      cursorRef.current = Math.min(targetText.length, cursorRef.current + rate * dt);

      let nextLen =
        targetText.length - cursorRef.current < 0.5
          ? targetText.length
          : Math.floor(cursorRef.current);

      // Avoid splitting UTF-16 surrogate pairs (e.g. emojis)
      if (nextLen > 0 && nextLen < targetText.length) {
        const code = targetText.charCodeAt(nextLen - 1);
        if (code >= 0xd800 && code <= 0xdbff) {
          nextLen += 1;
          cursorRef.current = Math.max(cursorRef.current, nextLen);
        }
      }

      commitLength(nextLen);

      if (nextLen < targetText.length) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        lastTsRef.current = null;
        if (!active) {
          wasActiveRef.current = false;
        }
      }
    };

    cancelRaf();
    rafRef.current = window.requestAnimationFrame(tick);

    return cancelRaf;
  }, [
    targetText,
    active,
    shouldSnap,
    minCharsPerSec,
    catchUpRate,
    finishMinCharsPerSec,
    finishCatchUpRate,
  ]);

  const effectiveLen = shouldSnap
    ? targetText.length
    : Math.min(displayLength, targetText.length);
  const text = effectiveLen >= targetText.length ? targetText : targetText.slice(0, effectiveLen);
  const isRevealing = shouldSnap
    ? active
    : active || (wasActiveRef.current && effectiveLen < targetText.length);

  return { text, isRevealing };
}
