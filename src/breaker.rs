// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! ITEM-157: provider circuit breaker.
//!
//! The adaptive policy and the fallback chain react to a bad provider over hours
//! of evidence or per-request failures; nothing took a provider out of rotation
//! *during* the incident. This module is that loop, kept small:
//!
//! - one state per provider: `healthy → tripped → half_open → healthy`;
//! - tripped comes from the same two signals the alert lifecycle already
//!   computes (24h error rate and p95 latency regression, with the same
//!   thresholds and minimum sample), so there is no second threshold system;
//! - after a cooldown a half-open breaker is probed once per interval with the
//!   provider's `/models` GET (never inference); success closes, failure reopens;
//! - the request path never queries the database: it reads [`Breakers`], a
//!   process-local mirror of the tripped set that the worker keeps in step and
//!   startup hydrates from Postgres;
//! - states are persisted in `provider_breakers`, and every automatic or manual
//!   change is recorded in `config_audit` (the incident timeline reads it).
//!
//! Pure transitions are unit-tested; the SQL/worker pieces are the thin store.

use crate::alerts::{self, AlertThresholds, ErrorSignal, LatencySignal};
use crate::config_audit::ConfigAuditStore;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use uuid::Uuid;

/// How long a tripped breaker waits before it is half-open.
pub const COOLDOWN_MS: i64 = 5 * 60 * 1000;
/// A half-open breaker probes at most once per interval.
pub const PROBE_INTERVAL_MS: i64 = 60 * 1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Healthy,
    Tripped,
    HalfOpen,
}

impl State {
    pub fn as_str(self) -> &'static str {
        match self {
            State::Healthy => "healthy",
            State::Tripped => "tripped",
            State::HalfOpen => "half_open",
        }
    }

    pub fn parse(value: &str) -> State {
        match value {
            "tripped" => State::Tripped,
            "half_open" => State::HalfOpen,
            _ => State::Healthy,
        }
    }
}

/// One provider's breaker as the logic sees it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Breaker {
    pub state: State,
    pub cooldown_until_ms: Option<i64>,
    pub last_probe_at_ms: Option<i64>,
    pub frozen: bool,
}

impl Breaker {
    pub fn healthy() -> Self {
        Self {
            state: State::Healthy,
            cooldown_until_ms: None,
            last_probe_at_ms: None,
            frozen: false,
        }
    }
}

/// Apply a clock tick and the current signal to a breaker. A frozen breaker
/// never moves automatically; the operator owns it.
pub fn advance(breaker: &Breaker, now_ms: i64, anomalous: bool) -> Breaker {
    if breaker.frozen {
        return breaker.clone();
    }
    match breaker.state {
        State::Healthy if anomalous => Breaker {
            state: State::Tripped,
            cooldown_until_ms: Some(now_ms + COOLDOWN_MS),
            ..breaker.clone()
        },
        State::Tripped => {
            if breaker
                .cooldown_until_ms
                .is_some_and(|until| now_ms >= until)
            {
                Breaker {
                    state: State::HalfOpen,
                    ..breaker.clone()
                }
            } else {
                breaker.clone()
            }
        }
        _ => breaker.clone(),
    }
}

/// Whether a half-open breaker should probe now (one probe per interval).
pub fn probe_due(breaker: &Breaker, now_ms: i64) -> bool {
    breaker.state == State::HalfOpen
        && !breaker.frozen
        && breaker
            .last_probe_at_ms
            .is_none_or(|at| now_ms - at >= PROBE_INTERVAL_MS)
}

/// Fold one probe result into a half-open breaker.
pub fn probed(breaker: &Breaker, now_ms: i64, ok: bool) -> Breaker {
    if breaker.state != State::HalfOpen {
        return breaker.clone();
    }
    if ok {
        Breaker {
            state: State::Healthy,
            cooldown_until_ms: None,
            last_probe_at_ms: Some(now_ms),
            frozen: breaker.frozen,
        }
    } else {
        Breaker {
            state: State::Tripped,
            cooldown_until_ms: Some(now_ms + COOLDOWN_MS),
            last_probe_at_ms: Some(now_ms),
            frozen: breaker.frozen,
        }
    }
}

/// An operator action on one provider's breaker.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Manual {
    Trip,
    Clear,
    Freeze,
    Unfreeze,
}

impl Manual {
    pub fn parse(value: &str) -> Option<Manual> {
        match value {
            "trip" => Some(Manual::Trip),
            "clear" => Some(Manual::Clear),
            "freeze" => Some(Manual::Freeze),
            "unfreeze" => Some(Manual::Unfreeze),
            _ => None,
        }
    }
}

