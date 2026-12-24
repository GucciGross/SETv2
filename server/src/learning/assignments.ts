import { pool, q } from '../db.js';
import { procedurePaths } from './procedureScope.js';
import { ContentError, requireUnmanagedPath, type Actor } from './editions.js';

// A roster is visible only with edition assignment permission. In particular,
// this query must never return other members' receipts or live progress.
export async function editionRoster(actor: Actor, pathId: string, editionId: string, add?: string[]) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialise against deletion of this path. Take membership locks in a
    // consistent order so removal or a downgrade cannot race a batch write.
    const target = await client.query(
      `SELECT p.id FROM learning_paths p JOIN path_editions e ON e.path_id = p.id
       WHERE p.space_id = $1 AND p.id = $2 AND e.id = $3 FOR SHARE OF p`,
      [actor.spaceId, pathId, editionId]);
    if (!target.rowCount) throw new ContentError(404, 'Course or edition not found.');
    const ids = [...new Set([actor.userId, ...(add ?? [])])].sort();
    const members = await client.query<{ user_id: string; role: string; editions: boolean }>(
      `SELECT user_id, role, (access_rules->>'editions')::boolean AS editions FROM memberships WHERE space_id = $1 AND user_id = ANY($2::uuid[])
       ORDER BY user_id FOR SHARE`, [actor.spaceId, ids]);
    if (!members.rows.some(m => m.user_id === actor.userId && (['editor', 'owner'].includes(m.role) || m.editions))) {
      throw new ContentError(403, 'Assigning editions requires editor access.');
    }
    if (members.rowCount !== ids.length) throw new ContentError(400, 'Choose current members of this workspace.');
    if (add) {
      await requireUnmanagedPath(client, pathId, editionId);
      // An identical retry neither changes the first assignment time nor
      // removes people another editor has added in the meantime.
      await client.query(
        `INSERT INTO edition_assignments (edition_id, user_id, assigned_by)
         SELECT $1, id, $3 FROM unnest($2::uuid[]) AS learners(id) ORDER BY id
         ON CONFLICT (edition_id, user_id) DO NOTHING`, [editionId, add, actor.userId]);
    }
    const { rows: assignments } = await client.query(
      `SELECT user_id AS "userId", assigned_at AS "assignedAt"
       FROM edition_assignments WHERE edition_id = $1 ORDER BY assigned_at, user_id`, [editionId]);
    await client.query('COMMIT');
    return { assignments };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

type AssignedEdition = {
  pathId: string; editionId: string; number: number; title: string; assignedAt: Date;
  total: number; done: number; nextIndex: number | null; nextPageTitle: string | null;
};

// Use the frozen snapshot for every label and position, including when the
// live lesson has been renamed, reordered or deleted. Keep completed rows.
export function assignedEditions(spaceId: string, userId: string, titleSearch?: string) {
  return q<AssignedEdition>(
    `SELECT e.path_id AS "pathId", e.id AS "editionId", e.number, e.snapshot->>'title' AS title,
       a.assigned_at AS "assignedAt", progress.total, progress.done, progress.next AS "nextIndex",
       e.snapshot->'lessons'->progress.next->>'title' AS "nextPageTitle"
     FROM edition_assignments a
     JOIN path_editions e ON e.id = a.edition_id
     JOIN learning_paths p ON p.id = e.path_id AND p.space_id = $1
     JOIN memberships m ON m.space_id = p.space_id AND m.user_id = a.user_id
     JOIN settings s ON s.space_id = p.space_id AND s.data @> '{"surfaces":{"paths":true}}'
     CROSS JOIN LATERAL (
       SELECT count(*)::int AS total, count(r.lesson_index)::int AS done,
              min(i) FILTER (WHERE r.lesson_index IS NULL) AS next
       FROM generate_series(0, jsonb_array_length(e.snapshot->'lessons') - 1) AS lesson(i)
       LEFT JOIN edition_receipts r ON r.edition_id = a.edition_id AND r.user_id = a.user_id
         AND r.lesson_index = i
     ) progress
     WHERE a.user_id = $2
       ${titleSearch ? "AND strpos(lower(e.snapshot->>'title'), lower($3)) > 0" : ''}
       AND NOT EXISTS (SELECT 1 FROM (${procedurePaths}) managed WHERE managed.path_id=p.id)
       AND NOT EXISTS (SELECT 1 FROM procedure_retired t WHERE t.kind='edition' AND t.target_id=e.id)
     ORDER BY ${titleSearch ? "lower(e.snapshot->>'title') = lower($3) DESC," : ''}
       (progress.next IS NULL), a.assigned_at DESC, e.id ${titleSearch ? 'LIMIT 5' : ''}`,
    titleSearch ? [spaceId, userId, titleSearch] : [spaceId, userId]);
}
