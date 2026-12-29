-- ITEM-157: provider circuit breaker state, one row per provider.
--
-- Postgres is the source of truth so a trip survives a restart; the proxy keeps
-- a process-local mirror for the request path (no DB round trip per request).
-- `frozen` means the operator owns the state: the automatic loop does not move
-- it. Every change is also appended to config_audit (setting 'provider_breaker')
-- so the incident timeline reads one record.
CREATE TABLE IF NOT EXISTS provider_breakers (
    provider_id UUID PRIMARY KEY REFERENCES providers(id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'healthy',
    cooldown_until TIMESTAMPTZ,
    last_probe_at TIMESTAMPTZ,
    last_reason TEXT,
    frozen BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_provider_breakers_tenant
    ON provider_breakers (tenant_id);
