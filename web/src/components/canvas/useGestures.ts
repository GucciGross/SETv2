import { useRef, useState, type PointerEvent, type RefObject } from 'react';
import { clamp, zoom, type Board, type Frame, type Item, type Point, type View } from './model';
import { draw, groupOf, inkPath, translate, withItems } from './drawing';

type Tool = 'select' | 'draw' | 'hand' | 'multi';
type Drag = {
  pointer: number;
  start: Point;
  view: View;
  item?: Item | Frame;
  board: Board;
  ink?: Point[];
  selection: Item[];
  add: boolean;
};
type Pinch = { mid: Point; distance: number; view: View };
type Props = {
  board: Board;
  view: View;
  stage: RefObject<HTMLDivElement>;
  author: boolean;
  busy: boolean;
  items: Item[];
  selected: Item[];
  setBoard: (next: Board) => void;
  setView: (v: View) => void;
  edit: (next: Board, previous?: Board) => void;
  choose: (ids: string[]) => void;
  error: (message: string) => void;
};

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function pivot(a: Point, b: Point) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function useGestures(p: Props) {
  const { board, stage, view, author, choose, setBoard, setView, edit } = p;
  const drag = useRef<Drag>();
  const ink = useRef<SVGPathElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const pinch = useRef<Pinch>();
  const [tool, setTool] = useState<Tool>('select');
  const [snap, setSnap] = useState(false);
  const [color, setColor] = useState('#223850');
  const [weight, setWeight] = useState(4);

  function point(e: PointerEvent) {
    const rect = stage.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function group(item: Item) {
    return p.selected.some((o) => o.id === item.id) ? p.selected : groupOf(item, p.items);
  }
  function pick(item: Item, add = false) {
    const batch = groupOf(item, p.items).map((o) => o.id);
    const before = p.selected.map((o) => o.id);
    choose(
      !add
        ? batch
        : before.includes(item.id)
          ? before.filter((id) => !batch.includes(id))
          : [...before, ...batch],
    );
  }
  function moved(
    base: Board,
    item: Item | Frame,
    dx: number,
    dy: number,
    selection: Item[] = [],
    grid = false,
  ) {
    const x = grid ? Math.round((item.x + dx) / 16) * 16 - item.x : dx;
    const y = grid ? Math.round((item.y + dy) / 16) * 16 - item.y : dy;
    if ('kind' in item) return withItems(base, translate(selection.length ? selection : group(item), x, y));
    return {
      ...base,
      frames: base.frames.map((f) =>
        f.id === item.id ? { ...f, x: clamp(item.x + x, -1e6, 1e6), y: clamp(item.y + y, -1e6, 1e6) } : f,
      ),
    };
  }
  function cancel() {
    const d = drag.current;
    if (d) {
      setBoard(d.board);
      setView(d.view);
    }
    if (pinch.current) setView(pinch.current.view);
    ink.current?.removeAttribute('d');
    pointers.current.clear();
    pinch.current = undefined;
    drag.current = undefined;
  }
  function start(e: PointerEvent, item?: Item | Frame) {
    e.stopPropagation();
    if (p.busy || (e.button !== 0 && e.button !== 1) || pointers.current.size >= 2) return;
    const start = point(e);
    pointers.current.set(e.pointerId, start);
    // Capture on the stage for drawing. A tap on a page in select mode
    // still gets native focus, a double click and keyboard navigation.
    const pen = tool === 'draw' && author && e.button === 0;
    (pen ? stage.current! : e.currentTarget).setPointerCapture(e.pointerId);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (drag.current) setBoard(drag.current.board);
      ink.current?.removeAttribute('d');
      pinch.current = { mid: pivot(a, b), distance: Math.max(1, distance(a, b)), view };
      drag.current = undefined;
      return;
    }
    const target = tool === 'hand' || pen || e.button === 1 ? undefined : item;
    drag.current = {
      pointer: e.pointerId,
      start,
      view,
      item: target,
      board,
      ink: pen ? [start] : undefined,
      add: tool === 'multi' || e.shiftKey || e.ctrlKey || e.metaKey,
      selection: target && 'kind' in target ? group(target) : [],
    };
  }
  function move(e: PointerEvent, end = false) {
    if (!pointers.current.has(e.pointerId)) return;
    const pos = point(e);
    pointers.current.set(e.pointerId, pos);
    const gesture = pinch.current;
    if (gesture) {
      if (end) {
        pointers.current.clear();
        pinch.current = undefined;
        return;
      }
      const [a, b] = [...pointers.current.values()];
      const v = zoom(gesture.view, gesture.mid, distance(a, b) / gesture.distance);
      const mid = pivot(a, b);
      setView({ ...v, x: v.x + mid.x - gesture.mid.x, y: v.y + mid.y - gesture.mid.y });
      return;
    }
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    if (end) {
      drag.current = undefined;
      pointers.current.delete(e.pointerId);
    }
    if (d.ink) {
      if (distance(d.ink.at(-1)!, pos) >= 1.2 || end) d.ink.push(pos);
      if (d.ink.length > 2048) d.ink = d.ink.filter((_, i) => i % 2 === 0);
      if (!end) {
        ink.current?.setAttribute('d', inkPath(d.ink.map((o) => [o.x, o.y])));
        return;
      }
      ink.current?.removeAttribute('d');
      const item = draw(
        d.ink.map((o) => ({ x: (o.x - d.view.x) / d.view.k, y: (o.y - d.view.y) / d.view.k })),
        color,
        weight,
      );
      if (item.width > 4096 || item.height > 4096 || Math.abs(item.x) > 1e6 || Math.abs(item.y) > 1e6) {
        p.error('This drawing is outside the canvas limits. Zoom in or draw a shorter stroke.');
        return;
      }
      edit(withItems(d.board, [item]), d.board);
      return;
    }
    const dx = pos.x - d.start.x,
      dy = pos.y - d.start.y;
    if (Math.hypot(dx, dy) < 3) {
      if (end) {
        setBoard(d.board);
        if (d.item && 'kind' in d.item) pick(d.item, d.add);
        else if (tool !== 'hand') choose(d.item ? [d.item.id] : []);
      }
      return;
    }
    if (!end && !e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
    if (d.item && author) {
      const next = moved(d.board, d.item, dx / d.view.k, dy / d.view.k, d.selection, snap && !e.altKey);
      if (next.objects.length > 500) {
        p.error('Remove an object before moving another page.');
        return;
      }
      if (end) {
        edit(next, d.board);
        choose(d.selection.length ? d.selection.map((o) => o.id) : [d.item.id]);
      } else setBoard(next);
    } else setView({ ...d.view, x: d.view.x + dx, y: d.view.y + dy });
  }
  return {
    tool,
    setTool,
    snap,
    setSnap,
    color,
    setColor,
    weight,
    setWeight,
    start,
    move,
    cancel,
    ink,
    drag,
    pick,
    moved,
    lost(e: PointerEvent) {
      if (e.target === e.currentTarget && pointers.current.has(e.pointerId)) cancel();
    },
  };
}
