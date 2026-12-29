## ITEM-160: Agent-loop and repeated-call waste detector

**As** a workspace owner whose agent loops burn tokens on the same calls
**I want** repeated and looping calls surfaced as a priced finding on the bill
**So that** "kill unnecessary agent loops" is visible in the product, not only in
a consultant's slide deck

**Why** (from `wiki/llm-inference/inferon-savings-based-pricing.md`): the cost
linter already finds over-provisioned models, uncached system prompts and
frontier-on-simple-text, and task signatures cluster prompts (ITEM-089), but
nothing detects the same request repeated within a short window — retry loops,
polling, duplicate tool calls — nor prices the waste.

**Acceptance Criteria**

1. **Repeat detection**: identical requests (same system prompt hash + same
   prompt payload or, when payload capture is off, the same prompt hash and token
   shape) from the same key inside a configurable window (default 5 minutes) are
   counted; the first is kept, the rest are waste.
2. **Loop shape**: a repeated prompt with `N` or more occurrences in the window
   (default 5) is classified as a loop, separate from a one-off duplicate; the
   classification is a pure function with unit tests.
3. **Priced**: `wasted_usd` is the recorded upstream cost of the duplicate calls
   (never an estimate), with the repeat count, window and a sample trace id.
4. **Surfaced** as a finding on the Bill page and in the audit report next to the
   existing linter findings, with the top repeated prompts and their cost.
5. **No new write path**: read from `traces` and the existing prompt hash /
   signature data; bounded query; works without payload capture.
6. Tests cover the classifier and the priced finding; the threshold/window are
   per workspace settings with conservative defaults.

**Not in scope**: blocking or rewriting the repeated calls (a control, not an
audit finding), inspecting orchestration outside Inferon.

**Source:** PO request, 2026-12-29, after `wiki/llm-inference/inferon-savings-based-pricing.md`.
