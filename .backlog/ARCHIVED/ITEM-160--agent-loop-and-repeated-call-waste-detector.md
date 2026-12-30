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


---

## Delivered (2026-12-30)

- **Pure classifier** (`src/repeats.rs`, 16 tests): traces are grouped by key and prompt
  identity — `(system_prompt_hash, payload_hash)` when payload capture was on, or
  `(system_prompt_hash, prompt_tokens, completion_tokens)` without capture; a trace with
  no identity is ignored. Within each fixed-start window (default 300 s) the first call is
  kept and every later call is waste, priced at its recorded `upstream_cost_usd` (decimal,
  never an estimate). `shape(calls, loop_threshold)` is pure: 1 unique, 2..N-1 duplicate,
  N or more loop (default N = 5). `Policy::clamped` bounds window 10–3600 s and threshold
  2–100. The report exposes window, threshold, repeated prompts, repeat calls, loops,
  `wasted_usd`, and top prompts (by waste) with repeat count, shape and sample trace id;
  `to_public_json` keeps the pricing and hashes but sets key and trace ids to null.
- **Read-only API**: `GET /v1/dashboard/api/repeats?days=&limit=` (tenant-scoped);
  `GET/POST /v1/dashboard/api/repeats/settings` (session membership, owner-only write,
  clamped, recorded in `config_audit` under `repeat_settings`). The read is bounded by
  `LIMIT 50000` and reads `traces` only; the payload hash is `md5(raw_prompt::text)` when
  capture stored a payload, and the token-shape fallback works with capture off. Migration
  `061_repeat_settings.sql` adds one row per workspace with defaults 300 s / 5 calls. No
  new write path.
- **Surfaced**: finding 7 on the Bill page (`/dashboard/spend`) and in the public audit
  report (`audit::report` → `repeats`), next to the six existing findings, with the top
  repeated prompts (payload first, shape, calls, repeats, wasted cost). `Routing →
  Repeated calls` edits the workspace window and loop threshold (owners only, server
  clamped values written back). EN/FR copy; the cost-audit guide now documents seven
  findings.
- **Gates**: Rust 668 tests + clippy clean; web tsc / eslint / i18n-check / knip / 232 unit
  tests / `next build --webpack` green; `check-guides.py` ok.
