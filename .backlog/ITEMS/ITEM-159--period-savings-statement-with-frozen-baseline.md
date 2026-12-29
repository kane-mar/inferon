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
