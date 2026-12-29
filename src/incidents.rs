// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! ITEM-158: the incident timeline and the SLO view.
//!
//! The facts were already recorded in four places — the alert lifecycle, the
//! control-plane audit trail (which now also carries breaker trips and manual
//! overrides), the per-trace routing events and the traces themselves — and
//! nothing joined them into a story or judged a day against an objective.
//!
//! This module is that join, kept read-only: no new write path where an
//! existing record exists. The pure parts (the SLO arithmetic and the ordering)
//! are unit-tested; the SQL functions read the tables.

use serde_json::Value;
use uuid::Uuid;

/// The SLO this view judges against. Stated on the page with the numbers it
/// produced, because a target nobody can see is not an SLO.
pub const SLO_ERROR_RATE_PERCENT: i64 = 1;
pub const SLO_P95_TTFT_MS: f64 = 2_000.0;
/// The payload band the latency basis is read from (ITEM-136: the gateway
/// claim and the small-prompt band both use `prompt_tokens <= 4_000`).
pub const SLO_BASIS_MAX_TOKENS: i64 = 4_000;
/// Below this many requests a window is reported, never judged.
pub const SLO_MIN_SAMPLE: i64 = 20;
/// The default cap on timeline entries returned in one response.
pub const TIMELINE_CAP: usize = 200;

/// The measured inputs of one workspace over the window.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SloInputs {
    pub requests: i64,
    pub errors: i64,
    pub small_requests: i64,
    pub small_p95_ttft_ms: Option<f64>,
}

/// The SLO verdict with its evidence.
#[derive(Clone, Debug, PartialEq)]
pub struct SloVerdict {
    pub sample_ok: bool,
    pub met: bool,
    pub error_rate: f64,
    pub allowed_errors: i64,
    pub error_budget_remaining: i64,
    pub latency_met: bool,
    pub basis_max_tokens: i64,
    pub min_sample: i64,
}

/// Errors allowed by the budget: one percent of requests, rounded down (99
/// requests allow none; 100 allow one).
pub fn allowed_errors(requests: i64) -> i64 {
    if requests <= 0 {
        return 0;
    }
    requests * SLO_ERROR_RATE_PERCENT / 100
}

/// Judge one window against the error-rate and small-prompt latency SLOs.
pub fn evaluate_slo(inputs: &SloInputs) -> SloVerdict {
    let allowed = allowed_errors(inputs.requests);
    let error_rate = if inputs.requests > 0 {
        inputs.errors as f64 / inputs.requests as f64
    } else {
        0.0
    };
    let latency_met = match inputs.small_p95_ttft_ms {
        Some(p95) => p95 <= SLO_P95_TTFT_MS,
        None => true,
    };
    SloVerdict {
        sample_ok: inputs.requests >= SLO_MIN_SAMPLE,
        met: inputs.errors <= allowed && latency_met,
        error_rate,
        allowed_errors: allowed,
        error_budget_remaining: allowed - inputs.errors,
        latency_met,
        basis_max_tokens: SLO_BASIS_MAX_TOKENS,
        min_sample: SLO_MIN_SAMPLE,
    }
}

/// One thing that happened, for the operator timeline.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct TimelineEntry {
    /// ISO-8601 UTC, so a string sort is a time sort.
    pub at: String,
    /// `alert_fired`, `alert_cleared`, `breaker_tripped`, `breaker_cleared`,
    /// `breaker_half_open`, `config_change` or `routing_event`.
    pub kind: &'static str,
    pub tenant_id: Uuid,
    pub provider_id: Option<Uuid>,
    pub model: Option<String>,
    pub setting: Option<String>,
    pub detail: Value,
}

/// Newest first, capped. Pure, so the ordering is tested without a database.
pub fn order_timeline(mut entries: Vec<TimelineEntry>, cap: usize) -> Vec<TimelineEntry> {
    entries.sort_by(|a, b| b.at.cmp(&a.at));
    entries.truncate(cap);
    entries
}

const ISO: &str = r#"'YYYY-MM-DD"T"HH24:MI:SS"Z"'"#;

/// Read the timeline for a window: alert lifecycle, control-plane audit
/// (policy changes and breaker trips), routing events from traces and policy
/// version changes. `tenant` = `None` for the operator's platform-wide view.
pub async fn timeline(pool: &sqlx::PgPool, days: i64) -> Result<Vec<TimelineEntry>, sqlx::Error> {
    timeline_for(pool, None, days).await
}

