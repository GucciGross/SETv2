-- An edition identifies wording. A release identifies a human decision to use it.
-- No existing page, assignment or receipt is promoted on migration.
CREATE TABLE procedure_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  page_id uuid NOT NULL REFERENCES pages DEFERRABLE INITIALLY DEFERRED,
  path_id uuid NOT NULL REFERENCES learning_paths DEFERRABLE INITIALLY DEFERRED,
  edition_id uuid NOT NULL REFERENCES path_editions DEFERRABLE INITIALLY DEFERRED,
  predecessor_id uuid REFERENCES procedure_releases,
  title text NOT NULL, markdown text NOT NULL,
  digest text NOT NULL, request_id uuid NOT NULL, fingerprint text NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(), approved_by uuid NOT NULL,
  assignees uuid[] NOT NULL,
  UNIQUE(space_id, approved_by, request_id),
  UNIQUE(space_id, page_id, path_id, id)
);
CREATE TRIGGER frozen_release BEFORE UPDATE ON procedure_releases
  FOR EACH ROW EXECUTE FUNCTION reject_edition_update();

CREATE TABLE procedure_heads (
  space_id uuid NOT NULL, page_id uuid PRIMARY KEY, path_id uuid NOT NULL UNIQUE,
  release_id uuid NOT NULL UNIQUE,
  FOREIGN KEY (space_id,page_id,path_id,release_id)
    REFERENCES procedure_releases(space_id,page_id,path_id,id) ON DELETE CASCADE
);
CREATE VIEW procedure_guidance AS
  SELECT h.space_id,h.page_id,h.path_id,h.release_id,r.title,r.markdown,r.approved_at,r.edition_id
  FROM procedure_heads h JOIN procedure_releases r ON r.id=h.release_id;

-- The decision records what was reviewed even when the material is later replaced.
CREATE TABLE procedure_materials (
  release_id uuid REFERENCES procedure_releases ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('page','path','activity','quiz','rule')),
  target_id uuid NOT NULL, revision text NOT NULL, reason text NOT NULL,
  excluded boolean NOT NULL, PRIMARY KEY(release_id,kind,target_id)
);
CREATE INDEX procedure_material_target ON procedure_materials(kind,target_id) WHERE NOT excluded;
CREATE TRIGGER frozen_material BEFORE UPDATE ON procedure_materials
  FOR EACH ROW EXECUTE FUNCTION reject_edition_update();
CREATE VIEW procedure_retired AS
  SELECT h.space_id,m.kind,m.target_id,h.release_id
  FROM procedure_heads h JOIN procedure_materials m ON m.release_id=h.release_id
  WHERE NOT m.excluded AND NOT (m.kind='path' AND m.target_id=h.path_id);

-- Submission bodies may contain private assessment keys. Never store these in the
-- general activity stream, inbox, knowledge index or a tools response.
CREATE TABLE procedure_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  path_id uuid NOT NULL REFERENCES learning_paths ON DELETE CASCADE,
  author uuid NOT NULL, request_id uuid NOT NULL, fingerprint text NOT NULL,
  plan jsonb, preview jsonb, submitted_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz, decided_by uuid, release_id uuid REFERENCES procedure_releases ON DELETE CASCADE,
  UNIQUE(space_id,author,request_id)
);
CREATE UNIQUE INDEX procedure_pending ON procedure_proposals(path_id) WHERE decided_at IS NULL;
