-- ITEM-156: per-workspace signed alert webhooks and their delivery queue.
--
-- A destination belongs to one workspace; the signing secret is encrypted at
-- rest with PROVIDER_ENCRYPTION_KEY (the same cipher as provider keys) and is
-- only shown once, at creation. Every lifecycle change (fired / refired /
-- cleared) enqueues one delivery per destination whose families subscribe to
-- it, with the exact body bytes stored so a retry signs and sends the same
-- payload the receiver can dedupe by event_id.
CREATE TABLE IF NOT EXISTS alert_webhooks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    secret_encrypted TEXT NOT NULL,
    families TEXT[] NOT NULL DEFAULT ARRAY['spend','waste','errors','latency','providers'],
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_alert_webhooks_tenant_url
    ON alert_webhooks (tenant_id, url);

CREATE TABLE IF NOT EXISTS alert_deliveries (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    webhook_id UUID NOT NULL REFERENCES alert_webhooks(id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    event_id UUID NOT NULL,
    event TEXT NOT NULL,
    class TEXT NOT NULL,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_attempt_at TIMESTAMPTZ,
    last_status INTEGER,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    delivered_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_alert_deliveries_due
    ON alert_deliveries (status, next_attempt_at);

CREATE INDEX IF NOT EXISTS idx_alert_deliveries_webhook
    ON alert_deliveries (webhook_id, created_at DESC);
