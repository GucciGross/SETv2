import { uuid } from '../../lib/utils';
import { bounds, clamp, type Board, type Item, type Point, type Edge } from './model';

type Stroke = Extract<Item, { kind: 'stroke' }>;
export function draw(points: Point[], color: string, weight: number): Stroke {
  const radius = weight / 2 + 1;
  const left = Math.floor(Math.min(...points.map((p) => p.x)) - radius);
  const top = Math.floor(Math.min(...points.map((p) => p.y)) - radius);
  const width = Math.max(32, Math.ceil(Math.max(...points.map((p) => p.x)) + radius - left));
  const height = Math.max(32, Math.ceil(Math.max(...points.map((p) => p.y)) + radius - top));
  const samples = points.map(
    (p) =>
      [clamp(((p.x - left) * 4096) / width, 0, 4096), clamp(((p.y - top) * 4096) / height, 0, 4096)] as [
        number,
        number,
      ],
  );
  if (samples.length === 1) samples.push([...samples[0]]);
  return {
    kind: 'stroke',
    id: uuid(),
    color,
    weight,
    alt: '',
    x: left,
    y: top,
    width,
    height,
    points: samples,
  };
}

export function inkPath(points: [number, number][], w = 4096, h = 4096) {
  if (!points.length) return '';
  const xs = w / 4096,
    ys = h / 4096;
  let d = 'M' + points[0][0] * xs + ' ' + points[0][1] * ys;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i],
      [nx, ny] = points[i + 1];
    d += ' Q' + x * xs + ' ' + y * ys + ' ' + ((x + nx) * xs) / 2 + ' ' + ((y + ny) * ys) / 2;
  }
  const last = points[points.length - 1];
  return d + ' L' + last[0] * xs + ' ' + last[1] * ys;
}

export function groupOf(item: Item, items: Item[]) {
  return item.groupId ? items.filter((o) => o.groupId === item.groupId) : [item];
}
export function grouped(items: Item[]) {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = item.groupId ? 'group:' + item.groupId : item.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  return [...groups.values()];
}

export function withItems(board: Board, items: Item[]) {
  const byId = new Map(items.map((o) => [o.id, o]));
  const objects = board.objects.map((o) => {
    const next = byId.get(o.id);
    byId.delete(o.id);
    return next ?? o;
  });
  return { ...board, objects: objects.concat([...byId.values()]) };
}
export function translate(items: Item[], dx: number, dy: number) {
  const x = clamp(dx, -1e6 - Math.min(...items.map((o) => o.x)), 1e6 - Math.max(...items.map((o) => o.x)));
  const y = clamp(dy, -1e6 - Math.min(...items.map((o) => o.y)), 1e6 - Math.max(...items.map((o) => o.y)));
  return items.map((o) => ({ ...o, x: o.x + x, y: o.y + y }));
}
export function align(items: Item[], axis: 'x' | 'y', fraction: number) {
  const size = axis === 'x' ? 'width' : 'height';
  const anchor = (box: ReturnType<typeof bounds>) => box[axis] + box[size] * fraction;
  const target = anchor(bounds(items));
  return grouped(items).flatMap((unit) => {
    const delta = target - anchor(bounds(unit));
    return translate(unit, axis === 'x' ? delta : 0, axis === 'y' ? delta : 0);
  });
}
export function duplicate(board: Board, items: Item[]) {
  const ids = new Map(items.map((o) => [o.id, uuid()]));
  const groups = new Map(items.map((o) => [o.groupId, uuid()]));
  const copies = translate(items, 24, 24).map((o) => ({
    ...o,
    id: ids.get(o.id)!,
    groupId: o.groupId ? groups.get(o.groupId) : undefined,
  }));
  const links = board.links.flatMap((e) =>
    ids.has(e.source) && ids.has(e.target) ? [{ source: ids.get(e.source)!, target: ids.get(e.target)! }] : [],
  );
  return {
    copies,
    board: { ...board, objects: [...board.objects, ...copies], links: [...board.links, ...links] },
  };
}
export function erase(board: Board, items: Item[]) {
  const ids = new Set(items.map((o) => o.id));
  return {
    ...board,
    objects: board.objects.filter((o) => !ids.has(o.id)),
    links: board.links.filter((e) => !ids.has(e.source) && !ids.has(e.target)),
  };
}

// Build a delta against the saved revision, never against a newer remote copy.
export function canvasPatch(base: Board, desired: Board) {
  const old = new Map([...base.objects, ...base.frames].map((o) => [o.id, o]));
  const ids = new Set([...desired.objects, ...desired.frames].map((o) => o.id));
  const changed = (o: Item | Board['frames'][number]) => JSON.stringify(old.get(o.id)) !== JSON.stringify(o);
  const links = (a: Edge[], b: Edge[]) => {
    const key = (e: Edge) => [e.source, e.target].sort().join(':');
    const other = new Set(b.map(key));
    return a.filter((e) => !other.has(key(e)));
  };
  return {
    objects: desired.objects.filter(changed),
    frames: desired.frames.filter(changed),
    remove: [...old.keys()].filter((id) => !ids.has(id)),
    connect: links(desired.links, base.links),
    disconnect: links(base.links, desired.links),
    layers: desired.objects.map((o) => o.id),
    sequence: desired.frames.map((o) => o.id),
  };
}
