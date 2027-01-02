-- ITEM-165: first-party activation funnel events.
--
-- Privacy-safe: event name, time, an anonymous visitor id (random, no IP/PII),
-- or a tenant id for a signed-in milestone. No prompt, key or request body.
-- Idempotent: re-applied on every deploy (scripts/migrate.sh).

CREATE TABLE IF NOT EXISTS funnel_events (
    id BIGSERIAL PRIMARY KEY,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    event TEXT NOT NULL,
    visitor_id TEXT,
    tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_funnel_events_event_time
    ON funnel_events (event, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_funnel_events_tenant_event
    ON funnel_events (tenant_id, event);
