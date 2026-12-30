## ITEM-159: Period savings statement with a frozen baseline

**As** a workspace owner settling (or being paid on) a share of savings
**I want** one period statement that says what was spent, what was saved and how
it was attributed, what was prevented, and the frozen baseline it is measured
against
**So that** a performance-priced engagement can settle on a number both sides
trust, with its basis stated

**Why** (from `wiki/llm-inference/inferon-savings-based-pricing.md`): the data is
already recorded per trace (cost, `savings_kind`, `prevented_usd`,
`unreduced_cost_usd`) and the public audit share is a first step, but there is no
period statement with a locked baseline, no export designed as a client artifact,
and no exclusions list for the window.

**Acceptance Criteria**

1. **Frozen baseline.** A workspace owner can lock a baseline window once
   (immutable afterwards, audited in `config_audit`); a statement references that
   baseline and states whether the settlement basis is in-band savings
   (`savings_by`) or the `unreduced_cost_usd` counterfactual.
2. **The statement** for a window: spent, saved by source (router · fallback ·
   cache · prune · local), prevented by source (budget · rate_limit · downgrade),
   requests, and excluded traffic counted next to the number. Money values are
   decimal strings, never floats.
3. **Basis stated on the artifact:** where the clock starts (body-complete), what
   is excluded, and which figures are estimates (prevented is an estimate).
4. **Export**: JSON and CSV from the API (`GET /v1/dashboard/api/savings/statement`
   with a `format` param), plus a revocable public share link reusing the audit
   share seam (`/v1/dashboard/api/audit/shares`).
5. **Owner-only** to lock a baseline or create a share; members can read the
   statement.
6. Pure statement arithmetic is unit-tested at the seam (totals, attribution,
   exclusions, baseline comparison) without a database.

**Not in scope**: invoicing, payment rails, metered %-of-savings billing,
multi-currency.

**Source:** PO request, 2026-12-29, after `wiki/llm-inference/inferon-savings-based-pricing.md`.

## Delivered (2026-12-30)

- **Frozen baseline**: `savings_baselines` (migration 060) stores one snapshot per workspace with a unique tenant index and a `BEFORE UPDATE` trigger that refuses edits. `POST /v1/dashboard/api/savings/baseline` (owner-only) locks the current window once, computes the totals with the same SQL as the statement, and records a `savings_baseline` event in `config_audit`; a second lock returns 409 `baseline_locked`. `GET /v1/dashboard/api/savings/baseline` returns the snapshot and the caller's role.
- **Statement**: `GET /v1/dashboard/api/savings/statement?days=&offset=&basis=savings_by|unreduced_cost&format=json|csv` (members read). Totals: requests, spent, saved by source (router, fallback, cache, prune, local), prevented by source (budget, rate_limit, downgrade), unreduced cost = spent + saved, and excluded traffic (errors + protection refusals: budget/rate_limit only, so a `downgrade` stays settleable). Money is decimal strings throughout. `local` prices locally served traffic at list price for requests whose saving was not already attributed to router/fallback. Excluded errors are non-2xx non-refusal traces; refused traces never reached a provider.
- **Artifact basis**: every JSON statement and CSV carries `stated_basis`: clock starts at body-complete (upload is `body_ms`), USD decimal strings, pricing rules, estimated figures (`prevented_usd`, `saved_by.local`), exclusions and attribution precedence.
- **Export and share**: `format=csv` returns `text/csv` with a `Content-Disposition` filename; `format=json` returns the artifact. The public read-only statement reuses the audit share seam at `GET /v1/public/savings/statement/:token` (minted/revoked through `/v1/dashboard/api/audit/shares`), so a revoked link stops both surfaces.
- **Pure arithmetic**: `src/statement.rs` with 13 unit tests (totals, five saved sources, three prevented sources, exclusions, basis switch, baseline delta/percent including a zero baseline, stated basis, snapshot round-trip and malformed-snapshot errors, CSV rows and quoting, in-memory lock-once). Handler test covers session scoping, 400 on bad basis/format before SQL, and 403 for a member lock.
- **UI**: `/dashboard/statement` tab (Bill, Statement, Quality...) with the statement cards, basis toggle, JSON/CSV links, two-step owner baseline lock and share panel; public page `/statement/:token`. EN/FR copy; minimalCopy, i18n-check, eslint, knip, tsc, `next build --webpack` green; Rust 652 tests + clippy clean.

**Deviation:** no share `kind` column: a share token opens both the audit report and the statement (same tenant-level aggregate read model), which keeps the audit share seam unchanged.

## Live verification (2026-12-30)

- **v0.1.8** (382a14f): `GET /v1/dashboard/api/savings/statement?days=7` 200 with all totals, `stated_basis` (`clock_start: body-complete`, USD decimal strings, estimates, exclusions, attribution), `baseline: null`, and the basis switch (`savings_by` 25.10453880 vs `unreduced_cost` 26.47078680 = spent 1.366248 + saved 25.10453880). CSV 200 with `content-type: text/csv; charset=utf-8` and `content-disposition: attachment; filename="inferon-statement-7d.csv"`. `/dashboard/statement` 200 with the nav Statement tab, KPI cards, Saved by source (router/fallback/cache/prune/local), Prevented by source, Excluded traffic, Frozen baseline (owner lock CTA, two-step copy), Stated basis and export links. Share check on production: minted via `POST /v1/dashboard/api/audit/shares` (label "statement live check"), public JSON 200 (`basis=unreduced_cost`, `clock_start=body-complete`, 537 requests) and public CSV 200, then revoked (`revoked: true`) and the public endpoint returned 404; `/en/statement/<token>` followed (307 locale redirect) to the public page and rendered the invalid-link state after revoke. Migration 060 applied on the host: `savings_baselines` exists and `trg_savings_baselines_immutable` is installed.
- **Live defect found and fixed in v0.1.9** (fe87aef): the first live statement showed `excluded.errors: 0` while `/summary` reported 13 errors, because `NOT (prevented_kind IN (...))` is NULL when `prevented_kind` is NULL. Predicates are now null-safe (`COALESCE(prevented_kind,'') NOT IN (...)` / `prevented_kind IS NULL OR ...`). Re-verified on v0.1.9: `/dashboard/statement` shows Requests 548, Errors 13, Refused 0, Excluded total 13, matching `/summary` (requests 548, errors 13) and the statement's `spent_usd` 1.387530 matches summary spend; saved differs by $0.0006 because the statement excludes the error traces from savings as stated (`saved_usd` 25.60357340 vs summary 25.60417972). The production workspace baseline was deliberately not locked (the lock is immutable); lock-once is covered by the in-memory store test, the owner-only gating test and the SQL trigger present on the host.
