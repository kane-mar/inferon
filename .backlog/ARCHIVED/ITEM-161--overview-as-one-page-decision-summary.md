## ITEM-161: Overview as the one-page decision summary

**As** someone who opens the dashboard to decide something
**I want** the first page to answer the three questions (is it safe, what did it
cost and save, what should I do next) with verdicts and ranked actions
**So that** I do not have to read a page of numbers to find the one that matters

**Why** (from `wiki/llm-inference/inferon-decision-first-dashboard.md`): the
Overview leads with six KPI cards, an eight-figure attribution grid and a
five-tab chart, and only the Attention strip is decision information. A number
earns its place only with a target, a change vs the previous period, or an
action.

**Acceptance Criteria**

1. **Verdict strip** replaces the KPI wall: safety (within budget, error rate,
   p95 TTFT against the stated thresholds, a status chip when healthy), value
   (spent, saved, prevented, each with the delta vs the previous period), and
   quality (pass rate, fallback count). No number without its basis.
2. **Do this next**: at most 3–4 ranked actions, each with a dollar figure, the
   evidence and one button straight to the control it belongs to. Sources:
   cost-linter findings, the six audit findings, waste, breaker trips, keys
   without limits, budget usage (ITEM-160 adds loop/repeat waste when delivered).
   "No action needed" is a rendered result, not an empty strip.
3. **Where the money goes**: top 3 models or prompts with a share bar, and one
   chart: spent vs saved over time. The five-metric chart tabs move to the Bill
   and Quality pages.
4. **What changed**: a short feed of policy version changes, breaker trips and
   alerts fired/cleared (from the incident timeline sources; over the same
   window).
5. **Every link goes to the control**, not to another report index: a finding's
   button lands on the page with the toggle (or the exact row where one exists).
6. **Failure isolation stays**: a failing report costs its own band, never the
   page. Empty tenant keeps the onboarding state.
7. The action-ranking pure function (which findings become which actions, in
   what order, with what dollar figure) is unit-tested; the Overview page and the
   en/fr locales follow the design-language and minimal-copy tests.

**Not in scope**: a new report page, charts in the header, a command palette,
PDF export, changes to the operator console.

**Source:** PO feedback, 2026-12-29, after `wiki/llm-inference/inferon-decision-first-dashboard.md`.

---

## Delivered (2026-12-29)

- **Overview rebuilt** (`web/src/app/[locale]/(auth)/dashboard/page.tsx`) as four bands: the three value KPIs (spent, saved, prevented) each with a delta against the previous period; a **Safety** verdict card (budget %, error rate, p95 TTFT — each with its target/basis and a status word from the shared thresholds) beside a **Quality** card (pass rate, checker fallbacks); **Do this next** (ranked, priced actions with evidence and one button to the control, "No action needed" rendered); **Where the money goes** (top 3 models with share bars + one spent-vs-saved chart); **What changed** (alerts, breaker trips, settings changes, policy versions, routing events over the window). Each report is fetched with its own failure catch, so a failing report costs its band, never the page (AC6).
- **Pure decision logic** (`web/src/libs/dashboardDecision.ts`, 13 unit tests): `safetyVerdicts` (budget 85%/100% boundaries, error-rate and p95 thresholds, neutral/unset), `nextActions` (severity 0 failures/risks — errors, latency, breaker, budget; 1 money — waste, lint; 2 hygiene — unlimited keys; priced first; capped at 4), `topDrivers` (top 3 by spend with shares).
- **Chart tabs moved** to the Bill and Quality pages via `UsageChart` (five metrics, `MetricTabs` now takes `basePath`/`days`); the Overview keeps only the spent-vs-saved trend (`SpentSavedChart`).
- **Backend**: `GET /v1/dashboard/api/changes?days=` (session-scoped feed: alerts, `config_audit` [settings rows owner-only], routing events, policy versions) reusing `incidents::timeline_for` + new `policy_entries`; `timeseries` points gained `saved_usd` (router + fallback + cache + prune per day) for the spent-vs-saved chart.
- **Small fixes found on the way**: the Quality page's quality query ignored `?days=` (hard-coded 30); `RuntimePage.band_under` / `band_over` were empty strings, so the band boundary labels rendered blank (filled with `{tokens}` templates, which also clears i18n-check); guides referencing the old Overview numbers now point at Spend; the brand rename's guide pass had renamed the literal header `X-Inferon-Session-Id` — restored.
- **Gates**: Rust 638 tests, clippy clean; web tsc / eslint / i18n-check / knip clean, 224 unit tests, `next build --webpack` green; `check-guides.py` ok.

---

## Live verification (2026-12-29, v0.1.5 deployed)

- Tag `v0.1.5` CI deploy: success (checks + host rebuild).
- `/dashboard` (en) 200 and renders the decision bands: "Do this next", "Where the money goes", "Spent vs saved", "What changed". `/fr/dashboard` 200 with "À faire ensuite".
- `GET /v1/dashboard/api/changes?days=30` (session) 200 `{timeline, window_days}` with 49 entries.
- `GET /v1/dashboard/api/timeseries?days=7` 200, every point carries `saved_usd`.
- `/dashboard/spend`, `/dashboard/spend?days=7&metric=cost`, `/dashboard/quality`, `/dashboard/quality?days=7&metric=tokens` all 200 and render the moved "Usage over time" chart with its metric tabs.
- Landing `/`, `/healthz`, `/api/health` 200; operator `/operator/slo` 200; `/v1/models` 200.

