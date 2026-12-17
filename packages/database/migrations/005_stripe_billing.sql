
ALTER TABLE plans ADD COLUMN IF NOT EXISTS stripe_prices JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS provider_customer_id VARCHAR(255);

CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_provider_sub
  ON subscriptions (provider_subscription_id) WHERE provider_subscription_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_events_provider_event
  ON billing_events (provider_event_id) WHERE provider_event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_billing_events_created
  ON billing_events (created_at DESC);
