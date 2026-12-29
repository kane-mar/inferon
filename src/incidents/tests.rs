// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

    use super::*;

    fn inputs(requests: i64, errors: i64, small_requests: i64, p95: Option<f64>) -> SloInputs {
        SloInputs {
            requests,
            errors,
            small_requests,
            small_p95_ttft_ms: p95,
        }
    }

    #[test]
    fn error_budget_is_one_percent_of_requests() {
        assert_eq!(allowed_errors(1000), 10);
        assert_eq!(allowed_errors(100), 1);
        assert_eq!(allowed_errors(99), 0);
        assert_eq!(allowed_errors(0), 0);
    }

    #[test]
    fn a_window_inside_budget_is_met_and_carries_the_remaining_budget() {
        let verdict = evaluate_slo(&inputs(1000, 4, 800, Some(1_200.0)));
        assert!(verdict.sample_ok);
        assert!(verdict.met);
        assert_eq!(verdict.allowed_errors, 10);
        assert_eq!(verdict.error_budget_remaining, 6);
        assert!(verdict.latency_met);
        assert_eq!(verdict.basis_max_tokens, 4_000);
    }

    #[test]
    fn spending_past_the_error_budget_breaches_and_goes_negative() {
        let verdict = evaluate_slo(&inputs(1000, 12, 800, Some(1_200.0)));
        assert!(!verdict.met);
        assert_eq!(verdict.error_budget_remaining, -2);
    }

    #[test]
    fn a_slow_small_prompt_p95_breaches_the_latency_slo() {
        let verdict = evaluate_slo(&inputs(1000, 2, 800, Some(2_500.0)));
        assert!(!verdict.latency_met);
        assert!(!verdict.met);
    }

    #[test]
    fn no_small_prompt_traffic_does_not_breach_latency() {
        let verdict = evaluate_slo(&inputs(100, 0, 0, None));
        assert!(verdict.latency_met);
        assert!(verdict.met);
    }

    #[test]
    fn a_tiny_sample_is_not_judged() {
        let verdict = evaluate_slo(&inputs(10, 5, 10, Some(9_000.0)));
        assert!(!verdict.sample_ok);
        // The numbers are still reported; the page refuses the verdict.
        assert_eq!(verdict.error_budget_remaining, -5);
    }

    #[test]
    fn an_empty_window_reports_zero_not_a_healthy_pass() {
        let verdict = evaluate_slo(&inputs(0, 0, 0, None));
        assert!(!verdict.sample_ok);
        assert_eq!(verdict.error_rate, 0.0);
        assert_eq!(verdict.error_budget_remaining, 0);
    }

    fn entry(at: &str, kind: &'static str) -> TimelineEntry {
        TimelineEntry {
            at: at.to_string(),
            kind,
            tenant_id: uuid::Uuid::nil(),
            provider_id: None,
            model: None,
            setting: None,
            detail: serde_json::json!({}),
        }
    }

    #[test]
    fn the_timeline_orders_newest_first_and_is_capped() {
        let entries = vec![
            entry("2026-12-26T10:00:00Z", "alert_fired"),
            entry("2026-12-26T12:00:00Z", "breaker_tripped"),
            entry("2026-12-26T11:00:00Z", "routing_event"),
            entry("2026-12-26T09:00:00Z", "alert_cleared"),
        ];
        let ordered = order_timeline(entries, 3);
        assert_eq!(ordered.len(), 3);
        assert_eq!(ordered[0].kind, "breaker_tripped");
        assert_eq!(ordered[1].kind, "routing_event");
        assert_eq!(ordered[2].kind, "alert_fired");
    }
