# Inferon and the LLMOps / AI Infrastructure Engineer role

> Source: role description quoted from a Gemini conversation by Kane Mar, 2026-12-26.
> Updated: 2026-12-26
> Purpose: hold the LLMOps job description next to Inferon's delivered features, so
> sales copy and the backlog can speak to the role's actual job.

## The role, as described

> **LLMOps / AI Infrastructure Engineer**: Manages the production plumbing, monitoring
> latency, preventing outages, handling automated rollbacks, and controlling
> runaway token/compute spend so AI workflows stay cheaper than the human teams
> they replaced.

## Job clause to feature (state at 2026-12-26)

| Role clause | Inferon, shipped and live |
|---|---|
| **Monitoring latency** | per-trace TTFT and duration; gateway overhead split `traces.proxy_us` (ITEM-066); p50/p95/p99 (ITEM-056); payload-band table and drift verdicts (ITEM-136, ITEM-137); payload-size-aware gateway claim (ITEM-127); per-provider TTFT/error stats (ITEM-061); Runtime dashboard page |
| **Preventing outages** | fallback chain with per-step triggers transport / 429 / 5xx / guard (ITEM-109); silent-stream retry (ITEM-131); unresolvable steps dropped, never dispatched (ITEM-132); forced stream tail so a cut or empty answer is never silent (ITEM-130); typed errors carrying a trace id (ITEM-123); 5 s upstream connect timeout |
| **Automated rollbacks** | adaptive policy loop: 85% budget downgrades to the cheap tier, 100% refuses with a typed error (ITEM-015/016); pruning auto-rolls back on a 5-point quality drop (ITEM-119); operator freeze and rollback of any policy change (ITEM-139); append-only control-plane audit trail (ITEM-108) |
| **Controlling runaway token/compute spend** | in-band true cost per request in `traces` (`rust_decimal`); cost linter findings on the Bill page (ITEM-142); per-key RPM/TPM with real 429 headers (ITEM-095); budget circuit breaker; local model priced at zero in the same ledger; savings attribution (router · fallback · cache · prune · local) |
| **Cheaper than the team it replaced** | the spent / saved / prevented counterfactual; the first-value moment is ITEM-140 |

## Gaps against the role

1. **Alerting stops at the operator console.** Signal lifecycles exist for error
   rate, p95 latency and per-provider degradation (ITEM-020, ITEM-068, ITEM-071),
   but there is no push channel (webhook, Slack, PagerDuty). Captured as **ITEM-156**.
2. **Rollbacks are policy-scoped, not incident-scoped.** Pruning auto-rolls back and
   the operator can roll back a policy; there is no automatic "provider X is failing,
   demote it in the router until healthy" circuit breaker. Captured as **ITEM-157**.
3. **No incident history or SLO/error-budget view.** The operator sees alerts and
   the audit trail, not a timeline of what happened and what was done. Captured as
   **ITEM-158**.

Status 2026-12-29: ITEM-156, ITEM-157 and ITEM-158 are delivered (webhook delivery,
provider breaker, incident timeline and SLO view).

## What this means for positioning

The role description names the buying job in one sentence. Inferon covers four of
five clauses with shipped features; the fifth (cheaper than the team) is the
savings counterfactual and needs the first-value moment (ITEM-140) to be visible.
Lead with the job sentence ("keep your AI cheaper than the team it replaced, and
show what each request cost"), not with gateway internals.

## See Also

- [Where Inferon wins, and what the interface should therefore show](inferon-pmf-and-interface.md)
- [Inferon Differentiation: Claims vs. Current State](inferon-differentiation-gaps.md)
- [Inferon Project Direction](inferon-project-direction.md)
