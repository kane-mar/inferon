// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;
use std::str::FromStr;

fn dec(text: &str) -> Decimal {
    Decimal::from_str(text).unwrap()
}

fn occurrence(
    id: u128,
    at: i64,
    cost: &str,
    key: Option<Uuid>,
    system: &str,
    payload: &str,
) -> Occurrence {
    Occurrence {
        trace_id: Uuid::from_u128(id),
        api_key_id: key,
        system_prompt_hash: Some(system.to_string()),
        payload_hash: Some(payload.to_string()),
        prompt_tokens: 100,
        completion_tokens: 50,
        cost_usd: dec(cost),
        at,
    }
}

fn policy() -> Policy {
    Policy::default()
}

#[test]
fn shape_separates_a_duplicate_from_a_loop_at_the_threshold() {
    assert_eq!(shape(1, 5), Shape::Unique);
    assert_eq!(shape(2, 5), Shape::Duplicate);
    assert_eq!(shape(4, 5), Shape::Duplicate);
    assert_eq!(shape(5, 5), Shape::Loop);
    assert_eq!(shape(6, 5), Shape::Loop);
}

#[test]
fn a_one_off_retry_keeps_the_first_and_prices_the_rest() {
    let key = Some(Uuid::from_u128(9));
    let occurrences = vec![
        occurrence(1, 1_000, "0.40", key, "sys", "prompt"),
        occurrence(2, 1_060, "0.10", key, "sys", "prompt"),
        occurrence(3, 1_120, "0.20", key, "sys", "prompt"),
    ];

    let report = analyze(occurrences, policy(), 10);

    assert_eq!(report.repeated_prompts, 1);
    assert_eq!(report.repeat_calls, 2);
    assert_eq!(report.wasted_usd, dec("0.30"), "recorded cost of duplicates only");
    let top = &report.top[0];
    assert_eq!(top.calls, 3);
    assert_eq!(top.repeat_calls, 2);
    assert_eq!(top.shape, Shape::Duplicate);
    assert_eq!(top.wasted_usd, dec("0.30"));
    assert_eq!(top.sample_trace_id, Some(Uuid::from_u128(2)), "first wasted call");
}

#[test]
fn the_same_prompt_on_another_key_is_not_a_repeat() {
    let first_key = Some(Uuid::from_u128(9));
    let second_key = Some(Uuid::from_u128(10));
    let occurrences = vec![
        occurrence(1, 1_000, "0.10", first_key, "sys", "prompt"),
        occurrence(2, 1_010, "0.10", second_key, "sys", "prompt"),
    ];

    let report = analyze(occurrences, policy(), 10);

    assert_eq!(report.repeated_prompts, 0);
    assert_eq!(report.repeat_calls, 0);
    assert_eq!(report.wasted_usd, Decimal::ZERO);
    assert!(report.top.is_empty());
}

#[test]
fn a_different_payload_with_the_same_system_prompt_is_not_a_repeat() {
    let key = Some(Uuid::from_u128(9));
    let occurrences = vec![
        occurrence(1, 1_000, "0.10", key, "sys", "prompt-a"),
        occurrence(2, 1_010, "0.10", key, "sys", "prompt-b"),
    ];

    let report = analyze(occurrences, policy(), 10);

    assert_eq!(report.repeat_calls, 0);
}

#[test]
fn without_payload_capture_the_token_shape_identifies_the_prompt() {
    let key = Some(Uuid::from_u128(9));
    let mut first = occurrence(1, 1_000, "0.10", key, "sys", "");
    first.payload_hash = None;
    let mut second = occurrence(2, 1_050, "0.20", key, "sys", "");
    second.payload_hash = None;
    let mut different = occurrence(3, 1_060, "0.30", key, "sys", "");
    different.payload_hash = None;
    different.completion_tokens = 51;

    let report = analyze(vec![first, second, different], policy(), 10);

    assert_eq!(report.repeat_calls, 1, "same hash and token shape repeats; a different shape does not");
    assert_eq!(report.wasted_usd, dec("0.20"));
}

