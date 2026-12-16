import { useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react';

export function shouldDismissSheet(distance: number, elapsedMs: number, height?: number) {
  // Preserve compact menu behavior. Tall input sheets need a more deliberate pull.
  const threshold = height === undefined ? 80 : Math.min(150, height * .3);
  const velocity = distance / Math.max(1, elapsedMs);
  return height === undefined ? distance >= threshold || (distance >= 20 && velocity >= .4)
    : distance >= 32 && (distance >= threshold || velocity > .55);
}

/** Bind only to the grip. Native scrolling, selection and zoom belong to the content. */
export function useSheetDrag(sheet: RefObject<HTMLElement>, onClose: () => void,
  { tall = false, disabled = false } = {}) {
  const drag = useRef<{
    id: number; x: number; y: number; time: number; offset: number; height?: number; reset: () => void;
  } | null>(null);
  useLayoutEffect(() => () => drag.current?.reset(), [disabled]);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    const el = sheet.current;
    if (!el || disabled || drag.current || !e.isPrimary || e.button !== 0) return;
    const grip = e.currentTarget;
    const id = e.pointerId;
    grip.setPointerCapture(id);
    // Pick up an interrupted return at the current position.
    const transform = getComputedStyle(el).transform;
    const offset = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
    const listeners = new AbortController();
    const reset = () => {
      drag.current = null;
      listeners.abort();
      if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
      delete el.dataset.dragging;
      el.style.transition = '';
      el.style.transform = '';
    };
    drag.current = { id, x: e.clientX, y: e.clientY, time: e.timeStamp, offset, height: tall ? el.offsetHeight : undefined, reset };
    window.addEventListener('pointerdown', event => { if (event.pointerId !== id) reset(); },
      { signal: listeners.signal, capture: true });
    window.addEventListener('blur', reset, { signal: listeners.signal });
    window.addEventListener('resize', reset, { signal: listeners.signal });
    el.getAnimations().forEach(animation => animation.cancel());
    el.dataset.dragging = '';
    el.style.transition = 'none';
    el.style.transform = `translateY(${offset}px)`;
  };

  const onPointerMove = (e: PointerEvent) => {
    const start = drag.current;
    if (!sheet.current || start?.id !== e.pointerId) return;
    const delta = e.clientY - start.y;
    if (Math.abs(e.clientX - start.x) > Math.max(10, Math.abs(delta))) return start.reset();
    const y = delta + start.offset;
    // Upward travel approaches 16px, without a hard stop.
    const offset = y < 0 ? y / (4 - y / 16) : y;
    sheet.current.style.transform = `translateY(${offset}px)`;
  };

  const finish = (e: PointerEvent) => {
    const start = drag.current;
    if (start?.id !== e.pointerId) return;
    start.reset();
    if (e.type === 'pointerup' && shouldDismissSheet(e.clientY - start.y, e.timeStamp - start.time, start.height)) onClose();
  };

  return { onPointerDown, onPointerMove, onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish };
}
