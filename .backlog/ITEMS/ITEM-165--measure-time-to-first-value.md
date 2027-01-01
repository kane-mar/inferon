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
