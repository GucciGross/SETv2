import { uuid } from '../../lib/utils';

export type Point = { x: number; y: number };
export type Box = Point & { width: number; height: number };
export type Frame = Point & { id: string; width: number; title: string; notes: string; activityId?: string };
export type Resource = { kind:'page'|'issue'|'activity'; id:string };
export type Item = Box & { id: string; groupId?:string; resource?:Resource } & (
  | { kind:'stroke'; alt:string; color:string; weight:number; points:[number,number][] }
  | { kind: 'page'; pageId: string }
  | { kind: 'image'; fileId: string; alt: string }
  | { kind: 'text'; text: string; color: string; size: number }
  | { kind: 'rectangle' | 'ellipse'; color: string }
);
export type Edge = { source: string; target: string };
// Clip the center line at both outlines. The same geometry is used for the
// live board and illustrations so connectors never strike through labels.
export function connector(a: Item, b: Item) {
  const x = a.x + a.width / 2, y = a.y + a.height / 2;
  const dx = b.x + b.width / 2 - x, dy = b.y + b.height / 2 - y;
  const length = Math.hypot(dx,dy);
  if (!length) return null;
  function reach(item: Item) {
    const u = Math.abs(2 * dx / item.width), v = Math.abs(2 * dy / item.height);
    return 1 / (item.kind === 'ellipse' ? Math.hypot(u,v) : Math.max(u,v));
  }
  const start = reach(a), end = reach(b), gap = 1 - start - end;
  if (gap <= 0) return null;
  const pad = Math.min(4 / length,gap / 5);
  return {
    x1: x + (start + pad) * dx, y1: y + (start + pad) * dy,
    x2: x + (1 - end - pad) * dx, y2: y + (1 - end - pad) * dy,
  };
}
export type Board = { format: 1; objects: Item[]; frames: Frame[]; links: Edge[] };
export type Snapshot = { version: number; board: Board };
export type Page = { id: string; title: string; icon: string | null; editionUrl?: string | null };
export const pageUrl = (space: string, page: Page) => page.editionUrl ?? `/app/space/${space}/page/${page.id}`;
export type Graph = { nodes: Page[]; edges: Edge[] };
export type View = Point & { k: number };
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(n)));
export const frameBox = (f: Frame): Box => ({ ...f, height: f.width * 9 / 16 });

export function label(o: Item, pages: Map<string, Page>): string {
  switch (o.kind) {
    case 'page': return pages.get(o.pageId)?.title || 'Unavailable page';
    case 'image': return o.alt || 'Image';
    case 'stroke': return o.alt || 'Drawing';
    case 'text': return o.text || 'Text';
    default: return o.kind + ' ' + o.color;
  }
}

export function intersects(a: Box, b: Box) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

// The old browser layout is a private hint for the first view. Never submit
// localStorage data as board content. Only a placed card becomes shared.
export function pageCards(pages: Page[], { board, version }: Snapshot, legacy: string | null, columns = 4): Item[] {
  let stored: Record<string, Point> = {};
  if (!version && legacy) {
    try { stored = JSON.parse(legacy) ?? {}; } catch { /* ignore damaged browser storage */ }
  }
  const used = new Set(board.objects.flatMap(o => o.kind === 'page' ? [o.pageId] : []));
  const ids = new Set([...board.objects, ...board.frames].map(o => o.id));
  const top = Math.max(0, ...board.frames.map(f => f.y + frameBox(f).height + 100),
    ...board.objects.map(o => o.y + o.height + 100));
  return pages.filter(p => !used.has(p.id)).map((p, i) => {
    const hint = stored[p.id];
    const position = Number.isFinite(hint?.x) && Number.isFinite(hint?.y)
      ? { x: clamp(hint.x, -1e6, 1e6), y: clamp(hint.y, -1e6, 1e6) }
      : { x: (i % columns) * 234, y: Math.round(top) + Math.floor(i / columns) * 94 };
    return { kind: 'page', id: ids.has(p.id) ? uuid() : p.id, pageId: p.id, ...position, width: 204, height: 60 };
  });
}

