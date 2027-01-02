// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! Front-loaded value estimator (ITEM-162/163).
//!
//! A pure projection of recoverable monthly LLM spend from three inputs the
//! visitor already knows: monthly spend, dominant model, workload mix. It is
//! deliberately separate from recorded cost: every number is an estimate, and
//! the levers answer the same cost levers the audit prices from traces.

use axum::{
    extract::Query,
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use rust_decimal::Decimal;
use serde_json::{json, Value};
use std::str::FromStr;

/// Public model options: ids, not prices — prices come from `cost::price_for`.
pub const MODELS: &[&str] = &[
    "gpt-4o",
    "gpt-4o-mini",
    "deepseek-v4-pro",
    "deepseek-flash",
    "claude-sonnet-4",
    "claude-3-5-haiku",
];

const MAX_MONTHLY_SPEND: i64 = 1_000_000_000;
const MAX_RECOVERY_SHARE: &str = "0.60";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mix {
    Small,
    Mixed,
    ToolHeavy,
}

impl Mix {
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "small" => Some(Self::Small),
            "mixed" => Some(Self::Mixed),
            "tool_heavy" | "tool-heavy" | "tools" => Some(Self::ToolHeavy),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Small => "small",
            Self::Mixed => "mixed",
            Self::ToolHeavy => "tool_heavy",
        }
    }
}

fn share(text: &str) -> Decimal {
    Decimal::from_str(text).unwrap_or(Decimal::ZERO)
}

fn tier_eligible(mix: Mix) -> Decimal {
    match mix {
        Mix::Small => share("0.45"),
        Mix::Mixed => share("0.25"),
        Mix::ToolHeavy => share("0.15"),
    }
}

fn prune_share(mix: Mix) -> Decimal {
    match mix {
        Mix::Small => share("0.04"),
        Mix::Mixed => share("0.08"),
        Mix::ToolHeavy => share("0.14"),
    }
}

fn local_share(mix: Mix) -> Decimal {
    match mix {
        Mix::Small => share("0.10"),
        Mix::Mixed => share("0.05"),
        Mix::ToolHeavy => share("0.02"),
    }
}

fn repeats_share(mix: Mix) -> Decimal {
    match mix {
        Mix::Small => share("0.05"),
        Mix::Mixed => share("0.08"),
        Mix::ToolHeavy => share("0.12"),
    }
}

pub(crate) fn cheaper_model(model: &str) -> Option<&'static str> {
    if let Some(cheap) = crate::router::downgrade_target(model) {
        return Some(cheap);
    }
    let lower = model.to_ascii_lowercase();
    if lower.starts_with("claude-3-5-sonnet")
        || lower.starts_with("claude-3-7-sonnet")
        || lower.starts_with("claude-sonnet")
        || lower.starts_with("claude-opus")
        || lower.starts_with("claude-3-opus")
    {
        return Some("claude-3-5-haiku");
    }
    None
}

fn reference_cost(model: &str) -> Decimal {
    crate::cost::calculate_cost(model, 1_000, 500, 0)
}

#[derive(Clone, Debug, PartialEq)]
pub struct Estimate {
    pub spend: Decimal,
    pub model: String,
    pub mix: Mix,
    pub monthly: Decimal,
    pub annual: Decimal,
    pub levers: Vec<(&'static str, Decimal)>,
}

impl Estimate {
    pub fn to_json(&self) -> Value {
        let levers: serde_json::Map<String, Value> = self
            .levers
            .iter()
            .map(|(name, value)| (name.to_string(), json!(value.to_string())))
            .collect();
        json!({
            "estimate": true,
            "monthly_spend_usd": self.spend.round_dp(2).to_string(),
            "model": self.model,
            "mix": self.mix.as_str(),
            "monthly_recoverable_usd": self.monthly.to_string(),
            "annual_recoverable_usd": self.annual.to_string(),
            "levers": levers,
        })
    }

