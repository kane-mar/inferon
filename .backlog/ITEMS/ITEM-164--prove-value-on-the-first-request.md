## ITEM-164: Prove value on the first request: one-click test and immediate findings

**As** a new user who has just connected a provider
**I want** to send one cheap test request and immediately see what it cost and what
could be saved
**So that** I get recorded proof of value within a minute, without wiring an SDK first

**Why** (PO direction, 2026-12-31): an estimate is useful, but the product's claim is
recorded-cost truth. The shortest path from suspicion to proof is one real request
through the proxy with an immediate reading of its cost and waste.

**Acceptance Criteria**

1. Once a provider is connected, onboarding offers a one-click **Send a test request**
   action that sends one small completion (capped `max_tokens`, e.g. ≤ 32) through the
   real proxy path using the workspace's configured provider, producing a real trace.
   It works for cloud providers and local providers; a provider failure shows the real
   error, never a fake success.
2. Immediately after completion, show the request's recorded cost, model/provider,
   latency, and the single-request findings/actions that apply (e.g. a cheaper tier fits
   this prompt size, prompt/pruning potential). No estimate is labelled as recorded.
3. Findings that need history (cache hit rate, repeated calls/loops) show as
   "collecting data" with calls remaining or a potential projection, not a false
   recorded finding.
4. The test request is traced and attributed normally to the workspace/key and counts
   in real totals; authorization and tenant isolation hold, and no secret or full prompt
   is returned or logged.
5. Tests cover the single-call finding classification, provider failure and success via
   a mock provider, permissions, and EN/FR UI states.

**Technical Notes**
- Use the existing OpenAI-compatible proxy path and provider resolution; do not create
  a separate inference endpoint or write path.
- Keep the generated prompt tiny and deterministic; record the same trace fields as any
  other request so the real Bill/Overview fills in naturally.
- The action is the success handoff from ITEM-163; it must also be reachable from the
  Providers page after a provider test passes.

**Not in scope**: simulated traffic/fixtures in real totals, multi-request benchmark
loads, automatic SDK installation.

**Source:** PO direction, 2026-12-31 — front-loaded value for external users.
