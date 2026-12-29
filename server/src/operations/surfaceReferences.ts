import type { PoolClient } from 'pg';

type Database = Pick<PoolClient, 'query'>;

export const suggestionReads = ['list_sops', 'read_page', 'recall_observations', 'inspect_observation'];
export const proposalReads = ['observation_source', 'read_page', 'recall_observations', 'inspect_observation'];

export function canvasReads(can:(name:string)=>boolean) {
  if (!can('read_canvas') || !can('list_canvas_sources')) return [];
  return [...(can('read_page') ? ['page'] : []), ...(can('read_issue') ? ['issue'] : []),
    ...(can('h5p_list_activities') ? ['activity'] : [])];
}

// Only committed links of a kind this installation can inspect can cause a
// refresh. A draft of an approved procedure must not change the stamp.
export async function canvasState(db: Database, space: string, kinds: string[]) {
  if (!kinds.length) return;
  const { rows: [row] } = await db.query(
    `SELECT md5(coalesce(string_agg(jsonb_build_array(c.kind,c.source_id,g.revision,g.release_id,
         h.published_revision,i.version)::text,',' ORDER BY c.object_id,c.slot),'')) AS stamp
     FROM canvas_sources c JOIN settings s USING(space_id)
     LEFT JOIN guidance_pages g ON c.kind='page' AND g.space_id=c.space_id AND g.id=c.source_id
       AND NOT g.superseded AND NOT g.is_template AND (g.release_id IS NULL OR g.edition_url IS NOT NULL)
     LEFT JOIN h5p_activities h ON c.kind='activity' AND h.space_id=c.space_id AND h.id=c.source_id AND NOT h.archived
     LEFT JOIN workspace_issues i ON c.kind='issue' AND i.space_id=c.space_id AND i.id=c.source_id
     WHERE c.space_id=$1 AND c.until_version IS NULL AND c.kind=ANY($2::text[])
       AND s.data @> '{"surfaces":{"canvas":true}}'`, [space,kinds],
  );
  return row.stamp as string;
}

// The release stream is shared. Changes to the status of a suggestion
// invalidate only the proposing installation's receipt cache.
export async function suggestionState(db: Database, space: string, user: string, agent: string) {
  const { rows: [row] } = await db.query(
    `SELECT md5(coalesce(string_agg(jsonb_build_array(x.id,x.accepted_release_id,x.dismissed_at,
        review.submitted_at,review.decided_at,x.history_id=p.history_id)::text,',' ORDER BY x.id),'')) AS stamp
     FROM sop_suggestions x JOIN settings s ON s.space_id=x.space_id AND s.data @> '{"surfaces":{"paths":true}}'
     LEFT JOIN pages p ON p.space_id=x.space_id AND p.id=x.page_id AND p.deleted_at IS NULL
     LEFT JOIN LATERAL (SELECT submitted_at,decided_at FROM procedure_proposals pp WHERE pp.space_id=x.space_id
       AND pp.suggestion_id=x.id ORDER BY submitted_at DESC LIMIT 1) review ON true
     WHERE x.space_id=$1 AND x.author=$2 AND x.agent_id=$3`,
    [space, user, agent],
  );
  return row.stamp as string;
}

