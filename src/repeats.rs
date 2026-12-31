// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! ITEM-160: repeated-call and agent-loop waste.
//!
//! The classifier is pure: occurrences are grouped by (key, prompt identity),
//! split into windows, and every call after the first in a window is waste
//! priced at its recorded upstream cost. A window with `loop_threshold` or more
//! calls is a loop; a smaller repeat is a duplicate.

use std::collections::{BTreeMap, HashMap, HashSet};

use rust_decimal::Decimal;
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

pub const DEFAULT_WINDOW_SECONDS: i64 = 300;
pub const DEFAULT_LOOP_THRESHOLD: i64 = 5;
pub const MIN_WINDOW_SECONDS: i64 = 10;
pub const MAX_WINDOW_SECONDS: i64 = 3_600;
pub const MIN_LOOP_THRESHOLD: i64 = 2;
pub const MAX_LOOP_THRESHOLD: i64 = 100;
/// Bounded read: the most recent occurrences in the report window.
const MAX_OCCURRENCES: i64 = 50_000;
/// Upper bound on captured payload bytes hashed per report; candidate rows are
/// taken newest-first, so a huge workspace stays bounded and recent loops win.
pub const MAX_HASH_BYTES: i64 = 16 * 1024 * 1024;
/// Default size of the top repeated prompts list.
pub const DEFAULT_TOP_N: usize = 10;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Policy {
    pub window_seconds: i64,
    pub loop_threshold: i64,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            window_seconds: DEFAULT_WINDOW_SECONDS,
            loop_threshold: DEFAULT_LOOP_THRESHOLD,
        }
    }
}

