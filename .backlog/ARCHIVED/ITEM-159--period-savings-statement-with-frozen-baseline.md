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
