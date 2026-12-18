-- Only ordinary shared workspace material. Account links and restricted notes
-- are joined at query time and never enter the shared embedding cache.
CREATE VIEW intelligence_documents AS
SELECT d.*, md5(jsonb_build_array(title,body)::text) AS revision FROM (
 SELECT space_id,'page'::text kind,id,id AS parent_id,title,markdown AS body,updated_at,''::text locator
 FROM pages WHERE deleted_at IS NULL AND NOT is_template
 UNION ALL
 SELECT n.space_id,'source',c.id,s.id,s.name,concat_ws(E'\n',c.heading,c.content),s.created_at,
 concat_ws(' · ',n.title,c.page_label,'part '||(c.idx+1))
 FROM chunks c JOIN notebooks n ON n.id=c.notebook_id JOIN sources s ON s.id=c.source_id
 AND s.notebook_id=n.id AND s.status='ready'
 UNION ALL
 SELECT d.space_id,'row',r.id,d.id,d.name,r.cells::text,r.updated_at,'Database row'
 FROM db_rows r JOIN databases d ON d.id=r.database_id
 UNION ALL
 SELECT space_id,'database',id,id,name,'',created_at,'Database' FROM databases
 UNION ALL
 SELECT space_id,'notebook',id,id,title,coalesce(description,''),created_at,'Notebook' FROM notebooks
 UNION ALL
 SELECT space_id,'training',id,id,title,coalesce(description,''),created_at,'Learning path' FROM learning_paths
 UNION ALL
 SELECT f.space_id,'file',f.id,f.id,f.name,f.mime,f.created_at,'Attachment'
 FROM files f WHERE f.pending_until IS NULL
 UNION ALL
 SELECT m.space_id,'media',md5(f.id::text||':'||s.idx)::uuid,f.id,f.name,s.part->>'text',m.indexed_at,
 concat_ws(' · ',s.part->>'kind','page '||(s.part->>'page'),(s.part->>'seconds')||'s')
 FROM media_index m JOIN files f ON f.space_id=m.space_id AND f.id=m.file_id
 CROSS JOIN LATERAL jsonb_array_elements(m.segments) WITH ORDINALITY s(part,idx)
 WHERE f.pending_until IS NULL AND (f.sha256 IS NULL OR f.sha256=m.sha256) AND s.part->>'text' IS NOT NULL
) d;

CREATE TABLE intelligence_settings(
 space_id uuid PRIMARY KEY REFERENCES spaces ON DELETE CASCADE,
 fingerprint text NOT NULL, reranker text NOT NULL DEFAULT '',
 indexed_at timestamptz, failed_at timestamptz
);
CREATE TABLE intelligence_vectors(
 space_id uuid REFERENCES intelligence_settings ON DELETE CASCADE,
 kind text, id uuid, revision text NOT NULL, fingerprint text NOT NULL,
 vectors jsonb NOT NULL, PRIMARY KEY(space_id,kind,id)
);
-- Same cosine ordering on plain Postgres and pgvector deployments.
CREATE FUNCTION intelligence_cosine(a jsonb,b jsonb) RETURNS float8 LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT CASE WHEN jsonb_array_length(a)=jsonb_array_length(b)
 THEN sum(x*y)/nullif(sqrt(sum(x*x)*sum(y*y)),0) END
 FROM (SELECT av::float8 x,bv::float8 y FROM jsonb_array_elements_text(a) WITH ORDINALITY aa(av,i)
 JOIN jsonb_array_elements_text(b) WITH ORDINALITY bb(bv,i) USING(i)) pairs
$$;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_extension WHERE extname='vector') THEN
 EXECUTE $sql$CREATE OR REPLACE FUNCTION intelligence_cosine(a jsonb,b jsonb) RETURNS float8 LANGUAGE sql IMMUTABLE STRICT AS '
 SELECT CASE WHEN jsonb_array_length(a)=jsonb_array_length(b) THEN 1-(a::text::vector <=> b::text::vector) END'$sql$;
 END IF;
END $$;
CREATE TABLE intelligence_reviews(
 space_id uuid REFERENCES spaces ON DELETE CASCADE, kind text, id uuid, revision text,
 reviewer uuid REFERENCES users ON DELETE CASCADE, decision text NOT NULL CHECK(decision IN ('verified','superseded','useful','irrelevant')),
 reviewed_at timestamptz NOT NULL DEFAULT now(),
 authority boolean NOT NULL, PRIMARY KEY(space_id,kind,id,revision,reviewer,authority)
);
CREATE TABLE intelligence_metrics(
 space_id uuid REFERENCES spaces ON DELETE CASCADE, day date DEFAULT current_date,
 searches bigint DEFAULT 0, empty_results bigint DEFAULT 0, conflicts bigint DEFAULT 0,
 elapsed_ms bigint DEFAULT 0, reranked bigint DEFAULT 0, PRIMARY KEY(space_id,day)
);
-- Extend existing MCP invalidation beyond page updates.
CREATE FUNCTION intelligence_tick() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sid uuid;
BEGIN
 IF TG_TABLE_NAME='db_rows' THEN
 SELECT space_id INTO sid FROM databases WHERE id=coalesce(NEW.database_id,OLD.database_id);
 ELSE
 SELECT space_id INTO sid FROM notebooks WHERE id=coalesce(NEW.notebook_id,OLD.notebook_id);
 END IF;
 INSERT INTO knowledge_clocks(space_id,tick) SELECT id,1 FROM spaces WHERE id=sid
 ON CONFLICT(space_id) DO UPDATE SET tick=knowledge_clocks.tick+1;
 RETURN NULL;
END $$;
CREATE TRIGGER intel_rows AFTER INSERT OR UPDATE OR DELETE ON db_rows FOR EACH ROW EXECUTE FUNCTION intelligence_tick();
CREATE TRIGGER intel_sources AFTER INSERT OR UPDATE OR DELETE ON sources FOR EACH ROW EXECUTE FUNCTION intelligence_tick();
DO $$ DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['databases','notebooks','files','media_index','learning_paths','links','intelligence_reviews']
 LOOP
 EXECUTE format('CREATE TRIGGER intel_change AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION bump_knowledge_clock()',t);
 END LOOP;
END $$;
