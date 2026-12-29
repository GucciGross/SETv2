import { q } from '../db.js';
import { activeSpaceSql } from '../lib/cloud-access.js';

export const windows = { immediate: [0, 48], practice: [48, 156], delayed: [156, 180] } as const;

// One reminder for each still-open check. The first reminder gives the
// learner a day to act on their assignment. Never replay a missed window.
export const dueProcedure = `
  JOIN procedure_heads h ON h.release_id=e.release_id
  JOIN settings s ON s.space_id=h.space_id AND s.data @> '{"surfaces":{"paths":true}}'
  LEFT JOIN procedure_decision_forms f ON f.release_id=e.release_id
  CROSS JOIN LATERAL (SELECT CASE
    WHEN statement_timestamp() < e.assigned_at + interval '24 hours' THEN NULL
    WHEN f.release_id IS NULL THEN 'ack'
    WHEN statement_timestamp() < e.assigned_at + interval '${windows.immediate[1]} hours' THEN 'immediate'
    WHEN statement_timestamp() < e.assigned_at + interval '${windows.practice[1]} hours' THEN 'practice'
    WHEN statement_timestamp() <= e.assigned_at + interval '${windows.delayed[1]} hours' THEN 'delayed'
  END stage) due
  WHERE due.stage IS NOT NULL AND NOT EXISTS (SELECT 1 FROM procedure_responses p
    WHERE p.release_id=e.release_id AND p.user_id=e.user_id AND p.stage=due.stage)`;

// The scheduler covers every active space. A personal task-list request
// catches up only its own assignments, using the same locks and policy.
export async function followUpProcedures(scope?: { spaceId: string; userId: string }) {
  if(!scope) await q('DELETE FROM procedure_drafts WHERE expires_at<now()');
  const args = [scope?.spaceId ?? null, scope?.userId ?? null];
  const member = `($1::uuid IS NULL OR (m.space_id=$1 AND m.user_id=$2::uuid)) AND ${activeSpaceSql('m.space_id')}`;
  await q(`WITH eligible AS (
      SELECT r.id,r.space_id,r.path_id,r.edition_id,r.title,r.approved_by,m.user_id
      FROM procedure_onboarding o JOIN procedure_heads h ON h.release_id=o.release_id
      JOIN procedure_releases r ON r.id=h.release_id
      JOIN settings s ON s.space_id=r.space_id AND s.data @> '{"surfaces":{"paths":true}}'
      JOIN memberships sponsor ON sponsor.space_id=r.space_id AND sponsor.user_id=r.approved_by AND sponsor.role='owner'
      JOIN memberships m ON m.space_id=r.space_id AND m.role='viewer' AND m.created_at>r.approved_at
      WHERE ${member} AND NOT EXISTS (SELECT 1 FROM procedure_enrollments e WHERE e.release_id=r.id AND e.user_id=m.user_id)
      ORDER BY r.id,m.user_id LIMIT 500 FOR SHARE OF h,s,sponsor,m SKIP LOCKED
    ), fresh AS (
      INSERT INTO procedure_enrollments(release_id,user_id,assigned_at)
      SELECT id,user_id,statement_timestamp() FROM eligible
      ON CONFLICT DO NOTHING RETURNING *
    ), assignments AS (
      INSERT INTO edition_assignments(edition_id,user_id,assigned_by,assigned_at)
      SELECT e.edition_id,f.user_id,e.approved_by,f.assigned_at FROM fresh f
      JOIN eligible e ON e.id=f.release_id AND e.user_id=f.user_id ON CONFLICT DO NOTHING
    )
    INSERT INTO notifications(space_id,user_id,type,payload)
    SELECT e.space_id,f.user_id,'assigned',jsonb_build_object('releaseId',e.id,
      'editionId',e.edition_id,'pathId',e.path_id,'title',e.title)
    FROM fresh f JOIN eligible e ON e.id=f.release_id AND e.user_id=f.user_id`, args);
  await q(`INSERT INTO notifications(space_id,user_id,type,payload)
    SELECT r.space_id,e.user_id,'assigned',jsonb_build_object('releaseId',r.id,
      'editionId',r.edition_id,'pathId',r.path_id,'procedureStage',due.stage,'title',
      CASE due.stage WHEN 'ack' THEN 'Acknowledge' WHEN 'immediate' THEN 'First decisions'
        WHEN 'practice' THEN 'Day two practice' ELSE 'Day seven check' END || ' · ' || r.title)
    FROM procedure_enrollments e JOIN procedure_releases r ON r.id=e.release_id
    JOIN memberships m ON m.space_id=r.space_id AND m.user_id=e.user_id
    ${dueProcedure}
      AND ${member} AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id=e.user_id
        AND n.payload ? 'procedureStage' AND n.payload->>'releaseId'=r.id::text AND n.payload->>'procedureStage'=due.stage)
    ORDER BY e.assigned_at,e.release_id,e.user_id LIMIT 500 FOR SHARE OF h,s,e,m SKIP LOCKED
    ON CONFLICT DO NOTHING`, args);
}