/// Apply a manual action, regardless of the automatic state.
pub fn manual(breaker: &Breaker, action: Manual, now_ms: i64) -> Breaker {
    match action {
        Manual::Trip => Breaker {
            state: State::Tripped,
            cooldown_until_ms: Some(now_ms + COOLDOWN_MS),
            ..breaker.clone()
        },
        Manual::Clear => Breaker {
            state: State::Healthy,
            cooldown_until_ms: None,
            ..breaker.clone()
        },
        Manual::Freeze => Breaker {
            frozen: true,
            ..breaker.clone()
        },
        Manual::Unfreeze => Breaker {
            frozen: false,
            ..breaker.clone()
        },
    }
}

// --- The request path's view ------------------------------------------------

/// A process-local mirror of provider breaker states. The request path only
/// asks one question of it (`allows`); the worker updates it and startup
/// hydrates it from Postgres.
#[derive(Default)]
pub struct Breakers {
    inner: Mutex<HashMap<Uuid, (Uuid, State)>>,
}

impl Breakers {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<Uuid, (Uuid, State)>> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Only a healthy provider takes traffic. A tripped or half-open one is
    /// skipped; the worker's probe decides when it comes back.
    pub fn allows(&self, provider_id: Uuid) -> bool {
        matches!(
            self.lock().get(&provider_id).map(|(_, state)| *state),
            None | Some(State::Healthy)
        )
    }

    pub fn state_of(&self, provider_id: Uuid) -> State {
        self.lock()
            .get(&provider_id)
            .map(|(_, state)| *state)
            .unwrap_or(State::Healthy)
    }

    /// Whether any provider of this workspace is currently out of rotation
    /// (used to name the reason a request was re-routed).
    pub fn is_tripped_for_tenant(&self, tenant_id: Uuid) -> bool {
        self.lock()
            .values()
            .any(|(tenant, state)| *tenant == tenant_id && *state != State::Healthy)
    }

    pub fn set(&self, provider_id: Uuid, tenant_id: Uuid, state: State) {
        self.lock().insert(provider_id, (tenant_id, state));
    }

    pub fn remove(&self, provider_id: Uuid) {
        self.lock().remove(&provider_id);
    }

    pub fn replace_all(&self, rows: &[(Uuid, Uuid, State)]) {
        let mut inner = self.lock();
        inner.clear();
        for (provider_id, tenant_id, state) in rows {
            inner.insert(*provider_id, (*tenant_id, *state));
        }
    }

    /// The tripped set for one workspace, as provider ids (for the API view).
    pub fn tripped_for_tenant(&self, tenant_id: Uuid) -> HashSet<Uuid> {
        self.lock()
            .iter()
            .filter(|(_, (tenant, state))| *tenant == tenant_id && *state != State::Healthy)
            .map(|(provider_id, _)| *provider_id)
            .collect()
    }
}

// --- Store + worker ---------------------------------------------------------

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// A persisted breaker row.
#[derive(Clone, Debug)]
pub struct BreakerRow {
    pub provider_id: Uuid,
    pub tenant_id: Uuid,
    pub breaker: Breaker,
    pub last_reason: Option<String>,
}

type BreakerTuple = (Uuid, Uuid, String, Option<i64>, Option<i64>, bool, Option<String>);

fn row_from_tuple(
    (provider_id, tenant_id, state, cooldown_until_ms, last_probe_at_ms, frozen, last_reason): BreakerTuple,
) -> BreakerRow {
    BreakerRow {
        provider_id,
        tenant_id,
        breaker: Breaker {
            state: State::parse(&state),
            cooldown_until_ms,
            last_probe_at_ms,
            frozen,
        },
        last_reason,
    }
}

