-- ITEM-159: the frozen settlement baseline for a performance-priced engagement.
--
-- One baseline per workspace, locked once: the window and its totals are
-- snapshotted so later statements compare against the same number even after
-- traces age out or policies change. A trigger refuses UPDATE; a tenant cascade
-- delete is still allowed.
--
-- Idempotent: re-applied on every deploy (scripts/migrate.sh).

CREATE TABLE IF NOT EXISTS savings_baselines (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    window_days INTEGER NOT NULL,
    offset_days INTEGER NOT NULL DEFAULT 0,
    window_start TIMESTAMPTZ NOT NULL,
    window_end TIMESTAMPTZ NOT NULL,
    snapshot JSONB NOT NULL,
    locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_savings_baselines_tenant
    ON savings_baselines(tenant_id);

CREATE OR REPLACE FUNCTION savings_baselines_immutable() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'savings baseline is immutable';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_savings_baselines_immutable ON savings_baselines;
CREATE TRIGGER trg_savings_baselines_immutable
    BEFORE UPDATE ON savings_baselines
    FOR EACH ROW EXECUTE FUNCTION savings_baselines_immutable();
