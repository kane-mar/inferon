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