/// Every persisted breaker, newest state first is not needed — one per provider.
pub async fn load_all(pool: &sqlx::PgPool) -> Result<Vec<BreakerRow>, sqlx::Error> {
    let rows: Vec<BreakerTuple> = sqlx::query_as(
        "SELECT provider_id, tenant_id, state,
                (EXTRACT(EPOCH FROM cooldown_until) * 1000)::bigint,
                (EXTRACT(EPOCH FROM last_probe_at) * 1000)::bigint,
                frozen, last_reason
         FROM provider_breakers",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(row_from_tuple).collect())
}

/// Fill the in-memory registry from Postgres at startup.
pub async fn hydrate(pool: &sqlx::PgPool, registry: &Breakers) {
    match load_all(pool).await {
        Ok(rows) => {
            let entries: Vec<(Uuid, Uuid, State)> = rows
                .iter()
                .map(|row| (row.provider_id, row.tenant_id, row.breaker.state))
                .collect();
            registry.replace_all(&entries);
        }
        Err(e) => tracing::warn!("breakers: startup hydrate failed: {e}"),
    }
}

/// Upsert one provider's breaker.
pub async fn save(pool: &sqlx::PgPool, row: &BreakerRow) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO provider_breakers
            (provider_id, tenant_id, state, cooldown_until, last_probe_at, frozen, last_reason, updated_at)
         VALUES ($1, $2, $3,
                 to_timestamp($4::double precision / 1000.0),
                 to_timestamp($5::double precision / 1000.0),
                 $6, $7, NOW())
         ON CONFLICT (provider_id) DO UPDATE
            SET state = EXCLUDED.state,
                cooldown_until = EXCLUDED.cooldown_until,
                last_probe_at = EXCLUDED.last_probe_at,
                frozen = EXCLUDED.frozen,
                last_reason = EXCLUDED.last_reason,
                updated_at = NOW()",
    )
    .bind(row.provider_id)
    .bind(row.tenant_id)
    .bind(row.breaker.state.as_str())
    .bind(row.breaker.cooldown_until_ms)
    .bind(row.breaker.last_probe_at_ms)
    .bind(row.breaker.frozen)
    .bind(&row.last_reason)
    .execute(pool)
    .await?;
    Ok(())
}

/// Append a state change to the control-plane audit trail (ITEM-108), so the
/// incident timeline shows trips, probes and manual overrides in one place.
async fn record_change(
    pool: &sqlx::PgPool,
    row: &BreakerRow,
    before: State,
    actor: &crate::config_audit::Actor,
) {
    let change = crate::config_audit::Change {
        setting: "provider_breaker".to_string(),
        before: Some(serde_json::json!({"state": before.as_str()})),
        after: Some(serde_json::json!({
            "state": row.breaker.state.as_str(),
            "provider_id": row.provider_id.to_string(),
            "frozen": row.breaker.frozen,
            "reason": row.last_reason,
        })),
    };
    if let Err(e) = crate::config_audit::PostgresConfigAuditStore::new(pool.clone())
        .record(row.tenant_id, actor, &[change])
        .await
    {
        tracing::error!("breakers: audit write failed: {e}");
    }
}

/// The automatic actor for worker-driven transitions.
fn system_actor() -> crate::config_audit::Actor {
    crate::config_audit::Actor {
        id: None,
        login: "system".to_string(),
    }
}

type SignalTuple = (Uuid, i64, i64, f64, f64);

async fn provider_signals(
    pool: &sqlx::PgPool,
) -> Result<HashMap<Uuid, (i64, i64, f64, f64)>, sqlx::Error> {
    let rows: Vec<SignalTuple> = sqlx::query_as(
        "SELECT provider_id,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours'),
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours'
                                   AND status_code >= 400),
                COALESCE(percentile_cont(0.95) WITHIN GROUP (ORDER BY
                    CASE WHEN created_at >= NOW() - INTERVAL '24 hours'
                         THEN total_duration_ms END)::float8, 0),
                COALESCE(percentile_cont(0.95) WITHIN GROUP (ORDER BY
                    CASE WHEN created_at >= NOW() - INTERVAL '48 hours'
                          AND created_at < NOW() - INTERVAL '24 hours'
                         THEN total_duration_ms END)::float8, 0)
         FROM traces
         WHERE provider_id IS NOT NULL AND created_at >= NOW() - INTERVAL '48 hours'
         GROUP BY provider_id",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, requests, errors, p95, baseline)| (id, (requests, errors, p95, baseline)))
        .collect())
}

fn is_anomalous(signals: Option<(i64, i64, f64, f64)>, thresholds: &AlertThresholds) -> bool {
    let Some((requests, errors, p95, baseline)) = signals else {
        return false;
    };
    ErrorSignal {
        requests_24h: requests,
        errors_24h: errors,
    }
    .is_anomalous(thresholds)
        || LatencySignal {
            p95_ms: p95,
            baseline_p95_ms: baseline,
        }
        .is_anomalous(thresholds)
}

fn reason_for(next: &Breaker, anomalous: bool, probe: Option<bool>) -> Option<String> {
    match (next.state, probe) {
        (State::Healthy, Some(true)) => Some("probe_ok".to_string()),
        (State::Tripped, Some(false)) => Some("probe_failed".to_string()),
        (State::Tripped, None) if anomalous => Some("signal".to_string()),
        (State::HalfOpen, _) => Some("cooldown_elapsed".to_string()),
        _ => None,
    }
}

