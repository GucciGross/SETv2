import { livePath } from '../learning/procedureScope.js';
import { procedureUses } from '../learning/sourceUses.js';
import { textStep } from '../learning/textStep.js';
import { evidenceChanged } from '../research/evidence.js';
import type { PoolClient } from 'pg';

export type Connection = {
  kind: 'issue' | 'canvas' | 'memory' | 'illustration';
  id: string;
  version: number;
  title: string;
  sourceId: string;
  sourceKind: 'page' | 'activity';
  assigned: 'person' | 'agent' | null;
  assignee: string | null;
};

// Resolve shared references at read time. Never copy private or connection-only
// observations, conversations, or page drafts into a workflow or an index.
export async function connections(
  db: Pick<PoolClient, 'query'>,
  space: string,
  pages: string[],
  activities: string[] = [],
) {
  const { rows } = await db.query<Connection>(
    `
    WITH sources AS (
      SELECT unnest($2::uuid[]) AS id, 'page' AS kind
      UNION ALL SELECT unnest($3::uuid[]), 'activity'
    ), matches AS (
      SELECT 'issue' AS kind, i.id, i.version, i.data->>'title' AS title,
        s.id AS "sourceId", s.kind AS "sourceKind", i.data#>>'{assignee,kind}' AS assigned,
        CASE WHEN i.data#>>'{assignee,kind}'='agent' THEN coalesce(a.label,c.client_name,'Agent') ELSE u.name END AS assignee
      FROM workspace_issues i JOIN sources s ON
        i.data->'sources' @> jsonb_build_array(jsonb_build_object('id',s.id,'kind',s.kind))
        OR i.data#>'{outcome,evidence}' @> jsonb_build_array(jsonb_build_object('id',s.id,'kind',s.kind))
      LEFT JOIN memberships m ON m.space_id=i.space_id AND m.user_id=(i.data#>>'{assignee,id}')::uuid
      LEFT JOIN users u ON u.id=m.user_id
      LEFT JOIN workspace_agents a ON a.space_id=i.space_id AND a.id=(i.data#>>'{assignee,id}')::uuid
      LEFT JOIN mcp_clients c ON c.client_id=a.client_id
      WHERE i.space_id=$1
      UNION ALL
      SELECT 'canvas', (o->>'id')::uuid, w.version,
        coalesce(nullif(o->>'title',''),nullif(left(o->>'text',120),''),nullif(left(o->>'alt',120),''),
          CASE WHEN o->>'kind'='page' THEN 'Page card' ELSE initcap(o->>'kind') END,'Frame'),
        s.id,s.kind,NULL,NULL
      FROM workspace_canvases w JOIN settings k ON k.space_id=w.space_id
      CROSS JOIN LATERAL jsonb_array_elements((w.board->'objects') || (w.board->'frames')) AS items(o)
      JOIN sources s ON (s.kind='page' AND o->>'pageId'=s.id::text)
        OR (s.kind='activity' AND o->>'activityId'=s.id::text)
        OR (o#>>'{resource,kind}'=s.kind AND o#>>'{resource,id}'=s.id::text)
      WHERE w.space_id=$1 AND k.data @> '{"surfaces":{"canvas":true}}'
      UNION ALL
      SELECT DISTINCT 'illustration', a.file_id, a.version, coalesce(nullif(frame.f->>'title',''),'Canvas drawing'),
        p.id,'page',NULL,NULL
      FROM pages p JOIN settings k ON k.space_id=p.space_id
      CROSS JOIN LATERAL regexp_matches(p.markdown,'/api/files/([a-f0-9-]{36})','g') f(matches)
      JOIN canvas_illustrations a ON a.file_id::text=f.matches[1] AND a.space_id=p.space_id
      JOIN canvas_versions v ON v.space_id=a.space_id AND v.version=a.version
      LEFT JOIN LATERAL jsonb_array_elements(v.board->'frames') AS frame(f) ON frame.f->>'id'=a.frame_id::text
      WHERE p.space_id=$1 AND p.id=ANY($2::uuid[]) AND p.deleted_at IS NULL AND k.data @> '{"surfaces":{"canvas":true}}'
      UNION ALL
      SELECT 'memory', o.id, o.version, v.data->>'topic', o.source_id, o.source_kind, NULL, NULL
      FROM observations o JOIN observation_versions v
        ON v.space_id=o.space_id AND v.observation_id=o.id AND v.version=o.version
      WHERE o.space_id=$1 AND o.source_id=ANY($2::uuid[]) AND o.source_kind='page'
        AND o.scope='workspace' AND o.removed_at IS NULL AND v.data IS NOT NULL
    )
    SELECT * FROM matches ORDER BY kind,title,id,"sourceKind","sourceId" LIMIT 101
  `,
    [space, pages, activities],
  );
  return { references: rows.slice(0, 100), more: rows.length > 100 };
}

