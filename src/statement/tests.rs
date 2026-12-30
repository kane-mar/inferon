// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;

fn dec(text: &str) -> Decimal {
    Decimal::from_str(text).unwrap()
}

fn totals() -> Totals {
    Totals {
        requests: 12,
        errors: 2,
        refused: 1,
        spent: dec("10.50"),
        saved_by: SavedBy {
            router: dec("2.00"),
            fallback: dec("1.50"),
            cache: dec("3.00"),
            prune: dec("0.50"),
            local: dec("1.00"),
        },
        prevented_by: PreventedBy {
            budget: dec("4.00"),
            rate_limit: dec("1.25"),
            downgrade: dec("0.75"),
        },
    }
}

fn baseline(totals: Totals) -> Baseline {
    Baseline {
        id: Uuid::parse_str("11111111-1111-1111-1111-111111111111").unwrap(),
        window_days: 30,
        offset_days: 30,
        window_start: "2026-11-30T00:00:00Z".to_string(),
        window_end: "2026-12-30T00:00:00Z".to_string(),
        totals,
        locked_at: "2026-12-30 10:00:00+00".to_string(),
    }
}

fn input(totals: Totals, basis: Basis, baseline: Option<Baseline>) -> StatementInput {
    StatementInput {
        window_days: 30,
        offset_days: 0,
        window_start: "2026-12-01T00:00:00Z".to_string(),
        window_end: "2026-12-31T00:00:00Z".to_string(),
        totals,
        basis,
        baseline,
    }
}

#[test]
fn saved_by_has_five_sources_and_its_total_is_their_sum() {
    let statement = statement_json(&input(totals(), Basis::SavingsBy, None));
    let saved = &statement["totals"]["saved_by"];

    assert_eq!(saved["router"], "2.00");
    assert_eq!(saved["fallback"], "1.50");
    assert_eq!(saved["cache"], "3.00");
    assert_eq!(saved["prune"], "0.50");
    assert_eq!(saved["local"], "1.00");
    assert_eq!(statement["totals"]["saved_usd"], "8.00");
}

#[test]
fn prevented_is_the_sum_of_its_three_sources_and_stays_a_string() {
    let statement = statement_json(&input(totals(), Basis::SavingsBy, None));
    let prevented = &statement["totals"]["prevented_by"];

    assert_eq!(prevented["budget"], "4.00");
    assert_eq!(prevented["rate_limit"], "1.25");
    assert_eq!(prevented["downgrade"], "0.75");
    assert_eq!(statement["totals"]["prevented_usd"], "6.00");
    assert!(statement["totals"]["prevented_usd"].is_string());
}

#[test]
fn unreduced_cost_is_spent_plus_saved() {
    let statement = statement_json(&input(totals(), Basis::SavingsBy, None));

    assert_eq!(statement["totals"]["spent_usd"], "10.50");
    assert_eq!(statement["totals"]["unreduced_cost_usd"], "18.50");
}

#[test]
fn excluded_traffic_is_counted_next_to_the_requests() {
    let statement = statement_json(&input(totals(), Basis::SavingsBy, None));
    let excluded = &statement["totals"]["excluded"];

    assert_eq!(statement["totals"]["requests"], 12);
    assert_eq!(excluded["errors"], 2);
    assert_eq!(excluded["refused"], 1);
    assert_eq!(excluded["requests"], 3);
}

#[test]
fn settlement_basis_selects_which_number_the_contract_uses() {
    let savings = statement_json(&input(totals(), Basis::SavingsBy, None));
    let unreduced = statement_json(&input(totals(), Basis::UnreducedCost, None));

    assert_eq!(savings["settlement"]["basis"], "savings_by");
    assert_eq!(savings["settlement"]["value_usd"], "8.00");
    assert_eq!(unreduced["settlement"]["basis"], "unreduced_cost");
    assert_eq!(unreduced["settlement"]["value_usd"], "18.50");
}

#[test]
fn a_statement_names_the_baseline_and_its_comparison() {
    let mut earlier = totals();
    earlier.saved_by.router = dec("0.00");
    earlier.saved_by.fallback = dec("0.00");
    earlier.saved_by.cache = dec("2.00");
    earlier.saved_by.prune = dec("0.00");
    earlier.saved_by.local = dec("1.00");
    let locked = baseline(earlier);

    let statement = statement_json(&input(totals(), Basis::SavingsBy, Some(locked.clone())));

    assert_eq!(statement["baseline"]["id"], locked.id.to_string());
    assert_eq!(statement["baseline"]["window_days"], 30);
    assert_eq!(statement["baseline"]["totals"]["saved_usd"], "3.00");
    assert_eq!(statement["settlement"]["baseline_value_usd"], "3.00");
    assert_eq!(statement["settlement"]["delta_usd"], "5.00");
    assert_eq!(statement["settlement"]["delta_percent"], "166.7");
}

