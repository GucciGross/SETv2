import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { drawStill, maskStill, type Mask, type Still } from '../lib/windowRecorder';

type Point = { x: number; y: number };
function point(e: PointerEvent<HTMLCanvasElement>): Point {
  const c = e.currentTarget;
  const box = c.getBoundingClientRect();
  return {
    x: Math.min(c.width, Math.max(0, (e.clientX - box.left) * c.width / box.width)),
    y: Math.min(c.height, Math.max(0, (e.clientY - box.top) * c.height / box.height)),
  };
}
function rectangle(a: Point, b: Point) {
  const x = Math.floor(Math.min(a.x, b.x)), y = Math.floor(Math.min(a.y, b.y));
  return { x, y, width: Math.ceil(Math.max(a.x, b.x)) - x, height: Math.ceil(Math.max(a.y, b.y)) - y };
}

export function DemonstrationFrame({ frame, label, replace }: {
  frame: Still; label: string; replace?: (frame: Still) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const start = useRef<{ point: Point; pointer: number }>();
  const [area, setArea] = useState<Mask>();
  const [error, report] = useState('');
  useLayoutEffect(() => {
    const node = canvas.current!;
    drawStill(frame, node);
    return () => { node.width = node.height = 0; };
  }, [frame.rgb, frame.width, frame.height]);
  function blackOut(area: Mask) {
    try {
      const next = maskStill(frame, area);
      replace?.(next);
      report('');
    } catch (err) { report((err as Error).message); }
  }
  function reset() { start.current = undefined; setArea(undefined); }
  return <div className="space-y-2 min-w-0">
    <div className="relative w-fit max-w-full overflow-hidden rounded-lg border border-set-border">
      <canvas ref={canvas} role="img" aria-label={label} className={'block max-w-full h-auto ' + (replace ? 'cursor-crosshair touch-none' : '')}
        onPointerDown={e => {
          if (!replace || !e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = { point: point(e), pointer: e.pointerId };
        }}
        onPointerMove={e => {
          if (start.current?.pointer === e.pointerId) setArea(rectangle(start.current.point, point(e)));
        }}
        onPointerUp={e => {
          if (start.current?.pointer !== e.pointerId) return;
          const box = rectangle(start.current.point, point(e));
          reset();
          if (box.width && box.height) blackOut(box);
        }} onPointerCancel={reset} onLostPointerCapture={reset}/>
      {area && <div className="absolute pointer-events-none bg-black ring-1 ring-white" style={{
        top: 100 * area.y / frame.height + '%', left: 100 * area.x / frame.width + '%',
        width: 100 * area.width / frame.width + '%', height: 100 * area.height / frame.height + '%',
      }} />}
    </div>
    {replace && <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-set-dim">Drag to black out an area permanently.</p>
      <button type="button" className="set-btn text-xs" onClick={() => blackOut({
        x: 0, y: 0, width: frame.width, height: Math.ceil(frame.height / 5),
      })}>Hide top fifth</button>
    </div>}
    {!!frame.masks.length && <p className="text-xs text-set-dim" role="status">{frame.masks.length === 1
      ? '1 redacted area' : frame.masks.length + ' redacted areas'}</p>}
    {error && <p className="text-set-err text-sm" role="alert">{error}</p>}
  </div>;
}
