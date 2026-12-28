-- Only company, workspace, meter, timestamp and units. Workspace deletion
-- closes balances without deleting the historical invoice evidence.
CREATE TABLE enterprise_usage (
  account_id uuid NOT NULL REFERENCES enterprise_accounts,
  space_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  metric text NOT NULL,
  units bigint NOT NULL CHECK (units <> 0)
);
CREATE INDEX enterprise_usage_month ON enterprise_usage(account_id,occurred_at,space_id);

-- Managed AI holds can be released. Record a settled request once, at the
-- time of the original request, independently of the prepaid credit ledger.
CREATE TABLE enterprise_ai_receipts (
  event_id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES enterprise_accounts,
  space_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL,
  kind text NOT NULL,
  model text NOT NULL,
  prompt_tokens integer NOT NULL,
  completion_tokens integer NOT NULL,
  cost_usd numeric(12,6) NOT NULL
);
CREATE INDEX enterprise_ai_month ON enterprise_ai_receipts(account_id,occurred_at,space_id);
CREATE FUNCTION enterprise_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO enterprise_ai_receipts
    VALUES(NEW.id,NEW.enterprise_id,NEW.space_id,NEW.created_at,NEW.kind,NEW.model,NEW.prompt_tokens,NEW.completion_tokens,NEW.cost_usd)
    ON CONFLICT (event_id) DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER enterprise_settle AFTER INSERT OR UPDATE OF estimated ON usage_events
  FOR EACH ROW WHEN (NEW.enterprise_id IS NOT NULL AND NOT NEW.estimated) EXECUTE FUNCTION enterprise_settlement();
INSERT INTO enterprise_ai_receipts
  SELECT id,enterprise_id,space_id,created_at,kind,model,prompt_tokens,completion_tokens,cost_usd
  FROM usage_events WHERE enterprise_id IS NOT NULL AND NOT estimated;

-- Account for one copy of each shared file or model and each notebook source
-- payload. For a source without a retained file, count its UTF-8 text.
CREATE FUNCTION enterprise_source_bytes(s sources) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN s.meta ? 'storedFile' THEN COALESCE(s.size_bytes,0)
    ELSE COALESCE(octet_length(s.text_content),0) END::bigint
$$;