/// The tenant-scoped timeline behind the Overview's "What changed" feed (ITEM-161).
pub async fn tenant_timeline(
    pool: &sqlx::PgPool,
    tenant_id: Uuid,
    days: i64,
) -> Result<Vec<TimelineEntry>, sqlx::Error> {
    timeline_for(pool, Some(tenant_id), days).await
}

async fn timeline_for(
    pool: &sqlx::PgPool,
    tenant: Option<Uuid>,
    days: i64,
) -> Result<Vec<TimelineEntry>, sqlx::Error> {
    let mut entries = alert_entries(pool, tenant, days).await?;
    entries.extend(audit_entries(pool, tenant, days).await?);
    entries.extend(routing_entries(pool, tenant, days).await?);
    entries.extend(policy_entries(pool, tenant, days).await?);
    Ok(order_timeline(entries, TIMELINE_CAP))
}

async fn alert_entries(
    pool: &sqlx::PgPool,
    tenant: Option<Uuid>,
    days: i64,
) -> Result<Vec<TimelineEntry>, sqlx::Error> {
    let query = format!(
        "SELECT tenant_id, class, detail,
                to_char(first_fired_at AT TIME ZONE 'UTC', {ISO}),
                to_char(cleared_at AT TIME ZONE 'UTC', {ISO})
         FROM alerts
         WHERE (first_fired_at >= NOW() - $1 * INTERVAL '1 day'
            OR cleared_at >= NOW() - $1 * INTERVAL '1 day')
           AND ($2::uuid IS NULL OR tenant_id = $2)"
    );
    let rows: Vec<(Uuid, String, Value, String, Option<String>)> =
        sqlx::query_as(&query)
            .bind(days)
            .bind(tenant)
            .fetch_all(pool)
            .await?;
    let mut entries = Vec::new();
    for (tenant_id, class, detail, fired_at, cleared_at) in rows {
        entries.push(TimelineEntry {
            at: fired_at,
            kind: "alert_fired",
            tenant_id,
            provider_id: None,
            model: None,
            setting: None,
            detail: serde_json::json!({"class": class, "measured": detail}),
        });
        if let Some(cleared_at) = cleared_at {
            entries.push(TimelineEntry {
                at: cleared_at,
                kind: "alert_cleared",
                tenant_id,
                provider_id: None,
                model: None,
                setting: None,
                detail: serde_json::json!({"class": class}),
            });
        }
    }
    Ok(entries)
}

type AuditTimelineRow = (Uuid, String, String, Option<Value>, Option<Value>, String);

async fn audit_entries(
    pool: &sqlx::PgPool,
    tenant: Option<Uuid>,
    days: i64,
) -> Result<Vec<TimelineEntry>, sqlx::Error> {
    let query = format!(
        "SELECT tenant_id, actor_login, setting, before_value, after_value,
                to_char(recorded_at AT TIME ZONE 'UTC', {ISO})
         FROM config_audit
         WHERE recorded_at >= NOW() - $1 * INTERVAL '1 day'
           AND ($2::uuid IS NULL OR tenant_id = $2)
         ORDER BY recorded_at DESC
         LIMIT 200"
    );
    let rows: Vec<AuditTimelineRow> = sqlx::query_as(&query)
        .bind(days)
        .bind(tenant)
        .fetch_all(pool)
        .await?;
    Ok(rows
        .into_iter()
        .map(|(tenant_id, actor, setting, before, after, at)| {
            let (kind, provider_id) = if setting == "provider_breaker" {
                breaker_entry(&after)
            } else {
                ("config_change", None)
            };
            TimelineEntry {
                at,
                kind,
                tenant_id,
                provider_id,
                model: None,
                setting: (setting != "provider_breaker").then_some(setting),
                detail: serde_json::json!({
                    "actor": actor,
                    "before": before,
                    "after": after,
                }),
            }
        })
        .collect())
}

/// A breaker audit row's `after` value names the state and the provider.
fn breaker_entry(after: &Option<Value>) -> (&'static str, Option<Uuid>) {
    let Some(after) = after else {
        return ("config_change", None);
    };
    let provider_id = after
        .get("provider_id")
        .and_then(Value::as_str)
        .and_then(|id| Uuid::parse_str(id).ok());
    let kind = match after.get("state").and_then(Value::as_str) {
        Some("tripped") => "breaker_tripped",
        Some("half_open") => "breaker_half_open",
        Some("healthy") => "breaker_cleared",
        _ => "config_change",
    };
    (kind, provider_id)
}