#[test]
fn a_prompt_with_no_hash_and_no_payload_cannot_be_identified() {
    let mut first = occurrence(1, 1_000, "0.10", None, "sys", "");
    first.system_prompt_hash = None;
    first.payload_hash = None;
    let mut second = occurrence(2, 1_010, "0.10", None, "sys", "");
    second.system_prompt_hash = None;
    second.payload_hash = None;

    let report = analyze(vec![first, second], policy(), 10);

    assert_eq!(report.repeat_calls, 0);
}

#[test]
fn a_call_at_the_window_edge_is_still_inside_and_later_starts_a_new_first() {
    let key = Some(Uuid::from_u128(9));
    let occurrences = vec![
        occurrence(1, 1_000, "0.10", key, "sys", "prompt"),
        occurrence(2, 1_300, "0.20", key, "sys", "prompt"),
        occurrence(3, 1_301, "0.30", key, "sys", "prompt"),
        occurrence(4, 1_302, "0.40", key, "sys", "prompt"),
    ];

    let report = analyze(occurrences, policy(), 10);

    assert_eq!(report.repeat_calls, 2, "the 300s call is a duplicate; the later pair is its own window");
    assert_eq!(report.wasted_usd, dec("0.60"), "0.20 plus 0.40");
}

#[test]
fn five_calls_in_the_window_are_classified_as_a_loop() {
    let key = Some(Uuid::from_u128(9));
    let occurrences: Vec<Occurrence> = (0..5)
        .map(|i| occurrence(i + 1, 1_000 + i as i64 * 10, "0.10", key, "sys", "prompt"))
        .collect();

    let report = analyze(occurrences, policy(), 10);

    assert_eq!(report.loops, 1);
    assert_eq!(report.top[0].shape, Shape::Loop);
    assert_eq!(report.repeat_calls, 4);
    assert_eq!(report.wasted_usd, dec("0.40"));
}

#[test]
fn four_calls_are_still_a_duplicate_not_a_loop() {
    let key = Some(Uuid::from_u128(9));
    let occurrences: Vec<Occurrence> = (0..4)
        .map(|i| occurrence(i + 1, 1_000 + i as i64 * 10, "0.10", key, "sys", "prompt"))
        .collect();

    let report = analyze(occurrences, policy(), 10);

    assert_eq!(report.loops, 0);
    assert_eq!(report.top[0].shape, Shape::Duplicate);
}

#[test]
fn the_top_prompts_are_ranked_by_recorded_waste_and_bounded() {
    let key = Some(Uuid::from_u128(9));
    let occurrences = vec![
        occurrence(1, 1_000, "0.01", key, "sys", "cheap"),
        occurrence(2, 1_010, "0.05", key, "sys", "cheap"),
        occurrence(3, 1_000, "0.01", key, "sys", "costly"),
        occurrence(4, 1_010, "0.90", key, "sys", "costly"),
        occurrence(5, 1_000, "0.01", key, "sys", "third"),
        occurrence(6, 1_010, "0.10", key, "sys", "third"),
    ];

    let report = analyze(occurrences, policy(), 2);

    assert_eq!(report.repeated_prompts, 3);
    assert_eq!(report.top.len(), 2);
    assert_eq!(report.top[0].payload_hash.as_deref(), Some("costly"));
    assert_eq!(report.top[0].wasted_usd, dec("0.90"));
    assert_eq!(report.top[1].payload_hash.as_deref(), Some("third"));
    assert_eq!(report.wasted_usd, dec("1.05"), "the total covers every repeated prompt");
}

#[test]
fn settings_are_clamped_to_conservative_bounds() {
    assert_eq!(Policy { window_seconds: 0, loop_threshold: 1 }.clamped(), Policy {
        window_seconds: MIN_WINDOW_SECONDS,
        loop_threshold: MIN_LOOP_THRESHOLD,
    });
    assert_eq!(Policy { window_seconds: 99_999, loop_threshold: 9_999 }.clamped(), Policy {
        window_seconds: MAX_WINDOW_SECONDS,
        loop_threshold: MAX_LOOP_THRESHOLD,
    });
    assert_eq!(Policy::default(), Policy {
        window_seconds: 300,
        loop_threshold: 5,
    });
}

