import { z } from 'zod';
import { workspaceLink } from './workspaceLink';

export const briefTools = ['prepare_my_tasks', 'list_my_tasks', 'search_workspace', 'read_page', 'search_knowledge'];

const source = z.object({
  id: z.uuid(), title: z.string(), excerpt: z.string(), url: z.string(),
});
const reference = z.discriminatedUnion('kind', [
  source.extend({ kind: z.literal('page') }),
  source.extend({ kind: z.literal('notebook'), sourceId: z.uuid(), chunkId: z.uuid(), source: z.string() }),
]);
const brief = z.object({
  myTasksUrl: z.string(),
  practice: z.unknown().optional(),
  practiceKey: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  priorities: z.array(z.object({
    kind: z.enum(['page', 'path', 'edition']), title: z.string(), url: z.string(),
    lesson: z.string().nullable().optional(), page: z.string().optional(),
    due: z.iso.date().nullable(), reference: reference.nullable(),
  })).max(3),
});

// Only show a successful test for the selected workspace, with canonical
// task destinations and links to the exact indexed chunks in the response.
export function parseTaskBrief(spaceId: string, value: unknown) {
  const root = '/app/space/' + spaceId;
  const data = brief.safeParse(value).data;
  if (!z.uuid().safeParse(spaceId).success || !data || data.myTasksUrl !== root + '/tasks') return;
  for (const row of data.priorities) {
    if (workspaceLink(row.url) !== row.url || !row.url.startsWith(root + '/')) return;
    const path = row.url.slice(root.length);
    if (row.kind === 'page' && (!path.startsWith('/page/') || !path.includes('#task-'))) return;
    if (row.kind === 'path' && !(path.startsWith('/paths#') || path.startsWith('/page/') && path.includes('?path='))) return;
    if (row.kind === 'edition' && (!path.startsWith('/paths?path=') || row.reference)) return;
    const hit = row.reference;
    if (!hit) continue;
    const expected = hit.kind === 'page' ? root + '/page/' + hit.id
      : root + '/notebook/' + hit.id + '?source=' + hit.sourceId + '&chunk=' + hit.chunkId;
    if (hit.url !== expected || workspaceLink(hit.url) !== expected) return;
    if (row.kind === 'path' && (hit.kind !== 'page' || !row.url.startsWith(expected + '?path='))) return;
  }
  return data;
}

export type TaskBrief = z.infer<typeof brief>;
