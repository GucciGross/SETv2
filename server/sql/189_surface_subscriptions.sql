-- Delivery is an invalidation. Clients replay through a scoped cursor and
-- always reauthorize the referenced object. No outbound endpoint is stored.
CREATE TABLE surface_subscriptions (
  token_id uuid PRIMARY KEY REFERENCES mcp_tokens(id) ON DELETE CASCADE,
  subscribed_at timestamptz NOT NULL DEFAULT now()
);
