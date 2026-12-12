import { z } from 'zod';

const named = z.object({ id: z.string().min(1), title: z.string() });

// Older Copilot conversations predate database results. An unreadable tool
// response is different from a successful search with three empty arrays.
export const workspaceResults = z.object({
  pages: z.array(named.extend({ icon: z.string().nullish() })),
  notebooks: z.array(named),
  databases: z.array(z.object({ id: z.string().min(1), name: z.string() })).default([]),
}).transform(({ pages, notebooks, databases }) => [
  ...pages.map(page => ({ ...page, kind: 'page' as const })),
  ...notebooks.map(notebook => ({ ...notebook, kind: 'notebook' as const })),
  ...databases.map(({ id, name }) => ({ id, title: name, kind: 'database' as const })),
]);

export type WorkspaceMatch = z.output<typeof workspaceResults>[number];

export function workspaceItemPath(spaceId: string, kind: WorkspaceMatch['kind'] | 'model', id: string) {
  const segment = kind === 'database' ? 'db' : kind;
  return `/app/space/${spaceId}/${segment}/${encodeURIComponent(id)}`;
}
