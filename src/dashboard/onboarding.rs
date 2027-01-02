// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! ITEM-164: prove value on the first request.
//!
//! One tiny completion through the real proxy path, attributed as a normal
//! trace, then the recorded reading and the findings that make sense for one
//! call. Multi-call findings say how many calls are still needed, not a guess.

use super::*;
use crate::models::ModelSetting;
use crate::providers::ResolvedProvider;
use rust_decimal::Decimal;
use std::time::Duration;
use uuid::Uuid;

fn pick_model(advertised: &[String], settings: &[ModelSetting]) -> Option<String> {
    let enabled = |id: &str| {
        settings
            .iter()
            .find(|setting| setting.model_id == id)
            .is_none_or(|setting| setting.enabled)
    };
    if let Some(default) = settings.iter().find(|setting| {
        setting.is_default
            && setting.enabled
            && advertised.iter().any(|id| id == &setting.model_id)
    }) {
        return Some(default.model_id.clone());
    }
    advertised.iter().find(|id| enabled(id)).cloned()
}

#[derive(Clone, Debug)]
pub(crate) struct TestTrace {
    pub id: Uuid,
    pub model: String,
    pub prompt_tokens: i64,
    pub completion_tokens: i64,
    pub cost_usd: Decimal,
    pub latency_ms: i64,
    pub ttft_ms: Option<i64>,
}

impl TestTrace {
    fn to_json(&self) -> Value {
        json!({
            "id": self.id.to_string(),
            "model": self.model,
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "cost_usd": self.cost_usd.to_string(),
            "latency_ms": self.latency_ms,
            "ttft_ms": self.ttft_ms,
        })
    }
}

/// Single-call findings only: anything needing history is in `collecting`.
pub(crate) fn single_request_findings(
    model: &str,
    prompt_tokens: i64,
    completion_tokens: i64,
    _cost_usd: Decimal,
) -> Vec<Value> {
    let mut findings = Vec::new();
    let Some(cheap) = crate::estimator::cheaper_model(model) else {
        return findings;
    };
    if prompt_tokens >= 100 || completion_tokens >= 50 {
        return findings;
    }
    let saved = crate::cost::savings_vs(
        model,
        cheap,
        crate::cost::tokens_as_i32(prompt_tokens),
        crate::cost::tokens_as_i32(completion_tokens),
        0,
    );
    if saved > Decimal::ZERO {
        findings.push(json!({
            "kind": "cheaper_tier",
            "suggested_model": cheap,
            "saved_per_call_usd": saved.round_dp(6).to_string(),
            "saved_per_1000_calls_usd": (saved * Decimal::from(1_000)).round_dp(4).to_string(),
        }));
    }
    findings
}

