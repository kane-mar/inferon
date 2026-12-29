// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! ITEM-156: signed alert webhooks.
//!
//! The alert lifecycle in [`crate::alerts`] already decides when a signal fires,
//! re-fires or clears, but the only delivery was one env-global URL that sent a
//! fire-only payload with no signature, no retry and no record. This module is
//! the delivery path a workspace can configure:
//!
//! - each workspace owns webhook destinations (`alert_webhooks`), with the
//!   signing secret encrypted at rest (same [`Secrets`] as provider keys);
//! - every lifecycle change is enqueued once per wanting destination
//!   (`alert_deliveries`) with a stable event id and the exact body bytes stored,
//!   so a retry signs and sends the same payload the receiver can dedupe;
//! - a delivery pass sends due rows off the request path, with bounded
//!   exponential backoff, and records the last status/error for the console.
//!
//! The pure rules (families, payload, signature, backoff) live here and are
//! unit-tested; the SQL functions are the thin store layer.

use crate::secret::Secrets;
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::Sha256;
use uuid::Uuid;

/// The signal families a webhook can subscribe to. Every alert class maps to
/// exactly one (`family_of`); anything unknown maps to `"other"` and matches
/// no selectable family.
pub const FAMILIES: [&str; 5] = ["spend", "waste", "errors", "latency", "providers"];

/// Attempts before a delivery is marked failed (first try + five retries).
pub const MAX_ATTEMPTS: u32 = 6;

const RETRY_BASE_MS: i64 = 30_000;
const SIGNATURE_PREFIX: &str = "sha256=";

/// Signature header: `X-Inferon-Signature: sha256=<hex>` over the exact body.
pub const SIGNATURE_HEADER: &str = "X-Inferon-Signature";
/// Stable per-event id, also inside the payload, so a receiver can dedupe.
pub const EVENT_ID_HEADER: &str = "X-Inferon-Event-Id";

/// The lifecycle change that produced a delivery.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EventKind {
    Fired,
    Refired,
    Cleared,
}

impl EventKind {
    pub fn as_str(self) -> &'static str {
        match self {
            EventKind::Fired => "fired",
            EventKind::Refired => "refired",
            EventKind::Cleared => "cleared",
        }
    }
}

/// One lifecycle event, ready to be put in a payload.
#[derive(Clone, Debug)]
pub struct AlertEvent {
    pub class: String,
    pub kind: EventKind,
    /// The measured values at evaluation time (`alerts.detail`).
    pub detail: Value,
    /// The thresholds the decision was made against.
    pub threshold: Value,
    pub at_ms: i64,
}

/// What to do after one delivery attempt.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Delivered,
    Retry { attempts: u32, delay_ms: i64 },
    Failed { attempts: u32 },
}

/// The family of an alert class.
pub fn family_of(class: &str) -> &'static str {
    match class.split(':').next().unwrap_or("") {
        "spend_velocity" | "key_spend_limit" | "provider_spend_limit" => "spend",
        "waste_spike" => "waste",
        "error_rate" => "errors",
        "latency_regression" => "latency",
        "provider_error" | "provider_latency" => "providers",
        _ => "other",
    }
}

/// Whether a subscribed family list wants an event of this class.
pub fn wants(families: &[String], class: &str) -> bool {
    let family = family_of(class);
    families.iter().any(|subscribed| subscribed == family)
}

/// The window the class is evaluated over, stated on the event.
pub fn window_of(class: &str) -> &'static str {
    match class.split(':').next().unwrap_or("") {
        "spend_velocity" => "1h",
        "key_spend_limit" | "provider_spend_limit" => "month",
        _ => "24h",
    }
}

/// Validate a destination URL: HTTPS with a host and no whitespace.
pub fn validate_url(raw: &str) -> Result<String, &'static str> {
    let url = raw.trim();
    if url.chars().any(char::is_whitespace) {
        return Err("the URL must not contain whitespace");
    }
    let Some(rest) = url.strip_prefix("https://") else {
        return Err("the URL must start with https://");
    };
    if rest.is_empty() || rest.starts_with('/') {
        return Err("the URL needs a host");
    }
    Ok(url.to_string())
}

/// Validate a subscription list: non-empty, each a known family, deduplicated,
/// in the canonical order (so the stored value is stable).
pub fn normalize_families(families: Vec<String>) -> Result<Vec<String>, &'static str> {
    if families.is_empty() {
        return Err("pick at least one signal family");
    }
    if let Some(unknown) = families
        .iter()
        .find(|family| !FAMILIES.contains(&family.as_str()))
    {
        let _ = unknown;
        return Err("unknown signal family");
    }
    Ok(FAMILIES
        .iter()
        .filter(|family| families.iter().any(|given| given == *family))
        .map(|family| family.to_string())
        .collect())
}

