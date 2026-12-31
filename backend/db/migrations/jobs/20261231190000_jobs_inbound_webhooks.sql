-- Idempotent delivery ledger for Core Platform domain event webhooks
-- (e.g. account erasure, entitlement updates, ERP hiring events).

CREATE TABLE IF NOT EXISTS jobs.inbound_webhook_deliveries (
    event_id text NOT NULL,
    topic text DEFAULT ''::text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobs_inbound_webhook_deliveries_pkey PRIMARY KEY (event_id)
);

CREATE INDEX IF NOT EXISTS idx_jobs_inbound_webhook_deliveries_received_at
    ON jobs.inbound_webhook_deliveries (received_at DESC);
