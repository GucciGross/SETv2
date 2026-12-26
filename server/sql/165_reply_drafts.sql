-- A private draft can outlive the assignment. Retain the association after a
-- discard so a delayed retry cannot bring a deleted working copy back.
ALTER TABLE page_drafts ADD COLUMN reply_work_id uuid REFERENCES agent_work(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX page_drafts_from_reply ON page_drafts(reply_work_id) WHERE reply_work_id IS NOT NULL;