// The event log records edits. A referenced source can also become unavailable,
// get a new approval, or expire while the record itself stays unchanged.
// These fingerprints never leave the server except inside the sealed cursor.
export async function observationState(
  db: Database,
  space: string,
  user: string,
  agent: string,
  pages: boolean,
  notes: boolean,
  proposals = false,
) {
  if (!pages && !notes) return '';
  const {
    rows: [row],
  } = await db.query(
    `SELECT md5(coalesce(string_agg(jsonb_build_array(o.id,o.version,
      g.revision,g.release_id,n.history_id,(v.data->>'expiresAt')::timestamptz<=now())::text,',' ORDER BY o.id),'') ||
      CASE WHEN $6 THEN coalesce((SELECT string_agg(p.id::text||coalesce(p.decision,'pending'),',' ORDER BY p.id)
       FROM observation_proposals p WHERE p.space_id=$1 AND p.submitted_by=$2 AND p.agent_id=$3),'') ELSE '' END) AS stamp
    FROM observations o JOIN observation_versions v ON v.space_id=o.space_id AND v.observation_id=o.id AND v.version=o.version
    LEFT JOIN guidance_pages g ON o.source_kind='page' AND g.id=o.source_id AND g.space_id=o.space_id
      AND NOT g.superseded AND NOT g.is_template AND (g.release_id IS NULL OR g.edition_url IS NOT NULL)
    LEFT JOIN LATERAL (
      SELECT p.history_id FROM note_access a JOIN memory_link_pages p USING(link_id,source_key)
        JOIN memory_links l ON l.id=p.link_id
      WHERE a.agent_id=$3 AND l.user_id=$2 AND l.space_id=$1 AND l.mode='notes' AND p.page_id=o.source_id
        AND NOT (p.note_details->>'archived')::boolean
    ) n ON $5 AND o.source_kind='note'
    WHERE o.space_id=$1 AND o.removed_at IS NULL
      AND (o.scope='workspace' OR (o.scope='agent' AND o.custodian=$2 AND o.agent_id=$3))
      AND (($4 AND o.source_kind='page') OR ($5 AND n.history_id IS NOT NULL))`,
    [space, user, agent, pages, notes, proposals && pages],
  );
  return row.stamp as string;
}

// read_issue exposes reference IDs and status, never the latest title, URL or
// revision of a source to an installation. A change to an unrelated page, an
// unapproved draft or a different object on the board must not wake clients.
export async function issueState(db: Database, space: string) {
  const {
    rows: [row],
  } = await db.query(
    `WITH refs AS MATERIALIZED (
    SELECT DISTINCT ref FROM workspace_issues i,
      LATERAL jsonb_array_elements(i.data->'sources'||coalesce(i.data#>'{outcome,evidence}','[]'::jsonb)) refs(ref)
      WHERE space_id=$1
  ), items AS (
    SELECT o FROM workspace_canvases w JOIN settings s USING(space_id),
      LATERAL jsonb_array_elements((w.board->'objects')||(w.board->'frames')) items(o)
      WHERE w.space_id=$1 AND s.data @> '{"surfaces":{"canvas":true}}'
        AND EXISTS(SELECT 1 FROM refs WHERE ref->>'kind'='canvas')
  ), checked AS (
    SELECT ref,CASE
      WHEN g.id IS NOT NULL AND NOT (ref?'task' AND g.working_copy)
        THEN ((CASE WHEN ref?'task' THEN md5(g.markdown) ELSE g.revision END)=ref->>'revision'
          AND g.release_id IS NOT DISTINCT FROM (ref->>'releaseId')::uuid)
      WHEN h.id IS NOT NULL THEN md5(h.id::text||':'||h.published_revision::text)=ref->>'revision'
      WHEN items.o IS NOT NULL THEN md5(items.o::text)=ref->>'revision'
    END AS matches
    FROM refs LEFT JOIN guidance_pages g ON ref->>'kind'='page' AND g.space_id=$1 AND g.id=(ref->>'id')::uuid
        AND NOT g.is_template AND NOT g.superseded AND (g.release_id IS NULL OR g.edition_url IS NOT NULL)
      LEFT JOIN h5p_activities h ON ref->>'kind'='activity' AND h.space_id=$1 AND h.id=(ref->>'id')::uuid
        AND h.published_revision IS NOT NULL AND NOT h.archived
      LEFT JOIN items ON ref->>'kind'='canvas' AND items.o->>'id'=ref->>'id'
  ) SELECT md5(coalesce(string_agg(jsonb_build_array(ref,matches)::text,',' ORDER BY ref),'')) AS stamp FROM checked`,
    [space],
  );
  return row.stamp as string;
}
