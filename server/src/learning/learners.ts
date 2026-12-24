import type { PoolClient } from 'pg';
import { z } from 'zod';
import { checkTimeline } from './decisions.js';
import { ContentError } from './editions.js';
import type { GroupScope } from './groups.js';

const id = z.string().uuid().toLowerCase();
const batch = z.object({
  members: z.array(z.object({ userId: id, version: id }).strict()).min(1).max(100)
    .refine(rows => new Set(rows.map(m => m.userId)).size === rows.length),
}).strict();

type Release = {
  releaseId: string; title: string; approvedAt: Date; editionId: string; number: number;
  pathId: string; assessed: boolean;
};

// The caller has locked the active head and checked the personal session.
async function assign(db: PoolClient, space: string, user: string, release: Release, input: unknown, scope?: GroupScope) {
  const { members } = batch.parse(input);
  if (scope && members.some(m => !scope.assign.has(m.userId)))
    throw new ContentError(403, 'Your assignment group changed. Refresh the roster and select again.');
  const { rows } = await db.query(
    `SELECT user_id,membership_version FROM memberships
     WHERE space_id=$1 AND user_id=ANY($2::uuid[]) ORDER BY user_id FOR SHARE`,
    [space, members.map(m => m.userId)],
  );
  const versions = new Map(rows.map(r => [r.user_id, r.membership_version]));
  if (members.some(m => versions.get(m.userId) !== m.version))
    throw new ContentError(409, 'Membership changed. Refresh and choose current members again.');

  // The enrollment key is also the retry key. Only newly enrolled people
  // receive an assignment notice. A previous edition receipt may still exist.
  const result = await db.query(
    `WITH fresh AS (
       INSERT INTO procedure_enrollments(release_id,user_id,assigned_at)
       SELECT $1,u,statement_timestamp() FROM unnest($2::uuid[]) u ORDER BY u
       ON CONFLICT DO NOTHING RETURNING user_id,assigned_at
     ), receipts AS (
       INSERT INTO edition_assignments(edition_id,user_id,assigned_by,assigned_at)
       SELECT $3,user_id,$4,assigned_at FROM fresh ON CONFLICT DO NOTHING
     )
     INSERT INTO notifications(space_id,user_id,type,payload)
     SELECT $5,user_id,'assigned',$6::jsonb FROM fresh RETURNING user_id`,
    [release.releaseId, rows.map(m => m.user_id), release.editionId, user, space, {
      releaseId: release.releaseId, editionId: release.editionId, pathId: release.pathId, title: release.title,
    }],
  );
  const added = result.rows.length;
  if (added) await db.query(
    `INSERT INTO activities(space_id,user_id,type,payload) VALUES ($1,$2,'procedure_assigned',$3)`,
    [space, user, { releaseId: release.releaseId, pathId: release.pathId, added }],
  );
  return { added, unchanged: members.length - added };
}

export async function learnerFollowUp(db: PoolClient, space: string, releaseId: string, user: string,
  owner: boolean, write: boolean, input: unknown, scope?: GroupScope) {
  const canAssign = owner || !!scope?.groups.some(g => g.assign);
  const canReport = owner || !scope || scope.groups.some(g => g.report);
  if (write && !canAssign) throw new ContentError(403, 'Assignment access is required.');
  const { rows: [release] } = await db.query<Release>(
    `SELECT h.release_id AS "releaseId",h.path_id AS "pathId",r.edition_id AS "editionId",v.number,
       jsonb_array_length(v.snapshot->'lessons') AS "lessonCount",
       r.title,r.approved_at AS "approvedAt",f.release_id IS NOT NULL AS assessed
     FROM procedure_heads h JOIN procedure_releases r ON r.id=h.release_id
     JOIN path_editions v ON v.id=r.edition_id
     LEFT JOIN procedure_decision_forms f ON f.release_id=h.release_id
     WHERE h.space_id=$1 AND h.release_id=$2 ${write ? 'FOR SHARE OF h' : ''}`,
    [space, releaseId],
  );
  if (!release) throw new ContentError(404, 'This release is no longer current. Open Alignment to continue.');
  if (write) return assign(db, space, user, release, input, owner ? undefined : scope);

  // The active memberships view omits suspended and removed accounts.
  // Editors see assigned learners only. No choices, keys, emails or notes.
  const { rows } = await db.query(
    `SELECT m.user_id,u.name,m.role,
       CASE WHEN e.user_id IS NULL THEN m.membership_version END AS version,
       e.assigned_at,statement_timestamp() AS current_time_db,a.submitted_at AS acknowledged_at,
       (SELECT count(*)::int FROM procedure_lesson_receipts l WHERE
         l.release_id=e.release_id AND l.user_id=e.user_id) AS lessons_done,
       COALESCE((SELECT jsonb_object_agg(p.stage,jsonb_build_object(
         'total',cardinality(p.answers),'correct',p.correct,'at',p.submitted_at))
         FROM procedure_responses p WHERE p.release_id=e.release_id AND p.user_id=e.user_id
         AND p.stage<>'ack'),'{}') AS results
     FROM memberships m JOIN users u ON u.id=m.user_id
     LEFT JOIN procedure_enrollments e ON e.release_id=$2 AND e.user_id=m.user_id
     LEFT JOIN procedure_responses a ON a.release_id=e.release_id AND a.user_id=e.user_id AND a.stage='ack'
     WHERE m.space_id=$1 AND ($3 OR
       (e.user_id IS NOT NULL AND ($4::uuid[] IS NULL OR m.user_id=ANY($4::uuid[]))) OR
       (e.user_id IS NULL AND m.user_id=ANY($5::uuid[])))
     ORDER BY lower(u.name),m.user_id`,
    [space, releaseId, owner, scope ? [...scope.report.keys()] : null, scope ? [...scope.assign.keys()] : []],
  );
  const learners = rows.map(row => ({
    userId: row.user_id, name: row.name, role: row.role, assignedAt: row.assigned_at,
    ...(scope && { groupIds: (row.assigned_at ? scope.report : scope.assign).get(row.user_id) ?? [] }),
    acknowledgedAt: row.acknowledged_at, lessonsDone:row.lessons_done, version: row.version ?? undefined,
    checks: row.assigned_at ? checkTimeline({
      active: true, assigned_at: row.assigned_at, current_time_db: row.current_time_db,
      has_forms: release.assessed, results: row.results,
    }) : [],
  }));
  return { release, learners, canAssign, canReport, groups: scope?.groups, serverTime: rows[0]?.current_time_db };
}
