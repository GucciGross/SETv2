import { uuid } from '../../lib/utils';
import type { Snapshot } from './model';

// A tab owns its copy. An unrelated save in a second tab cannot erase it.
export function canvasDraft(user: string, space: string) {
  const prefix = 'set_canvas_draft:' + user + ':' + space + ':';
  const key = prefix + uuid();
  function list() {
    const drafts: { key: string; time: number; version: number }[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        if (!k.startsWith(prefix) || k === key) continue;
        const data = JSON.parse(localStorage.getItem(k) ?? 'null');
        if (data && Number.isInteger(data.version) && data.board?.format === 1)
          drafts.push({ key: k, time: data.time, version: data.version });
      }
    } catch {
      /* Browser storage is optional. */
    }
    return drafts.sort((a, b) => b.time - a.time);
  }
  function load(k: string): Snapshot | undefined {
    if (!k.startsWith(prefix)) return;
    try {
      const data: Snapshot = JSON.parse(localStorage.getItem(k) ?? 'null');
      const b = data?.board;
      if (
        b?.format !== 1 ||
        !Array.isArray(b.frames) ||
        !Array.isArray(b.objects) ||
        !Array.isArray(b.links) ||
        b.objects.length > 500 ||
        b.frames.length > 100 ||
        b.links.length > 1000
      )
        return;
      const id = (s: string) => /^[a-f0-9-]{36}$/.test(s);
      if ([...b.objects, ...b.frames].some((o) => !id(o.id) || !Number.isFinite(o.x + o.y + o.width))) return;
      if (
        b.objects.some(
          (o) =>
            (o.kind === 'image' && !id(o.fileId)) ||
            (o.kind === 'page' && !id(o.pageId)) ||
            (o.resource && !id(o.resource.id)) ||
            (o.kind === 'stroke' && !Array.isArray(o.points)),
        )
      )
        return;
      if (b.frames.some((f) => f.activityId && !id(f.activityId))) return;
      return data;
    } catch {
      return;
    }
  }
  function save(data: Snapshot) {
    try {
      localStorage.setItem(key, JSON.stringify({ ...data, time: Date.now() }));
      return true;
    } catch {
      return false;
    }
  }
  function clear(k = key) {
    if (!k.startsWith(prefix)) return;
    try {
      localStorage.removeItem(k);
    } catch {
      /* No persistence available. */
    }
  }
  return { key, save, list, load, clear };
}
