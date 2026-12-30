-- ITEM-160: per-workspace repeat and loop detection settings.
--
-- The wasted-call finding reads traces only; this row bounds the detection
-- window (seconds) and the loop threshold (calls in one window). Conservative
-- defaults: 5 minutes and 5 calls.
--
-- Idempotent: re-applied on every deploy (scripts/migrate.sh).

CREATE TABLE IF NOT EXISTS repeat_settings (
    tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    window_seconds INTEGER NOT NULL DEFAULT 300,
    loop_threshold INTEGER NOT NULL DEFAULT 5,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