/// `sha256=<hex>` HMAC over the exact request body.
pub fn sign(secret: &str, body: &str) -> String {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac accepts any key length");
    mac.update(body.as_bytes());
    format!(
        "{SIGNATURE_PREFIX}{}",
        hex::encode(mac.finalize().into_bytes())
    )
}

/// The exact body bytes a receiver verifies and dedupes.
pub fn payload(event_id: Uuid, tenant_id: Uuid, event: &AlertEvent) -> String {
    serde_json::json!({
        "event_id": event_id.to_string(),
        "event": event.kind.as_str(),
        "kind": "alert",
        "workspace": tenant_id.to_string(),
        "class": event.class,
        "family": family_of(&event.class),
        "window": window_of(&event.class),
        "measured": event.detail,
        "threshold": event.threshold,
        "at_ms": event.at_ms,
    })
    .to_string()
}

/// Delay before the next attempt after `attempts` failed attempts; `None`
/// when the delivery is exhausted. 30s, 60s, 120s, 240s, 480s.
pub fn retry_delay_ms(attempts: u32) -> Option<i64> {
    if attempts >= MAX_ATTEMPTS {
        return None;
    }
    Some(RETRY_BASE_MS << (attempts - 1))
}

/// Decide the fate of a delivery from the HTTP status (`None` = network error)
/// and the number of failures recorded so far.
pub fn classify_response(status: Option<u16>, attempts_before: u32) -> Outcome {
    if matches!(status, Some(code) if (200..300).contains(&code)) {
        return Outcome::Delivered;
    }
    let attempts = attempts_before + 1;
    match retry_delay_ms(attempts) {
        Some(delay_ms) => Outcome::Retry {
            attempts,
            delay_ms,
        },
        None => Outcome::Failed { attempts },
    }
}

/// Mint a signing secret: `whsec_` + 256 bits of randomness, shown once.
pub fn mint_secret() -> String {
    format!(
        "whsec_{}{}",
        Uuid::new_v4().simple(),
        Uuid::new_v4().simple()
    )
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// --- Store ------------------------------------------------------------------

/// A configured destination as the console reads it (never the secret).
#[derive(Clone, Debug)]
pub struct WebhookRow {
    pub id: Uuid,
    pub url: String,
    pub families: Vec<String>,
    pub enabled: bool,
    pub created_at: String,
    pub last_delivery_status: Option<String>,
    pub last_delivery_at: Option<String>,
    pub last_http_status: Option<i32>,
    pub last_error: Option<String>,
}

type WebhookTuple = (
    Uuid,
    String,
    Vec<String>,
    bool,
    String,
    Option<String>,
    Option<String>,
    Option<i32>,
    Option<String>,
);

/// Every destination configured for a workspace, with the latest delivery's
/// status (if any).
pub async fn list(pool: &sqlx::PgPool, tenant_id: Uuid) -> Result<Vec<WebhookRow>, sqlx::Error> {
    let rows: Vec<WebhookTuple> = sqlx::query_as(
        "SELECT w.id, w.url, w.families, w.enabled, w.created_at::text,
                d.status, d.last_attempt_at::text, d.last_status, d.last_error
         FROM alert_webhooks w
         LEFT JOIN LATERAL (
             SELECT status, last_attempt_at, last_status, last_error
             FROM alert_deliveries
             WHERE webhook_id = w.id
             ORDER BY created_at DESC, id DESC
             LIMIT 1
         ) d ON TRUE
         WHERE w.tenant_id = $1
         ORDER BY w.created_at, w.id",
    )
    .bind(tenant_id)
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(
            |(
                id,
                url,
                families,
                enabled,
                created_at,
                last_delivery_status,
                last_delivery_at,
                last_http_status,
                last_error,
            )| WebhookRow {
                id,
                url,
                families,
                enabled,
                created_at,
                last_delivery_status,
                last_delivery_at,
                last_http_status,
                last_error,
            },
        )
        .collect())
}

/// Insert (or re-arm) a destination. The URL is unique per workspace; adding
/// an existing URL replaces its secret and families and enables it again.
pub async fn create(
    pool: &sqlx::PgPool,
    tenant_id: Uuid,
    url: &str,
    secret_encrypted: &str,
    families: &[String],
) -> Result<Uuid, sqlx::Error> {
    let (id,): (Uuid,) = sqlx::query_as(
        "INSERT INTO alert_webhooks (tenant_id, url, secret_encrypted, families)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, url) DO UPDATE
            SET secret_encrypted = EXCLUDED.secret_encrypted,
                families = EXCLUDED.families,
                enabled = TRUE
         RETURNING id",
    )
    .bind(tenant_id)
    .bind(url)
    .bind(secret_encrypted)
    .bind(families)
    .fetch_one(pool)
    .await?;
    Ok(id)
}

