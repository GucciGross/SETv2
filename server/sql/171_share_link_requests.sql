-- An explicit repeat by the same member returns the same public link.
-- Keep the receipt after revocation so a delayed retry cannot republish it.
ALTER TABLE share_links ADD COLUMN request_id uuid;
CREATE UNIQUE INDEX share_link_request ON share_links(space_id,created_by,request_id)
  WHERE request_id IS NOT NULL;
