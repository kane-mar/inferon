// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! Alert webhook destinations (ITEM-156): workspace owners configure where the
//! alert lifecycle delivers, and can send a test event.

use super::*;

fn webhook_json(row: &crate::webhooks::WebhookRow) -> Value {
    json!({
        "id": row.id.to_string(),
        "url": row.url,
        "families": row.families,
        "enabled": row.enabled,
        "created_at": row.created_at,
        "last_delivery": row.last_delivery_status.as_ref().map(|status| json!({
            "status": status,
            "at": row.last_delivery_at,
            "http_status": row.last_http_status,
            "error": row.last_error,
        })),
    })
}

#[derive(serde::Deserialize)]
pub struct WebhookBody {
    url: String,
    #[serde(default)]
    families: Option<Vec<String>>,
}

fn secrets() -> Result<crate::secret::Secrets, Response> {
    crate::secret::Secrets::from_env().ok_or_else(|| {
        crate::json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "secrets_unavailable",
            "webhooks need PROVIDER_ENCRYPTION_KEY configured",
        )
    })
}

/// GET /v1/dashboard/api/webhooks — destinations and their latest delivery.
pub async fn tenant_webhooks(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    let (tenant_id, role) = match session_membership(&state, &headers).await {
        Ok(membership) => membership,
        Err(resp) => return resp,
    };
    match crate::webhooks::list(&state.db, tenant_id).await {
        Ok(rows) => json_ok(json!({
            "webhooks": rows.iter().map(webhook_json).collect::<Vec<_>>(),
            "families": crate::webhooks::FAMILIES,
            "role": role,
        })),
        Err(e) => db_err(e),
    }
}

/// POST /v1/dashboard/api/webhooks (owner-only) — add or re-arm a destination.
/// The signing secret is returned here once and never again.
pub async fn tenant_webhook_create(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<WebhookBody>,
) -> Response {
    let actor = match session_actor(&state, &headers).await {
        Ok(actor) => actor,
        Err(resp) => return resp,
    };
    if let Err(resp) = owner_only(&actor.role) {
        return resp;
    }
    let url = match crate::webhooks::validate_url(&body.url) {
        Ok(url) => url,
        Err(message) => return crate::json_error(StatusCode::BAD_REQUEST, "invalid_url", message),
    };
    let requested = body.families.unwrap_or_else(|| {
        crate::webhooks::FAMILIES
            .iter()
            .map(|family| family.to_string())
            .collect()
    });
    let families = match crate::webhooks::normalize_families(requested) {
        Ok(families) => families,
        Err(message) => {
            return crate::json_error(StatusCode::BAD_REQUEST, "invalid_families", message)
        }
    };
    let secrets = match secrets() {
        Ok(secrets) => secrets,
        Err(resp) => return resp,
    };
    let secret = crate::webhooks::mint_secret();
    let Some(encrypted) = secrets.encrypt(&secret) else {
        return internal("signing secret could not be encrypted");
    };
    match crate::webhooks::create(&state.db, actor.tenant_id, &url, &encrypted, &families).await {
        Ok(id) => json_ok(json!({
            "id": id.to_string(),
            "url": url,
            "families": families,
            "secret": secret,
            "secret_shown_once": true,
        })),
        Err(e) => db_err(e),
    }
}

/// POST /v1/dashboard/api/webhooks/:id/remove (owner-only).
pub async fn tenant_webhook_remove(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<uuid::Uuid>,
) -> Response {
    let actor = match session_actor(&state, &headers).await {
        Ok(actor) => actor,
        Err(resp) => return resp,
    };
    if let Err(resp) = owner_only(&actor.role) {
        return resp;
    }
    match crate::webhooks::remove(&state.db, actor.tenant_id, id).await {
        Ok(true) => json_ok(json!({"id": id.to_string(), "removed": true})),
        Ok(false) => crate::json_error(
            StatusCode::NOT_FOUND,
            "webhook_not_found",
            "no such webhook in this workspace",
        ),
        Err(e) => db_err(e),
    }
}

/// POST /v1/dashboard/api/webhooks/:id/test (owner-only) — send one signed
/// test event and report what the destination answered.
pub async fn tenant_webhook_test(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<uuid::Uuid>,
) -> Response {
    let actor = match session_actor(&state, &headers).await {
        Ok(actor) => actor,
        Err(resp) => return resp,
    };
    if let Err(resp) = owner_only(&actor.role) {
        return resp;
    }
    let secrets = match secrets() {
        Ok(secrets) => secrets,
        Err(resp) => return resp,
    };
    match crate::webhooks::send_test(
        &state.db,
        &state.http_client,
        Some(&secrets),
        actor.tenant_id,
        id,
    )
    .await
    {
        Ok(result) => json_ok(json!({
            "ok": result.ok,
            "status": result.status,
            "event_id": result.event_id.to_string(),
        })),
        Err("not_found") => crate::json_error(
            StatusCode::NOT_FOUND,
            "webhook_not_found",
            "no such webhook in this workspace",
        ),
        Err("secret_unavailable") => crate::json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "secrets_unavailable",
            "the signing secret could not be decrypted",
        ),
        Err(other) => internal(other),
    }
}
