-- A Cloud operator assigns a contract. Membership, hostnames and workspace
-- settings cannot create an entitlement. There is no prepaid or renewal date.
CREATE TABLE enterprise_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z][a-z0-9-]{1,38}[a-z0-9]$'),
  invoice_ref text NOT NULL UNIQUE CHECK (length(invoice_ref) BETWEEN 1 AND 80),
  provisioned_by uuid REFERENCES users ON DELETE SET NULL,
  request_id uuid NOT NULL UNIQUE,
  fingerprint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE cloud_subscriptions
  ADD COLUMN enterprise_id uuid REFERENCES enterprise_accounts,
  ADD COLUMN enterprise_request_id uuid,
  ADD CONSTRAINT enterprise_separate_billing CHECK (enterprise_id IS NULL OR (
    subscription_id IS NULL AND checkout_id IS NULL AND billing_space_id IS NULL
    AND status='unsubscribed' AND plan IS NULL AND checkout_plan IS NULL
    AND enterprise_request_id IS NOT NULL
  )),
  ADD UNIQUE(enterprise_id,enterprise_request_id);

-- Preserve the full subscription/coverage calculation, including the ordering
-- of Multi-workspace seats. Consumers continue to check one active-space view.
ALTER VIEW cloud_active_spaces RENAME TO cloud_prepaid_spaces;
CREATE VIEW cloud_active_spaces AS
  SELECT space_id FROM cloud_prepaid_spaces
  UNION ALL
  SELECT space_id FROM cloud_subscriptions WHERE enterprise_id IS NOT NULL;

-- Bind the billing mode when a request starts. A retry of settlement cannot
-- debit a prepaid balance for a call made on an invoice account, or vice versa.
ALTER TABLE usage_events ADD COLUMN enterprise_id uuid REFERENCES enterprise_accounts;
CREATE INDEX invoice_usage_month ON usage_events(enterprise_id,created_at) WHERE enterprise_id IS NOT NULL;
