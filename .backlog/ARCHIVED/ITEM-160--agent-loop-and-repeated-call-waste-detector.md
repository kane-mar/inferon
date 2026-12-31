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

- **Pure classifier** (`src/repeats.rs`, 21 tests): traces are grouped by key and prompt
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
- **Gates**: Rust 674 tests + clippy clean; web tsc / eslint / i18n-check / knip / 232 unit
  tests / `next build --webpack` green; `check-guides.py` ok.


---

## Live verification (2026-12-30, v0.1.10 → v0.1.11)

- Tag `v0.1.10` (efeddf1) CI checks and deploy succeeded. On the durable host the
  `repeat_settings` table existed with defaults 300 s / 5 calls. `GET
  /v1/dashboard/api/repeats?days=7` returned 200: 10 repeated prompts, 13 repeat
  calls, 0 loops, `wasted_usd` `0.034428`; top prompt 3 calls / 2 repeats /
  `duplicate` / `$0.005285` with key and sample trace ids present. The Bill page
  (200) and the public audit page rendered finding 7 ("Repeated calls",
  "Repeated prompts", "Repeat calls", "Shape", "Wasted"); `/dashboard/routing`
  rendered the settings card ("Window (seconds)", "Loop threshold (calls)",
  "Conservative defaults: 300 seconds, 5 calls"). `POST
  /v1/dashboard/api/repeats/settings` clamped 0/1 to 10/2 and wrote a
  `repeat_settings` entry in `config_audit`.
- **Live defect found and fixed in v0.1.11** (13ea3fc): the `repeat_settings`
  columns were `INTEGER` while the Rust policy reads `i64`, so once a workspace
  had a saved row, `GET settings` and the public audit report failed with
  `mismatched types; Rust type i64 (as SQL type INT8) is not compatible with SQL
  type INT4`. Migration 061 now declares BIGINT and idempotently ALTERs an
  already-created table, guarded by a test. After the ALTER the old proxy's
  cached prepared plans still failed (`cached plan must not change result type`)
  until it was restarted.
- **v0.1.11** (13ea3fc) CI checks and deploy succeeded. Post-deploy on the host:
  schema `window_seconds:bigint`, `loop_threshold:bigint`; settings row restored
  to 300/5 and `GET settings` 200; `GET repeats` 200 with the same finding (10
  prompts, 13 repeat calls, `0.034428`); Bill page 200 with the finding; public
  audit share JSON 200 with `repeats` (top `api_key_id` and `sample_trace_id`
  null) and after revoke 404. The two `repeat_settings` audit entries record
  the clamp and the restore.

- **Live defect found after delivery, fixed in v0.1.12** (c6e755e): the Bill
  page stalled for 13–44s (and could look empty) because `GET repeats` computed
  `md5(raw_prompt::text)` over every trace in the window (244 MB of JSONB in 7
  days). The loader now reads `pg_column_size(raw_prompt)` first (6 ms),
  prefilters candidate groups in pure Rust, and hashes only the candidate rows
  (23 rows / 14 MB in production) within a 16 MB budget; the exact payload
  identity is unchanged and tests cover the prefilter plus hash split. Live on
  v0.1.12: repeats 1.35s (7d) / 0.70s (30d), Bill page 200 in 2.38s, finding
  unchanged (10 repeated prompts, 13 repeat calls, 0 loops, `0.034428`).