/** Only new objects get an open spot. Dragging still allows intentional layering. */
export function openSpot(box: Box, occupied: Box[]): Point {
  const gap = 20;
  const area = { ...box, x: box.x - gap, y: box.y - gap, width: box.width + gap * 2, height: box.height + gap * 2 };
  // Search the strip under the cursor, skipping whole occupied intervals.
  const strip = occupied.filter(item => item.x < area.x + area.width && item.x + item.width > area.x)
    .sort((a, b) => a.y - b.y);
  for (const item of strip) {
    if (intersects(item, area)) area.y = item.y + item.height;
  }
  return { x: box.x, y: clamp(area.y + gap, -1e6, 1e6) };
}

export function bounds(boxes: Box[]): Box {
  if (!boxes.length) return { x: 0, y: 0, width: 960, height: 540 };
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const b of boxes) {
    x = Math.min(x, b.x); y = Math.min(y, b.y);
    right = Math.max(right, b.x + b.width); bottom = Math.max(bottom, b.y + b.height);
  }
  return { x, y, width: right - x, height: bottom - y };
}

export function fit(box: Box, w: number, h: number, pad = 40, max = 1.25): View {
  const k = Math.max(.001, Math.min(max, (w - 2 * pad) / box.width, (h - 2 * pad) / box.height));
  return { k, x: (w - box.width * k) / 2 - box.x * k, y: (h - box.height * k) / 2 - box.y * k };
}

// Follow a link in context when the whole frame is readable. On a small
// viewport, prioritize the selected card. Fit selection always stays precise.
export function linkedView(item: Box, frames: Frame[], width: number, height: number): View {
  const frame = frames.map(frameBox).filter(f => f.x <= item.x && f.y <= item.y &&
    f.x + f.width >= item.x + item.width && f.y + f.height >= item.y + item.height)
    .sort((a, b) => a.width - b.width)[0];
  const scene = frame && fit(frame, width, height);
  return scene && scene.k >= 0.95 ? scene : fit(item, width, height);
}

export function zoom(view: View, pivot: Point, factor: number): View {
  const k = Math.min(4, Math.max(.02, view.k * factor));
  return { k, x: pivot.x - (pivot.x - view.x) * k / view.k, y: pivot.y - (pivot.y - view.y) * k / view.k };
}

export function putItem(board: Board, item: Item): Board {
  const exists = board.objects.some(o => o.id === item.id);
  return { ...board, objects: exists ? board.objects.map(o => o.id === item.id ? item : o) : [...board.objects, item] };
}

export function remove(board: Board, id: string): Board {
  return { ...board, frames: board.frames.filter(f => f.id !== id), objects: board.objects.filter(o => o.id !== id),
    links: board.links.filter(e => e.source !== id && e.target !== id) };
}

export function reorder<T extends { id: string }>(items: T[], id: string, delta: 1 | -1): T[] {
  const index = items.findIndex(o => o.id === id);
  if (index < 0 || !items[index + delta]) return items;
  const next = [...items];
  [next[index], next[index + delta]] = [next[index + delta], next[index]];
  return next;
}

// A two-frame study built entirely from editable shapes and text. Local until Save.
export function colorStudy(): Board {
  const objects: Item[] = [];
  const ink = '#223850', clay = '#db5238', sun = '#f8be42', paper = '#f8f2de';
  const frames = ['A warm horizon', 'After dusk'].map((title, i) => {
    const left = i * 1050;
    function shape(kind: 'rectangle' | 'ellipse', x: number, y: number, width: number, height: number, color: string) {
      objects.push({ id: uuid(), kind, x: x + left, y, width, height, color });
    }
    const sky = i ? ink : sun, sea = i ? '#236883' : clay;
    shape('rectangle', 0, 0, 960, 540, sky);
    shape('ellipse', i ? 580 : 145, 76, 230, 230, i ? paper : clay);
    shape('rectangle', 0, 274, 960, 266, sea);
    shape('ellipse', 585, 215, 370, 120, i ? '#13475e' : ink);
    shape('rectangle', 580, 274, 380, 92, sea);
    shape('rectangle', 0, 392, 960, 148, paper);
    objects.push({ kind: 'text', id: uuid(), x: left + 38, y: 412, width: 820, height: 55, color: ink, size: 36, text: title },
      { kind: 'text', id: uuid(), x: left + 40, y: 470, width: 890, height: 60, color: ink, size: 23,
        text: i ? 'Paint the same place from memory with three cool colors.' : 'Where does your eye land first? Follow the edge of the water.' });
    return { id: uuid(), x: left, y: 0, width: 960, title, notes: i ? 'Compare the two skies.' : 'Pause before revealing the next palette.' };
  });
  return { format: 1, objects, frames, links: [] };
}
