// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! ITEM-160: the repeated-call finding and its workspace settings.

use super::*;
use crate::repeats::{self, Policy};

/// Query for the finding: the report window and how many top prompts to return.
#[derive(Debug, serde::Deserialize)]
pub struct RepeatQuery {
    days: Option<i64>,
    limit: Option<i64>,
}

impl RepeatQuery {
    fn days(&self) -> i64 {
        self.days.unwrap_or(7).clamp(1, 365)
    }

    fn limit(&self) -> usize {
        self.limit.unwrap_or(repeats::DEFAULT_TOP_N as i64).clamp(1, 50) as usize
    }
}

/// GET /v1/dashboard/api/repeats?days=7&limit=10 — the priced repeated-call
/// finding: total wasted USD, repeated prompts, loops and the top prompts.
pub async fn tenant_repeats(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(query): Query<RepeatQuery>,
) -> Result<Response, Response> {
    let tenant_id = tenant_or(&state, &headers).await?;
    let report = repeats::report_for(&state.db, tenant_id, query.days(), query.limit())
        .await
        .map_err(internal)?;
    Ok(json_ok(report.to_json()))
}

fn settings_json(policy: Policy) -> Value {
    json!({
        "window_seconds": policy.window_seconds,
        "loop_threshold": policy.loop_threshold,
    })
}

/// GET /v1/dashboard/api/repeats/settings — the workspace's repeat settings.
pub async fn tenant_repeat_settings(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Response {
    let (tenant_id, role) = match session_membership(&state, &headers).await {
        Ok(membership) => membership,
        Err(resp) => return resp,
    };
    let policy = match repeats::policy_for(&state.db, tenant_id).await {
        Ok(policy) => policy,
        Err(e) => return internal(e),
    };
    let mut body = settings_json(policy);
    body["role"] = json!(role);
    json_ok(body)
}

/// POST body for the repeat settings.
#[derive(Debug, serde::Deserialize)]
pub struct RepeatSettingsBody {
    window_seconds: i64,
    loop_threshold: i64,
}

/// POST /v1/dashboard/api/repeats/settings (owner-only) — save the window and
/// loop threshold, clamped to their bounds and recorded in `config_audit`.
pub async fn tenant_repeat_settings_set(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<RepeatSettingsBody>,
) -> Response {
    let actor = match session_actor(&state, &headers).await {
        Ok(actor) => actor,
        Err(resp) => return resp,
    };
    if let Err(resp) = owner_only(&actor.role) {
        return resp;
    }
    let before = match repeats::policy_for(&state.db, actor.tenant_id).await {
        Ok(policy) => policy,
        Err(e) => return internal(e),
    };
    let requested = Policy {
        window_seconds: body.window_seconds,
        loop_threshold: body.loop_threshold,
    };
    let saved = match repeats::save_policy(&state.db, actor.tenant_id, requested).await {
        Ok(saved) => saved,
        Err(e) => return internal(e),
    };
    let changes: Vec<_> = crate::config_audit::change(
        "repeat_settings",
        &settings_json(before),
        &settings_json(saved),
    )
    .into_iter()
    .collect();
    if let Err(e) = state
        .config_audit
        .record(actor.tenant_id, &actor.audit_actor(), &changes)
        .await
    {
        tracing::error!("repeat settings audit write failed: {e}");
    }
    json_ok(settings_json(saved))
}
