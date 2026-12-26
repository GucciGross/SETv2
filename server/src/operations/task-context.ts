import type { PoolClient } from 'pg';
import { z } from 'zod';
import { parsePageTasks } from '../team/tasks.js';
import { fail, id } from './core.js';

export const taskReference = z.object({
  pageId: id, index: z.number().int().nonnegative(), revision: z.string().regex(/^[0-9a-f]{32}$/),
}).strict();

// Only new work checks the page. A retry can arrive after somebody has
// closed the task. Never reinterpret a stale ordinal as another checkbox.
export async function requireOpenTask(db: PoolClient, space: string, task: z.infer<typeof taskReference>) {
  const { pageId, revision, index } = task;
  const { rows: [page] } = await db.query<{ markdown: string }>(
    `SELECT g.markdown FROM guidance_pages g JOIN pages p ON p.space_id=g.space_id AND p.id=g.id
      WHERE g.space_id=$1 AND g.id=$2 AND md5(g.markdown)=$3
        AND NOT g.is_template AND NOT g.superseded AND NOT g.working_copy
        AND (g.release_id IS NULL OR g.edition_url IS NOT NULL)
      FOR SHARE OF p`,
    [space, pageId, revision]);
  if (!page || !parsePageTasks(page.markdown).some(t => t.index === index && !t.checked))
    fail('This task changed. Refresh My Tasks before assigning.', 409);
}