/// Remove a destination (its deliveries cascade).
pub async fn remove(pool: &sqlx::PgPool, tenant_id: Uuid, id: Uuid) -> Result<bool, sqlx::Error> {
    let result = sqlx::query("DELETE FROM alert_webhooks WHERE id = $1 AND tenant_id = $2")
        .bind(id)
        .bind(tenant_id)
        .execute(pool)
        .await?;
    Ok(result.rows_affected() > 0)
}

/// A destination's URL and encrypted secret, scoped to its workspace.
async fn load_destination(
    pool: &sqlx::PgPool,
    tenant_id: Uuid,
    id: Uuid,
) -> Result<Option<(String, String)>, sqlx::Error> {
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT url, secret_encrypted FROM alert_webhooks WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(tenant_id)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

/// Enqueue one event for every enabled destination whose families want it.
/// Returns the number of delivery rows created.
pub async fn enqueue(
    pool: &sqlx::PgPool,
    tenant_id: Uuid,
    event: &AlertEvent,
) -> Result<u64, sqlx::Error> {
    let event_id = Uuid::new_v4();
    let body = payload(event_id, tenant_id, event);
    let result = sqlx::query(
        "INSERT INTO alert_deliveries (webhook_id, tenant_id, event_id, event, class, body)
         SELECT id, $1, $2, $3, $4, $5
         FROM alert_webhooks
         WHERE tenant_id = $1 AND enabled AND $6 = ANY(families)",
    )
    .bind(tenant_id)
    .bind(event_id)
    .bind(event.kind.as_str())
    .bind(&event.class)
    .bind(&body)
    .bind(family_of(&event.class))
    .execute(pool)
    .await?;
    Ok(result.rows_affected())
}

/// One claimed delivery, joined with its destination.
struct DueDelivery {
    id: Uuid,
    event_id: Uuid,
    body: String,
    attempts: i32,
    url: String,
    secret_encrypted: String,
}

type DueTuple = (Uuid, Uuid, String, i32, String, String);

/// Send every due delivery once, bounded to a small batch. A failure leaves
/// the row pending with a backoff until the attempts run out.
pub async fn deliver_pending(pool: &sqlx::PgPool, client: &reqwest::Client, secrets: Option<&Secrets>) {
    let rows: Vec<DueTuple> = match sqlx::query_as(
        "UPDATE alert_deliveries d
         SET status = 'sending', last_attempt_at = NOW()
         FROM alert_webhooks w
         WHERE w.id = d.webhook_id
           AND d.id IN (
               SELECT id FROM alert_deliveries
               WHERE status = 'pending' AND next_attempt_at <= NOW()
               ORDER BY next_attempt_at, id
               LIMIT 20
               FOR UPDATE SKIP LOCKED
           )
         RETURNING d.id, d.event_id, d.body, d.attempts, w.url, w.secret_encrypted",
    )
    .fetch_all(pool)
    .await
    {
        Ok(rows) => rows,
        Err(e) => {
            tracing::error!("webhooks: claiming deliveries failed: {e}");
            return;
        }
    };
    for (id, event_id, body, attempts, url, secret_encrypted) in rows {
        let delivery = DueDelivery {
            id,
            event_id,
            body,
            attempts,
            url,
            secret_encrypted,
        };
        deliver_one(pool, client, secrets, delivery).await;
    }
}

async fn deliver_one(
    pool: &sqlx::PgPool,
    client: &reqwest::Client,
    secrets: Option<&Secrets>,
    delivery: DueDelivery,
) {
    let Some(secret) = secrets.and_then(|secrets| secrets.decrypt(&delivery.secret_encrypted)) else {
        let attempts = delivery.attempts + 1;
        record_failure(
            pool,
            delivery.id,
            attempts,
            None,
            "signing secret unavailable",
            Outcome::Failed {
                attempts: attempts as u32,
            },
        )
        .await;
        return;
    };
    let response = client
        .post(&delivery.url)
        .header("Content-Type", "application/json")
        .header(SIGNATURE_HEADER, sign(&secret, &delivery.body))
        .header(EVENT_ID_HEADER, delivery.event_id.to_string())
        .body(delivery.body.clone())
        .send()
        .await;
    let (status, error) = match &response {
        Ok(resp) => {
            let code = resp.status().as_u16();
            let error = (!(200..300).contains(&code)).then(|| format!("HTTP {code}"));
            (Some(code), error)
        }
        Err(e) => (None, Some(e.to_string())),
    };
    let outcome = classify_response(status, delivery.attempts as u32);
    let attempts = match outcome {
        Outcome::Delivered => {
            record_delivered(pool, delivery.id, status).await;
            return;
        }
        Outcome::Retry { attempts, .. } | Outcome::Failed { attempts } => attempts as i32,
    };
    record_failure(
        pool,
        delivery.id,
        attempts,
        status,
        error.as_deref().unwrap_or(""),
        outcome,
    )
    .await;
}

async fn record_delivered(pool: &sqlx::PgPool, id: Uuid, status: Option<u16>) {
    if let Err(e) = sqlx::query(
        "UPDATE alert_deliveries
         SET status = 'delivered', attempts = attempts + 1, last_status = $2,
             last_error = NULL, delivered_at = NOW()
         WHERE id = $1",
    )
    .bind(id)
    .bind(status.map(i32::from))
    .execute(pool)
    .await
    {
        tracing::error!("webhooks: recording delivery failed: {e}");
    }
}

async fn record_failure(
    pool: &sqlx::PgPool,
    id: Uuid,
    attempts: i32,
    status: Option<u16>,
    error: &str,
    outcome: Outcome,
) {
    let (next_status, delay_ms) = match outcome {
        Outcome::Retry { delay_ms, .. } => ("pending", Some(delay_ms)),
        _ => ("failed", None),
    };
    let error: String = error.chars().take(500).collect();
    if let Err(e) = sqlx::query(
        "UPDATE alert_deliveries
         SET status = $2, attempts = $3, last_status = $4, last_error = $5,
             next_attempt_at = NOW() + COALESCE($6, 0) * INTERVAL '1 millisecond'
         WHERE id = $1",
    )
    .bind(id)
    .bind(next_status)
    .bind(attempts)
    .bind(status.map(i32::from))
    .bind(&error)
    .bind(delay_ms)
    .execute(pool)
    .await
    {
        tracing::error!("webhooks: recording delivery failure failed: {e}");
    }
}

/// What a test delivery got back.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TestResult {
    pub ok: bool,
    pub status: Option<u16>,
    pub event_id: Uuid,
}

