// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

//! ITEM-159: the period savings statement API and its frozen baseline.
//!
//! The SQL feeds [`crate::statement`], which owns the arithmetic and the
//! artifact shapes; this module is the read path, the lock and the share.

use axum::body::Body;
use axum::http::header;

use super::*;
use crate::audit::AuditShareStore;
use crate::statement::{
    self, Basis, Baseline, BaselineStore, NewBaseline, PostgresBaselineStore, Totals,
};

/// Query for a statement: the shared window plus the settlement basis and the
/// export format.
#[derive(Debug, serde::Deserialize)]
pub struct StatementQuery {
    days: Option<i64>,
    offset: Option<i64>,
    basis: Option<String>,
    format: Option<String>,
}

impl StatementQuery {
    fn days(&self) -> i64 {
        self.days.unwrap_or(7).clamp(1, 365)
    }

    fn offset(&self) -> i64 {
        self.offset.unwrap_or(0).clamp(0, 3650)
    }

    fn basis(&self) -> Result<Basis, Response> {
        match self.basis.as_deref() {
            None | Some(statement::BASIS_SAVINGS_BY) => Ok(Basis::SavingsBy),
            Some(statement::BASIS_UNREDUCED_COST) => Ok(Basis::UnreducedCost),
            Some(_) => Err(crate::json_error(
                StatusCode::BAD_REQUEST,
                "invalid_basis",
                "basis must be savings_by or unreduced_cost",
            )),
        }
    }