// Shared with the page reader. Path visibility and personal progress are
// resolved at read time, including repeated appearances of the same page.
export function lessonPositions(checkTextStep = false) {
  return `CASE WHEN NOT p.is_template AND EXISTS (
         SELECT 1 FROM settings s WHERE s.space_id = p.space_id AND s.data @> '{"surfaces":{"paths":true}}'
       ) THEN (
         SELECT json_agg(lesson ORDER BY lesson.done, lesson.assigned DESC, lesson.title, lesson."pathId", lesson."index")
         FROM (
           SELECT lp.id AS "pathId", lp.title, (step.pos - 1)::int AS "index", jsonb_array_length(lp.items) AS total,
             lp.assignees ? m.user_id::text AS assigned, COALESCE(pp.done, false) AS done
             ${
               checkTextStep
                 ? `, (lp.assignees ? m.user_id::text AND NOT COALESCE(pp.done, false)
               AND ${textStep('step.item')}) AS "textStep"`
                 : ''
             }
           FROM learning_paths lp
           JOIN memberships m ON m.space_id = lp.space_id AND m.user_id = $3
           CROSS JOIN LATERAL jsonb_array_elements(lp.items) WITH ORDINALITY AS step(item, pos)
           LEFT JOIN path_progress pp ON pp.path_id = lp.id AND pp.user_id = m.user_id AND pp.item_index = step.pos - 1
           WHERE lp.space_id = p.space_id AND lp.items @> jsonb_build_array(jsonb_build_object('pageId', p.id))
             AND step.item ->> 'pageId' = p.id::text AND ${livePath}
         ) lesson
       ) END`;
}

// Never reach through a page to a private run or a collection. The link
// opens the evidence reader, which checks the sources and membership again.
export async function pageTrail(db: Pick<PoolClient, 'query'>, space: string, id: string, user: string) {
  const { rows } = await db.query(
    `
    SELECT g.edition_url AS "editionUrl",g.working_copy AS "workingCopy",g.superseded,
      ${lessonPositions()} AS lessons,
      (SELECT json_build_object('id',r.id,'sources',
           (SELECT count(*) FROM research_origins o WHERE o.run_id=r.id),
          'edited',r.report_md IS DISTINCT FROM p.markdown,'changed',${evidenceChanged})
        FROM research_runs r WHERE r.space_id=p.space_id AND r.report_page_id=p.id
          AND r.audience='workspace' AND r.status='finished'
        ORDER BY r.finished_at DESC LIMIT 1) AS research
    FROM pages p JOIN guidance_pages g ON g.id=p.id AND g.space_id=p.space_id
    WHERE p.id=$1 AND p.space_id=$2 AND p.deleted_at IS NULL`,
    [id, space, user],
  );
  if (rows[0]) {
    const uses = await procedureUses(db, space, { page: id });
    if (uses) rows[0].uses = uses;
  }
  return rows[0];
}
