import { z } from 'zod';
import { q } from '../db.js';
import { getSurfaces } from '../surfaces.js';
import { StudioError } from './domain.js';
import { activityFor, spaceRole } from './service.js';

export const trainingSearch = z.object({
  activityId: z.string().uuid().optional(),
  search: z.string().trim().max(160).optional(),
  offset: z.number().int().min(0).max(100000).optional(),
}).strict();

// Studio and connected agents see the same live paths. Never include
// learner rosters, answer keys or the text of the lessons in this picker.
export async function findTrainingPaths(spaceId: string, userId: string, options: z.infer<typeof trainingSearch>) {
  const { activityId, search = '', offset = 0 } = options;
  await spaceRole(spaceId, userId, 'editor');
  if (!(await getSurfaces(spaceId)).paths) throw new StudioError(403, 'Enable Learning Paths in workspace settings first.');
  const activity = activityId ? await activityFor(activityId, userId) : undefined;
  if (activity && activity.space_id !== spaceId) throw new StudioError(404, 'Activity not found in the connected workspace.');
  if (activity && activity.archived) throw new StudioError(409, 'Restore this activity first.');
  const placement = activity ? `,
            EXISTS (SELECT 1 FROM h5p_placements x WHERE x.activity_id = $4 AND x.path_id = learning_paths.id) AS attached` : '';
  const paths = await q(
    `SELECT id AS "pathId", left(title, 160) AS title, created_at AS "createdAt",
            jsonb_array_length(items) AS "lessonCount",
            COALESCE(
              (SELECT jsonb_array_length(jsonb_path_query_array(e.snapshot,'$.lessons[*].recall'))
               FROM path_editions e WHERE e.path_id=learning_paths.id AND e.id=(
                 SELECT edition_id FROM procedure_guidance h WHERE h.path_id=learning_paths.id LIMIT 1)),
              (SELECT count(*)::int FROM jsonb_array_elements(items) AS item
               WHERE NOT EXISTS (SELECT 1 FROM procedure_sources h WHERE h.page_id::text=lower(item->>'pageId'))
                 AND item->'recall'->>'question' IS NOT NULL AND item->'recall'->>'answer' IS NOT NULL)
            ) AS "questionCount"${placement}
     FROM learning_paths
     WHERE space_id = $1 AND strpos(lower(title), lower($2)) > 0 AND jsonb_array_length(items) > 0
       AND NOT EXISTS (SELECT 1 FROM procedure_retired t WHERE t.kind='path' AND t.target_id=learning_paths.id)
     ORDER BY created_at DESC, id LIMIT 9 OFFSET $3`,
    [spaceId, search, offset, ...(activity ? [activity.id] : [])],
  );
  return {
    paths: paths.slice(0, 8),
    ...(paths.length > 8 ? { nextOffset: offset + 8 } : {}),
    ...(activity && { publishedRevision: activity.published_revision }),
  };
}
