-- The workspace is the retention boundary. Deleting a parent page, file,
-- connection or user must never erase an earlier revision.
ALTER TABLE page_versions DROP CONSTRAINT page_versions_page_id_fkey;
CREATE TABLE knowledge_revisions (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('page','file','memory')),
  resource_id uuid NOT NULL,
  base_id uuid,
  base_snapshot jsonb,
  result_snapshot jsonb,
  operation text NOT NULL,
  actor_id uuid, sponsor_id uuid, agent_name text, tool text,
  source text NOT NULL,
  retry_key uuid, request_hash text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX knowledge_timeline ON knowledge_revisions(space_id,kind,resource_id,seq DESC);
CREATE INDEX knowledge_retry ON knowledge_revisions(space_id,retry_key) WHERE retry_key IS NOT NULL;
CREATE TRIGGER retain_knowledge BEFORE UPDATE OR DELETE ON knowledge_revisions
  FOR EACH ROW EXECUTE FUNCTION protect_knowledge_revision();

-- Preserve missing results, actors and rich content as unknown. Never infer
-- the result of an old edit from today's page.
INSERT INTO knowledge_revisions(id,space_id,kind,resource_id,base_snapshot,result_snapshot,
  operation,actor_id,sponsor_id,agent_name,tool,source,created_at)
SELECT id,space_id,'page',page_id,jsonb_build_object('title',title,'markdown',markdown),
  CASE WHEN result_markdown IS NOT NULL THEN jsonb_build_object('markdown',result_markdown) END,
  'legacy',coalesce(agent_id,edited_by),edited_by,agent_name,agent_tool,
  CASE WHEN agent_id IS NOT NULL THEN 'mcp' ELSE 'unknown' END,created_at
FROM page_versions ORDER BY created_at,id;

ALTER TABLE pages ADD COLUMN history_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE memory_link_pages ADD COLUMN history_id uuid NOT NULL DEFAULT gen_random_uuid();

-- A workspace file has a stable history. Versions have distinct immutable
-- storage keys so an existing lesson, share or receipt keeps its exact bytes.
ALTER TABLE files ADD COLUMN series_id uuid;
CREATE TABLE file_heads (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  current_id uuid NOT NULL UNIQUE,
  history_id uuid NOT NULL DEFAULT gen_random_uuid(),
  details jsonb NOT NULL
);
CREATE INDEX workspace_file_heads ON file_heads(space_id);
CREATE FUNCTION file_details(f files) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('id',f.id,'name',f.name,'mime',f.mime,'size_bytes',f.size_bytes,'sha256',f.sha256)
$$;
INSERT INTO file_heads(id,space_id,current_id,details)
  SELECT id,space_id,id,file_details(f) FROM files f WHERE pending_until IS NULL;
INSERT INTO knowledge_revisions(id,space_id,kind,resource_id,result_snapshot,operation,source,created_at)
  SELECT h.history_id,h.space_id,'file',h.id,h.details,'legacy','unknown',f.created_at
    FROM file_heads h JOIN files f ON f.id=h.id;

CREATE FUNCTION revision_image(kind text, item jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE kind
    WHEN 'file_heads' THEN item->'details'
    WHEN 'memory_link_pages' THEN jsonb_build_object('link_id',item->'link_id','source_key',item->'source_key',
      'title',item->'title','markdown',item->'markdown','revision',item->'revision')
    ELSE item - ARRAY['updated_at','created_at','created_by','space_id','history_id','id']
  END
$$;

-- Separate assignment from capture. INSERT ... ON CONFLICT DO NOTHING must
-- not produce a phantom entry. Only AFTER sees rows that actually changed.
CREATE FUNCTION advance_history_id() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF revision_image(TG_TABLE_NAME,to_jsonb(OLD)) IS DISTINCT FROM revision_image(TG_TABLE_NAME,to_jsonb(NEW)) THEN
    NEW.history_id := gen_random_uuid();
  ELSE
    NEW.history_id := OLD.history_id;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION capture_knowledge_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  before_row jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  after_row jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  item jsonb := coalesce(after_row,before_row);
  who jsonb := nullif(current_setting('set.writer',true),'')::jsonb;
  sid uuid := (item->>'space_id')::uuid;
  rid uuid := (item->>'id')::uuid;
  category text := CASE TG_TABLE_NAME WHEN 'pages' THEN 'page' WHEN 'file_heads' THEN 'file' ELSE 'memory' END;
  sponsor uuid := (who->>'user')::uuid;
  origin text := who->>'source';
  rev uuid := coalesce((after_row->>'history_id')::uuid,gen_random_uuid());
BEGIN
  IF TG_OP='UPDATE' AND before_row->>'history_id'=after_row->>'history_id' THEN RETURN NULL; END IF;
  IF category='memory' THEN
    IF item->>'markdown' IS NULL THEN RETURN NULL; END IF;
    rid := (item->>'page_id')::uuid;
    SELECT l.space_id,coalesce(sponsor,l.user_id) INTO sid,sponsor
      FROM memory_links l WHERE l.id=(item->>'link_id')::uuid;
    origin := coalesce(origin,'sync');
  ELSIF category='page' AND TG_OP='INSERT' THEN
    sponsor := coalesce(sponsor,(item->>'created_by')::uuid);
  END IF;
  IF sid IS NULL OR NOT EXISTS (SELECT 1 FROM spaces WHERE id=sid) THEN RETURN NULL; END IF;
  INSERT INTO knowledge_revisions(id,space_id,kind,resource_id,base_id,base_snapshot,result_snapshot,
    operation,actor_id,sponsor_id,agent_name,tool,source,retry_key,request_hash)
  VALUES(rev,sid,category,rid,(before_row->>'history_id')::uuid,
    revision_image(TG_TABLE_NAME,before_row),revision_image(TG_TABLE_NAME,after_row),
    coalesce(who->>'operation',lower(TG_OP)),coalesce((who->>'agent')::uuid,sponsor),sponsor,
    who->>'name',who->>'tool',coalesce(origin,'system'),coalesce((who->>'key')::uuid,rev),who->>'hash');
  RETURN NULL;
END $$;
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['pages','memory_link_pages','file_heads'] LOOP
    EXECUTE format('CREATE TRIGGER advance_history BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION advance_history_id()',tbl);
    EXECUTE format('CREATE TRIGGER capture_history AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION capture_knowledge_change()',tbl);
  END LOOP;
END $$;

CREATE FUNCTION activate_file_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    DELETE FROM file_heads WHERE current_id=OLD.id;
  ELSIF NEW.pending_until IS NULL AND (TG_OP='INSERT' OR OLD.pending_until IS NOT NULL) THEN
    IF NEW.series_id IS NULL THEN
      INSERT INTO file_heads(id,space_id,current_id,details) VALUES(NEW.id,NEW.space_id,NEW.id,file_details(NEW));
    ELSE
      UPDATE file_heads SET current_id=NEW.id,details=file_details(NEW)
      WHERE id=NEW.series_id AND space_id=NEW.space_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'File history unavailable'; END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER activate_file AFTER INSERT OR UPDATE OR DELETE ON files
  FOR EACH ROW EXECUTE FUNCTION activate_file_version();
