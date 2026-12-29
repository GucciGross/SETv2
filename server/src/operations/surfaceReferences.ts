import type { PoolClient } from 'pg';

type Database = Pick<PoolClient, 'query'>;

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
) {
  if (!pages && !notes) return '';
  const {
    rows: [row],
  } = await db.query(
    `SELECT md5(coalesce(string_agg(jsonb_build_array(o.id,o.version,
      g.revision,g.release_id,n.history_id,(v.data->>'expiresAt')::timestamptz<=now())::text,',' ORDER BY o.id),'')) AS stamp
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
    [space, user, agent, pages, notes],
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
