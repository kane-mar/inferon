// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! Provider circuit breaker console (ITEM-157): every provider's state, and the
//! operator's manual override (trip / clear / freeze / unfreeze).

use super::*;

type BreakerViewRow = (
    uuid::Uuid,
    uuid::Uuid,
    String,
    String,
    Option<i64>,
    Option<i64>,
    bool,
    Option<String>,
);

/// GET /v1/dashboard/api/operator/breakers — every provider with its breaker
/// state (a provider with no row is healthy).
pub async fn operator_breakers(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Response {
    if let Err(resp) = operator_or(&state, &headers).await {
        return resp;
    }
    let rows: Vec<BreakerViewRow> = match sqlx::query_as(
        "SELECT p.id, p.tenant_id, p.name, COALESCE(b.state, 'healthy'),
                (EXTRACT(EPOCH FROM b.cooldown_until) * 1000)::bigint,
                (EXTRACT(EPOCH FROM b.last_probe_at) * 1000)::bigint,
                COALESCE(b.frozen, FALSE), b.last_reason
         FROM providers p
         LEFT JOIN provider_breakers b ON b.provider_id = p.id
         ORDER BY p.tenant_id, p.name",
    )
    .fetch_all(&state.db)
    .await
    {
        Ok(rows) => rows,
        Err(e) => return db_err(e),
    };
    let breakers: Vec<Value> = rows
        .into_iter()
        .map(
            |(
                provider_id,
                tenant_id,
                name,
                breaker_state,
                cooldown_until_ms,
                last_probe_at_ms,
                frozen,
                last_reason,
            )| {
                json!({
                    "provider_id": provider_id.to_string(),
                    "tenant_id": tenant_id.to_string(),
                    "name": name,
                    "state": breaker_state,
                    "frozen": frozen,
                    "cooldown_until_ms": cooldown_until_ms,
                    "last_probe_at_ms": last_probe_at_ms,
                    "last_reason": last_reason,
                })
            },
        )
        .collect();
    json_ok(json!({ "breakers": breakers }))
}

#[derive(serde::Deserialize)]
pub struct BreakerActionBody {
    action: String,
    #[serde(default)]
    reason: Option<String>,
}

/// POST /v1/dashboard/api/operator/breakers/:provider_id (operator-only) —
/// trip, clear, freeze or unfreeze one provider's breaker. Recorded in the
/// audit trail so the incident timeline shows who steered it and why.
pub async fn operator_breaker_set(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(provider_id): Path<uuid::Uuid>,
    Json(body): Json<BreakerActionBody>,
) -> Response {
    if let Err(resp) = operator_or(&state, &headers).await {
        return resp;
    }
    let Some(action) = crate::breaker::Manual::parse(&body.action) else {
        return crate::json_error(
            StatusCode::BAD_REQUEST,
            "invalid_action",
            "action must be trip, clear, freeze or unfreeze",
        );
    };
    let actor = match session_actor(&state, &headers).await {
        Ok(actor) => actor.audit_actor(),
        Err(_) => crate::config_audit::Actor {
            id: None,
            login: "operator".to_string(),
        },
    };
    match crate::breaker::apply_manual(
        &state.db,
        &state.breakers,
        provider_id,
        action,
        body.reason.as_deref(),
        &actor,
    )
    .await
    {
        Ok(Some(row)) => {
            state.hotpath.invalidate(row.tenant_id);
            json_ok(json!({
                "provider_id": row.provider_id.to_string(),
                "state": row.breaker.state.as_str(),
                "frozen": row.breaker.frozen,
                "cooldown_until_ms": row.breaker.cooldown_until_ms,
                "last_reason": row.last_reason,
            }))
        }
        Ok(None) => crate::json_error(
            StatusCode::NOT_FOUND,
            "provider_not_found",
            "no such provider",
        ),
        Err(e) => db_err(e),
    }
}