async fn recorded_trace(
    state: &Arc<AppState>,
    tenant_id: Uuid,
    trace_id: Uuid,
) -> Option<TestTrace> {
    for _ in 0..30 {
        let row: Option<(String, i64, i64, Decimal, i64, Option<i64>)> = sqlx::query_as(
            "SELECT request_model, prompt_tokens::bigint, completion_tokens::bigint,
                    upstream_cost_usd, total_duration_ms::bigint,
                    time_to_first_token_ms::bigint
               FROM traces
              WHERE id = $1 AND tenant_id = $2",
        )
        .bind(trace_id)
        .bind(tenant_id)
        .fetch_optional(&state.db)
        .await
        .ok()
        .flatten();
        if let Some((model, prompt_tokens, completion_tokens, cost_usd, latency_ms, ttft_ms)) = row {
            return Some(TestTrace {
                id: trace_id,
                model,
                prompt_tokens,
                completion_tokens,
                cost_usd,
                latency_ms,
                ttft_ms,
            });
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    None
}

async fn first_model(
    state: &Arc<AppState>,
    tenant_id: Uuid,
) -> Result<String, Response> {
    let providers = state
        .provider_store
        .list(tenant_id)
        .await
        .map_err(|e| internal(e.to_string()))?;
    let Some(provider) = providers
        .iter()
        .find(|provider| provider.is_default)
        .or_else(|| providers.first())
    else {
        return Err(crate::json_error(
            StatusCode::BAD_REQUEST,
            "no_provider",
            "connect a provider first",
        ));
    };
    let resolved: ResolvedProvider = state
        .provider_store
        .resolve_provider(tenant_id, provider.id)
        .await
        .map_err(|e| internal(e.to_string()))?
        .ok_or_else(|| internal("provider credential unavailable"))?;
    let mut advertised = state
        .provider_store
        .advertised_models(provider.id)
        .await
        .unwrap_or_default();
    if advertised.is_empty() {
        let fetched = match fetch_provider_models(state, &resolved).await {
            Ok(fetched) => fetched,
            Err(e) => {
                return Err(json_ok(json!({
                    "ok": false,
                    "status": 502,
                    "error": format!("the provider could not be reached: {e}"),
                })));
            }
        };
        let _ = state.provider_store.record_models(provider.id, &fetched).await;
        advertised = fetched;
    }
    let settings = state.model_store.settings(provider.id).await.unwrap_or_default();
    pick_model(&advertised, &settings).ok_or_else(|| {
        crate::json_error(
            StatusCode::BAD_REQUEST,
            "no_model",
            "the provider advertises no enabled model",
        )
    })
}

/// POST /v1/dashboard/api/onboarding/test-request (owner-only) — send one
/// capped completion through the real proxy path and return its trace reading.
pub async fn onboarding_test_request(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Response {
    let actor = match session_actor(&state, &headers).await {
        Ok(actor) => actor,
        Err(resp) => return resp,
    };
    if let Err(resp) = owner_only(&actor.role) {
        return resp;
    }
    let tenant = match state.tenant_store.tenant_by_id(actor.tenant_id).await {
        Ok(Some(tenant)) => tenant,
        Ok(None) => return crate::json_error(StatusCode::NOT_FOUND, "not_found", "no such workspace"),
        Err(e) => return internal(e.to_string()),
    };
    let model = match first_model(&state, actor.tenant_id).await {
        Ok(model) => model,
        Err(resp) => return resp,
    };
    let payload = json!({
        "model": model,
        "messages": [{"role": "user", "content": "Reply with OK."}],
        "max_tokens": 32,
        "stream": false,
    });
    let req = match axum::http::Request::builder()
        .method("POST")
        .uri("/v1/chat/completions")
        .header("content-type", "application/json")
        .body(axum::body::Body::from(payload.to_string()))
    {
        Ok(req) => req,
        Err(e) => return internal(e.to_string()),
    };
    let response = crate::proxy::proxy_for_tenant(state.clone(), tenant, req).await;
    let status = response.status();
    let trace_id = response
        .headers()
        .get("x-inferon-trace-id")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| Uuid::parse_str(value).ok());
    let body = axum::body::to_bytes(response.into_body(), 1024 * 1024)
        .await
        .unwrap_or_default();
    if !status.is_success() {
        let message = serde_json::from_slice::<Value>(&body)
            .ok()
            .and_then(|value| value.pointer("/error/message").and_then(Value::as_str).map(str::to_string))
            .unwrap_or_else(|| String::from_utf8_lossy(&body).chars().take(200).collect());
        return json_ok(json!({
            "ok": false,
            "status": status.as_u16(),
            "error": message,
        }));
    }
    let Some(trace_id) = trace_id else {
        return internal("completion response carried no trace id");
    };
    let Some(trace) = recorded_trace(&state, actor.tenant_id, trace_id).await else {
        return crate::json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "trace_pending",
            "the trace has not been recorded yet",
        );
    };
    let policy = crate::repeats::policy_for(&state.db, actor.tenant_id)
        .await
        .unwrap_or_default();
    let findings = single_request_findings(
        &trace.model,
        trace.prompt_tokens,
        trace.completion_tokens,
        trace.cost_usd,
    );
    json_ok(json!({
        "ok": true,
        "trace": trace.to_json(),
        "findings": findings,
        "collecting": [
            {"kind": "repeats", "remaining": (policy.loop_threshold - 1).max(0)},
            {"kind": "cache", "remaining": null},
        ],
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    fn setting(id: &str, enabled: bool, is_default: bool) -> ModelSetting {
        ModelSetting { model_id: id.to_string(), enabled, is_default }
    }

    #[test]
    fn the_default_enabled_advertised_model_wins() {
        let advertised = vec!["m1".to_string(), "m2".to_string()];
        let settings = vec![setting("m1", true, false), setting("m2", true, true)];
        assert_eq!(pick_model(&advertised, &settings).as_deref(), Some("m2"));
    }

    #[test]
    fn disabled_and_missing_models_are_skipped() {
        let advertised = vec!["m1".to_string(), "m2".to_string()];
        let settings = vec![setting("m1", false, true)];
        assert_eq!(pick_model(&advertised, &settings).as_deref(), Some("m2"));
        assert_eq!(pick_model(&[], &settings), None);
    }

    #[test]
    fn a_small_frontier_call_finds_the_cheaper_tier() {
        let findings = single_request_findings("gpt-4o", 12, 8, Decimal::from_str("0.0001").unwrap());
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0]["kind"], "cheaper_tier");
        assert_eq!(findings[0]["suggested_model"], "gpt-4o-mini");
    }

    #[test]
    fn a_large_or_unpaired_call_has_no_single_call_finding() {
        assert!(single_request_findings("gpt-4o", 100, 8, Decimal::ZERO).is_empty());
        assert!(single_request_findings("deepseek-flash", 12, 8, Decimal::ZERO).is_empty());
    }
}
