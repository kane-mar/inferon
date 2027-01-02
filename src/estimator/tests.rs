// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;

fn dec(text: &str) -> Decimal {
    Decimal::from_str(text).unwrap()
}

#[test]
fn mix_parses_only_the_three_known_workloads() {
    assert_eq!(Mix::parse("small"), Some(Mix::Small));
    assert_eq!(Mix::parse("mixed"), Some(Mix::Mixed));
    assert_eq!(Mix::parse("tool-heavy"), Some(Mix::ToolHeavy));
    assert_eq!(Mix::parse("other"), None);
}

#[test]
fn zero_spend_returns_zero_and_never_negative() {
    let estimate = estimate(Decimal::ZERO, "gpt-4o", Mix::Mixed);

    assert_eq!(estimate.monthly, Decimal::ZERO);
    assert_eq!(estimate.annual, Decimal::ZERO);
    assert!(estimate.levers.iter().all(|(_, value)| *value == Decimal::ZERO));
}

#[test]
fn invalid_and_large_spend_are_bounded() {
    assert_eq!(parse_spend("abc"), Err("monthly_spend must be a number"));
    assert_eq!(parse_spend("-1"), Err("monthly_spend must be zero or more"));

    let huge = estimate(dec("999999999999"), "gpt-4o", Mix::Mixed);
    assert_eq!(huge.spend, dec("1000000000.00"));
    assert!(huge.monthly <= huge.spend * dec("0.60"));
    assert!(huge.monthly >= Decimal::ZERO);
    assert!(huge.levers.iter().all(|(_, value)| *value >= Decimal::ZERO));
}

#[test]
fn a_frontier_model_shows_tier_and_cache_levers() {
    let gpt = estimate(dec("1000"), "gpt-4o", Mix::Mixed);
    let lever = |name: &str| gpt.levers.iter().find(|(key, _)| *key == name).map(|(_, v)| *v);

    assert!(lever("tier_pair").unwrap() > Decimal::ZERO, "gpt-4o has a cheaper pair");
    assert_eq!(lever("caching").unwrap(), Decimal::ZERO, "the cost table has no cache-hit row for gpt-4o");

    let deepseek = estimate(dec("1000"), "deepseek-v4-pro", Mix::Mixed);
    let cache = deepseek.levers.iter().find(|(key, _)| *key == "caching").map(|(_, v)| *v).unwrap();
    assert!(cache > Decimal::ZERO, "deepseek has a cache-hit price");
    assert_eq!(deepseek.annual, deepseek.monthly * Decimal::from(12));
}

#[test]
fn an_already_cheap_model_has_no_tier_saving() {
    let cheap = estimate(dec("1000"), "deepseek-flash", Mix::Mixed);
    let tier = cheap.levers.iter().find(|(key, _)| *key == "tier_pair").map(|(_, v)| *v).unwrap();
    assert_eq!(tier, Decimal::ZERO);
}

#[test]
fn the_json_exposes_money_and_marks_the_result_an_estimate() {
    let json = estimate(dec("1000"), "gpt-4o", Mix::Small).to_json();

    assert_eq!(json["estimate"], true);
    assert_eq!(json["mix"], "small");
    assert_eq!(json["monthly_spend_usd"], "1000");
    assert!(json["levers"]["tier_pair"].as_str().unwrap().parse::<f64>().unwrap() >= 0.0);
    assert!(json["annual_recoverable_usd"].as_str().unwrap().contains('.'));
}

#[test]
fn top_levers_are_ranked_by_monthly_value() {
    let estimate = estimate(dec("1000"), "deepseek-v4-pro", Mix::Mixed);
    let top = estimate.top_levers(3);

    assert_eq!(top.len(), 3);
    assert!(top.windows(2).all(|pair| pair[0].1 >= pair[1].1));
}