    pub fn top_levers(&self, limit: usize) -> Vec<(&'static str, Decimal)> {
        let mut sorted = self.levers.clone();
        sorted.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        sorted.truncate(limit);
        sorted
    }
}

/// Project recoverable spend. Never negative, capped at 60% of spend and at
/// `MAX_MONTHLY_SPEND` above, so no input can produce an unbounded promise.
pub fn estimate(spend: Decimal, model: &str, mix: Mix) -> Estimate {
    let spend = spend
        .max(Decimal::ZERO)
        .min(Decimal::from(MAX_MONTHLY_SPEND))
        .round_dp(2);
    let model = model.trim();
    let model = if model.is_empty() { "gpt-4o" } else { model };

    let tier = cheaper_model(model)
        .map(|cheap| {
            let asked = reference_cost(model);
            let served = reference_cost(cheap);
            if asked <= Decimal::ZERO {
                return Decimal::ZERO;
            }
            tier_eligible(mix) * ((asked - served).max(Decimal::ZERO) / asked)
        })
        .unwrap_or(Decimal::ZERO);

    let cache = crate::cost::price_for(model)
        .prompt_hit
        .map(|hit| {
            let price = crate::cost::price_for(model);
            let discount = if price.prompt_miss <= Decimal::ZERO {
                Decimal::ZERO
            } else {
                (price.prompt_miss - hit).max(Decimal::ZERO) / price.prompt_miss
            };
            share("0.175") * discount
        })
        .unwrap_or(Decimal::ZERO);

    let mut shares: Vec<(&'static str, Decimal)> = vec![
        ("tier_pair", tier),
        ("caching", cache),
        ("pruning", prune_share(mix)),
        ("local", local_share(mix)),
        ("repeats", repeats_share(mix)),
    ];
    let total_share: Decimal = shares.iter().map(|(_, value)| *value).sum();
    let cap = share(MAX_RECOVERY_SHARE);
    if total_share > cap && total_share > Decimal::ZERO {
        let scale = cap / total_share;
        for (_, value) in &mut shares {
            *value *= scale;
        }
    }
    let levers: Vec<(&'static str, Decimal)> = shares
        .into_iter()
        .map(|(name, value)| (name, (spend * value).round_dp(2)))
        .collect();
    let monthly: Decimal = levers.iter().map(|(_, value)| *value).sum();
    let annual = (monthly * Decimal::from(12)).round_dp(2);

    Estimate {
        spend,
        model: model.to_string(),
        mix,
        monthly,
        annual,
        levers,
    }
}

#[derive(Debug, serde::Deserialize)]
pub struct EstimateQuery {
    monthly_spend: Option<String>,
    model: Option<String>,
    mix: Option<String>,
}

fn parse_spend(text: &str) -> Result<Decimal, &'static str> {
    let value = Decimal::from_str(text.trim()).map_err(|_| "monthly_spend must be a number")?;
    if value < Decimal::ZERO {
        return Err("monthly_spend must be zero or more");
    }
    Ok(value)
}

/// GET /v1/public/estimate?monthly_spend=1000&model=gpt-4o&mix=mixed — the
/// public projection, no auth and no stored data.
pub async fn public_estimate(Query(query): Query<EstimateQuery>) -> Response {
    let spend_text = query.monthly_spend.as_deref().unwrap_or("1000");
    let spend = match parse_spend(spend_text) {
        Ok(value) => value,
        Err(message) => return crate::json_error(StatusCode::BAD_REQUEST, "invalid_spend", message),
    };
    let mix_text = query.mix.as_deref().unwrap_or("mixed");
    let Some(mix) = Mix::parse(mix_text) else {
        return crate::json_error(
            StatusCode::BAD_REQUEST,
            "invalid_mix",
            "mix must be small, mixed or tool_heavy",
        );
    };
    let model = query.model.as_deref().unwrap_or("gpt-4o");
    let result = estimate(spend, model, mix);
    Json(result.to_json()).into_response()
}

/// GET /v1/public/pricing — the public list-price read used by the estimator
/// and the demo page; prices come from the one cost table.
pub async fn public_pricing() -> Response {
    let models: Vec<Value> = MODELS
        .iter()
        .map(|id| {
            let price = crate::cost::price_for(id);
            json!({
                "id": id,
                "input_usd_per_million": price.prompt_miss.to_string(),
                "output_usd_per_million": price.completion.to_string(),
                "priced": crate::cost::is_priced(id),
            })
        })
        .collect();
    Json(json!({ "models": models })).into_response()
}

#[cfg(test)]
mod tests;
