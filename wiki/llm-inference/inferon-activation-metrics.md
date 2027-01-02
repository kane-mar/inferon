# Inferon activation metrics (ITEM-165)

_Started 2026-12-31. First-party only; no prompt text, PII, key secret or request body._

## The front-loaded value funnel

| Step | How it is counted | Stored in |
|---|---|---|
| Landing view | distinct anonymous `visitor_id`, `event = landing_view` | `funnel_events` |
| Demo view | distinct anonymous `visitor_id`, `event = demo_view` | `funnel_events` |
| Estimate submitted | rows with `event = estimate_submit` | `funnel_events` |
| Signup completed | new `tenants` rows in the window | `tenants` |
| Provider connected | cohort tenants with a `providers` row | `providers` |
| First request | cohort tenants with a `traces` row | `traces` |
| Finding viewed | first signed-in `event = finding_viewed` per tenant | `funnel_events` (deduped) |
| First control action | cohort tenants with a `config_audit` row | `config_audit` |

Step conversion rates are pure ratios in `src/funnel.rs` (`demo_per_view`,
`estimate_per_demo`, `provider_per_signup`, `request_per_provider`,
`finding_per_request`, `action_per_finding`); zero denominators produce `null`.

## Time to first value

Only human-owned workspaces (a `tenant_members` row) enter the time-to-value
cohort; the smoke tenant without a member is counted under
`excluded_unowned_tenants`. Medians are seconds from:

- tenant signup (`tenants.created_at`) to first trace (`MIN(traces.created_at)`)
- provider connection (`MIN(providers.created_at)`) to first trace
- tenant signup to first finding view (`MIN(funnel_events.occurred_at)` where
  `event = finding_viewed`)

## Privacy boundary

Public beacons accept only the three event names `landing_view`, `demo_view`,
`estimate_submit` with a random visitor id (8–64 printable characters, throttled
to one per 250 ms). Signed-in events accept only `finding_viewed`, deduplicated
to the first per workspace. There are no payloads beyond the event name and id.
