# AI cost optimization as a service: Inferon and performance-based pricing

> Source: Gemini conversation quoted by Kane Mar, 2026-12-29 (the "AI Cost &
> Architecture Optimization (Performance-Priced)" opportunity).
> Updated: 2026-12-29
> Purpose: hold the consulting-opportunity description next to Inferon's shipped
> features and the gaps that keep it from being the settlement layer for a
> savings-share engagement.

## The opportunity, as described

> **AI Cost & Architecture Optimization (Performance-Priced).** As companies move
> past experiments and start seeing painful cloud and API bills, a pragmatic
> consulting role has emerged: cutting the waste. Practitioners audit a company's
> live AI usage, swap expensive frontier models for cheap small models on simple
> steps (model routing), add caching, and kill unnecessary agent loops. The
> business model is performance pricing: taking 20–30% of the first-year API and
> infrastructure savings. If you do not cut their bill, you do not get paid.

## The four moves mapped to shipped Inferon

| Consulting move | Inferon today |
|---|---|
| **Audit live AI usage** | in-band true cost per request (`traces`, `rust_decimal`, invoice-reconcilable); Bill page with cost-linter findings (ITEM-142, ITEM-120); spend by model / prompt / key / provider; public audit share links usable as a deliverable |
| **Swap frontier → cheap on simple steps** | heuristic router + tier pairs; adaptive policy loop with objective `cost` / `balanced` / `quality` (ITEM-141); per-step fallback chains (ITEM-109); budget control loop, 85% downgrade and 100% typed refusal instead of a cap |
| **Add caching** | cache-hit telemetry (`cached_prompt_tokens`, `cache_savings_usd`, cache hit rate); cache-affinity routing (`prefer_warm`); context pruning with a holdout comparison and 5-point auto rollback; attribution in `savings_by {router, fallback, cache, prune, local}` |
| **Cheaper hardware / local** | local providers priced at zero in the same ledger (`is_local`) and usable as fallback steps |
| **Kill unnecessary agent loops** | **Delivered 2026-12-30 (ITEM-160).** `GET /v1/dashboard/api/repeats` groups traces by key and prompt identity (payload hash, or system prompt hash plus token shape without capture), keeps the first call in each window (default 300 s) and prices the repeats at their recorded upstream cost. Five or more calls in one window (configurable per workspace) is a loop, separate from a duplicate. Surfaced as finding 7 on the Bill page and the public audit report, with the top repeated prompts. The gateway still sees calls, not the orchestration graph |

## Why performance pricing needs Inferon

A "% of first-year savings" engagement is a settlement problem: both sides need a
number they trust. Most dashboards estimate cost after the fact from token counts.
Inferon computes cost in-band at the trace, states its basis and exclusions
(payload size, clock start, excluded requests), and separates **spent / saved /
prevented** with attribution and an `unreduced_cost_usd` counterfactual. That is
the measurement layer a savings-share contract rests on, and it is the same number
that makes the renewal case ("you were saved $X").

## Gaps

1. **It is software, not a service.** The consulting role sells human diagnosis
   and implementation. Two alignments: (a) Inferon as the platform consultants run
   the engagement on, or (b) a productized audit/savings deliverable.
2. **No settlement artifact.** **Delivered 2026-12-30 (ITEM-159).** The workspace
   owner locks one immutable baseline snapshot (audited, `savings_baselines`); the
   period statement (`/dashboard/statement`, `GET /v1/dashboard/api/savings/statement`)
   reports spent, saved by source (router, fallback, cache, prune, local), prevented by
   source (budget, rate_limit, downgrade), and excluded traffic; states its basis
   (body-complete clock, USD strings, pricing, estimates, exclusions, attribution);
   exports JSON and CSV; and has a revocable public share reusing the audit share seam.
3. **No settlement rail.** ITEM-114 (paid licence) is staged and sells terms, not
   metered %-of-savings billing. Invoicing and payment are out of scope.
4. **Agent-loop waste is invisible.** **Delivered 2026-12-30 (ITEM-160):** the repeat/loop detector prices identical calls repeated inside a window and surfaces them as finding 7 on the Bill page and audit report.
5. **Competitive note.** Savings attribution is common (LiteLLM, Portkey,
   Helicone); the defensible part stays what the PMF note says: true in-band cost,
   the control loop, local-at-zero and honesty of basis.

## See Also

- [Where Inferon wins, and what the interface should therefore show](inferon-pmf-and-interface.md)
- [Inferon and the LLMOps / AI Infrastructure Engineer Role](inferon-llmops-persona.md)
- [Inferon Differentiation: Claims vs. Current State](inferon-differentiation-gaps.md)
