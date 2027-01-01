## ITEM-163: Never show an empty workspace: pre-traffic estimate and preview

**As** a new workspace owner who has just signed up but has not sent traffic yet
**I want** the dashboard to show a tailored savings estimate and a visible preview of
what Inferon will find
**So that** I see value immediately instead of zero-filled KPI cards and an empty Bill

**Why** (PO direction, 2026-12-31): the dashboard currently answers a new workspace
with zeros and empty states. That is the opposite of front-loaded value. The first
screen after signup must estimate the prize and show the next step.

**Acceptance Criteria**

1. A workspace with zero traces opens a value-first onboarding/preview screen instead
   of zero-filled cards: it asks for expected monthly spend (or last invoice total) and
   primary model/provider, and makes the provider connection an explicit next step.
2. On submit it shows a tailored estimated recoverable USD per month and the top three
   recommended controls, using the shared estimator from ITEM-162; the result is
   labelled an estimate with its basis/assumptions linked.
3. Before traffic, Overview/Bill show a clearly-labelled sample or projected preview
   of findings so the product output is visible; preview data is never mixed into real
   totals, the statement, or the public audit report. Once the first real trace exists,
   the preview is replaced automatically.
4. The primary CTA is "Connect provider and send a test request" leading into
   ITEM-164; the estimate itself does not require a provider key.
5. Estimate inputs survive a page reload for the signed-in workspace/user.
6. Tests cover the zero-trace → first-trace transition, estimate reuse, EN/FR copy and
   accessibility/design-language rules.

**Technical Notes**
- Share the pure estimator and leverage labels with ITEM-162; do not build a second
  calculation.
- Keep sample/preview data outside real trace aggregates; label preview rows in the UI
  and never expose them through dashboard/public aggregate endpoints.
- Follow existing owner/member permissions; no new secrets.

**Not in scope**: real provider traffic generation (ITEM-164), changing recorded
findings or statement math, paid onboarding.

**Source:** PO direction, 2026-12-31 — front-loaded value for external users.
