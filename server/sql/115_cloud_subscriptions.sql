-- A Stripe customer belongs to exactly one workspace, independent of its owners.
-- No webhook bodies, checkout URLs, payment details or credentials are stored.
CREATE TABLE cloud_subscriptions (
  space_id uuid PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
  customer_id text UNIQUE,
  subscription_id text UNIQUE,
  status text NOT NULL DEFAULT 'unsubscribed',
  paid_through timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  checkout_id text UNIQUE,
  checkout_until timestamptz,
  checkout_attempt uuid NOT NULL DEFAULT gen_random_uuid(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE VIEW cloud_active_spaces AS
  SELECT space_id FROM cloud_subscriptions
  WHERE status = 'active' AND paid_through > now();

CREATE TABLE cloud_billing_events (
  event_id text PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES cloud_subscriptions(space_id) ON DELETE CASCADE,
  event_type text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cloud_billing_events_space_time ON cloud_billing_events(space_id, processed_at);
