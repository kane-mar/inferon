## ITEM-157: Provider circuit breaker: demote a failing provider automatically

**As** a workspace owner depending on a provider that goes bad
**I want** Inferon to stop routing to a failing provider during the incident and bring
it back when it recovers
**So that** an outage does not keep burning errors and latency on every request until
someone notices

**Why** (from `wiki/llm-inference/inferon-llmops-persona.md`): fallback chains advance
per-step on transport / 429 / 5xx (ITEM-109) and the adaptive policy can roll back
(ITEM-139), but the policy moves over hours of evidence and nothing demotes a provider
for the duration of an incident automatically. "Automated rollbacks" in the LLMOps role
is incident-scoped; today's is policy-scoped.

**Acceptance Criteria**

1. **Per-provider state machine**: `healthy → tripped → half-open → healthy`, driven by
   the same signals the alert lifecycle already computes (error rate, p95 latency,
   minimum sample), one source of truth, not a second threshold system.
2. **While tripped**, a request whose route would use that provider skips to the next
   chain step or provider that serves the model; when none exists the existing typed
   refusal/no_provider path with a trace id applies.
3. **Half-open** admits a bounded probe (one request per interval): success closes the
   breaker, failure reopens it.
4. **Manual override + audit**: an operator can trip or clear a provider and freeze
   the automatic state; every change lands in `config_audit` (ITEM-108).
5. **Visible and traceable**: the trace and routing event record the demotion with its
   reason, and the console explains "skipped: provider tripped".
6. **Survives restarts** (state in Postgres) and recovery needs no deploy or config
   change.

**Not in scope**: geographic/region failover, automatic budget or billing changes,
automatic changes to which models a workspace may use.

**Source:** PO request, 2026-12-26, after the LLMOps persona note.

---

## Delivered (2026-12-29)

- **State machine** (`src/breaker.rs`, migration `059_provider_breakers.sql`): `healthy → tripped → half_open → healthy` with a 5-minute cooldown and one `/models` probe per interval in half-open (success closes, failure reopens). Driven by the same `ErrorSignal` / `LatencySignal` and `thresholds_for` as the alert lifecycle.
- **Request path**: `Breakers` registry (process-local mirror, hydrated from Postgres at startup, **no DB round trip per request**). `resolve_route` skips a tripped provider for another healthy provider that serves the model; `balance_across_providers` filters tripped ones; when none is healthy the typed `no_provider` refusal applies. Cached hot-path routes are not served after their provider trips. When the requested model cannot be resolved at all (e.g. every provider tripped), `plan_models` picks the first servable fallback step and records a `routing_event` with reason `provider_tripped` / `primary_unavailable`.
- **Worker**: `provider-breaker` every 60s (`run_pass`), persists changes, records every state change in `config_audit` under `provider_breaker` (actor `system`), updates the registry.
- **Operators**: `GET /v1/dashboard/api/operator/breakers`, `POST /v1/dashboard/api/operator/breakers/:provider_id` (`trip` / `clear` / `freeze` / `unfreeze`, audited, hot-path invalidated). `BreakersPanel` on the operator console; tenant providers list carries the breaker state and `ProvidersPanel` shows a chip when not healthy.
- **Tests**: 10 pure breaker tests (transitions, cooldown, probe interval, frozen, manual actions, registry) + a route/hot-path test that a tripped provider is skipped and all-tripped refuses typed. Rust 638 tests, clippy clean; web tsc/eslint/i18n/knip clean, build green.
- **Not verified live**: no Docker/Postgres locally (see ITEM-156).

---

## Live verification (2026-12-29, v0.1.3 deployed; v0.1.4 brand rename)

- Tag `v0.1.3` CI deploy: success. Host containers rebuilt and healthy (proxy/web/caddy up, postgres/redis healthy).
- Migrations applied on the durable host: `alert_webhooks`, `alert_deliveries`, `provider_breakers` present (`to_regclass` non-null).
- Operator endpoints 200 with the operator key: `/v1/dashboard/api/operator/breakers`, `/incidents?days=7`, `/slo?days=7` (expected keys).
- Signed-webhook API round trip with a minted session cookie: `GET /v1/dashboard/api/webhooks` 200 (`families` = spend, waste, errors, latency, providers), `POST` http URL → 400 `invalid_url`, `POST` https URL → 200 with `id` + one-time `secret`, `POST /:id/remove` → 200, list back to 0.
- Dashboard pages `/dashboard/operator`, `/dashboard/settings` (en + fr) 200; landing/healthz/web health 200; `/v1/models` and a real 1-token completion through the gateway 200.
- Before the tag, the two rotated Actions secrets (`SESSION_SECRET`, `OPERATOR_API_KEY`) were updated from the handout after verifying they hash-match the host, closing ITEM-155's "next tag would put the leaked values back" trap.
