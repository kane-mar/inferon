# The dashboard is a decision page, not a metrics page

> Source: PO feedback, 2026-12-29: the dashboard and reports "look like a page of
> numbers" — the dashboard should be a one-page summary that helps a user make a
> decision.
> Updated: 2026-12-29
> Purpose: the interface principle the Overview is judged against, the per-user
> report map, and the one-page structure captured as ITEM-161.

## The principle

**A number earns its place only if it carries at least one of: a target/
threshold, a change against the previous period, or an action.** A number with
none of the three is report detail and belongs on the page it came from, not on
the Overview. The empty case is a verdict ("all clear"), never an absent strip.

What the current Overview does (2026-12-29): six KPI cards (spent, saved,
prevented, error rate, p95 TTFT, average cost), an attribution grid of eight
sub-figures, a five-metric chart with tabs, and one Attention strip with four
generic findings. It states values; it does not state a verdict, a priority, or
what to do. The value case (ITEM-140) leads, but still as numbers.

## What each user comes to decide

| User | Question they open the dashboard to answer | What answers it |
|---|---|---|
| Workspace owner / eng lead (pays the bill) | Is this safe, what did it cost, did Inferon earn its keep? | spent vs saved vs prevented, budget health, error/latency verdict, top cost drivers, what changed |
| LLMOps / on-call engineer (operator console) | Is the service healthy now, and what did the system do? | SLO + error budget, incident timeline, breakers, alerts, latency drift, provider health |
| Cost analyst / consultant (performance-priced) | Where is the waste and what is it worth? | Bill + audit findings, savings attribution, spend by prompt/key/model, savings statement (ITEM-159) |
| Developer / integrator | How do I call it, and why is my call failing? | providers/models, keys, quality details, routing, troubleshooting guides |

## Reports worth keeping, and for whom

- **Overview** — the one-page decision summary (below), for everyone in the workspace.
- **Bill** — spend, the six audit findings, savings attribution. Owners and analysts.
- **Quality** — pass/fail/empty/refused/truncated verdict plus evals. Owners and engineers.
- **Routing / Providers** — model selection, fallback chain, tier pairs, provider health, breaker state. Engineers.
- **Operator console** — SLO/error budget, incident timeline, breakers, alerts, runtime microbenchmarks. Operators only.
- **Payloads / Datasets** — drilldowns (lint detail, datasets, evals, sessions), reached from findings, not front-page content.
- **Runtime** — stays operator-only (ITEM-140) and out of the tenant nav.

## The one-page structure (ITEM-161)

1. **Verdict strip** — three sentences, not twelve numbers: safety (within
   budget / error rate / p95 against the stated thresholds), value (spent, saved,
   prevented with the delta vs the previous period), quality (pass rate, fallback
   count). A healthy row shows a status chip, not a wall of values.
2. **Do this next** — ranked actions, at most 3–4, each with a dollar figure and
   one button. Sources that already exist: cost-linter findings, audit findings,
   waste, breaker trips, missing per-key limits, budget usage; ITEM-160 adds
   loop/repeat waste. "No action needed" is a valid result.
3. **Where the money goes** — top 3 models or prompts with a share bar, and one
   chart: spent vs saved over time. The five-metric chart tabs move to the Bill
   and Quality pages.
4. **What changed** — a short feed: policy version changes, breaker trips,
   alerts fired/cleared, the latest savings statement.

## See Also

- [Where Inferon wins, and what the interface should therefore show](inferon-pmf-and-interface.md)
- [AI Cost Optimization as a Service: Inferon and Performance-Based Pricing](inferon-savings-based-pricing.md)
- [Inferon and the LLMOps / AI Infrastructure Engineer Role](inferon-llmops-persona.md)

Status 2026-12-29: ITEM-161 delivered — the Overview is the four-band decision page and the metric chart tabs moved to Bill and Quality.