#[test]
fn the_report_json_keeps_money_as_strings_and_exposes_the_policy() {
    let key_id = Uuid::from_u128(9);
    let key = Some(key_id);
    let occurrences = vec![
        occurrence(1, 1_000, "0.40", key, "sys", "prompt"),
        occurrence(2, 1_060, "0.10", key, "sys", "prompt"),
    ];
    let report = analyze(occurrences, policy(), 10);

    let json = report.to_json();

    assert_eq!(json["window_seconds"], 300);
    assert_eq!(json["loop_threshold"], 5);
    assert_eq!(json["repeated_prompts"], 1);
    assert_eq!(json["repeat_calls"], 1);
    assert_eq!(json["loops"], 0);
    assert_eq!(json["wasted_usd"], "0.10");
    assert_eq!(json["top"][0]["shape"], "duplicate");
    assert_eq!(json["top"][0]["wasted_usd"], "0.10");
    assert_eq!(json["top"][0]["api_key_id"], key_id.to_string());
    assert_eq!(json["top"][0]["sample_trace_id"], Uuid::from_u128(2).to_string());
}

#[test]
fn a_custom_window_changes_which_calls_are_repeats() {
    let key = Some(Uuid::from_u128(9));
    let occurrences = vec![
        occurrence(1, 1_000, "0.10", key, "sys", "prompt"),
        occurrence(2, 1_030, "0.20", key, "sys", "prompt"),
    ];

    let wide = analyze(
        occurrences.clone(),
        Policy { window_seconds: 60, loop_threshold: 5 },
        10,
    );
    let narrow = analyze(
        occurrences,
        Policy { window_seconds: 10, loop_threshold: 5 },
        10,
    );

    assert_eq!(wide.repeat_calls, 1);
    assert_eq!(wide.wasted_usd, dec("0.20"));
    assert_eq!(narrow.repeat_calls, 0);
    assert_eq!(narrow.wasted_usd, Decimal::ZERO);
}

#[test]
fn a_custom_loop_threshold_changes_the_classification() {
    let key = Some(Uuid::from_u128(9));
    let occurrences = vec![
        occurrence(1, 1_000, "0.10", key, "sys", "prompt"),
        occurrence(2, 1_010, "0.10", key, "sys", "prompt"),
        occurrence(3, 1_020, "0.10", key, "sys", "prompt"),
    ];

    let strict = analyze(
        occurrences.clone(),
        Policy { window_seconds: 300, loop_threshold: 3 },
        10,
    );
    let relaxed = analyze(
        occurrences,
        Policy { window_seconds: 300, loop_threshold: 5 },
        10,
    );

    assert_eq!(strict.loops, 1);
    assert_eq!(strict.top[0].shape, Shape::Loop);
    assert_eq!(relaxed.loops, 0);
    assert_eq!(relaxed.top[0].shape, Shape::Duplicate);
}

#[test]
fn the_public_report_keeps_the_pricing_and_hides_key_and_trace_ids() {
    let key = Some(Uuid::from_u128(9));
    let occurrences = vec![
        occurrence(1, 1_000, "0.40", key, "sys", "prompt"),
        occurrence(2, 1_060, "0.10", key, "sys", "prompt"),
    ];
    let report = analyze(occurrences, policy(), 10);

    let json = report.to_public_json();

    assert_eq!(json["wasted_usd"], "0.10");
    assert_eq!(json["repeat_calls"], 1);
    assert_eq!(json["window_seconds"], 300);
    assert_eq!(json["top"][0]["payload_hash"], "prompt");
    assert!(json["top"][0]["api_key_id"].is_null(), "a public share carries no key id");
    assert!(json["top"][0]["sample_trace_id"].is_null(), "a public share carries no trace id");
}

