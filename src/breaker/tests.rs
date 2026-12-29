// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

    use super::*;

    fn healthy() -> Breaker {
        Breaker::healthy()
    }

    #[test]
    fn a_healthy_breaker_stays_healthy_without_a_signal() {
        let next = advance(&healthy(), 1_000, false);
        assert_eq!(next.state, State::Healthy);
        assert_eq!(next.cooldown_until_ms, None);
    }

    #[test]
    fn an_anomalous_signal_trips_healthy_with_a_cooldown() {
        let next = advance(&healthy(), 1_000, true);
        assert_eq!(next.state, State::Tripped);
        assert_eq!(next.cooldown_until_ms, Some(1_000 + COOLDOWN_MS));
    }

    #[test]
    fn a_tripped_breaker_waits_out_its_cooldown_then_half_opens() {
        let tripped = advance(&healthy(), 1_000, true);
        let still = advance(&tripped, 1_000 + COOLDOWN_MS - 1, true);
        assert_eq!(still.state, State::Tripped);
        let half = advance(&tripped, 1_000 + COOLDOWN_MS, true);
        assert_eq!(half.state, State::HalfOpen);
    }

    #[test]
    fn a_half_open_probe_success_closes_the_breaker() {
        let half = Breaker {
            state: State::HalfOpen,
            ..healthy()
        };
        let closed = probed(&half, 5_000, true);
        assert_eq!(closed.state, State::Healthy);
        assert_eq!(closed.cooldown_until_ms, None);
        assert_eq!(closed.last_probe_at_ms, Some(5_000));
    }

    #[test]
    fn a_half_open_probe_failure_reopens_with_a_fresh_cooldown() {
        let half = Breaker {
            state: State::HalfOpen,
            ..healthy()
        };
        let reopened = probed(&half, 5_000, false);
        assert_eq!(reopened.state, State::Tripped);
        assert_eq!(reopened.cooldown_until_ms, Some(5_000 + COOLDOWN_MS));
        assert_eq!(reopened.last_probe_at_ms, Some(5_000));
    }

    #[test]
    fn a_probe_result_outside_half_open_is_ignored() {
        let tripped = advance(&healthy(), 0, true);
        assert_eq!(probed(&tripped, 5_000, true).state, State::Tripped);
        assert_eq!(probed(&healthy(), 5_000, false).state, State::Healthy);
    }

    #[test]
    fn a_frozen_breaker_ignores_clock_and_signals() {
        let mut b = healthy();
        b.frozen = true;
        assert_eq!(advance(&b, 1_000, true).state, State::Healthy);

        let tripped = Breaker {
            state: State::Tripped,
            cooldown_until_ms: Some(0),
            frozen: true,
            ..healthy()
        };
        assert_eq!(advance(&tripped, 999_999, false).state, State::Tripped);
        assert!(!probe_due(
            &Breaker {
                state: State::HalfOpen,
                frozen: true,
                ..healthy()
            },
            999_999
        ));
    }

    #[test]
    fn a_probe_is_due_only_in_half_open_and_once_per_interval() {
        assert!(!probe_due(&healthy(), 0));
        assert!(!probe_due(&advance(&healthy(), 0, true), 0));
        let half = Breaker {
            state: State::HalfOpen,
            ..healthy()
        };
        assert!(probe_due(&half, 10_000), "never probed -> due");
        let probed_once = Breaker {
            last_probe_at_ms: Some(10_000),
            ..half.clone()
        };
        assert!(!probe_due(&probed_once, 10_000 + PROBE_INTERVAL_MS - 1));
        assert!(probe_due(&probed_once, 10_000 + PROBE_INTERVAL_MS));
    }

    #[test]
    fn manual_actions_set_what_the_operator_asked_for() {
        let tripped = manual(&healthy(), Manual::Trip, 1_000);
        assert_eq!(tripped.state, State::Tripped);
        assert_eq!(tripped.cooldown_until_ms, Some(1_000 + COOLDOWN_MS));

        let cleared = manual(&tripped, Manual::Clear, 2_000);
        assert_eq!(cleared.state, State::Healthy);
        assert_eq!(cleared.cooldown_until_ms, None);

        let frozen = manual(&cleared, Manual::Freeze, 3_000);
        assert!(frozen.frozen);
        assert!(!manual(&frozen, Manual::Unfreeze, 4_000).frozen);
    }

    #[test]
    fn registry_allows_unknown_and_healthy_and_blocks_tripped_and_half_open() {
        let registry = Breakers::new();
        let provider = uuid::Uuid::new_v4();
        let tenant = uuid::Uuid::new_v4();
        assert!(registry.allows(provider), "unknown is healthy");
        registry.set(provider, tenant, State::Tripped);
        assert!(!registry.allows(provider));
        assert!(registry.is_tripped_for_tenant(tenant));
        registry.set(provider, tenant, State::HalfOpen);
        assert!(!registry.allows(provider), "a half-open breaker is not trusted yet");
        assert!(registry.is_tripped_for_tenant(tenant));
        registry.set(provider, tenant, State::Healthy);
        assert!(registry.allows(provider));
        assert!(!registry.is_tripped_for_tenant(tenant));
        assert!(!registry.is_tripped_for_tenant(uuid::Uuid::new_v4()));
    }