#[test]
fn a_zero_baseline_has_a_delta_but_no_percentage() {
    let locked = baseline(Totals::default());
    let statement = statement_json(&input(totals(), Basis::SavingsBy, Some(locked)));

    assert_eq!(statement["settlement"]["delta_usd"], "8.00");
    assert!(statement["settlement"]["delta_percent"].is_null());
}

#[test]
fn a_statement_without_a_baseline_says_so() {
    let statement = statement_json(&input(totals(), Basis::SavingsBy, None));

    assert!(statement["baseline"].is_null());
    assert!(statement["settlement"]["baseline_value_usd"].is_null());
    assert!(statement["settlement"]["delta_usd"].is_null());
}

#[test]
fn the_statement_states_its_clock_exclusions_and_estimates() {
    let statement = statement_json(&input(totals(), Basis::SavingsBy, None));
    let basis = &statement["stated_basis"];

    assert_eq!(basis["clock_start"], "body-complete");
    assert_eq!(basis["currency"], "USD");
    assert!(basis["pricing"].as_str().unwrap().contains("local"));
    assert!(
        basis["estimated"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "prevented_usd")
    );
    assert!(basis["exclusions"].as_str().unwrap().contains("refusals"));
    assert!(statement["window"]["start"].is_string());
}

#[test]
fn a_totals_snapshot_round_trips_through_json() {
    let before = totals();
    let after = Totals::from_json(&before.to_json()).unwrap();

    assert_eq!(after, before);
    assert_eq!(
        after.settlement_value(Basis::UnreducedCost),
        dec("18.50")
    );
}

#[test]
fn a_snapshot_missing_money_is_an_error_not_zero() {
    let mut value = totals().to_json();
    value["spent_usd"] = json!(10.5);
    assert!(Totals::from_json(&value).is_err(), "a float is not a money string");

    let mut value = totals().to_json();
    value.as_object_mut().unwrap().remove("saved_by");
    assert!(Totals::from_json(&value).is_err(), "a missing source fails");
}

#[test]
fn the_csv_is_metric_value_with_the_same_numbers_and_quotes_commas() {
    let locked = baseline(Totals::default());
    let csv = statement_csv(&input(totals(), Basis::SavingsBy, Some(locked)));

    assert!(csv.starts_with("metric,value\n"));
    assert!(csv.contains("requests,12\n"));
    assert!(csv.contains("excluded_requests,3\n"));
    assert!(csv.contains("saved_router_usd,2.00\n"));
    assert!(csv.contains("saved_local_usd,1.00\n"));
    assert!(csv.contains("prevented_budget_usd,4.00\n"));
    assert!(csv.contains("unreduced_cost_usd,18.50\n"));
    assert!(csv.contains("settlement_basis,savings_by\n"));
    assert!(csv.contains("settlement_value_usd,8.00\n"));
    assert!(csv.contains("baseline_id,11111111-1111-1111-1111-111111111111\n"));
    assert!(csv.contains("baseline_value_usd,0\n"));
    assert!(csv.contains("delta_usd,8.00\n"));
    assert!(csv.contains("exclusions,\"excluded_requests = excluded_errors + excluded_refused; left out of spent and saved; errors are non-2xx, refusals are protections\"\n"));
}

#[tokio::test]
async fn a_baseline_can_be_locked_once_and_read_back() {
    let store = InMemoryBaselineStore::default();
    let tenant = Uuid::new_v4();
    let new = NewBaseline {
        window_days: 30,
        offset_days: 30,
        window_start: "2026-11-30T00:00:00Z".to_string(),
        window_end: "2026-12-30T00:00:00Z".to_string(),
        totals: totals(),
    };

    let locked = store.lock(tenant, &new).await.unwrap().expect("first lock");
    assert_eq!(locked.totals, totals());
    assert!(store.lock(tenant, &new).await.unwrap().is_none(), "second lock refused");
    assert_eq!(store.get(tenant).await.unwrap(), Some(locked));
    assert!(store.get(Uuid::new_v4()).await.unwrap().is_none());
}