#[test]
fn the_settings_columns_are_bigint_so_they_decode_into_the_i64_policy() {
    let sql = include_str!("../../db/init/061_repeat_settings.sql");
    let table = sql
        .split_once("CREATE TABLE IF NOT EXISTS repeat_settings")
        .expect("repeat_settings table")
        .1;
    for column in ["window_seconds", "loop_threshold"] {
        let declaration = table
            .lines()
            .find(|line| line.trim_start().starts_with(column))
            .unwrap_or_else(|| panic!("{column} declaration"));
        assert!(
            declaration.contains("BIGINT"),
            "{column} must be BIGINT to decode into i64: {declaration}"
        );
        let upcast = format!("ALTER COLUMN {column} TYPE BIGINT");
        assert!(sql.contains(&upcast), "an already-created table needs: {upcast}");
    }
}

fn loaded(
    id: u128,
    key: Option<Uuid>,
    system: Option<&str>,
    payload_size: Option<i64>,
    prompt_tokens: i64,
    completion_tokens: i64,
) -> LoadedOccurrence {
    LoadedOccurrence {
        trace_id: Uuid::from_u128(id),
        api_key_id: key,
        system_prompt_hash: system.map(str::to_string),
        payload_size,
        prompt_tokens,
        completion_tokens,
        cost_usd: dec("0.10"),
        at: 1_000 + id as i64,
    }
}

#[test]
fn candidate_ids_keeps_only_groups_that_could_repeat() {
    let key = Some(Uuid::from_u128(9));
    let rows = vec![
        loaded(1, key, Some("sys"), Some(100), 100, 50),
        loaded(2, key, Some("sys"), Some(100), 100, 50),
        loaded(3, key, Some("sys"), Some(200), 100, 50),
    ];

    let ids = candidate_ids(&rows, MAX_HASH_BYTES);

    assert_eq!(ids, vec![Uuid::from_u128(1), Uuid::from_u128(2)]);
}

#[test]
fn candidate_ids_selects_repeated_shapes_without_payload_capture() {
    let key = Some(Uuid::from_u128(9));
    let rows = vec![
        loaded(1, key, Some("sys"), None, 100, 50),
        loaded(2, key, Some("sys"), None, 100, 50),
        loaded(3, key, Some("sys"), None, 101, 50),
    ];

    let ids = candidate_ids(&rows, MAX_HASH_BYTES);

    assert_eq!(ids, vec![Uuid::from_u128(1), Uuid::from_u128(2)]);
}

#[test]
fn candidate_ids_stay_within_the_hash_budget() {
    let key = Some(Uuid::from_u128(9));
    let rows = vec![
        loaded(1, key, Some("sys"), Some(60), 100, 50),
        loaded(2, key, Some("sys"), Some(60), 100, 50),
    ];

    assert!(candidate_ids(&rows, 100).is_empty(), "120 bytes exceed the 100-byte budget");
}

#[test]
fn candidate_hashes_split_same_size_prompts_that_differ() {
    let key = Some(Uuid::from_u128(9));
    let rows = vec![
        loaded(1, key, Some("sys"), Some(100), 100, 50),
        loaded(2, key, Some("sys"), Some(100), 100, 50),
    ];
    let ids = candidate_ids(&rows, MAX_HASH_BYTES);
    let hashes: std::collections::HashMap<Uuid, String> = [
        (Uuid::from_u128(1), "payload-a".to_string()),
        (Uuid::from_u128(2), "payload-b".to_string()),
    ]
    .into_iter()
    .collect();

    let occurrences = resolve_occurrences(rows, &ids, &hashes);

    assert_eq!(
        analyze(occurrences, policy(), 10).repeat_calls,
        0,
        "same size but different payload hash is not a repeat"
    );
}

#[test]
fn candidate_hashes_keep_identical_payloads_as_repeats() {
    let key = Some(Uuid::from_u128(9));
    let rows = vec![
        loaded(1, key, Some("sys"), Some(100), 100, 50),
        loaded(2, key, Some("sys"), Some(100), 100, 50),
    ];
    let ids = candidate_ids(&rows, MAX_HASH_BYTES);
    let hashes: std::collections::HashMap<Uuid, String> = [
        (Uuid::from_u128(1), "same-payload".to_string()),
        (Uuid::from_u128(2), "same-payload".to_string()),
    ]
    .into_iter()
    .collect();

    let occurrences = resolve_occurrences(rows, &ids, &hashes);

    assert_eq!(analyze(occurrences, policy(), 10).repeat_calls, 1);
}
