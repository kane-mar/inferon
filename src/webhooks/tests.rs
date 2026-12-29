// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

    use super::*;

    fn families(names: &[&str]) -> Vec<String> {
        names.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn every_alert_class_maps_to_a_selectable_family() {
        for (class, expected) in [
            ("spend_velocity", "spend"),
            ("key_spend_limit:11111111-1111-1111-1111-111111111111", "spend"),
            ("provider_spend_limit:11111111-1111-1111-1111-111111111111", "spend"),
            ("waste_spike", "waste"),
            ("error_rate", "errors"),
            ("latency_regression", "latency"),
            ("provider_error:11111111-1111-1111-1111-111111111111", "providers"),
            ("provider_latency:11111111-1111-1111-1111-111111111111", "providers"),
        ] {
            assert_eq!(family_of(class), expected, "class {class}");
            assert!(FAMILIES.contains(&expected), "family {expected} is selectable");
        }
    }

    #[test]
    fn unknown_class_is_other_and_matches_no_family() {
        assert_eq!(family_of("something_new"), "other");
        assert!(!wants(&families(&FAMILIES), "something_new"));
    }

    #[test]
    fn wants_matches_only_the_subscribed_families() {
        let subscribed = families(&["errors", "latency"]);
        assert!(wants(&subscribed, "error_rate"));
        assert!(wants(&subscribed, "latency_regression"));
        assert!(!wants(&subscribed, "spend_velocity"));
        assert!(!wants(&subscribed, "provider_error:x"));
        assert!(!wants(&[], "error_rate"));
    }

    #[test]
    fn validate_url_takes_https_with_a_host_only() {
        assert_eq!(
            validate_url("  https://hooks.example.com/inferon  "),
            Ok("https://hooks.example.com/inferon".to_string())
        );
        assert!(validate_url("http://hooks.example.com/hook").is_err(), "plain http is refused");
        assert!(validate_url("https://").is_err(), "no host");
        assert!(validate_url("hooks.example.com/hook").is_err(), "no scheme");
        assert!(validate_url("https://hooks.example.com/a b").is_err(), "whitespace inside");
        assert!(validate_url("").is_err());
    }

    #[test]
    fn signature_is_hmac_sha256_of_the_exact_body() {
        // Worked example, computed independently (Python hmac + sha256).
        assert_eq!(
            sign("whsec_test", "hello"),
            "sha256=fa1f2843ca221403e67c335d22ed782f1f2b5a33261fbee70bd5ae4cbff02490"
        );
        assert_ne!(sign("whsec_other", "hello"), sign("whsec_test", "hello"));
        assert_ne!(sign("whsec_test", "hello!"), sign("whsec_test", "hello"));
    }

    #[test]
    fn payload_names_the_evidence_and_stays_stable() {
        let event_id = uuid::Uuid::parse_str("22222222-2222-2222-2222-222222222222").unwrap();
        let tenant_id = uuid::Uuid::parse_str("11111111-1111-1111-1111-111111111111").unwrap();
        let event = AlertEvent {
            class: "provider_error:33333333-3333-3333-3333-333333333333".to_string(),
            kind: EventKind::Fired,
            detail: serde_json::json!({"requests_24h": 40, "errors_24h": 30}),
            threshold: serde_json::json!({"error_rate": "0.5", "min_requests": 20}),
            at_ms: 1_700_000_000_000,
        };
        let body = payload(event_id, tenant_id, &event);
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["event_id"], event_id.to_string());
        assert_eq!(parsed["event"], "fired");
        assert_eq!(parsed["kind"], "alert");
        assert_eq!(parsed["workspace"], tenant_id.to_string());
        assert_eq!(parsed["class"], event.class);
        assert_eq!(parsed["family"], "providers");
        assert_eq!(parsed["window"], "24h");
        assert_eq!(parsed["measured"]["errors_24h"], 30);
        assert_eq!(parsed["threshold"]["min_requests"], 20);
        assert_eq!(parsed["at_ms"], 1_700_000_000_000i64);
        // Same inputs -> byte-identical body (the receiver's dedupe id is stable).
        assert_eq!(body, payload(event_id, tenant_id, &event));
    }

    #[test]
    fn clear_events_say_cleared() {
        let event = AlertEvent {
            class: "error_rate".to_string(),
            kind: EventKind::Cleared,
            detail: serde_json::json!({}),
            threshold: serde_json::json!({}),
            at_ms: 1,
        };
        let parsed: serde_json::Value =
            serde_json::from_str(&payload(uuid::Uuid::nil(), uuid::Uuid::nil(), &event)).unwrap();
        assert_eq!(parsed["event"], "cleared");
    }

    #[test]
    fn window_is_named_per_class() {
        assert_eq!(window_of("spend_velocity"), "1h");
        assert_eq!(window_of("waste_spike"), "24h");
        assert_eq!(window_of("key_spend_limit:x"), "month");
        assert_eq!(window_of("provider_error:x"), "24h");
        assert_eq!(window_of("error_rate"), "24h");
    }

    #[test]
    fn retry_backoff_doubles_then_stops() {
        assert_eq!(retry_delay_ms(1), Some(30_000));
        assert_eq!(retry_delay_ms(2), Some(60_000));
        assert_eq!(retry_delay_ms(3), Some(120_000));
        assert_eq!(retry_delay_ms(4), Some(240_000));
        assert_eq!(retry_delay_ms(5), Some(480_000));
        assert_eq!(retry_delay_ms(MAX_ATTEMPTS), None);
        assert_eq!(retry_delay_ms(MAX_ATTEMPTS + 1), None);
    }

    #[test]
    fn a_2xx_is_delivered_and_a_failure_retries_until_bounded() {
        assert_eq!(classify_response(Some(204), 0), Outcome::Delivered);
        assert_eq!(
            classify_response(Some(500), 0),
            Outcome::Retry {
                attempts: 1,
                delay_ms: 30_000
            }
        );
        assert_eq!(
            classify_response(None, 0),
            Outcome::Retry {
                attempts: 1,
                delay_ms: 30_000
            },
            "a network error is a failure too"
        );
        assert_eq!(
            classify_response(Some(500), MAX_ATTEMPTS - 1),
            Outcome::Failed {
                attempts: MAX_ATTEMPTS
            }
        );
    }

    #[test]
    fn minted_secret_is_a_256_bit_prefixed_value() {
        let a = mint_secret();
        let b = mint_secret();
        assert!(a.starts_with("whsec_"));
        assert_eq!(a.len(), "whsec_".len() + 64);
        assert_ne!(a, b);
    }

    #[test]
    fn families_are_validated_and_deduped() {
        assert_eq!(
            normalize_families(families(&["errors", "errors", "latency"])),
            Ok(families(&["errors", "latency"]))
        );
        assert!(normalize_families(families(&[])).is_err());
        assert!(normalize_families(families(&["nope"])).is_err());
    }
