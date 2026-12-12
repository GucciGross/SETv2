import { useRef, type PointerEvent, type RefObject } from 'react';

export function shouldDismissSheet(distance: number, elapsedMs: number) {
  // A short flick counts, but a tap or a slow adjustment never does.
  return distance >= 80 || (distance >= 20 && distance / Math.max(1, elapsedMs) >= 0.4);
}

/** Attach only to the touch-none grip. The sheet body owns its native scrolling. */
export function useSheetDrag(sheet: RefObject<HTMLElement>, onClose: () => void) {
  const drag = useRef<{ id: number; y: number; time: number; offset: number } | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    const el = sheet.current;
    if (!el || drag.current || !e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    // An interrupted return should pick up where the user grabbed it.
    const transform = getComputedStyle(el).transform;
    const offset = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
    drag.current = { id: e.pointerId, y: e.clientY, time: e.timeStamp, offset };
    el.getAnimations().forEach(animation => animation.cancel());
    el.style.transition = 'none';
    el.style.transform = `translateY(${offset}px)`;
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const start = drag.current;
    if (!sheet.current || start?.id !== e.pointerId) return;
    const dy = e.clientY - start.y + start.offset;
    const offset = dy >= 0 ? dy : -Math.sqrt(-dy);
    sheet.current.style.transform = `translateY(${offset}px)`;
  };

  const finish = (e: PointerEvent<HTMLElement>) => {
    const start = drag.current;
    if (!sheet.current || start?.id !== e.pointerId) return;
    drag.current = null;
    sheet.current.style.transition = '';
    sheet.current.style.transform = '';
    if (e.type === 'pointerup' && shouldDismissSheet(e.clientY - start.y, e.timeStamp - start.time)) onClose();
  };

  return { onPointerDown, onPointerMove, onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish };
}