CREATE FUNCTION enterprise_open(a uuid,w uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO enterprise_usage(account_id,space_id,metric,units)
  SELECT a,w,m,n FROM (
    SELECT 'workspaces' AS m,1::bigint AS n
    UNION ALL SELECT 'seats',count(*) FROM workspace_members WHERE space_id=w AND suspended_at IS NULL
    UNION ALL SELECT 'pages',count(*) FROM pages WHERE space_id=w AND deleted_at IS NULL
    UNION ALL SELECT 'notebooks',count(*) FROM notebooks WHERE space_id=w
    UNION ALL SELECT 'sources',count(*) FROM sources s JOIN notebooks b ON s.notebook_id=b.id WHERE b.space_id=w
    UNION ALL SELECT 'courses',count(*) FROM learning_paths WHERE space_id=w
    UNION ALL SELECT 'agents',count(*) FROM workspace_agents WHERE space_id=w AND revoked_at IS NULL
    UNION ALL SELECT 'storage_bytes',sum(size_bytes) FROM files WHERE space_id=w AND pending_until IS NULL
    UNION ALL SELECT 'storage_bytes',sum(file_size) FROM models3d WHERE space_id=w
    UNION ALL SELECT 'storage_bytes',sum(enterprise_source_bytes(s))::bigint
      FROM sources s JOIN notebooks b ON s.notebook_id=b.id WHERE b.space_id=w
  ) AS balances WHERE n<>0
$$;
CREATE FUNCTION enterprise_coverage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.enterprise_id IS NOT DISTINCT FROM NEW.enterprise_id THEN RETURN NULL; END IF;
  IF OLD.enterprise_id IS NOT NULL THEN
    INSERT INTO enterprise_usage(account_id,space_id,metric,units)
      SELECT OLD.enterprise_id,OLD.space_id,metric,-sum(units) FROM enterprise_usage
      WHERE account_id=OLD.enterprise_id AND space_id=OLD.space_id
        AND metric IN ('workspaces','seats','pages','notebooks','sources','courses','agents','storage_bytes')
      GROUP BY metric HAVING sum(units)<>0;
  END IF;
  IF NEW.enterprise_id IS NOT NULL THEN PERFORM enterprise_open(NEW.enterprise_id,NEW.space_id); END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER enterprise_coverage_change AFTER INSERT OR DELETE OR UPDATE OF enterprise_id ON cloud_subscriptions
  FOR EACH ROW EXECUTE FUNCTION enterprise_coverage();
SELECT enterprise_open(enterprise_id,space_id) FROM cloud_subscriptions WHERE enterprise_id IS NOT NULL;

-- Log only changes to the measured fields. Names, page contents, member
-- identities, filenames and credentials never go into usage rows.
CREATE FUNCTION enterprise_resource() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  w uuid; a uuid; n bigint; bytes bigint := 0; removed bigint;
  adding boolean := TG_OP <> 'DELETE';
  removing boolean := TG_OP <> 'INSERT';
BEGIN
  IF TG_TABLE_NAME='sources' THEN
    SELECT space_id INTO w FROM notebooks WHERE id=COALESCE(NEW.notebook_id,OLD.notebook_id);
  ELSE
    w := COALESCE(NEW.space_id,OLD.space_id);
  END IF;
  SELECT enterprise_id INTO a FROM cloud_subscriptions WHERE space_id=w;
  IF a IS NULL THEN RETURN OLD; END IF;
  n := adding::int-removing::int;
  CASE TG_TABLE_NAME
    WHEN 'workspace_members' THEN
      n := (adding AND NEW.suspended_at IS NULL)::int - (removing AND OLD.suspended_at IS NULL)::int;
    WHEN 'pages' THEN
      n := (adding AND NEW.deleted_at IS NULL)::int - (removing AND OLD.deleted_at IS NULL)::int;
    WHEN 'workspace_agents' THEN
      n := (adding AND NEW.revoked_at IS NULL)::int - (removing AND OLD.revoked_at IS NULL)::int;
    WHEN 'files' THEN
      bytes := CASE WHEN adding AND NEW.pending_until IS NULL THEN NEW.size_bytes ELSE 0 END
             - CASE WHEN removing AND OLD.pending_until IS NULL THEN OLD.size_bytes ELSE 0 END;
    WHEN 'models3d' THEN
      bytes := COALESCE(NEW.file_size,0)-COALESCE(OLD.file_size,0);
    WHEN 'sources' THEN
      bytes := enterprise_source_bytes(NEW)-enterprise_source_bytes(OLD);
      IF TG_OP='INSERT' AND NEW.meta ? 'memo' THEN
        INSERT INTO enterprise_usage(account_id,space_id,metric,units)
          VALUES(a,w,CASE WHEN NEW.meta#>>'{memo,origin}'='plaud' THEN 'plaud_imports' ELSE 'other_memo_imports' END,1);
      END IF;
    WHEN 'notebooks' THEN
      -- The parent will already be gone when its source cascades run.
      IF TG_OP='DELETE' THEN
        SELECT -count(*),-sum(enterprise_source_bytes(s)) INTO removed,bytes FROM sources s WHERE notebook_id=OLD.id;
        IF removed<>0 THEN INSERT INTO enterprise_usage(account_id,space_id,metric,units) VALUES(a,w,'sources',removed); END IF;
      END IF;
    ELSE NULL;
  END CASE;
  IF n<>0 AND TG_ARGV[0] IS NOT NULL THEN
    INSERT INTO enterprise_usage(account_id,space_id,metric,units) VALUES(a,w,TG_ARGV[0],n);
  END IF;
  IF bytes<>0 THEN
    INSERT INTO enterprise_usage(account_id,space_id,metric,units) VALUES(a,w,'storage_bytes',bytes);
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER enterprise_seats AFTER INSERT OR DELETE OR UPDATE OF suspended_at ON workspace_members
  FOR EACH ROW EXECUTE FUNCTION enterprise_resource('seats');
CREATE TRIGGER enterprise_pages AFTER INSERT OR DELETE OR UPDATE OF deleted_at ON pages
  FOR EACH ROW EXECUTE FUNCTION enterprise_resource('pages');
CREATE TRIGGER enterprise_agent_access AFTER INSERT OR DELETE OR UPDATE OF revoked_at ON workspace_agents
  FOR EACH ROW EXECUTE FUNCTION enterprise_resource('agents');
CREATE TRIGGER enterprise_files AFTER INSERT OR DELETE OR UPDATE OF pending_until,size_bytes ON files
  FOR EACH ROW EXECUTE FUNCTION enterprise_resource();
CREATE TRIGGER enterprise_models AFTER INSERT OR DELETE OR UPDATE OF file_size ON models3d
  FOR EACH ROW EXECUTE FUNCTION enterprise_resource();
CREATE TRIGGER enterprise_sources AFTER INSERT OR DELETE OR UPDATE OF size_bytes,meta,text_content ON sources
  FOR EACH ROW EXECUTE FUNCTION enterprise_resource('sources');
CREATE TRIGGER enterprise_notebooks AFTER INSERT ON notebooks
  FOR EACH ROW EXECUTE FUNCTION enterprise_resource('notebooks');
CREATE TRIGGER enterprise_remove_notebook BEFORE DELETE ON notebooks
  FOR EACH ROW EXECUTE FUNCTION enterprise_resource('notebooks');
CREATE TRIGGER enterprise_courses AFTER INSERT OR DELETE ON learning_paths
  FOR EACH ROW EXECUTE FUNCTION enterprise_resource('courses');

-- Activity is counted on the authoritative transition, not on a button
-- press or delivery attempt. Failed tool calls are a separate metric.
CREATE FUNCTION enterprise_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE w uuid; m text := TG_ARGV[0];
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'path_progress' THEN
      IF NOT NEW.done OR (TG_OP='UPDATE' AND OLD.done) THEN RETURN NULL; END IF;
      SELECT space_id INTO w FROM learning_paths WHERE id=NEW.path_id;
    WHEN 'path_editions' THEN
      SELECT space_id INTO w FROM learning_paths WHERE id=NEW.path_id;
    WHEN 'edition_receipts','edition_assignments' THEN
      SELECT p.space_id INTO w FROM path_editions e JOIN learning_paths p ON e.path_id=p.id WHERE e.id=NEW.edition_id;
    WHEN 'mcp_calls' THEN
      w := NEW.space_id;
      IF NOT NEW.ok THEN m := 'mcp_errors'; END IF;
    ELSE w := NEW.space_id;
  END CASE;
  INSERT INTO enterprise_usage(account_id,space_id,metric,units)
    SELECT enterprise_id,w,m,1 FROM cloud_subscriptions WHERE space_id=w AND enterprise_id IS NOT NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER enterprise_mcp AFTER INSERT ON mcp_calls FOR EACH ROW EXECUTE FUNCTION enterprise_activity('mcp_calls');
CREATE TRIGGER enterprise_work AFTER INSERT ON agent_work FOR EACH ROW EXECUTE FUNCTION enterprise_activity('work_requests');
CREATE TRIGGER enterprise_live AFTER INSERT OR UPDATE OF done ON path_progress FOR EACH ROW EXECUTE FUNCTION enterprise_activity('live_completions');
CREATE TRIGGER enterprise_edition AFTER INSERT ON path_editions FOR EACH ROW EXECUTE FUNCTION enterprise_activity('editions');
CREATE TRIGGER enterprise_assignment AFTER INSERT ON edition_assignments FOR EACH ROW EXECUTE FUNCTION enterprise_activity('assignments');
CREATE TRIGGER enterprise_receipt AFTER INSERT ON edition_receipts FOR EACH ROW EXECUTE FUNCTION enterprise_activity('lesson_receipts');
CREATE TRIGGER enterprise_sop AFTER INSERT ON procedure_releases FOR EACH ROW EXECUTE FUNCTION enterprise_activity('sop_releases');