    fn format(&self) -> Result<Format, Response> {
        match self.format.as_deref() {
            None | Some("json") => Ok(Format::Json),
            Some("csv") => Ok(Format::Csv),
            Some(_) => Err(crate::json_error(
                StatusCode::BAD_REQUEST,
                "invalid_format",
                "format must be json or csv",
            )),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Format {
    Json,
    Csv,
}

/// POST body for locking a baseline window.
#[derive(Debug, Default, serde::Deserialize)]
pub struct BaselineBody {
    days: Option<i64>,
    offset: Option<i64>,
}

impl BaselineBody {
    fn window(&self) -> (i64, i64) {
        let window = Window {
            days: self.days,
            limit: None,
            offset: self.offset,
        };
        (window.days(), window.offset())
    }
}

/// `(requests, errors, refused, spent, router, fallback, cache, prune, budget,
/// rate_limit, downgrade, window_start, window_end)` — one window's figures.
type FiguresRow = (
    i64,
    i64,
    i64,
    Decimal,
    Decimal,
    Decimal,
    Decimal,
    Decimal,
    Decimal,
    Decimal,
    Decimal,
    String,
    String,
);

const WINDOW_WHERE: &str = "tenant_id = $1
       AND created_at >= NOW() - (($2 + $3) * INTERVAL '1 day')
       AND created_at < NOW() - ($3 * INTERVAL '1 day')";

/// A protection refusal never reached a provider. A `downgrade` is NOT a
/// refusal: the request ran on the cheap tier, so it stays settleable.
const REFUSED: &str = "prevented_kind IN ('budget', 'rate_limit')";

/// Null-safe negation: `prevented_kind` is NULL on almost every trace, and
/// `NOT (NULL IN (...))` is NULL (so a FILTER would silently drop every error).
const NOT_REFUSED: &str = "COALESCE(prevented_kind, '') NOT IN ('budget', 'rate_limit')";

/// Whether a trace is settleable: a 2xx that was not a protection refusal.
const ELIGIBLE: &str = "status_code < 400 AND (prevented_kind IS NULL OR prevented_kind NOT IN ('budget', 'rate_limit'))";

async fn figures(
    state: &Arc<AppState>,
    tenant_id: uuid::Uuid,
    days: i64,
    offset: i64,
) -> Result<(Totals, String, String), Response> {
    let row: FiguresRow = stored(
        sqlx::query_as(&format!(
            "SELECT COUNT(*)::bigint,
                    COUNT(*) FILTER (WHERE status_code >= 400 AND {NOT_REFUSED})::bigint,
                    COUNT(*) FILTER (WHERE {REFUSED})::bigint,
                    COALESCE(SUM(upstream_cost_usd) FILTER (WHERE {ELIGIBLE}), 0),
                    COALESCE(SUM(savings_usd) FILTER (WHERE {ELIGIBLE} AND savings_kind = 'router'), 0),
                    COALESCE(SUM(savings_usd) FILTER (WHERE {ELIGIBLE} AND savings_kind = 'fallback'), 0),
                    COALESCE(SUM(cache_savings_usd) FILTER (WHERE {ELIGIBLE}), 0),
                    COALESCE(SUM((prune_event->>'usd_saved_est')::numeric) FILTER (WHERE {ELIGIBLE}), 0),
                    COALESCE(SUM(prevented_usd) FILTER (WHERE prevented_kind = 'budget'), 0),
                    COALESCE(SUM(prevented_usd) FILTER (WHERE prevented_kind = 'rate_limit'), 0),
                    COALESCE(SUM(prevented_usd) FILTER (WHERE prevented_kind = 'downgrade'), 0),
                    to_char((NOW() - (($2 + $3) * INTERVAL '1 day')) AT TIME ZONE 'UTC',
                            'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                    to_char((NOW() - ($3 * INTERVAL '1 day')) AT TIME ZONE 'UTC',
                            'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
               FROM traces
              WHERE {WINDOW_WHERE}"
        ))
        .bind(tenant_id)
        .bind(days)
        .bind(offset)
        .fetch_one(&state.db)
        .await,
    )?;
    let (
        requests,
        errors,
        refused,
        spent,
        router,
        fallback,
        cache,
        prune,
        budget,
        rate_limit,
        downgrade,
        start,
        end,
    ) = row;
    let local = local_savings(state, tenant_id, days, offset).await?;
    let totals = Totals {
        requests,
        errors,
        refused,
        spent,
        saved_by: crate::statement::SavedBy {
            router,
            fallback,
            cache,
            prune,
            local,
        },
        prevented_by: crate::statement::PreventedBy {
            budget,
            rate_limit,
            downgrade,
        },
    };
    Ok((totals, start, end))
}

/// What locally served traffic would have cost at list price, counting only
/// traces no router/fallback attribution already claimed. A local provider is
/// zero at the margin; this prices the model it served.
async fn local_savings(
    state: &Arc<AppState>,
    tenant_id: uuid::Uuid,
    days: i64,
    offset: i64,
) -> Result<Decimal, Response> {
    let rows: Vec<(String, i64, i64, i64)> = stored(
        sqlx::query_as(
            "SELECT t.request_model,
                    COALESCE(SUM(t.prompt_tokens), 0)::bigint,
                    COALESCE(SUM(t.completion_tokens), 0)::bigint,
                    COALESCE(SUM(COALESCE(t.cached_prompt_tokens, 0)), 0)::bigint
               FROM traces t
               JOIN providers p ON p.id = t.provider_id
              WHERE t.tenant_id = $1
                AND p.kind = 'local'
                AND t.savings_kind IS NULL
                AND t.status_code < 400
                AND (t.prevented_kind IS NULL OR t.prevented_kind NOT IN ('budget', 'rate_limit'))
                AND t.created_at >= NOW() - (($2 + $3) * INTERVAL '1 day')
                AND t.created_at < NOW() - ($3 * INTERVAL '1 day')
              GROUP BY 1",
        )
        .bind(tenant_id)
        .bind(days)
        .bind(offset)
        .fetch_all(&state.db)
        .await,
    )?;
    Ok(rows
        .iter()
        .map(|(model, prompt, completion, cached)| {
            cost::calculate_cost(
                model,
                cost::tokens_as_i32(*prompt),
                cost::tokens_as_i32(*completion),
                *cached,
            )
        })
        .sum())
}

async fn baseline(state: &Arc<AppState>, tenant_id: uuid::Uuid) -> Result<Option<Baseline>, Response> {
    PostgresBaselineStore::new(state.db.clone())
        .get(tenant_id)
        .await
        .map_err(internal)
}

async fn describe(
    state: &Arc<AppState>,
    tenant_id: uuid::Uuid,
    query: &StatementQuery,
) -> Result<(statement::StatementInput, Format), Response> {
    let basis = query.basis()?;
    let format = query.format()?;
    let days = query.days();
    let offset = query.offset();
    let (totals, start, end) = figures(state, tenant_id, days, offset).await?;
    let locked = baseline(state, tenant_id).await?;
    Ok((
        statement::StatementInput {
            window_days: days,
            offset_days: offset,
            window_start: start,
            window_end: end,
            totals,
            basis,
            baseline: locked,
        },
        format,
    ))
}

fn respond(input: &statement::StatementInput, format: Format) -> Response {
    match format {
        Format::Json => json_ok(statement::statement_json(input)),
        Format::Csv => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/csv; charset=utf-8")
            .header(
                header::CONTENT_DISPOSITION,
                format!(
                    "attachment; filename=\"inferon-statement-{}d.csv\"",
                    input.window_days
                ),
            )
            .body(Body::from(statement::statement_csv(input)))
            .expect("valid csv response"),
    }
}

/// GET /v1/dashboard/api/savings/statement — the tenant's statement. Members
/// can read; JSON by default, CSV with `format=csv`.
pub async fn tenant_savings_statement(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(query): Query<StatementQuery>,
) -> Response {
    let (tenant_id, _role) = match session_membership(&state, &headers).await {
        Ok(membership) => membership,
        Err(resp) => return resp,
    };
    match describe(&state, tenant_id, &query).await {
        Ok((input, format)) => respond(&input, format),
        Err(resp) => resp,
    }
}

/// GET /v1/dashboard/api/savings/baseline — the locked baseline, if any.
pub async fn tenant_savings_baseline(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Response {
    let (tenant_id, role) = match session_membership(&state, &headers).await {
        Ok(membership) => membership,
        Err(resp) => return resp,
    };
    match baseline(&state, tenant_id).await {
        Ok(locked) => json_ok(json!({
            "baseline": locked.as_ref().map(statement::baseline_json),
            "role": role,
        })),
        Err(resp) => resp,
    }
}

/// POST /v1/dashboard/api/savings/baseline (owner-only) — lock the baseline
/// window once. Immutable afterwards; recorded in `config_audit`.
pub async fn tenant_savings_baseline_lock(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<BaselineBody>,
) -> Response {
    let actor = match session_actor(&state, &headers).await {
        Ok(actor) => actor,
        Err(resp) => return resp,
    };
    if let Err(resp) = owner_only(&actor.role) {
        return resp;
    }
    let (days, offset) = body.window();
    let (totals, start, end) = match figures(&state, actor.tenant_id, days, offset).await {
        Ok(values) => values,
        Err(resp) => return resp,
    };
    let new = NewBaseline {
        window_days: days,
        offset_days: offset,
        window_start: start,
        window_end: end,
        totals,
    };
    let store = PostgresBaselineStore::new(state.db.clone());
    let locked = match store.lock(actor.tenant_id, &new).await {
        Ok(Some(locked)) => locked,
        Ok(None) => {
            return crate::json_error(
                StatusCode::CONFLICT,
                "baseline_locked",
                "this workspace already has a locked baseline; it is immutable",
            )
        }
        Err(e) => return internal(e),
    };
    let prompt = json!({
        "savings_baseline": statement::baseline_json(&locked),
    });
    let changes = vec![crate::config_audit::Change {
        setting: "savings_baseline".to_string(),
        before: None,
        after: Some(prompt["savings_baseline"].clone()),
    }];
    if let Err(e) = state
        .config_audit
        .record(actor.tenant_id, &actor.audit_actor(), &changes)
        .await
    {
        tracing::error!("savings baseline audit write failed: {e}");
    }
    json_ok(json!({ "baseline": statement::baseline_json(&locked) }))
}

/// GET /v1/public/savings/statement/:token — the read-only statement behind a
/// share link (the same revocable share seam as the audit report).
pub async fn public_savings_statement(
    State(state): State<Arc<AppState>>,
    Path(token): Path<String>,
    Query(query): Query<StatementQuery>,
) -> Response {
    let store = crate::audit::PostgresAuditShareStore::new(state.db.clone());
    let tenant_id = match store.resolve(&crate::sha256_hex(&token)).await {
        Ok(Some(tenant)) => tenant,
        Ok(None) => {
            return crate::json_error(
                StatusCode::NOT_FOUND,
                "invalid_share",
                "this share link is invalid or has been revoked",
            )
        }
        Err(e) => return internal(e),
    };
    match describe(&state, tenant_id, &query).await {
        Ok((input, format)) => respond(&input, format),
        Err(resp) => resp,
    }
}
