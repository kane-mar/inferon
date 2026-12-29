// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! Operator incident timeline and SLO view (ITEM-158).

use super::*;

/// GET /v1/dashboard/api/operator/incidents?days=7 — the timeline joined from
/// the alert lifecycle, the control-plane audit trail and routing events.
pub async fn operator_incidents(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(window): Query<Window>,
) -> Response {
    if let Err(resp) = operator_or(&state, &headers).await {
        return resp;
    }
    match crate::incidents::timeline(&state.db, window.days()).await {
        Ok(timeline) => json_ok(json!({
            "timeline": timeline,
            "window_days": window.days(),
        })),
        Err(e) => db_err(e),
    }
}

/// GET /v1/dashboard/api/changes?days=7 — the workspace's own "What changed"
/// feed (ITEM-161): alerts, breaker trips, settings changes (owner only), policy
/// versions and routing events over the window.
pub async fn tenant_changes(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(window): Query<Window>,
) -> Response {
    let (tenant_id, role) = match session_membership(&state, &headers).await {
        Ok(membership) => membership,
        Err(resp) => return resp,
    };
    match crate::incidents::tenant_timeline(&state.db, tenant_id, window.days()).await {
        Ok(mut timeline) => {
            if role != "owner" {
                timeline.retain(|entry| entry.kind != "config_change");
            }
            json_ok(json!({
                "timeline": timeline,
                "window_days": window.days(),
            }))
        }
        Err(e) => db_err(e),
    }
}

/// GET /v1/dashboard/api/operator/slo?days=7 — per-workspace SLO verdicts and
/// error budget, against the stated targets and basis.
pub async fn operator_slo(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(window): Query<Window>,
) -> Response {
    if let Err(resp) = operator_or(&state, &headers).await {
        return resp;
    }
    let rows = match crate::incidents::slo_inputs(&state.db, window.days()).await {
        Ok(rows) => rows,
        Err(e) => return db_err(e),
    };
    let workspaces: Vec<Value> = rows
        .into_iter()
        .map(|(tenant_id, inputs)| {
            let verdict = crate::incidents::evaluate_slo(&inputs);
            json!({
                "tenant_id": tenant_id.to_string(),
                "requests": inputs.requests,
                "errors": inputs.errors,
                "small_requests": inputs.small_requests,
                "excluded_requests": inputs.requests - inputs.small_requests,
                "small_p95_ttft_ms": inputs.small_p95_ttft_ms,
                "sample_ok": verdict.sample_ok,
                "met": verdict.met,
                "error_rate": verdict.error_rate,
                "allowed_errors": verdict.allowed_errors,
                "error_budget_remaining": verdict.error_budget_remaining,
                "latency_met": verdict.latency_met,
            })
        })
        .collect();
    json_ok(json!({
        "workspaces": workspaces,
        "slo": {
            "error_rate_percent": crate::incidents::SLO_ERROR_RATE_PERCENT,
            "p95_ttft_ms": crate::incidents::SLO_P95_TTFT_MS,
            "basis_max_tokens": crate::incidents::SLO_BASIS_MAX_TOKENS,
            "min_sample": crate::incidents::SLO_MIN_SAMPLE,
        },
        "window_days": window.days(),
    }))
}
