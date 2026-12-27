import type { Space } from '../stores/app';

export interface Part {
  node: string;
  name?: string;
  linkedPageId?: string | null;
}

export interface RobotLink {
  name: string;
  linkedPageId?: string | null;
  visual?: {
    geometry: { type: string; size?: string; radius?: string; length?: string };
    origin?: { xyz?: string; rpy?: string };
    material?: { color?: string; name?: string };
  };
}

export interface Joint {
  name: string;
  type: string;
  parent: string;
  child: string;
  origin?: { xyz?: string; rpy?: string };
  axis?: string;
  limit?: { lower?: string; upper?: string };
}

export type Robot = { links: RobotLink[]; joints: Joint[] };
export interface Model {
  id: string;
  space_id: string;
  name: string;
  kind: 'urdf' | 'gltf' | 'stl' | 'obj' | 'step';
  file_size: number;
  parts: Part[] | Robot;
}

export function canEditModels(space?: Space) {
  return space?.role === 'owner' || space?.role === 'editor' || !!space?.permissions?.includes('models3d');
}

export function modelParts(parts: Model['parts']): Part[] {
  if (Array.isArray(parts)) return parts;
  return parts.links.map(({ name, linkedPageId }) => ({ node: name, name, linkedPageId }));
}

/** Auto-link only unique, exact page names. Leave ambiguous and manual links for review. */
export function matchParts(parts: Part[], pages: { id: string; title: string }[]) {
  const byTitle = new Map<string, string | null>();
  for (const page of pages) {
    const key = page.title.trim().toLowerCase();
    byTitle.set(key, byTitle.has(key) ? null : page.id);
  }
  return parts.map(part => {
    const match = byTitle.get((part.name || part.node).trim().toLowerCase());
    return !part.linkedPageId && match ? { ...part, linkedPageId: match } : part;
  });
}
