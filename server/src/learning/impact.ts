import { one } from '../db.js';
import { ContentError, type Actor } from './editions.js';

type Reference = { id: string; title: string };
type Dependencies = {
  courses: (Reference & { latest: number | null; changed: boolean | null })[];
  activities: Reference[];
};

// Report direct page placements and activities on paths that use this page.
// A changed flag compares only this source's title and Markdown, not the whole
// course. No activity content, roster, learner progress or private draft text.
export async function sourceImpact(actor: Actor, pageId: string) {
  const row = await one<Dependencies>(
    `WITH source AS (
       SELECT id, title, markdown FROM pages
       WHERE id = $1 AND space_id = $2 AND deleted_at IS NULL AND NOT is_template
     ), affected AS (
       SELECT lp.id, lp.title FROM learning_paths lp, source p
       WHERE lp.space_id = $2 AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(lp.items) item WHERE lower(item->>'pageId') = p.id::text)
     ), courses AS (
       SELECT a.id, a.title, e.number AS latest, CASE WHEN e.number IS NOT NULL THEN NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(e.snapshot->'lessons') lesson
         WHERE lesson->>'pageId' = p.id::text AND lesson->>'markdown' = p.markdown
         AND lesson->>'title' = btrim(p.title)
       ) END AS changed
       FROM source p CROSS JOIN (SELECT * FROM affected ORDER BY title,id LIMIT 101) a
       LEFT JOIN LATERAL (
         SELECT number, snapshot FROM path_editions WHERE path_id = a.id ORDER BY number DESC LIMIT 1
       ) e ON true
     ), activities AS (
       SELECT DISTINCT h.id, h.title FROM h5p_placements x
       JOIN h5p_activities h ON h.id = x.activity_id AND h.space_id = x.space_id
       WHERE x.space_id = $2 AND NOT h.archived AND (x.page_id = $1 OR x.path_id IN (SELECT id FROM affected))
       ORDER BY h.title, h.id LIMIT 101
     )
     SELECT COALESCE((SELECT json_agg(c ORDER BY title, id) FROM courses c), '[]') AS courses,
       COALESCE((SELECT json_agg(a ORDER BY title, id) FROM activities a), '[]') AS activities
     FROM source`, [pageId, actor.spaceId]);
  if (!row) throw new ContentError(404, 'Document not found.');
  const { courses, activities } = row;
  return { courses: courses.slice(0, 100), activities: activities.slice(0, 100),
    truncated: courses.length > 100 || activities.length > 100 };
}
