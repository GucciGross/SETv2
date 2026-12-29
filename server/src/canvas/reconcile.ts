import { isDeepStrictEqual as equal } from 'node:util';
import { ContentError } from '../learning/editions.js';
import { board as schema, type Canvas, type Change, type Patch } from './model.js';

type Board = Canvas['board'];
type Element = Board['objects'][number] | Board['frames'][number];
type Link = Board['links'][number];
const key = (e: Link) => [e.source, e.target].sort().join(':');
const lookup = <T extends Element>(list: T[]) => new Map(list.map((o) => [o.id, o]));
const edges = (list: Link[]) => new Map(list.map((e) => [key(e), e]));
function invalid(message: string): never {
  throw new ContentError(422, message);
}
function conflict(id: string, field: string): never {
  throw new ContentError(
    409,
    `Canvas conflict on ${id} (${field}). Compare this object with the latest version.`,
  );
}

export function validate(data: unknown): Board {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    invalid(
      issue.code === 'custom' && !issue.path.length
        ? issue.message
        : 'Check the canvas field ' + issue.path.join('.') + '.',
    );
  }
  if (Buffer.byteLength(JSON.stringify(parsed.data)) > 1024 * 1024)
    throw new ContentError(413, 'Canvas data exceeds 1 MiB.');
  return parsed.data;
}

export function propose(base: Board, p: Patch): Board {
  const removed = new Set(p.remove);
  const seen = new Set(removed);
  const existing = lookup<Element>([...base.objects, ...base.frames]);
  for (const id of removed)
    if (!existing.has(id)) invalid('Remove only objects or frames in the specified version.');
  function put<T extends Element>(list: T[], incoming: T[] = [], order?: string[]) {
    const map = lookup(list.filter((o) => !removed.has(o.id)));
    for (const o of incoming) {
      const before = existing.get(o.id);
      if (
        seen.has(o.id) ||
        (before && ('kind' in before ? before.kind : 'frame') !== ('kind' in o ? o.kind : 'frame'))
      )
        invalid('Each object keeps its type and can be changed only once in a patch.');
      seen.add(o.id);
      map.set(o.id, o);
    }
    if (!order) return [...map.values()];
    if (order.length !== map.size || new Set(order).size !== map.size || order.some((id) => !map.has(id)))
      invalid('Include each remaining ID once when setting the order.');
    return order.map((id) => map.get(id)!);
  }
  const links = edges(base.links);
  for (const e of p.disconnect ?? [])
    if (!links.delete(key(e))) invalid('That connector is missing from this version.');
  return validate({
    format: 1,
    objects: put(base.objects, p.objects, p.layers),
    frames: put(base.frames, p.frames, p.sequence),
    links: [
      ...[...links.values()].filter((e) => !removed.has(e.source) && !removed.has(e.target)),
      ...(p.connect ?? []),
    ],
  });
}

const fields = (a: Element, b: Element) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => !equal(Reflect.get(a, k), Reflect.get(b, k)))
    .sort();

export function changes(before: Board, after: Board) {
  const out: Change[] = [];
  for (const list of ['objects', 'frames'] as const) {
    const a = lookup<Element>(before[list]),
      b = lookup<Element>(after[list]);
    for (const id of a.keys()) if (!b.has(id)) out.push({ id, action: 'removed', fields: [] });
    const common = [...a.keys()].filter((id) => b.has(id));
    let i = 0;
    for (const [id, o] of b) {
      const old = a.get(id);
      if (!old) {
        out.push({ id, action: 'added', fields: Object.keys(o).sort() });
        continue;
      }
      const diff = fields(old, o);
      if (diff.length) out.push({ id, action: 'edited', fields: diff });
      if (common[i++] !== id)
        out.push({ id, action: 'moved', fields: [list === 'objects' ? 'layers' : 'sequence'] });
    }
  }
  const a = edges(before.links),
    b = edges(after.links);
  for (const [k, e] of a)
    if (!b.has(k)) out.push({ id: e.source, target: e.target, action: 'disconnected', fields: [] });
  for (const [k, e] of b)
    if (!a.has(k)) out.push({ id: e.source, target: e.target, action: 'connected', fields: [] });
  return out;
}

// Compare three immutable views. An object missing from both the base and the
// proposed version was created by someone else. It must survive this patch.
function mergeList<T extends Element>(base: T[], desired: T[], current: T[]): T[] {
  const old = lookup(base),
    ours = lookup(desired),
    live = lookup(current);
  for (const [id, b] of old) {
    const o = ours.get(id),
      c = live.get(id);
    if (equal(o, b) || equal(o, c)) continue;
    if (!o) {
      if (!equal(c, b)) conflict(id, 'removal');
      live.delete(id);
    } else {
      if (!c) conflict(id, 'removed');
      const next = { ...c };
      for (const field of fields(b, o)) {
        const value = Reflect.get(o, field);
        if (!equal(Reflect.get(c, field), Reflect.get(b, field)) && !equal(Reflect.get(c, field), value))
          conflict(id, field);
        if (value === undefined) Reflect.deleteProperty(next, field);
        else Reflect.set(next, field, value);
      }
      live.set(id, next);
    }
  }
  for (const [id, o] of ours)
    if (!old.has(id)) {
      if (live.has(id) && !equal(live.get(id), o)) conflict(id, 'new object');
      live.set(id, o);
    }
  const sequence = (list: T[]) => list.filter((o) => live.has(o.id) && old.has(o.id)).map((o) => o.id);
  const a = sequence(base),
    b = sequence(desired),
    c = sequence(current);
  const append = [...live.keys()].filter((id) => ours.has(id));
  const order = desired.map((o) => o.id).filter((id) => live.has(id));
  if (
    !equal(a, b) ||
    !equal(
      order.filter((id) => !old.has(id) || a.includes(id)),
      [...b, ...order.filter((id) => !old.has(id))],
    )
  ) {
    if (!equal(c, a) && !equal(c, b)) conflict(b.find((id, i) => id !== c[i]) ?? 'layer', 'order');
    // Preserve remote additions in their slots. Reorder only the IDs we own.
    const indexes = new Map(append.map((id, i) => [id, i]));
    return [...live.keys()].map((id) => live.get(indexes.has(id) ? order[indexes.get(id)!] : id)!);
  }
  return [...live.values()];
}

export function reconcile(base: Board, ours: Board, current: Board): Board {
  if (equal(base, current)) return ours;
  const objects = mergeList(base.objects, ours.objects, current.objects);
  const frames = mergeList(base.frames, ours.frames, current.frames);
  const ids = new Set(objects.map((o) => o.id));
  const original = edges(base.links),
    desired = edges(ours.links),
    links = edges(current.links);
  for (const k of original.keys()) if (!desired.has(k)) links.delete(k);
  for (const [k, e] of desired) if (!original.has(k)) links.set(k, e);
  for (const e of links.values())
    for (const id of [e.source, e.target]) if (!ids.has(id)) conflict(id, 'connector');
  return validate({ format: 1, objects, frames, links: [...links.values()] });
}