/// One pass over every provider: fold the signals + clock into the breaker,
/// probe half-open breakers once per interval, persist and audit every change,
/// and keep the request-path registry in step. Bounded work; runs on a timer.
pub async fn run_pass(
    pool: &sqlx::PgPool,
    store: &dyn crate::providers::ProviderStore,
    client: &reqwest::Client,
    registry: &Breakers,
) {
    let now = now_ms();
    let providers = match store.all_for_probe().await {
        Ok(providers) => providers,
        Err(e) => {
            tracing::error!("breakers: provider list failed: {e}");
            return;
        }
    };
    let existing: HashMap<Uuid, BreakerRow> = match load_all(pool).await {
        Ok(rows) => rows.into_iter().map(|row| (row.provider_id, row)).collect(),
        Err(e) => {
            tracing::error!("breakers: load failed: {e}");
            return;
        }
    };
    let signals = match provider_signals(pool).await {
        Ok(signals) => signals,
        Err(e) => {
            tracing::warn!("breakers: signal query failed: {e}");
            HashMap::new()
        }
    };
    let mut thresholds: HashMap<Uuid, AlertThresholds> = HashMap::new();
    for (tenant_id, provider) in providers {
        let current = existing
            .get(&provider.id)
            .cloned()
            .unwrap_or_else(|| BreakerRow {
                provider_id: provider.id,
                tenant_id,
                breaker: Breaker::healthy(),
                last_reason: None,
            });
        let limits = match thresholds.get(&tenant_id) {
            Some(limits) => *limits,
            None => {
                let limits = alerts::thresholds_for(pool, tenant_id)
                    .await
                    .unwrap_or_else(|_| AlertThresholds::defaults());
                thresholds.insert(tenant_id, limits);
                limits
            }
        };
        let anomalous = is_anomalous(signals.get(&provider.id).copied(), &limits);
        let mut next = advance(&current.breaker, now, anomalous);
        let mut probe = None;
        if probe_due(&next, now) {
            let ok = crate::providers::fetch_models(client, &provider)
                .await
                .is_ok();
            next = probed(&next, now, ok);
            probe = Some(ok);
        }
        let changed = next != current.breaker;
        let last_reason = reason_for(&next, anomalous, probe).or(current.last_reason.clone());
        let next_row = BreakerRow {
            provider_id: provider.id,
            tenant_id,
            breaker: next,
            last_reason,
        };
        let state_changed = next_row.breaker.state != current.breaker.state;
        if changed || state_changed {
            if let Err(e) = save(pool, &next_row).await {
                tracing::error!("breakers: save failed for {}: {e}", provider.id);
                continue;
            }
            if state_changed {
                record_change(pool, &next_row, current.breaker.state, &system_actor()).await;
            }
        }
        registry.set(provider.id, tenant_id, next_row.breaker.state);
    }
}

/// Operator action: apply a manual override, persist it, keep the registry and
/// request-path cache in step, and audit it. Returns the resulting row.
pub async fn apply_manual(
    pool: &sqlx::PgPool,
    registry: &Breakers,
    provider_id: Uuid,
    action: Manual,
    reason: Option<&str>,
    actor: &crate::config_audit::Actor,
) -> Result<Option<BreakerRow>, sqlx::Error> {
    let tenant_id: Option<(Uuid,)> =
        sqlx::query_as("SELECT tenant_id FROM providers WHERE id = $1")
            .bind(provider_id)
            .fetch_optional(pool)
            .await?;
    let Some((tenant_id,)) = tenant_id else {
        return Ok(None);
    };
    let current = load_all(pool)
        .await?
        .into_iter()
        .find(|row| row.provider_id == provider_id)
        .unwrap_or_else(|| BreakerRow {
            provider_id,
            tenant_id,
            breaker: Breaker::healthy(),
            last_reason: None,
        });
    let next_breaker = manual(&current.breaker, action, now_ms());
    let next_row = BreakerRow {
        provider_id,
        tenant_id,
        breaker: next_breaker,
        last_reason: reason.map(str::to_string).or(current.last_reason.clone()),
    };
    save(pool, &next_row).await?;
    record_change(pool, &next_row, current.breaker.state, actor).await;
    registry.set(provider_id, tenant_id, next_row.breaker.state);
    Ok(Some(next_row))
}

#[cfg(test)]
mod tests;
