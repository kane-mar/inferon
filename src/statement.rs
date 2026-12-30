// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! ITEM-159: the period savings statement and its frozen baseline.
//!
//! The statement is the settlement artifact for a performance-priced
//! engagement: what was spent, what was saved and by which source, what was
//! prevented, which traffic is excluded, and the immutable baseline it is
//! measured against. Money is always a decimal string, never a float.
//!
//! The arithmetic lives here and is unit-tested without a database; the SQL
//! that feeds it lives in `dashboard::statement`.

use rust_decimal::Decimal;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::str::FromStr;
use std::sync::Mutex;
use uuid::Uuid;

/// Settlement on the sum of attributed in-band savings.
pub const BASIS_SAVINGS_BY: &str = "savings_by";
/// Settlement on the counterfactual: what the window would have cost without
/// Inferon (`spent + saved`).
pub const BASIS_UNREDUCED_COST: &str = "unreduced_cost";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Basis {
    SavingsBy,
    UnreducedCost,
}

impl Basis {
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            BASIS_SAVINGS_BY => Some(Self::SavingsBy),
            BASIS_UNREDUCED_COST => Some(Self::UnreducedCost),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::SavingsBy => BASIS_SAVINGS_BY,
            Self::UnreducedCost => BASIS_UNREDUCED_COST,
        }
    }

    fn formula(self) -> &'static str {
        match self {
            Self::SavingsBy => "sum(saved_by.*)",
            Self::UnreducedCost => "spent_usd + saved_usd",
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct SavedBy {
    pub router: Decimal,
    pub fallback: Decimal,
    pub cache: Decimal,
    pub prune: Decimal,
    pub local: Decimal,
}

impl SavedBy {
    pub fn total(&self) -> Decimal {
        self.router + self.fallback + self.cache + self.prune + self.local
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct PreventedBy {
    pub budget: Decimal,
    pub rate_limit: Decimal,
    pub downgrade: Decimal,
}

impl PreventedBy {
    pub fn total(&self) -> Decimal {
        self.budget + self.rate_limit + self.downgrade
    }
}

/// The statement's figures for one window, including the excluded traffic
/// counted next to them. Stored whole in a locked baseline.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Totals {
    /// Every trace in the window.
    pub requests: i64,
    /// Non-2xx traffic that was not a protection refusal: excluded from spend
    /// and savings.
    pub errors: i64,
    /// Requests refused by a protection (`prevented_kind` is set): never ran,
    /// so excluded from spend and savings, but their estimate is reported under
    /// `prevented_by`.
    pub refused: i64,
    pub spent: Decimal,
    pub saved_by: SavedBy,
    pub prevented_by: PreventedBy,
}

impl Totals {
    pub fn saved(&self) -> Decimal {
        self.saved_by.total()
    }

    pub fn prevented(&self) -> Decimal {
        self.prevented_by.total()
    }

    /// What the window would have cost on the models the client asked for.
    pub fn unreduced_cost(&self) -> Decimal {
        self.spent + self.saved()
    }

    pub fn excluded(&self) -> i64 {
        self.errors + self.refused
    }

    pub fn settlement_value(&self, basis: Basis) -> Decimal {
        match basis {
            Basis::SavingsBy => self.saved(),
            Basis::UnreducedCost => self.unreduced_cost(),
        }
    }

    pub fn to_json(&self) -> Value {
        json!({
            "requests": self.requests,
            "excluded": {
                "requests": self.excluded(),
                "errors": self.errors,
                "refused": self.refused,
            },
            "spent_usd": self.spent.to_string(),
            "saved_usd": self.saved().to_string(),
            "saved_by": {
                "router": self.saved_by.router.to_string(),
                "fallback": self.saved_by.fallback.to_string(),
                "cache": self.saved_by.cache.to_string(),
                "prune": self.saved_by.prune.to_string(),
                "local": self.saved_by.local.to_string(),
            },
            "prevented_usd": self.prevented().to_string(),
            "prevented_by": {
                "budget": self.prevented_by.budget.to_string(),
                "rate_limit": self.prevented_by.rate_limit.to_string(),
                "downgrade": self.prevented_by.downgrade.to_string(),
            },
            "unreduced_cost_usd": self.unreduced_cost().to_string(),
        })
    }

    /// Parse a snapshot written by [`Totals::to_json`]. A missing or malformed
    /// money field is an error, never silently zero: a baseline that reads
    /// wrong is worse than one that fails.
    pub fn from_json(value: &Value) -> Result<Self, String> {
        let money = |path: &[&str]| -> Result<Decimal, String> {
            let mut node = value;
            for key in path {
                node = node
                    .get(*key)
                    .ok_or_else(|| format!("baseline snapshot is missing {}", path.join(".")))?;
            }
            let text = node
                .as_str()
                .ok_or_else(|| format!("{} is not a decimal string", path.join(".")))?;
            Decimal::from_str(text).map_err(|e| format!("{}: {e}", path.join(".")))
        };
        let count = |path: &[&str]| -> Result<i64, String> {
            let mut node = value;
            for key in path {
                node = node
                    .get(*key)
                    .ok_or_else(|| format!("baseline snapshot is missing {}", path.join(".")))?;
            }
            node.as_i64()
                .ok_or_else(|| format!("{} is not an integer", path.join(".")))
        };
        Ok(Self {
            requests: count(&["requests"])?,
            errors: count(&["excluded", "errors"])?,
            refused: count(&["excluded", "refused"])?,
            spent: money(&["spent_usd"])?,
            saved_by: SavedBy {
                router: money(&["saved_by", "router"])?,
                fallback: money(&["saved_by", "fallback"])?,
                cache: money(&["saved_by", "cache"])?,
                prune: money(&["saved_by", "prune"])?,
                local: money(&["saved_by", "local"])?,
            },
            prevented_by: PreventedBy {
                budget: money(&["prevented_by", "budget"])?,
                rate_limit: money(&["prevented_by", "rate_limit"])?,
                downgrade: money(&["prevented_by", "downgrade"])?,
            },
        })
    }
}

/// A locked baseline, as stored and as a statement references it.
#[derive(Clone, Debug, PartialEq)]
pub struct Baseline {
    pub id: Uuid,
    pub window_days: i64,
    pub offset_days: i64,
    pub window_start: String,
    pub window_end: String,
    pub totals: Totals,
    pub locked_at: String,
}

/// The input to locking the workspace's one baseline (the id and lock time are
/// assigned by the store).
#[derive(Clone, Debug, PartialEq)]
pub struct NewBaseline {
    pub window_days: i64,
    pub offset_days: i64,
    pub window_start: String,
    pub window_end: String,
    pub totals: Totals,
}

/// Everything one statement is built from.
pub struct StatementInput {
    pub window_days: i64,
    pub offset_days: i64,
    pub window_start: String,
    pub window_end: String,
    pub totals: Totals,
    pub basis: Basis,
    pub baseline: Option<Baseline>,
}

/// The basis every statement carries so neither side has to infer the rules.
fn stated_basis() -> Value {
    json!({
        "clock_start": "body-complete",
        "clock_note": "gateway timings start when the request body is complete; client upload time is body_ms and reported separately",
        "currency": "USD",
        "money_format": "decimal strings, never floats",
        "pricing": "in-band per-1M-token list prices; cached input at the model's hit rate; a local provider costs zero at the margin",
        "estimated": ["prevented_usd", "saved_by.local"],
        "exclusions": "excluded traffic is counted next to the totals and left out of spent and saved: refusals (budget/rate_limit protections, never sent upstream) and errors (non-2xx, not a protection refusal)",
        "attribution": "router/fallback savings are recorded per trace against the requested model; cache and prune are separate axes; local counts locally served requests whose saving was not already attributed to router/fallback",
    })
}

pub fn baseline_json(baseline: &Baseline) -> Value {
    json!({
        "id": baseline.id.to_string(),
        "locked_at": baseline.locked_at,
        "window_days": baseline.window_days,
        "offset_days": baseline.offset_days,
        "window_start": baseline.window_start,
        "window_end": baseline.window_end,
        "totals": baseline.totals.to_json(),
    })
}

/// The change from the locked baseline, on the chosen settlement basis.
#[derive(Debug, PartialEq)]
pub struct Delta {
    pub base: Decimal,
    pub usd: Decimal,
    pub percent: Option<String>,
}

fn comparison(
    totals: &Totals,
    baseline: Option<&Baseline>,
    basis: Basis,
) -> Option<Delta> {
    let baseline = baseline?;
    let base = baseline.totals.settlement_value(basis);
    let delta = totals.settlement_value(basis) - base;
    let percent = if base.is_zero() {
        None
    } else {
        Some(((delta / base) * Decimal::from(100)).round_dp(1).to_string())
    };
    Some(Delta {
        base,
        usd: delta,
        percent,
    })
}

/// The statement artifact as JSON, with the settlement basis stated on it.
pub fn statement_json(input: &StatementInput) -> Value {
    let value = input.totals.settlement_value(input.basis);
    let delta = comparison(&input.totals, input.baseline.as_ref(), input.basis);
    let settlement = json!({
        "basis": input.basis.as_str(),
        "formula": input.basis.formula(),
        "value_usd": value.to_string(),
        "baseline_value_usd": delta.as_ref().map(|d| d.base.to_string()),
        "delta_usd": delta.as_ref().map(|d| d.usd.to_string()),
        "delta_percent": delta.as_ref().and_then(|d| d.percent.clone()),
    });
    json!({
        "window": {
            "days": input.window_days,
            "offset_days": input.offset_days,
            "start": input.window_start,
            "end": input.window_end,
        },
        "totals": input.totals.to_json(),
        "settlement": settlement,
        "baseline": input.baseline.as_ref().map(baseline_json),
        "stated_basis": stated_basis(),
    })
}

fn csv_field(field: &str) -> String {
    if field.contains(',') || field.contains('"') || field.contains('\n') {
        format!("\"{}\"", field.replace('"', "\"\""))
    } else {
        field.to_string()
    }
}

fn csv_row(out: &mut String, metric: &str, value: &str) {
    out.push_str(&csv_field(metric));
    out.push(',');
    out.push_str(&csv_field(value));
    out.push('\n');
}

/// The statement as CSV (metric,value) for a client artifact. Every numeric
/// cell is still the same decimal string as the JSON.
pub fn statement_csv(input: &StatementInput) -> String {
    let mut out = String::from("metric,value\n");
    csv_row(&mut out, "window_days", &input.window_days.to_string());
    csv_row(&mut out, "offset_days", &input.offset_days.to_string());
    csv_row(&mut out, "window_start", &input.window_start);
    csv_row(&mut out, "window_end", &input.window_end);
    csv_row(&mut out, "requests", &input.totals.requests.to_string());
    csv_row(
        &mut out,
        "excluded_requests",
        &input.totals.excluded().to_string(),
    );
    csv_row(&mut out, "excluded_errors", &input.totals.errors.to_string());
    csv_row(&mut out, "excluded_refused", &input.totals.refused.to_string());
    csv_row(&mut out, "spent_usd", &input.totals.spent.to_string());
    csv_row(&mut out, "saved_usd", &input.totals.saved().to_string());
    csv_row(&mut out, "saved_router_usd", &input.totals.saved_by.router.to_string());
    csv_row(
        &mut out,
        "saved_fallback_usd",
        &input.totals.saved_by.fallback.to_string(),
    );
    csv_row(&mut out, "saved_cache_usd", &input.totals.saved_by.cache.to_string());
    csv_row(&mut out, "saved_prune_usd", &input.totals.saved_by.prune.to_string());
    csv_row(&mut out, "saved_local_usd", &input.totals.saved_by.local.to_string());
    csv_row(
        &mut out,
        "prevented_usd",
        &input.totals.prevented().to_string(),
    );
    csv_row(
        &mut out,
        "prevented_budget_usd",
        &input.totals.prevented_by.budget.to_string(),
    );
    csv_row(
        &mut out,
        "prevented_rate_limit_usd",
        &input.totals.prevented_by.rate_limit.to_string(),
    );
    csv_row(
        &mut out,
        "prevented_downgrade_usd",
        &input.totals.prevented_by.downgrade.to_string(),
    );
    csv_row(
        &mut out,
        "unreduced_cost_usd",
        &input.totals.unreduced_cost().to_string(),
    );
    csv_row(&mut out, "settlement_basis", input.basis.as_str());
    csv_row(
        &mut out,
        "settlement_value_usd",
        &input.totals.settlement_value(input.basis).to_string(),
    );
    if let Some(baseline) = input.baseline.as_ref() {
        csv_row(&mut out, "baseline_id", &baseline.id.to_string());
        csv_row(&mut out, "baseline_locked_at", &baseline.locked_at);
        csv_row(
            &mut out,
            "baseline_window_days",
            &baseline.window_days.to_string(),
        );
        csv_row(
            &mut out,
            "baseline_offset_days",
            &baseline.offset_days.to_string(),
        );
        if let Some(delta) = comparison(&input.totals, Some(baseline), input.basis) {
            csv_row(&mut out, "baseline_value_usd", &delta.base.to_string());
            csv_row(&mut out, "delta_usd", &delta.usd.to_string());
            csv_row(
                &mut out,
                "delta_percent",
                &delta.percent.unwrap_or_else(|| "none".to_string()),
            );
        }
    }
    csv_row(&mut out, "clock_start", "body-complete");
    csv_row(
        &mut out,
        "estimated",
        "prevented_usd;saved_by.local",
    );
    csv_row(
        &mut out,
        "exclusions",
        "excluded_requests = excluded_errors + excluded_refused; left out of spent and saved; errors are non-2xx, refusals are protections",
    );
    out
}

/// The one immutable baseline per workspace.
#[async_trait::async_trait]
pub trait BaselineStore: Send + Sync {
    /// Lock the workspace's baseline. `Ok(None)` when one already exists.
    async fn lock(
        &self,
        tenant_id: Uuid,
        baseline: &NewBaseline,
    ) -> Result<Option<Baseline>, String>;
    async fn get(&self, tenant_id: Uuid) -> Result<Option<Baseline>, String>;
}

pub struct PostgresBaselineStore {
    pool: sqlx::PgPool,
}

impl PostgresBaselineStore {
    pub fn new(pool: sqlx::PgPool) -> Self {
        Self { pool }
    }
}

type BaselineRow = (
    Uuid,
    i64,
    i64,
    String,
    String,
    Value,
    String,
);

fn baseline_from_row(row: BaselineRow) -> Result<Baseline, String> {
    let (id, window_days, offset_days, window_start, window_end, snapshot, locked_at) = row;
    Ok(Baseline {
        id,
        window_days,
        offset_days,
        window_start,
        window_end,
        totals: Totals::from_json(&snapshot)?,
        locked_at,
    })
}

const BASELINE_COLUMNS: &str = "id, window_days, offset_days,
    to_char(window_start AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
    to_char(window_end AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
    snapshot, locked_at::text";

#[async_trait::async_trait]
impl BaselineStore for PostgresBaselineStore {
    async fn lock(
        &self,
        tenant_id: Uuid,
        baseline: &NewBaseline,
    ) -> Result<Option<Baseline>, String> {
        let row: Option<BaselineRow> = sqlx::query_as(&format!(
            "INSERT INTO savings_baselines
                (tenant_id, window_days, offset_days, window_start, window_end, snapshot)
             VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6)
             ON CONFLICT (tenant_id) DO NOTHING
             RETURNING {BASELINE_COLUMNS}"
        ))
        .bind(tenant_id)
        .bind(baseline.window_days)
        .bind(baseline.offset_days)
        .bind(&baseline.window_start)
        .bind(&baseline.window_end)
        .bind(baseline.totals.to_json())
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| e.to_string())?;
        row.map(baseline_from_row).transpose()
    }

    async fn get(&self, tenant_id: Uuid) -> Result<Option<Baseline>, String> {
        let row: Option<BaselineRow> = sqlx::query_as(&format!(
            "SELECT {BASELINE_COLUMNS}
               FROM savings_baselines
              WHERE tenant_id = $1"
        ))
        .bind(tenant_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| e.to_string())?;
        row.map(baseline_from_row).transpose()
    }
}

/// The test double.
#[derive(Default)]
pub struct InMemoryBaselineStore {
    baselines: Mutex<HashMap<Uuid, Baseline>>,
}

#[async_trait::async_trait]
impl BaselineStore for InMemoryBaselineStore {
    async fn lock(
        &self,
        tenant_id: Uuid,
        baseline: &NewBaseline,
    ) -> Result<Option<Baseline>, String> {
        let mut baselines = self.baselines.lock().unwrap();
        if baselines.contains_key(&tenant_id) {
            return Ok(None);
        }
        let stored = Baseline {
            id: Uuid::new_v4(),
            window_days: baseline.window_days,
            offset_days: baseline.offset_days,
            window_start: baseline.window_start.clone(),
            window_end: baseline.window_end.clone(),
            totals: baseline.totals.clone(),
            locked_at: "2026-12-30 00:00:00+00".to_string(),
        };
        baselines.insert(tenant_id, stored.clone());
        Ok(Some(stored))
    }

    async fn get(&self, tenant_id: Uuid) -> Result<Option<Baseline>, String> {
        Ok(self.baselines.lock().unwrap().get(&tenant_id).cloned())
    }
}

#[cfg(test)]
mod tests;
