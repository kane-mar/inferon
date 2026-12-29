## ITEM-158: Incident timeline and SLO view

**As** an operator answering "what happened and what did the system do"
**I want** one timeline of alerts, protections and policy changes, with the error
budget against it
**So that** an incident can be understood afterwards without reconstructing it from
four tables

**Why** (from `wiki/llm-inference/inferon-llmops-persona.md`): alerts (ITEM-020/068/
071), routing events (ITEM-109), policy changes and the audit trail (ITEM-108/139) and
traces all exist, but nothing joins them into a story, and there is no SLO or error
budget to judge a day against.

**Acceptance Criteria**

1. **One operator timeline** joined from existing records (alert lifecycle, routing
   events, `config_audit`, trip/clear from ITEM-157 if delivered): time, kind,
   workspace, provider/model, value, which control acted, and a link to the evidence.
   No new write path where an existing record exists.
2. **SLO definitions per workspace** with a stated basis: error rate and p95 latency
   for small prompts (the ITEM-136 basis, `prompt_tokens <= 4_000`), with the payload
   band shown beside every number and an excluded-traffic count.
3. **Error budget remaining** over the window, stated as a number, not a colour alone.
4. **Filters and a window control** in the existing shared shape (`WindowChip`), and
   the page says so when the sample is too small to judge.
5. Nothing is estimated: a figure with no basis is omitted, as everywhere else.

**Not in scope**: paging policies, postmortem documents, a full incident lifecycle
(open/ack/close) — that belongs with ITEM-156 if it ever grows one.

**Source:** PO request, 2026-12-26, after the LLMOps persona note.

---

## Delivered (2026-12-29)

- **Pure logic** (`src/incidents.rs`): `allowed_errors`, `evaluate_slo` (error budget remaining can go negative; small sample `< 20` is reported but not judged; no small-prompt traffic does not breach latency), `order_timeline`. Constants: 1% error rate, p95 TTFT ≤ 2000 ms on the ITEM-136 basis (`prompt_tokens ≤ 4000`), min sample 20.
- **Read-only queries**: timeline joins the alert lifecycle (`alerts`), the control-plane audit trail (`config_audit`, including breaker trips/clears and policy changes) and `traces.routing_event`; no new write path. SLO query reads `traces` per workspace with `excluded_requests = requests - small_requests` (outside the small-prompt basis).
- **API** (`src/dashboard/incidents.rs`): `GET /v1/dashboard/api/operator/incidents?days=`, `GET /v1/dashboard/api/operator/slo?days=` (operator-only, `Window` shape).
- **UI**: operator console gains a **Provider circuit breakers** card, an **SLO and error budget** table (stated basis, verdict per workspace) and an **Incident timeline** table; `libs/timeline.ts` produces the one-line detail reading (tested).
- **Tests**: 8 pure incidents tests + 5 `summarizeTimelineEntry` tests. Rust 638 tests, clippy clean; web tsc/eslint/i18n/knip clean, build green.
- **Not verified live**: no Docker/Postgres locally (see ITEM-156).
