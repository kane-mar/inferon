// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! ITEM-165: first-party funnel event ingestion (public beacons + tenant view).

use super::*;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Debug, serde::Deserialize)]
pub struct PublicEventBody {
    event: String,
    visitor_id: String,
}

fn allowed_visitor(visitor_id: &str) -> bool {
    static RECENT: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    let map = RECENT.get_or_init(|| Mutex::new(HashMap::new()));
    let Ok(mut recent) = map.lock() else {
        return true;
    };
    let now = Instant::now();
    if recent.get(visitor_id).is_some_and(|at| now.duration_since(*at) < Duration::from_millis(250)) {
        return false;
    }
    if recent.len() > 4096 {
        recent.clear();
    }
    recent.insert(visitor_id.to_string(), now);
    true
}

/// POST /v1/public/events — payload-free funnel beacons, no auth.
pub async fn public_event(
    State(state): State<Arc<AppState>>,
    Json(body): Json<PublicEventBody>,
) -> Response {
    if !crate::funnel::is_public_event(&body.event) {
        return crate::json_error(StatusCode::BAD_REQUEST, "invalid_event", "unknown funnel event");
    }
    if !crate::funnel::valid_visitor_id(&body.visitor_id) {
        return crate::json_error(StatusCode::BAD_REQUEST, "invalid_visitor", "invalid visitor id");
    }
    if !allowed_visitor(&body.visitor_id) {
        return json_ok(json!({ "ok": true, "throttled": true }));
    }
    if let Err(e) = sqlx::query(
        "INSERT INTO funnel_events (event, visitor_id) VALUES ($1, $2)",
    )
    .bind(&body.event)
    .bind(&body.visitor_id)
    .execute(&state.db)
    .await
    {
        return internal(e);
    }
    json_ok(json!({ "ok": true }))
}

#[derive(Debug, serde::Deserialize)]
pub struct TenantEventBody {
    event: String,
}

/// POST /v1/dashboard/api/events — a signed-in milestone; first occurrence only.
pub async fn tenant_event(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<TenantEventBody>,
) -> Response {
    let actor = match session_actor(&state, &headers).await {
        Ok(actor) => actor,
        Err(resp) => return resp,
    };
    if !crate::funnel::is_tenant_event(&body.event) {
        return crate::json_error(StatusCode::BAD_REQUEST, "invalid_event", "unknown funnel event");
    }
    if let Err(e) = sqlx::query(
        "INSERT INTO funnel_events (event, tenant_id)
         SELECT $1::text, $2::uuid
          WHERE NOT EXISTS (
                SELECT 1 FROM funnel_events WHERE event = $1 AND tenant_id = $2
          )",
    )
    .bind(&body.event)
    .bind(actor.tenant_id)
    .execute(&state.db)
    .await
    {
        return internal(e);
    }
    json_ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_beacons_from_one_visitor_are_throttled() {
        let id = format!("visitor-{}", uuid::Uuid::new_v4());
        assert!(allowed_visitor(&id));
        assert!(!allowed_visitor(&id));
    }
}
