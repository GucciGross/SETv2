-- Edit rules are independent of workspace visibility and public read links.
CREATE TABLE resource_rules (
  kind text NOT NULL CHECK(kind IN ('pages','databases','learning_paths','files')),
  resource_id uuid NOT NULL,
  collection_id uuid NOT NULL REFERENCES knowledge_collections(id) ON DELETE CASCADE,
  PRIMARY KEY(kind,resource_id)
);
CREATE INDEX resource_rules_collection ON resource_rules(collection_id);
CREATE FUNCTION remove_resource_rule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM resource_rules WHERE kind=TG_TABLE_NAME AND resource_id=OLD.id;
 RETURN OLD;
END $$;
CREATE TRIGGER forget_page_rule AFTER DELETE ON pages FOR EACH ROW EXECUTE FUNCTION remove_resource_rule();
CREATE TRIGGER forget_database_rule AFTER DELETE ON databases FOR EACH ROW EXECUTE FUNCTION remove_resource_rule();
CREATE TRIGGER forget_path_rule AFTER DELETE ON learning_paths FOR EACH ROW EXECUTE FUNCTION remove_resource_rule();
CREATE TRIGGER forget_file_rule AFTER DELETE ON files FOR EACH ROW EXECUTE FUNCTION remove_resource_rule();
