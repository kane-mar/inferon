## ITEM-156: Push alerts to a channel (webhook)

**As** an operator or on-call engineer running Inferon in production
**I want** the signals the console already detects delivered to a channel I already
watch
**So that** monitoring latency and catching outages does not require sitting on the
dashboard

**Why** (from `wiki/llm-inference/inferon-llmops-persona.md`): the alert lifecycle
exists (ITEM-020, ITEM-068, ITEM-071: error rate, p95 latency, per-provider
`provider_error` / `provider_latency`) and is visible only in the operator console.
The LLMOps role expects alerts to reach the on-call channel; nothing delivers them.

**Acceptance Criteria**

1. **One outbound delivery path: a signed webhook.** A workspace/operator configures
   HTTPS destination URL(s); the operator picks which signal families fire (error
   rate, latency, provider degradation, budget refusal/downgrade, rate-limit
   rejections). Slack and PagerDuty presets sit on the same payload, not as separate
   integrations.
2. **Payload names the evidence**: signal kind, workspace, measured value, threshold,
   window, event id, and the clear/resolve event when the lifecycle clears (the
   lifecycle already records clears).
3. **Signed deliveries**: an HMAC signature header (the receiver verifies), the
   signing secret stored encrypted like provider keys (`PROVIDER_ENCRYPTION_KEY`),
   never shown again in full.
4. **Never on the request path**: delivery is async with bounded exponential-backoff
   retries; failures are recorded and the last delivery status is visible in the
   console. At-least-once, stable event id so a receiver can dedupe.
5. **A test action** ("send test alert") from the console that reports the response
   it got.
6. Secret values must never appear in logs or in the delivery payload.

**Not in scope**: escalation policies, on-call schedules, a routing matrix across
channels, SMS/voice.

**Source:** PO request, 2026-12-26, after the LLMOps persona note.

---

## Delivered (2026-12-29)

- **Backend** (`src/webhooks.rs`, migration `058_alert_webhooks.sql`): per-workspace `alert_webhooks` (URL, encrypted signing secret, `families TEXT[]`, enabled) and `alert_deliveries` (stable `event_id`, exact body bytes, status/attempts/next_attempt_at/last_status/last_error). Payload carries event, class, family, window, measured values, thresholds, workspace and timestamp; `X-Inferon-Signature: sha256=<hmac>` over the exact body and `X-Inferon-Event-Id`. Bounded exponential backoff (30s, 60s, 120s, 240s, 480s; six attempts) — `deliver_pending` runs every 15s in `main.rs`.
- **Lifecycle**: `alerts::evaluate_tenant` now emits `fired` / `refired` / `cleared` events (cleared episodes included) with `threshold_for(class, thresholds)` stored on the episode; `run_evaluation` enqueues one delivery per enabled wanting destination. The env-global `ALERT_WEBHOOK_URL` stays as the legacy fire-only path.
- **API** (`src/dashboard/webhooks.rs`): `GET /v1/dashboard/api/webhooks`, `POST` (owner-only; secret returned once, encrypted at rest with `PROVIDER_ENCRYPTION_KEY`), `POST /:id/remove`, `POST /:id/test` (reports the receiver's HTTP status).
- **UI**: `WebhooksPanel` on the Settings page — add with family checkboxes, one-time secret banner, latest delivery status, test and remove.
- **Tests**: 12 pure webhooks tests (families, URL validation, HMAC worked example, payload evidence/stability, window per class, backoff, 2xx/retry/failed classification, secret shape, families normalising) + `alerts::threshold_for`. Rust 638 tests, clippy clean; web tsc/eslint/i18n/knip clean, `next build --webpack` green.
- **Deviation**: families are the five signal families the alert lifecycle actually produces (`spend`, `waste`, `errors`, `latency`, `providers`). Budget-refusal/downgrade and rate-limit-rejection counts are recorded on traces (`prevented_kind`), not as alert episodes, so they are not webhook families yet.
- **Not verified live**: this machine has no Docker/Postgres; the migration and SQL follow the idempotent style of the rest of `db/init`, and the HTTP paths are covered by pure logic + handler code review, not an integration run.

---

## Live verification (2026-12-29, v0.1.3 deployed; v0.1.4 brand rename)

- Tag `v0.1.3` CI deploy: success. Host containers rebuilt and healthy (proxy/web/caddy up, postgres/redis healthy).
- Migrations applied on the durable host: `alert_webhooks`, `alert_deliveries`, `provider_breakers` present (`to_regclass` non-null).
- Operator endpoints 200 with the operator key: `/v1/dashboard/api/operator/breakers`, `/incidents?days=7`, `/slo?days=7` (expected keys).
- Signed-webhook API round trip with a minted session cookie: `GET /v1/dashboard/api/webhooks` 200 (`families` = spend, waste, errors, latency, providers), `POST` http URL → 400 `invalid_url`, `POST` https URL → 200 with `id` + one-time `secret`, `POST /:id/remove` → 200, list back to 0.
- Dashboard pages `/dashboard/operator`, `/dashboard/settings` (en + fr) 200; landing/healthz/web health 200; `/v1/models` and a real 1-token completion through the gateway 200.
- Before the tag, the two rotated Actions secrets (`SESSION_SECRET`, `OPERATOR_API_KEY`) were updated from the handout after verifying they hash-match the host, closing ITEM-155's "next tag would put the leaked values back" trap.
