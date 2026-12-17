CREATE TABLE knowledge_collections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 name text NOT NULL, UNIQUE(space_id,name)
);
CREATE TABLE collection_roles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 collection_id uuid NOT NULL REFERENCES knowledge_collections(id) ON DELETE CASCADE,
 name text NOT NULL, can_create boolean NOT NULL, can_edit boolean NOT NULL,
 UNIQUE(collection_id,name), UNIQUE(collection_id,id)
);
CREATE TABLE collection_grants (
 collection_id uuid NOT NULL, role_id uuid NOT NULL,
 principal uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('user','agent')),
 PRIMARY KEY(collection_id,kind,principal),
 FOREIGN KEY(collection_id,role_id) REFERENCES collection_roles(collection_id,id) ON DELETE CASCADE
);
-- Separate storage keeps ordinary workspace search, shares and training exports out of restricted notes.
CREATE TABLE collection_notes (
 id uuid PRIMARY KEY,
 collection_id uuid NOT NULL REFERENCES knowledge_collections(id) ON DELETE CASCADE,
 title text NOT NULL, markdown text NOT NULL, revision integer NOT NULL DEFAULT 1,
 author uuid NOT NULL, agent_id uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX collection_notes_list ON collection_notes(collection_id, updated_at DESC);
CREATE TABLE collection_revisions (
 note_id uuid NOT NULL REFERENCES collection_notes(id) ON DELETE CASCADE,
 revision integer NOT NULL, snapshot jsonb NOT NULL,
 PRIMARY KEY(note_id,revision)
);
CREATE FUNCTION capture_collection_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO collection_revisions VALUES(NEW.id,NEW.revision,to_jsonb(NEW));
 RETURN NEW;
END $$;
CREATE TRIGGER collection_revision AFTER INSERT OR UPDATE ON collection_notes
 FOR EACH ROW EXECUTE FUNCTION capture_collection_revision();

-- A serialized per-workspace counter avoids gaps from out-of-order commits.
CREATE TABLE knowledge_clocks (
 space_id uuid PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
 tick bigint NOT NULL DEFAULT 0
);
CREATE FUNCTION bump_knowledge_clock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sid uuid;
BEGIN
 sid := COALESCE(NEW.space_id,OLD.space_id);
 INSERT INTO knowledge_clocks(space_id,tick) SELECT id,1 FROM spaces WHERE id=sid
 ON CONFLICT(space_id) DO UPDATE SET tick=knowledge_clocks.tick+1;
 RETURN NULL;
END $$;
CREATE TRIGGER workspace_page_tick AFTER INSERT OR UPDATE OR DELETE ON pages
 FOR EACH ROW EXECUTE FUNCTION bump_knowledge_clock();
CREATE FUNCTION protect_knowledge_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='page_versions' AND TG_OP='UPDATE' AND (to_jsonb(NEW)->>'edited_by') IS NULL
   AND (to_jsonb(NEW)-'edited_by')=(to_jsonb(OLD)-'edited_by') THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'Knowledge revisions are append only';
END $$;
CREATE TRIGGER protect_collection_history BEFORE UPDATE OR DELETE ON collection_revisions
 FOR EACH ROW EXECUTE FUNCTION protect_knowledge_revision();
CREATE TRIGGER protect_page_history BEFORE UPDATE OR DELETE ON page_versions
 FOR EACH ROW EXECUTE FUNCTION protect_knowledge_revision();
CREATE TABLE mcp_subscriptions (
 token_id uuid PRIMARY KEY REFERENCES mcp_tokens(id) ON DELETE CASCADE,
 subscribed_at timestamptz NOT NULL DEFAULT now()
);
