-- The counter row is locked until commit. A sequence alone would let a
-- consumer advance past an edit that had not committed when it read the feed.
CREATE TABLE connector_heads (
  space_id uuid PRIMARY KEY REFERENCES spaces ON DELETE CASCADE,
  tick bigint NOT NULL
);
CREATE TABLE connector_events (
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  tick bigint NOT NULL,
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK(kind IN ('page','file','memory','collection')),
  resource_id uuid NOT NULL,
  container_id uuid,
  file_id uuid,
  operation text NOT NULL CHECK(operation IN ('create','edit','rename','delete','restore','replace','merge','undo')),
  origin uuid,
  PRIMARY KEY(space_id,tick), UNIQUE(space_id,event_id)
);
CREATE INDEX connector_notes ON connector_events(space_id,container_id,tick DESC) WHERE container_id IS NOT NULL;
ALTER TABLE workspace_agents
  ADD COLUMN sync_tick bigint NOT NULL DEFAULT 0,
  ADD COLUMN sync_confirmed text,
  ADD COLUMN synced_at timestamptz,
  ADD COLUMN sync_conflicts uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE memory_links ADD COLUMN synced_at timestamptz;
UPDATE memory_links SET synced_at=checked_at WHERE failed=false AND issues='[]';

-- Bootstrap from current IDs, including documents without a pre-upgrade
-- history. No body, title, provider path, bearer token or file bytes are copied.
WITH initial AS (
  SELECT space_id,'page' AS kind,id AS resource,NULL::uuid AS parent FROM pages WHERE deleted_at IS NULL AND NOT is_template
  UNION ALL SELECT space_id,'file',id,NULL FROM file_heads
  UNION ALL SELECT l.space_id,'memory',n.page_id,l.id FROM memory_link_pages n
    JOIN memory_links l ON l.id=n.link_id WHERE n.markdown IS NOT NULL
  UNION ALL SELECT c.space_id,'collection',n.id,c.id FROM collection_notes n
    JOIN knowledge_collections c ON c.id=n.collection_id
)
INSERT INTO connector_events(space_id,tick,kind,resource_id,container_id,operation,file_id)
 SELECT space_id,row_number() OVER (PARTITION BY space_id ORDER BY kind,resource),kind,resource,parent,'create',
   CASE WHEN kind='file' THEN (SELECT current_id FROM file_heads WHERE id=initial.resource) END FROM initial;
INSERT INTO connector_heads SELECT space_id,max(tick) FROM connector_events GROUP BY space_id;

CREATE FUNCTION record_connector_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sid uuid; resource uuid; parent uuid; origin_id uuid; category text; action text; position_id bigint; attachment uuid;
        old_visible boolean; new_visible boolean;
BEGIN
  IF TG_TABLE_NAME='collection_notes' THEN
    parent := coalesce(NEW.collection_id,OLD.collection_id);
    SELECT space_id INTO sid FROM knowledge_collections WHERE id=parent;
    category := 'collection';
    resource := coalesce(NEW.id,OLD.id);
    origin_id := NEW.agent_id;
    action := CASE WHEN TG_OP='INSERT' THEN 'create' WHEN TG_OP='DELETE' THEN 'delete'
      WHEN NEW.title IS DISTINCT FROM OLD.title THEN 'rename' ELSE 'edit' END;
  ELSE
    sid := NEW.space_id;
    resource := NEW.resource_id;
    category := NEW.kind;
    IF NEW.actor_id IS DISTINCT FROM NEW.sponsor_id THEN origin_id := NEW.actor_id; END IF;
    IF category='memory' THEN
      parent := (coalesce(NEW.result_snapshot,NEW.base_snapshot)->>'link_id')::uuid;
    ELSIF category='file' THEN
      attachment := (NEW.result_snapshot->>'id')::uuid;
    END IF;
    old_visible := NEW.base_snapshot IS NOT NULL AND NEW.base_snapshot->>'deleted_at' IS NULL
      AND NOT coalesce((NEW.base_snapshot->>'is_template')::boolean,false);
    new_visible := NEW.result_snapshot IS NOT NULL AND NEW.result_snapshot->>'deleted_at' IS NULL
      AND NOT coalesce((NEW.result_snapshot->>'is_template')::boolean,false);
    IF NOT old_visible AND NOT new_visible THEN RETURN NULL; END IF;
    action := CASE
      WHEN NOT new_visible THEN 'delete'
      WHEN NEW.operation IN ('merge','undo','restore','replace') THEN NEW.operation
      WHEN NEW.base_snapshot IS NULL THEN 'create'
      WHEN NOT old_visible THEN 'restore'
      WHEN NEW.base_snapshot->>'title' IS DISTINCT FROM NEW.result_snapshot->>'title' THEN 'rename'
      ELSE 'edit' END;
  END IF;
  IF sid IS NULL THEN RETURN NULL; END IF;
  INSERT INTO connector_heads(space_id,tick) VALUES(sid,1)
    ON CONFLICT(space_id) DO UPDATE SET tick=connector_heads.tick+1 RETURNING tick INTO position_id;
  INSERT INTO connector_events(space_id,tick,kind,resource_id,container_id,operation,origin,file_id)
    VALUES(sid,position_id,category,resource,parent,action,origin_id,attachment);
  RETURN NULL;
END $$;
CREATE TRIGGER replay_knowledge AFTER INSERT ON knowledge_revisions
  FOR EACH ROW EXECUTE FUNCTION record_connector_event();
CREATE TRIGGER replay_collections AFTER INSERT OR UPDATE OR DELETE ON collection_notes
  FOR EACH ROW EXECUTE FUNCTION record_connector_event();