/// Send one test event to a destination and record it like a real delivery.
/// `Err` carries a stable code for the handler (`not_found`, `secret_unavailable`,
/// `database_error`).
pub async fn send_test(
    pool: &sqlx::PgPool,
    client: &reqwest::Client,
    secrets: Option<&Secrets>,
    tenant_id: Uuid,
    webhook_id: Uuid,
) -> Result<TestResult, &'static str> {
    let (url, secret_encrypted) = load_destination(pool, tenant_id, webhook_id)
        .await
        .map_err(|e| {
            tracing::error!("webhooks: test destination lookup failed: {e}");
            "database_error"
        })?
        .ok_or("not_found")?;
    let secret = secrets
        .and_then(|secrets| secrets.decrypt(&secret_encrypted))
        .ok_or("secret_unavailable")?;
    let event_id = Uuid::new_v4();
    let body = serde_json::json!({
        "event_id": event_id.to_string(),
        "event": "test",
        "kind": "test",
        "workspace": tenant_id.to_string(),
        "at_ms": now_ms(),
    })
    .to_string();
    let response = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header(SIGNATURE_HEADER, sign(&secret, &body))
        .header(EVENT_ID_HEADER, event_id.to_string())
        .body(body.clone())
        .send()
        .await;
    let (status, error) = match &response {
        Ok(resp) => {
            let code = resp.status().as_u16();
            (Some(code), (!(200..300).contains(&code)).then(|| format!("HTTP {code}")))
        }
        Err(e) => (None, Some(e.to_string())),
    };
    let ok = status.is_some_and(|code| (200..300).contains(&code));
    if let Err(e) = sqlx::query(
        "INSERT INTO alert_deliveries
            (webhook_id, tenant_id, event_id, event, class, body, status, attempts,
             last_attempt_at, last_status, last_error, delivered_at)
         VALUES ($1, $2, $3, 'test', 'test', $4, $5, 1, NOW(), $6, $7,
                 CASE WHEN $8 THEN NOW() END)",
    )
    .bind(webhook_id)
    .bind(tenant_id)
    .bind(event_id)
    .bind(&body)
    .bind(if ok { "delivered" } else { "failed" })
    .bind(status.map(i32::from))
    .bind(error.as_deref().map(|e| e.chars().take(500).collect::<String>()))
    .bind(ok)
    .execute(pool)
    .await
    {
        tracing::error!("webhooks: recording test delivery failed: {e}");
    }
    Ok(TestResult {
        ok,
        status,
        event_id,
    })
}

#[cfg(test)]
mod tests;
