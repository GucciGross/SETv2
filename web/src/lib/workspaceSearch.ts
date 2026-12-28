import { z } from 'zod';
import { editionUrl, lessonUrl, pathUrl } from './learningCalendar';

const named = z.object({ id: z.string().min(1), title: z.string() });

// Older Copilot conversations predate database results. An unreadable tool
// response is different from a successful search with three empty arrays.
export const workspaceResults = z.object({
  pages: z.array(named.extend({ icon: z.string().nullish(),
    approved: z.object({ pathId: z.string().uuid(), editionId: z.string().uuid() }).optional(),
  })),
  notebooks: z.array(named),
  databases: z.array(z.object({ id: z.string().min(1), name: z.string() })).default([]),
}).transform(({ pages, notebooks, databases }) => [
  ...pages.map(page => ({ ...page, kind: 'page' as const })),
  ...notebooks.map(notebook => ({ ...notebook, kind: 'notebook' as const })),
  ...databases.map(({ id, name }) => ({ id, title: name, kind: 'database' as const })),
]);

export type WorkspaceMatch = z.output<typeof workspaceResults>[number];

// Only interactive workspace search requests a member's own learning results.
// Keep Copilot's tool payload separate, including restored conversations.
const course = z.object({
  id: z.string().uuid(), title: z.string(),
  done: z.number().int().nonnegative(), total: z.number().int().nonnegative(),
});
const learningResult = z.discriminatedUnion('kind', [
  course.extend({
    kind: z.literal('course'), nextPageId: z.string().uuid().nullable(),
    nextPageTitle: z.string().nullable(), nextIndex: z.number().int().nonnegative().nullable(),
  }),
  course.extend({
    kind: z.literal('edition'), pathId: z.string().uuid(), number: z.number().int().positive(),
  }),
]);
export type LearningResult = z.output<typeof learningResult>;
const source = z.object({
  id: z.string().uuid(), title: z.string(), notebookId: z.string().uuid(),
  notebookTitle: z.string(), chunkId: z.string().uuid().nullable(),
});
type SourceResult = z.output<typeof source> & { kind: 'source' };
export type SearchResult = WorkspaceMatch | LearningResult | SourceResult;

export function tagOptions(response: unknown) {
  const { tags = [] } = z.object({ tags: z.array(z.object({
    tag: z.string().min(1).max(48), count: z.number().int().positive(),
  })).optional() }).parse(response);
  return tags.map(({ tag, count }) => ({ kind: 'tag' as const, id: tag, title: '#' + tag, count }));
}
export type TagOption = ReturnType<typeof tagOptions>[number];

export function searchResults(response: unknown): SearchResult[] {
  const { learning = [], sources = [] } = z.object({
    learning: z.array(learningResult).optional(), sources: z.array(source).optional(),
  }).parse(response);
  return [...learning, ...workspaceResults.parse(response), ...sources.map(s => ({ ...s, kind: 'source' as const }))];
}

export function searchDestination(spaceId: string, item: SearchResult) {
  if (item.kind === 'page' && item.approved) return editionUrl(spaceId, item.approved.pathId, item.approved.editionId);
  if (item.kind === 'source') {
    const params = new URLSearchParams({ source: item.id });
    if (item.chunkId) params.set('chunk', item.chunkId);
    return workspaceItemPath(spaceId, 'notebook', item.notebookId) + '?' + params;
  }
  if (item.kind === 'edition') return editionUrl(spaceId, item.pathId, item.id);
  if (item.kind === 'course') return item.nextPageId && item.nextIndex != null
    ? lessonUrl(spaceId, item.id, item.nextPageId, item.nextIndex) : pathUrl(spaceId, item.id);
  return workspaceItemPath(spaceId, item.kind, item.id);
}

export function learningLabel(item: LearningResult) {
  if (item.kind === 'edition') return `Edition ${item.number} · ${item.done} of ${item.total} complete`;
  if (item.nextPageId && item.nextIndex != null)
    return `${item.done ? 'Resume' : 'Start'} lesson ${item.nextIndex + 1} · ${item.nextPageTitle || 'Untitled'}`;
  return item.done === item.total && item.total > 0 ? 'Completed · Review course' : 'View learning path';
}

export function matchesShortcut(query: string, title: string, aliases = '') {
  const term = query.trim().toLowerCase();
  if (title.toLowerCase().includes(term)) return true;
  if (term.length < 2) return false;
  const words = (title + ' ' + aliases).toLowerCase().split(/[\s&·/]+/);
  return term.split(/\s+/).every(part => words.some(word => word.startsWith(part)));
}

export function workspaceItemPath(spaceId: string, kind: WorkspaceMatch['kind'] | 'model', id: string) {
  const segment = kind === 'database' ? 'db' : kind;
  return `/app/space/${spaceId}/${segment}/${encodeURIComponent(id)}`;
}
