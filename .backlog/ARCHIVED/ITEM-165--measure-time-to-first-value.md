## ITEM-165: Measure time to first value: activation funnel and operator view

**As** the product owner
**I want** to see how visitors and new workspaces move from landing to a first dollar
finding, and how long it takes
**So that** I can tell whether front-loaded value actually attracts and activates
external users

**Why** (PO direction, 2026-12-31): front-loading value is the strategy for attracting
external users, but today there is no measurement of the path landing → demo/estimate →
signup → provider → first request → first finding → first action. Without the funnel
we cannot prove the slices work or see where they fail.

**Acceptance Criteria**

1. Record privacy-safe funnel events/counters for: landing view, demo/estimate
   opened/submitted, signup completed, provider connected, first request, first audit
   finding viewed, and first control action taken. Events carry only a pseudonymous
   workspace/user id and timestamp — no prompt text, PII, key secret, or request body.
2. An operator-only view in the existing console shows counts, step conversion rates,
   and median time between signup → first finding and provider connected → first
   request for the selected window; smoke/test tenants are excluded or labelled.
3. Aggregation math (rates, medians, empty/partial data) is a pure unit-tested function.
4. Prefer deriving from existing tables (`users`, `providers`, `traces`,
   `config_audit`); if a small event table is needed, migration is idempotent with
   bounded retention and operator-only reads. No external analytics dependency.
5. Live verification shows real production numbers and the metric definitions are
   written down (what counts as activated/first value).

**Technical Notes**
- Landing/demo events may need a tiny beacon endpoint; keep it public, rate-limited, and
  payload-free beyond event name + session/workspace id.
- Count a workspace as activated only when a real recorded finding is shown/opened, not
  when a sample or estimate is viewed.
- Do not backfill fake history; start measuring at deploy and state the measurement
  start date on the view.

**Not in scope**: third-party analytics, session replay, marketing attribution beyond
the first-party funnel.

**Source:** PO direction, 2026-12-31 — front-loaded value for external users.

---

## Delivered (2027-01-02)

- **Storage**: migration `062_funnel_events.sql` adds `funnel_events` (event, occurred_at, anonymous visitor_id, tenant_id) with idempotent indexes; 180-day bounded purge wired into the retention worker (`funnel::purge_expired`).
- **Ingestion**: public `POST /v1/public/events` accepts only `landing_view`, `demo_view`, `estimate_submit` with an 8–64 char printable visitor id and a 250ms per-visitor throttle; signed-in `POST /v1/dashboard/api/events` accepts only `finding_viewed`, deduplicated to the first per workspace. Beacons are mounted on landing, `/demo` (view + submitted estimate) and the Bill page.
- **Operator view**: `operator_activation` now returns `value_funnel` (counts + step conversion rates) and `time_to_value` (human-owned workspaces only, medians from signup/provider to first request and signup to finding view, plus first control actions), and `excluded_unowned_tenants`; the operator console renders a Value funnel card (counts + rates) and a Time to first value card. Metric definitions are recorded in `wiki/llm-inference/inferon-activation-metrics.md`.
- **Tests**: `src/funnel.rs` pure tests for closed event sets, visitor validation, counts/rates (zero denominators → null) and beacon throttling; dashboard validation/auth test.
- **Live (v0.1.14/v0.1.15)**: valid public beacons 200, invalid event/visitor 400, tenant event 200 and anonymous 401; `operator_activation` 200 with `value_funnel` counts (`landing_views: 1`, `finding_views: 1`), rates, `time_to_value` fields and `excluded_unowned_tenants`; operator page 200 rendering Value funnel, Time to first value, Landing views, Finding views, Sign-up → finding and Excluded unowned workspaces; first live deploy exposed `config_audit.created_at` and was fixed to `recorded_at` in v0.1.15.
