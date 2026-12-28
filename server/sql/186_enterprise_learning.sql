-- Measure confirmed activity, separately from HTTP calls and current balances.
-- Creation triggers fire once on a winning insert, never on a replay or rollback.
CREATE TRIGGER enterprise_setup AFTER INSERT ON workspace_setups
  FOR EACH ROW EXECUTE FUNCTION enterprise_activity('workspace_setups');
CREATE TRIGGER enterprise_training_draft AFTER INSERT ON training_drafts
  FOR EACH ROW WHEN (NEW.content IS NOT NULL) EXECUTE FUNCTION enterprise_activity('training_drafts');
CREATE TRIGGER enterprise_suggestion AFTER INSERT ON sop_suggestions
  FOR EACH ROW EXECUTE FUNCTION enterprise_activity('sop_suggestions');
CREATE TRIGGER enterprise_proposal AFTER INSERT ON procedure_proposals
  FOR EACH ROW EXECUTE FUNCTION enterprise_activity('sop_proposals');
CREATE TRIGGER enterprise_proposal_review AFTER UPDATE OF decided_at ON procedure_proposals
  FOR EACH ROW WHEN (OLD.decided_at IS NULL AND NEW.decided_at IS NOT NULL)
  EXECUTE FUNCTION enterprise_activity('sop_decisions');
CREATE TRIGGER enterprise_page_tags AFTER UPDATE OF tags ON pages
  FOR EACH ROW WHEN (OLD.tags IS DISTINCT FROM NEW.tags) EXECUTE FUNCTION enterprise_activity('tag_edits');

-- Look up the workspace through its parent. Only counts enter enterprise_usage.
CREATE FUNCTION enterprise_learning_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE w uuid;
BEGIN
  IF TG_TABLE_NAME='sources' THEN
    SELECT space_id INTO w FROM notebooks WHERE id=NEW.notebook_id;
  ELSE
    SELECT space_id INTO w FROM procedure_releases WHERE id=NEW.release_id;
  END IF;
  INSERT INTO enterprise_usage(account_id,space_id,metric,units)
    SELECT enterprise_id,w,TG_ARGV[0],1 FROM cloud_subscriptions WHERE space_id=w AND enterprise_id IS NOT NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER enterprise_source_tags AFTER UPDATE OF tags ON sources
  FOR EACH ROW WHEN (OLD.tags IS DISTINCT FROM NEW.tags) EXECUTE FUNCTION enterprise_learning_activity('tag_edits');
CREATE TRIGGER enterprise_enrollment AFTER INSERT ON procedure_enrollments
  FOR EACH ROW EXECUTE FUNCTION enterprise_learning_activity('sop_enrollments');
CREATE TRIGGER enterprise_procedure_lesson AFTER INSERT ON procedure_lesson_receipts
  FOR EACH ROW EXECUTE FUNCTION enterprise_learning_activity('sop_lesson_receipts');
CREATE TRIGGER enterprise_procedure_ack AFTER INSERT ON procedure_responses
  FOR EACH ROW WHEN (NEW.stage='ack') EXECUTE FUNCTION enterprise_learning_activity('sop_acknowledgements');
CREATE TRIGGER enterprise_procedure_check AFTER INSERT ON procedure_responses
  FOR EACH ROW WHEN (NEW.stage<>'ack') EXECUTE FUNCTION enterprise_learning_activity('sop_responses');
