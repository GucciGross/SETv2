-- Keep the original Stripe customer on the paying workspace. A second
-- workspace can have either its own subscription or a link, never both.
-- An expired checkout can leave an unused customer for future checkout.
ALTER TABLE cloud_subscriptions
  ADD COLUMN plan text CHECK (plan IN ('team','multi')),
  ADD COLUMN workspace_limit bigint NOT NULL DEFAULT 1 CHECK (workspace_limit >= 1),
  ADD COLUMN checkout_plan text CHECK (checkout_plan IN ('team','multi')),
  ADD COLUMN billing_space_id uuid REFERENCES cloud_subscriptions(space_id) ON DELETE SET NULL,
  ADD CONSTRAINT cloud_single_payer CHECK (billing_space_id IS NULL OR (
    billing_space_id <> space_id AND subscription_id IS NULL
    AND status = 'unsubscribed' AND checkout_id IS NULL AND plan IS NULL
  ));

UPDATE cloud_subscriptions SET plan='team' WHERE subscription_id IS NOT NULL;
UPDATE cloud_subscriptions SET checkout_plan='team' WHERE checkout_id IS NOT NULL;
CREATE INDEX cloud_covered_spaces ON cloud_subscriptions(billing_space_id, updated_at, space_id)
  WHERE billing_space_id IS NOT NULL;

-- Apply the same time and plan checks to HTTP, sockets, shared links and
-- gateway queries. If a limit drops, pause the newest links without deleting
-- workspaces. Membership and credits never flow through a billing link.
CREATE OR REPLACE VIEW cloud_active_spaces AS
  SELECT space_id FROM cloud_subscriptions
    WHERE status='active' AND paid_through > now() AND billing_space_id IS NULL
  UNION ALL
  SELECT child.space_id FROM cloud_subscriptions parent
    CROSS JOIN LATERAL (
      SELECT b.space_id FROM cloud_subscriptions b
      WHERE b.billing_space_id = parent.space_id
      ORDER BY b.updated_at, b.space_id
      LIMIT (parent.workspace_limit - 1)
    ) child
    WHERE parent.status='active' AND parent.paid_through > now()
      AND parent.plan='multi' AND parent.billing_space_id IS NULL;