async fn routing_entries(
    pool: &sqlx::PgPool,
    tenant: Option<Uuid>,
    days: i64,
) -> Result<Vec<TimelineEntry>, sqlx::Error> {
    let query = format!(
        "SELECT tenant_id, provider_id, request_model,
                COALESCE(routing_event, router_event),
                to_char(created_at AT TIME ZONE 'UTC', {ISO})
         FROM traces
         WHERE created_at >= NOW() - $1 * INTERVAL '1 day'
           AND (routing_event IS NOT NULL OR router_event IS NOT NULL)
           AND ($2::uuid IS NULL OR tenant_id = $2)
         ORDER BY created_at DESC
         LIMIT 200"
    );
    let rows: Vec<(Uuid, Option<Uuid>, String, Value, String)> =
        sqlx::query_as(&query)
            .bind(days)
            .bind(tenant)
            .fetch_all(pool)
            .await?;
    Ok(rows
        .into_iter()
        .map(|(tenant_id, provider_id, model, event, at)| TimelineEntry {
            at,
            kind: "routing_event",
            tenant_id,
            provider_id,
            model: Some(model),
            setting: None,
            detail: event,
        })
        .collect())
}

/// Policy version changes (ITEM-064). For the operator's platform view only
/// manual steers (`evidence.source = operator`) are listed; a workspace's own
/// feed shows every version published for it.
async fn policy_entries(
    pool: &sqlx::PgPool,
    tenant: Option<Uuid>,
    days: i64,
) -> Result<Vec<TimelineEntry>, sqlx::Error> {
    let query = format!(
        "SELECT tenant_id, version, evidence, router_threshold,
                to_char(created_at AT TIME ZONE 'UTC', {ISO})
         FROM tenant_policies
         WHERE created_at >= NOW() - $1 * INTERVAL '1 day'
           AND ($2::uuid IS NULL OR tenant_id = $2)
           AND ($2::uuid IS NOT NULL OR evidence->>'source' = 'operator')
         ORDER BY created_at DESC
         LIMIT 200"
    );
    let rows: Vec<(Uuid, i64, Value, Option<f64>, String)> =
        sqlx::query_as(&query)
            .bind(days)
            .bind(tenant)
            .fetch_all(pool)
            .await?;
    Ok(rows
        .into_iter()
        .map(|(tenant_id, version, evidence, threshold, at)| TimelineEntry {
            at,
            kind: "policy_version",
            tenant_id,
            provider_id: None,
            model: None,
            setting: None,
            detail: serde_json::json!({
                "version": version,
                "source": evidence.get("source").and_then(Value::as_str),
                "router_threshold": threshold,
            }),
        })
        .collect())
}

/// Per-workspace SLO inputs over the window, read from traces. Latency uses the
/// small-prompt band (`prompt_tokens <= SLO_BASIS_MAX_TOKENS`) and the time to
/// first token, which is the latency a caller feels.
pub async fn slo_inputs(pool: &sqlx::PgPool, days: i64) -> Result<Vec<(Uuid, SloInputs)>, sqlx::Error> {
    let rows: Vec<(Uuid, i64, i64, i64, Option<f64>)> = sqlx::query_as(
        "SELECT tenant_id,
                COUNT(*),
                COUNT(*) FILTER (WHERE status_code >= 400),
                COUNT(*) FILTER (WHERE prompt_tokens <= $2
                                   AND time_to_first_token_ms IS NOT NULL),
                percentile_cont(0.95) WITHIN GROUP (ORDER BY time_to_first_token_ms)
                    FILTER (WHERE prompt_tokens <= $2
                              AND time_to_first_token_ms IS NOT NULL)
         FROM traces
         WHERE created_at >= NOW() - $1 * INTERVAL '1 day'
         GROUP BY tenant_id
         ORDER BY tenant_id",
    )
    .bind(days)
    .bind(SLO_BASIS_MAX_TOKENS)
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(tenant_id, requests, errors, small_requests, small_p95_ttft_ms)| {
            (
                tenant_id,
                SloInputs {
                    requests,
                    errors,
                    small_requests,
                    small_p95_ttft_ms,
                },
            )
        })
        .collect())
}

#[cfg(test)]
mod tests;
