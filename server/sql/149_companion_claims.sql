-- A result belongs to the pairing that claimed it. Work already in flight
-- during the upgrade has no verifiable claimant.
ALTER TABLE teach_tasks ADD COLUMN IF NOT EXISTS claimed_by uuid REFERENCES companion_tokens(id) ON DELETE SET NULL;
UPDATE teach_tasks SET status='error', result='Companion session ended. Request a new demonstration.', finished_at=now()
WHERE status='running' AND claimed_by IS NULL;
