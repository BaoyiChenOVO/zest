import React, { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion, useAnimatedPresence } from '../hooks/useAnimatedPresence';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  header: React.ReactNode;
  bodyRef?: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({
  open,
  onClose,
  ariaLabel,
  header,
  bodyRef,
  children,
}) => {
  const { mounted, active } = useAnimatedPresence(open, 220);
  const internalBodyRef = useRef<HTMLDivElement | null>(null);
  const resolvedBodyRef = bodyRef ?? internalBodyRef;

  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  const dragStateRef = useRef<{
    active: boolean;
    decided: boolean;
    fromHandle: boolean;
    startX: number;
    startY: number;
    startTime: number;
    lastY: number;
  }>({
    active: false,
    decided: false,
    fromHandle: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    lastY: 0,
  });

  useEffect(() => {
    setDragY(0);
    setDragging(false);
    dragStateRef.current.active = false;
    dragStateRef.current.decided = false;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!mounted) return null;

  const canDragMobile = () =>
    typeof window !== 'undefined' && window.innerWidth < 640 && !prefersReducedMotion();

  const beginTouch = (e: React.TouchEvent, fromHandle: boolean) => {
    if (!canDragMobile() || e.touches.length !== 1) return;
    const t = e.touches[0];
    dragStateRef.current = {
      active: true,
      decided: fromHandle,
      fromHandle,
      startX: t.clientX,
      startY: t.clientY,
      startTime: performance.now(),
      lastY: 0,
    };
    if (fromHandle) {
      setDragging(true);
    }
  };

  const moveTouch = (e: React.TouchEvent) => {
    const st = dragStateRef.current;
    if (!st.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.startX;
    const dy = t.clientY - st.startY;

    if (!st.decided) {
      const bodyEl = resolvedBodyRef.current;
      const atTop = !bodyEl || bodyEl.scrollTop <= 0;
      if (!atTop) {
        st.active = false;
        return;
      }
      if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
      if (dy > 8 && Math.abs(dy) > Math.abs(dx) * 1.2) {
        st.decided = true;
        st.startY = t.clientY;
        st.startTime = performance.now();
        setDragging(true);
        return;
      }
      st.active = false;
      return;
    }

    const offset = dy < 0 ? dy * 0.14 : dy;
    st.lastY = offset;
    setDragY(offset);
  };

  const endTouch = () => {
    const st = dragStateRef.current;
    if (!st.active) return;
    const wasDragging = st.decided;
    const dy = st.lastY;
    const dt = Math.max(1, performance.now() - st.startTime);
    const velocity = dy / dt;

    st.active = false;
    st.decided = false;
    st.lastY = 0;

    if (!wasDragging) return;

    setDragging(false);
    setDragY(0);

    if (dy > 90 || velocity > 0.45) {
      onClose();
    }
  };

  const backdropStyle: React.CSSProperties | undefined = dragging
    ? { opacity: Math.max(0, 1 - Math.max(0, dragY) / 340) }
    : undefined;

  const sheetStyle: React.CSSProperties | undefined = dragging
    ? { transform: `translate3d(0, ${dragY}px, 0)` }
    : undefined;

  return (
    <div
      className="cca-backdrop"
      data-state={active ? 'open' : 'closed'}
      data-dragging={dragging ? 'true' : undefined}
      style={backdropStyle}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cca-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        data-state={active ? 'open' : 'closed'}
        data-dragging={dragging ? 'true' : undefined}
        style={sheetStyle}
        onClick={(e) => e.stopPropagation()}
        onTouchMove={moveTouch}
        onTouchEnd={endTouch}
        onTouchCancel={endTouch}
      >
        <div
          className="shrink-0 touch-none"
          onTouchStart={(e) => beginTouch(e, true)}
        >
          <div className="cca-sheet-handle" aria-hidden="true" />
          <div className="cca-sheet-header">{header}</div>
        </div>
        <div
          ref={resolvedBodyRef}
          className="cca-sheet-body"
          onTouchStart={(e) => beginTouch(e, false)}
        >
          {children}
        </div>
      </div>
    </div>
  );
};
