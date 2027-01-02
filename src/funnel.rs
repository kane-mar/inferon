// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! ITEM-165: activation-funnel event names and pure aggregation.
//!
//! Only the facts needed to see whether front-loaded value activates people:
//! counts at each step and the rates between them. No prompt or PII exists here.

use serde_json::{json, Value};

pub const PUBLIC_EVENTS: &[&str] = &["landing_view", "demo_view", "estimate_submit"];
pub const TENANT_EVENTS: &[&str] = &["finding_viewed"];

pub fn is_public_event(event: &str) -> bool {
    PUBLIC_EVENTS.contains(&event)
}

pub fn is_tenant_event(event: &str) -> bool {
    TENANT_EVENTS.contains(&event)
}

/// A random visitor id is caller-generated; keep it opaque and bounded.
pub fn valid_visitor_id(id: &str) -> bool {
    (8..=64).contains(&id.len())
        && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// Funnel events are small rows, but not immortal: keep the last 180 days.
pub const EVENT_RETENTION_DAYS: i64 = 180;

pub async fn purge_expired(pool: &sqlx::PgPool) -> Result<u64, sqlx::Error> {
    const BATCH: i64 = 5_000;
    let mut total = 0u64;
    loop {
        let result = sqlx::query(
            "DELETE FROM funnel_events
              WHERE id IN (
                SELECT id FROM funnel_events
                 WHERE occurred_at < NOW() - $1 * INTERVAL '1 day'
                 LIMIT $2
              )",
        )
        .bind(EVENT_RETENTION_DAYS)
        .bind(BATCH)
        .execute(pool)
        .await?;
        total += result.rows_affected();
        if result.rows_affected() < BATCH as u64 {
            return Ok(total);
        }
    }
}

pub fn ratio(part: i64, total: i64) -> Option<f64> {
    (total > 0).then(|| part as f64 / total as f64)
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct FunnelCounts {
    pub landing_views: i64,
    pub demo_views: i64,
    pub estimate_submits: i64,
    pub signups: i64,
    pub created_provider: i64,
    pub first_request: i64,
    pub finding_views: i64,
    pub first_actions: i64,
}

impl FunnelCounts {
    pub fn to_json(&self) -> Value {
        json!({
            "counts": {
                "landing_views": self.landing_views,
                "demo_views": self.demo_views,
                "estimate_submits": self.estimate_submits,
                "signups": self.signups,
                "created_provider": self.created_provider,
                "first_request": self.first_request,
                "finding_views": self.finding_views,
                "first_actions": self.first_actions,
            },
            "rates": {
                "demo_per_view": ratio(self.demo_views, self.landing_views),
                "estimate_per_demo": ratio(self.estimate_submits, self.demo_views),
                "provider_per_signup": ratio(self.created_provider, self.signups),
                "request_per_provider": ratio(self.first_request, self.created_provider),
                "finding_per_request": ratio(self.finding_views, self.first_request),
                "action_per_finding": ratio(self.first_actions, self.finding_views),
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_names_are_closed_sets() {
        assert!(is_public_event("landing_view"));
        assert!(is_public_event("estimate_submit"));
        assert!(!is_public_event("finding_viewed"));
        assert!(is_tenant_event("finding_viewed"));
        assert!(!is_tenant_event("landing_view"));
        assert!(!is_public_event("<script>"));
    }

    #[test]
    fn visitor_ids_are_bounded_and_printable() {
        assert!(valid_visitor_id("visitor-1234"));
        assert!(!valid_visitor_id("short"));
        assert!(!valid_visitor_id("bad id with spaces"));
        assert!(!valid_visitor_id(&"a".repeat(65)));
    }

    #[test]
    fn empty_funnel_has_null_rates_not_division_by_zero() {
        let json = FunnelCounts::default().to_json();
        assert_eq!(json["counts"]["landing_views"], 0);
        assert!(json["rates"]["demo_per_view"].is_null());
    }

    #[test]
    fn rates_follow_the_counts() {
        let counts = FunnelCounts {
            landing_views: 200,
            demo_views: 50,
            estimate_submits: 10,
            signups: 20,
            created_provider: 5,
            first_request: 4,
            finding_views: 2,
            first_actions: 1,
        };
        let json = counts.to_json();
        assert_eq!(json["rates"]["demo_per_view"], 0.25);
        assert_eq!(json["rates"]["estimate_per_demo"], 0.2);
        assert_eq!(json["rates"]["provider_per_signup"], 0.25);
        assert_eq!(json["rates"]["request_per_provider"], 0.8);
        assert_eq!(json["rates"]["finding_per_request"], 0.5);
        assert_eq!(json["rates"]["action_per_finding"], 0.5);
    }
}