impl Policy {
    pub fn clamped(self) -> Self {
        Self {
            window_seconds: self
                .window_seconds
                .clamp(MIN_WINDOW_SECONDS, MAX_WINDOW_SECONDS),
            loop_threshold: self
                .loop_threshold
                .clamp(MIN_LOOP_THRESHOLD, MAX_LOOP_THRESHOLD),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shape {
    Unique,
    Duplicate,
    Loop,
}

impl Shape {
    fn as_str(self) -> &'static str {
        match self {
            Self::Unique => "unique",
            Self::Duplicate => "duplicate",
            Self::Loop => "loop",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Occurrence {
    pub trace_id: Uuid,
    pub api_key_id: Option<Uuid>,
    pub system_prompt_hash: Option<String>,
    pub payload_hash: Option<String>,
    pub prompt_tokens: i64,
    pub completion_tokens: i64,
    pub cost_usd: Decimal,
    pub at: i64,
}

/// One trace as read from `traces` before payload hashes are resolved.
///
/// `payload_size` is the stored JSONB size: cheap to read, and equal for two
/// identical captured payloads. Only rows in a candidate group that repeats get
/// the expensive `md5(raw_prompt::text)`.
#[derive(Clone, Debug)]
struct LoadedOccurrence {
    trace_id: Uuid,
    api_key_id: Option<Uuid>,
    system_prompt_hash: Option<String>,
    payload_size: Option<i64>,
    prompt_tokens: i64,
    completion_tokens: i64,
    cost_usd: Decimal,
    at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Identity {
    /// Payload capture was on: the full prompt payload is the identity.
    Payload {
        key: Option<Uuid>,
        system_prompt_hash: Option<String>,
        payload_hash: String,
    },
    /// Without payload capture: the prompt hash plus the token shape.
    Shape {
        key: Option<Uuid>,
        system_prompt_hash: String,
        prompt_tokens: i64,
        completion_tokens: i64,
    },
}

/// The cheap prefilter identity. Any exact repeat shares one of these keys.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum CandidateKey {
    PayloadSize {
        key: Option<Uuid>,
        system_prompt_hash: Option<String>,
        size: i64,
    },
    Shape {
        key: Option<Uuid>,
        system_prompt_hash: String,
        prompt_tokens: i64,
        completion_tokens: i64,
    },
}

fn candidate_key(occurrence: &LoadedOccurrence) -> Option<CandidateKey> {
    match occurrence.payload_size {
        Some(size) => Some(CandidateKey::PayloadSize {
            key: occurrence.api_key_id,
            system_prompt_hash: occurrence.system_prompt_hash.clone(),
            size,
        }),
        None => Some(CandidateKey::Shape {
            key: occurrence.api_key_id,
            system_prompt_hash: occurrence.system_prompt_hash.clone()?,
            prompt_tokens: occurrence.prompt_tokens,
            completion_tokens: occurrence.completion_tokens,
        }),
    }
}

/// Trace ids whose candidate group repeats, newest-first within the payload
/// hash budget. Rows outside this set cannot contribute to the finding.
fn candidate_ids(loaded: &[LoadedOccurrence], budget_bytes: i64) -> Vec<Uuid> {
    let mut counts: BTreeMap<CandidateKey, usize> = BTreeMap::new();
    for occurrence in loaded {
        if let Some(key) = candidate_key(occurrence) {
            *counts.entry(key).or_default() += 1;
        }
    }
    let mut selected: BTreeMap<CandidateKey, bool> = BTreeMap::new();
    let mut hashed_bytes = 0i64;
    let mut ids = Vec::new();
    for occurrence in loaded {
        let Some(key) = candidate_key(occurrence) else {
            continue;
        };
        let count = counts.get(&key).copied().unwrap_or(0);
        if count < 2 {
            continue;
        }
        let include = *selected.entry(key).or_insert_with(|| {
            let group_bytes = occurrence
                .payload_size
                .unwrap_or(0)
                .saturating_mul(count as i64);
            let fits = hashed_bytes.saturating_add(group_bytes) <= budget_bytes;
            if fits {
                hashed_bytes += group_bytes;
            }
            fits
        });
        if include {
            ids.push(occurrence.trace_id);
        }
    }
    ids
}

fn resolve_occurrences(
    loaded: Vec<LoadedOccurrence>,
    ids: &[Uuid],
    hashes: &HashMap<Uuid, String>,
) -> Vec<Occurrence> {
    let selected: HashSet<Uuid> = ids.iter().copied().collect();
    loaded
        .into_iter()
        .filter_map(|occurrence| {
            if !selected.contains(&occurrence.trace_id) {
                return None;
            }
            let payload_hash = if occurrence.payload_size.is_some() {
                hashes.get(&occurrence.trace_id).cloned()
            } else {
                None
            };
            if occurrence.payload_size.is_some() && payload_hash.is_none() {
                return None;
            }
            Some(Occurrence {
                trace_id: occurrence.trace_id,
                api_key_id: occurrence.api_key_id,
                system_prompt_hash: occurrence.system_prompt_hash,
                payload_hash,
                prompt_tokens: occurrence.prompt_tokens,
                completion_tokens: occurrence.completion_tokens,
                cost_usd: occurrence.cost_usd,
                at: occurrence.at,
            })
        })
        .collect()
}

fn identity(occurrence: &Occurrence) -> Option<Identity> {
    if let Some(payload_hash) = &occurrence.payload_hash {
        return Some(Identity::Payload {
            key: occurrence.api_key_id,
            system_prompt_hash: occurrence.system_prompt_hash.clone(),
            payload_hash: payload_hash.clone(),
        });
    }
    let system_prompt_hash = occurrence.system_prompt_hash.clone()?;
    Some(Identity::Shape {
        key: occurrence.api_key_id,
        system_prompt_hash,
        prompt_tokens: occurrence.prompt_tokens,
        completion_tokens: occurrence.completion_tokens,
    })
}

/// Calls in one window: 1 is unique, below the threshold a duplicate, at or
/// above it a loop.
pub fn shape(calls: usize, loop_threshold: i64) -> Shape {
    let threshold = loop_threshold.max(MIN_LOOP_THRESHOLD) as usize;
    if calls <= 1 {
        Shape::Unique
    } else if calls >= threshold {
        Shape::Loop
    } else {
        Shape::Duplicate
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PromptWaste {
    pub system_prompt_hash: Option<String>,
    pub payload_hash: Option<String>,
    pub api_key_id: Option<Uuid>,
    pub calls: i64,
    pub repeat_calls: i64,
    pub shape: Shape,
    pub wasted_usd: Decimal,
    pub sample_trace_id: Option<Uuid>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Report {
    pub policy: Policy,
    pub repeated_prompts: i64,
    pub repeat_calls: i64,
    pub loops: i64,
    pub wasted_usd: Decimal,
    pub top: Vec<PromptWaste>,
}

impl PromptWaste {
    fn to_json(&self, include_ids: bool) -> Value {
        json!({
            "system_prompt_hash": self.system_prompt_hash,
            "payload_hash": self.payload_hash,
            "api_key_id": if include_ids {
                self.api_key_id.map(|id| id.to_string())
            } else {
                None
            },
            "calls": self.calls,
            "repeat_calls": self.repeat_calls,
            "shape": self.shape.as_str(),
            "wasted_usd": self.wasted_usd.to_string(),
            "sample_trace_id": if include_ids {
                self.sample_trace_id.map(|id| id.to_string())
            } else {
                None
            },
        })
    }
}

impl Report {
    pub fn to_json(&self) -> Value {
        self.as_json(true)
    }

    /// A public share keeps the priced finding but never internal key or trace ids.
    pub fn to_public_json(&self) -> Value {
        self.as_json(false)
    }

    fn as_json(&self, include_ids: bool) -> Value {
        let top: Vec<Value> = self
            .top
            .iter()
            .map(|item| item.to_json(include_ids))
            .collect();
        json!({
            "window_seconds": self.policy.window_seconds,
            "loop_threshold": self.policy.loop_threshold,
            "repeated_prompts": self.repeated_prompts,
            "repeat_calls": self.repeat_calls,
            "loops": self.loops,
            "wasted_usd": self.wasted_usd.to_string(),
            "top": top,
        })
    }
}

/// Split one identity's calls into fixed-start windows, in time order.
fn clusters(mut occurrences: Vec<Occurrence>, window_seconds: i64) -> Vec<Vec<Occurrence>> {
    occurrences.sort_by_key(|occurrence| (occurrence.at, occurrence.trace_id));
    let mut out: Vec<Vec<Occurrence>> = Vec::new();
    for occurrence in occurrences {
        let starts_new = out.last().is_none_or(|cluster| {
            occurrence.at - cluster[0].at > window_seconds
        });
        if starts_new {
            out.push(vec![occurrence]);
        } else if let Some(cluster) = out.last_mut() {
            cluster.push(occurrence);
        }
    }
    out
}

fn summarize_group(group: Vec<Occurrence>, policy: Policy) -> Option<PromptWaste> {
    let first = group.first()?;
    let system_prompt_hash = first.system_prompt_hash.clone();
    let payload_hash = first.payload_hash.clone();
    let api_key_id = first.api_key_id;

    let mut calls = 0i64;
    let mut repeat_calls = 0i64;
    let mut wasted_usd = Decimal::ZERO;
    let mut sample_trace_id = None;
    let mut looped = false;

    for cluster in clusters(group, policy.window_seconds) {
        calls += cluster.len() as i64;
        let Some((kept, duplicates)) = cluster.split_first() else {
            continue;
        };
        let _ = kept;
        if duplicates.is_empty() {
            continue;
        }
        repeat_calls += duplicates.len() as i64;
        wasted_usd += duplicates.iter().map(|occurrence| occurrence.cost_usd).sum::<Decimal>();
        sample_trace_id.get_or_insert(duplicates[0].trace_id);
        looped |= shape(cluster.len(), policy.loop_threshold) == Shape::Loop;
    }

    (repeat_calls > 0).then_some(PromptWaste {
        system_prompt_hash,
        payload_hash,
        api_key_id,
        calls,
        repeat_calls,
        shape: if looped { Shape::Loop } else { Shape::Duplicate },
        wasted_usd,
        sample_trace_id,
    })
}

/// Classify and price the repeated calls. `top_n` bounds the returned sample;
/// the totals cover every repeated prompt.
pub fn analyze(occurrences: Vec<Occurrence>, policy: Policy, top_n: usize) -> Report {
    let policy = policy.clamped();
    let mut groups: BTreeMap<Identity, Vec<Occurrence>> = BTreeMap::new();
    for occurrence in occurrences {
        if let Some(key) = identity(&occurrence) {
            groups.entry(key).or_default().push(occurrence);
        }
    }

    let mut top: Vec<PromptWaste> = groups
        .into_values()
        .filter_map(|group| summarize_group(group, policy))
        .collect();
    let repeated_prompts = top.len() as i64;
    let repeat_calls = top.iter().map(|item| item.repeat_calls).sum();
    let loops = top.iter().filter(|item| item.shape == Shape::Loop).count() as i64;
    let wasted_usd = top.iter().map(|item| item.wasted_usd).sum();

    top.sort_by(|a, b| {
        b.wasted_usd
            .cmp(&a.wasted_usd)
            .then(b.repeat_calls.cmp(&a.repeat_calls))
            .then(a.system_prompt_hash.cmp(&b.system_prompt_hash))
            .then(a.payload_hash.cmp(&b.payload_hash))
            .then(a.api_key_id.cmp(&b.api_key_id))
    });
    top.truncate(top_n);

    Report {
        policy,
        repeated_prompts,
        repeat_calls,
        loops,
        wasted_usd,
        top,
    }
}

/// The workspace's repeat window and loop threshold (defaults when unset).
pub async fn policy_for(pool: &PgPool, tenant_id: Uuid) -> Result<Policy, String> {
    let row: Option<(i64, i64)> = sqlx::query_as(
        "SELECT window_seconds, loop_threshold
           FROM repeat_settings
          WHERE tenant_id = $1",
    )
    .bind(tenant_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(row
        .map(|(window_seconds, loop_threshold)| Policy {
            window_seconds,
            loop_threshold,
        })
        .unwrap_or_default()
        .clamped())
}

pub async fn save_policy(pool: &PgPool, tenant_id: Uuid, policy: Policy) -> Result<Policy, String> {
    let policy = policy.clamped();
    sqlx::query(
        "INSERT INTO repeat_settings (tenant_id, window_seconds, loop_threshold)
         VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id) DO UPDATE
           SET window_seconds = $2, loop_threshold = $3, updated_at = NOW()",
    )
    .bind(tenant_id)
    .bind(policy.window_seconds)
    .bind(policy.loop_threshold)
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(policy)
}

/// `(trace_id, api_key_id, system_prompt_hash, payload_size, prompt_tokens,
/// completion_tokens, cost_usd, at)` — the columns one trace contributes.
type OccurrenceRow = (
    Uuid,
    Option<Uuid>,
    Option<String>,
    Option<i64>,
    i64,
    i64,
    Decimal,
    i64,
);

/// Read the bounded set of identifiable traces in the window.
///
/// The first read is deliberately cheap: `pg_column_size(raw_prompt)` instead
/// of hashing the payload, so the page never detoasts the whole window.
async fn load_occurrences(
    pool: &PgPool,
    tenant_id: Uuid,
    days: i64,
) -> Result<Vec<LoadedOccurrence>, String> {
    let rows: Vec<OccurrenceRow> = sqlx::query_as(
        "SELECT id, api_key_id, system_prompt_hash,
                CASE WHEN raw_prompt IS NULL THEN NULL
                     ELSE pg_column_size(raw_prompt)::bigint END,
                prompt_tokens::bigint, completion_tokens::bigint,
                upstream_cost_usd,
                EXTRACT(EPOCH FROM created_at)::bigint
           FROM traces
          WHERE tenant_id = $1
            AND created_at >= NOW() - ($2 * INTERVAL '1 day')
            AND (system_prompt_hash IS NOT NULL OR raw_prompt IS NOT NULL)
          ORDER BY created_at DESC, id
          LIMIT $3",
    )
    .bind(tenant_id)
    .bind(days)
    .bind(MAX_OCCURRENCES)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows
        .into_iter()
        .map(
            |(
                trace_id,
                api_key_id,
                system_prompt_hash,
                payload_size,
                prompt_tokens,
                completion_tokens,
                cost_usd,
                at,
            )| LoadedOccurrence {
                trace_id,
                api_key_id,
                system_prompt_hash,
                payload_size,
                prompt_tokens,
                completion_tokens,
                cost_usd,
                at,
            },
        )
        .collect())
}

/// The expensive read: hash only the candidate rows' captured payloads.
async fn load_payload_hashes(
    pool: &PgPool,
    tenant_id: Uuid,
    ids: &[Uuid],
) -> Result<HashMap<Uuid, String>, String> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT id, md5(raw_prompt::text)
           FROM traces
          WHERE tenant_id = $1
            AND id = ANY($2)
            AND raw_prompt IS NOT NULL",
    )
    .bind(tenant_id)
    .bind(ids)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows.into_iter().collect())
}

/// The priced repeat finding for a workspace window.
pub async fn report_for(
    pool: &PgPool,
    tenant_id: Uuid,
    days: i64,
    top_n: usize,
) -> Result<Report, String> {
    let policy = policy_for(pool, tenant_id).await?;
    let loaded = load_occurrences(pool, tenant_id, days).await?;
    let ids = candidate_ids(&loaded, MAX_HASH_BYTES);
    if ids.is_empty() {
        return Ok(analyze(Vec::new(), policy, top_n));
    }
    let hashes = load_payload_hashes(pool, tenant_id, &ids).await?;
    let occurrences = resolve_occurrences(loaded, &ids, &hashes);
    Ok(analyze(occurrences, policy, top_n))
}

#[cfg(test)]
mod tests;
