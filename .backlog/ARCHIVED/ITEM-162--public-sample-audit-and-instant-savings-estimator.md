## ITEM-162: Front-load the value: public sample audit and instant savings estimator

**As** a visitor evaluating Inferon
**I want** to see an audit and a dollar estimate before I sign up or send traffic
**So that** I can judge the value of the product immediately, without a provider or SDK integration

**Why** (PO direction, 2026-12-31; from the alignment review): the current path is
back-loaded — landing → signup → provider → SDK → traffic → first finding. Most
external users will not wait through that. Value must appear before signup and
before traffic: audit first, route later. This is the acquisition slice.

**Acceptance Criteria**

1. The landing page exposes a visible **sample audit** and **instant estimate** entry
   point in or immediately below the hero, reachable without login.
2. A public `/demo` page renders the existing audit finding UI from a clearly labelled
   sample workspace: all seven findings, recoverable dollars, top repeated prompts, and
   the top next actions. It never requests tenant data or auth, and "sample workspace /
   example data" is visible on the page.
3. The estimator takes monthly LLM spend (USD), the dominant model, and a rough
   workload mix (small prompts / mixed / tool-heavy) and returns estimated monthly and
   annual recoverable USD, split by lever (tier pairs / router, caching, pruning, local,
   repeated calls / loops).
4. Every estimate states its assumptions and shows "estimate, not recorded cost"; the
   result is shareable/returnable from a URL (query parameters).
5. The estimator math is a pure function with unit tests covering zero, invalid, small
   and large inputs and never producing a negative or unbounded saving; it uses one
   pricing source (the cost table or a public pricing read) rather than stale duplicated
   prices in copy.
6. EN/FR copy passes minimal-copy, contrast, design-language and i18n checks; the page
   works on mobile.

**Technical Notes**
- Reuse `AuditCards` / `AuditData` with a static sample fixture; do not add fake tenant
  rows to production tables.
- Keep the estimate labelled separately from recorded findings; the same pure estimator
  is reused by ITEM-163.
- Do not gate the demo behind signup or email capture.

**Not in scope**: changing recorded audit calculations, new provider integrations,
payment/checkout.

**Source:** PO direction, 2026-12-31 — "the value needs to be front loaded, not
backloaded; show value immediately; key to attracting external users."

---

## Delivered (2027-01-02)

- **Pure estimator** (`src/estimator.rs`, 7 tests): monthly spend (bounded 0–1B), model and mix (`small`/`mixed`/`tool_heavy`) → monthly/annual recoverable USD split across `tier_pair`, `caching`, `pruning`, `local`, `repeats`; rates come from `cost::price_for` / `router` pairs, no duplicated prices; total capped at 60% of spend and never negative.
- **Public APIs**: `GET /v1/public/estimate` (invalid spend/mix → typed 400) and `GET /v1/public/pricing` (model list + list prices from the cost table).
- **Public `/demo`** renders the existing `AuditCards` against a clearly labelled sample workspace (all seven findings), a top-next-actions card, and the estimator form/result with assumptions and URL query parameters. Landing hero and header link to the demo/estimate.
- **Gates**: Rust 692 tests + clippy; web 240 unit tests, tsc/eslint/i18n/knip, `next build --webpack`; EN/FR.
- **Live (v0.1.14/v0.1.15)**: `/demo` 200 with sample badge + seven findings + estimator; `/v1/public/estimate?monthly_spend=2500&model=gpt-4o&mix=small` 200 → `$1500.00/mo`, `$18000.00/yr` across all five levers; `/v1/public/pricing` 200 (6 models); invalid mix/spend 400; landing shows Demo + estimate/sample links.