---

## Refinement (2026-12-29, PO feedback after using it live)

PO feedback: an action like "p95 TTFT is over target → Open routing" or "Payloads are
wasting tokens → Open payloads" named the first step but not the next one — the button
opened a page with no hint of what to do there. Fixed:

- Every action now carries an **advice line** (what to do, plain words) between the
  title and the evidence — e.g. "Add a 5xx and 429 fallback step in Routing", "Enable
  pruning to drop the duplicate turns", "Find the slow provider, then route to a
  faster model".
- The button **names the control** and the link is a **deep link to the exact card or
  row**: `#chain` / `#tier-pairs` / `#prune` / `#controls` on Routing, `#by-provider`
  / `#by-prompt` on the Bill, `#keys` on Settings, `#provider-<id>` on Providers
  (Card gained an `id`; the provider row is anchored). Existing `:target`
  scroll-margin keeps the card clear of the sticky header.
- The advice depends on the dominant cause when there is one: the waste kind
  (`over_provisioned` / `model_misuse` → tier pair; `cache_miss_system_prompt` →
  prompt table) and the lint rule (`duplicate_turns` / `oversized_schema` /
  `boilerplate` → pruning; `repeated_system_prompt` → prompt table). `nextActions`
  computes the deep link and the `cause`; the page picks the copy — 14 unit tests.
- Gates: tsc / eslint / i18n-check / knip clean, 225 unit tests, build green.

Live verification of the refinement (2026-12-29, v0.1.6 deployed): `/dashboard` 200 —
the live actions render as "p95 TTFT is over target → Find the slow provider, then
route to a faster model → p95 4.88 s → Open provider table" (`/dashboard/spend#by-provider`),
"Payloads are wasting tokens → Trim the repeated text; pruning drops duplicate turns →
$0.97 payload waste · 621 findings → Open pruning" (`/dashboard/routing#prune`),
"Keys have no limit → Give each key a monthly cap or rate limit → 2 keys → Open API
keys" (`/dashboard/settings#keys`). Target anchors present: `#chain`, `#tier-pairs`,
`#prune`, `#controls` on Routing; `#by-provider`, `#by-prompt` on the Bill; `#keys`
on Settings; `provider-<id>` rows on Providers.

---

## Refinement 2 (2026-12-30, PO feedback: lint advice said "trim … pruning drops duplicate turns" while pruning was already on)

The payload-lint advice mis-attributed the fix. What the four lint rules actually are
(`src/preflight.rs`): `boilerplate` = system prompt over 8,000 chars; `oversized_schema`
= tools/functions over 8,000 bytes; `duplicate_turns` = repeated messages (the only one
pruning removes, with `drop_duplicate_turns`); `repeated_system_prompt` = same prompt
within 10 min with no cache. The lint inspects the payload **before** pruning and the
holdout arm is sent unpruned, so duplicate-turn findings persist while pruning is on.

- `nextActions` now takes the workspace's prune policy into account (`config.prune`) and
  maps the dominant rule to the real next step:
  - `boilerplate` → "Shorten the system prompt in your requests" → `/dashboard/payloads#lint`
    ("Open payload lint"; the card shows the per-kind breakdown and the guide link).
  - `oversized_schema` → "Trim the tool schema in your requests" → `/dashboard/payloads#lint`.
  - `repeated_system_prompt` → "Keep the system prompt stable so it caches" →
    `/dashboard/spend#by-prompt`.
  - `duplicate_turns`, pruning **off** → "Enable pruning to drop the duplicate turns" →
    `/dashboard/routing#prune`.
  - `duplicate_turns`, pruning **on** → "Pruning already drops these; check the comparison
    group" → `/dashboard/payloads#pruning` ("Open pruning result").
- Payloads page cards gained anchors `#lint` and `#pruning`. 16 decision tests; gates:
  tsc/eslint/i18n/knip clean, 227 unit tests, build green.

Live verification of refinement 2 (2026-12-30, v0.1.7 deployed): live `/v1/dashboard/api/payloads?days=7` shows `by_kind` boilerplate 503, oversized_schema 503, repeated_system_prompt 482, duplicate_turns 327 and `prune.enabled=true, drop_duplicate_turns=true`. The rendered `/dashboard` 200 now shows "Payloads are wasting tokens → Shorten the system prompt in your requests → $1.20 payload waste · 741 findings → Open payload lint", linking to `/dashboard/payloads#lint` (not `/dashboard/routing#prune`), and the locale copy carries "Pruning already drops these; check the comparison group" / "Enable pruning to drop the duplicate turns" for the duplicate-turn branches. Both `#lint` and `#pruning` anchors are present on `/dashboard/payloads`. No `/dashboard/payloads#pruning` link is emitted while pruning is on.
