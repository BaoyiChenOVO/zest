import { useEffect, useRef, useState } from 'react';

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useAnimatedPresence(
  open: boolean,
  exitMs = 220
): { mounted: boolean; active: boolean } {
  const [mounted, setMounted] = useState(open);
  const [active, setActive] = useState(open);
  const timerRef = useRef<number | null>(null);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);

  useEffect(() => {
    const clearTimers = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (raf1Ref.current !== null) {
        window.cancelAnimationFrame(raf1Ref.current);
        raf1Ref.current = null;
      }
      if (raf2Ref.current !== null) {
        window.cancelAnimationFrame(raf2Ref.current);
        raf2Ref.current = null;
      }
    };

    clearTimers();

    if (open) {
      setMounted(true);
      if (prefersReducedMotion()) {
        setActive(true);
      } else {
        raf1Ref.current = window.requestAnimationFrame(() => {
          raf1Ref.current = null;
          raf2Ref.current = window.requestAnimationFrame(() => {
            raf2Ref.current = null;
            setActive(true);
          });
        });
      }
    } else {
      setActive(false);
      const delay = prefersReducedMotion() ? 0 : exitMs;
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setMounted(false);
      }, delay);
    }

    return clearTimers;
  }, [open, exitMs]);

  return { mounted, active };
}
