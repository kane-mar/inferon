// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * ITEM-161: what the Overview decides, as pure functions.
 *
 * A number earns its place on the decision page only with a target, a change or
 * an action. These functions turn the report data into the two things the first
 * screen needs: the safety verdicts and the ranked "Do this next" actions.
 */

import type { ModelRow, PayloadsReport, ProvidersResponse, PrunePolicy, Summary, TenantConfig, Waste, WasteFlag } from './InferonApi';
import type { Tone } from './reportTone';
import { metricTone, THRESHOLDS } from './reportTone';

/** The most actions the decision page lists. */
export const MAX_ACTIONS = 4;
/** Budget usage from which the next action is a budget warning. */
export const BUDGET_WARN_RATIO = 0.85;

export type Resolution = Pick<Summary, 'requests' | 'errors' | 'ttft_p95_ms'>;

export type VerdictTone = Tone | 'unset';
export type SafetyKind = 'budget' | 'errors' | 'latency';
export type SafetyVerdict = { kind: SafetyKind; tone: VerdictTone };

export type ActionKind = 'errors' | 'latency' | 'breaker' | 'waste' | 'lint' | 'budget' | 'keys';

export type NextAction = {
  kind: ActionKind;
  /** 0 = a failure or risk, 1 = money, 2 = hygiene. */
  severity: 0 | 1 | 2;
  /** Dollar figure the action is about (0 when it is not priced). */
  amount: number;
  /** Evidence count (affected requests, keys, providers). */
  count: number;
  /** The control that fixes it, deep-linked to the exact card or row. */
  href: string;
  /**
   * What the advice line depends on: the dominant waste kind, the dominant lint
   * rule, or the tripped provider's id. Absent when the kind alone is enough.
   */
  cause?: string;
};

export type ActionStepVariant
  = | 'errors'
    | 'latency'
    | 'breaker'
    | 'budget'
    | 'keys'
    | 'waste_tier'
    | 'waste_cache'
    | 'lint_repeated_system'
    | 'lint_duplicate'
    | 'lint_duplicate_pruned'
    | 'lint_schema'
    | 'lint_boilerplate';

/** Which step-by-step list to expand under an action. */
export function actionStepVariant(action: NextAction): ActionStepVariant {
  switch (action.kind) {
    case 'errors':
      return 'errors';
    case 'latency':
      return 'latency';
    case 'breaker':
      return 'breaker';
    case 'budget':
      return 'budget';
    case 'keys':
      return 'keys';
    case 'waste':
      return action.cause === 'cache_miss_system_prompt' ? 'waste_cache' : 'waste_tier';
    case 'lint':
      switch (action.cause) {
        case 'repeated_system_prompt':
          return 'lint_repeated_system';
        case 'duplicate_turns':
          return 'lint_duplicate';
        case 'duplicate_turns_pruned':
          return 'lint_duplicate_pruned';
        case 'oversized_schema':
          return 'lint_schema';
        default:
          return 'lint_boilerplate';
      }
  }
}

export type DecisionConfig = Pick<TenantConfig, 'budget_limit_cents' | 'current_spend_cents'> & {
  /** The pruning policy in force; pruned duplicate turns are not actionable. */
  prune?: Pick<PrunePolicy, 'enabled' | 'drop_duplicate_turns'> | null;
};

export type DecisionInput = {
  summary: Resolution;
  waste?: Waste | null;
  payloads?: Pick<PayloadsReport, 'lint'> | null;
  config?: DecisionConfig | null;
  keys?: {
    keys: { revoked: boolean; spend_limit_cents: number; rpm_limit?: number; tpm_limit?: number }[];
  } | null;
  providers?: Pick<ProvidersResponse, 'providers'> | null;
};

const budgetTone = (config: DecisionInput['config']): VerdictTone => {
  if (!config || config.budget_limit_cents <= 0) {
    return 'unset';
  }
  const ratio = config.current_spend_cents / config.budget_limit_cents;
  if (ratio >= 1) {
    return 'bad';
  }
  return ratio >= BUDGET_WARN_RATIO ? 'warn' : 'good';
};

/** The worst verdict in a group: bad beats warn, and a real verdict beats unset. */
export function worstTone(tones: VerdictTone[]): VerdictTone {
  if (tones.includes('bad')) {
    return 'bad';
  }
  if (tones.includes('warn')) {
    return 'warn';
  }
  if (tones.includes('good')) {
    return 'good';
  }
  return tones.includes('unset') ? 'unset' : 'neutral';
}

/** The three safety checks of the verdict strip. */
export function safetyVerdicts(input: {
  summary: Resolution;
  config?: DecisionConfig | null;
}): [SafetyVerdict, SafetyVerdict, SafetyVerdict] {
  const rate = input.summary.requests > 0
    ? input.summary.errors / input.summary.requests
    : null;
  return [
    { kind: 'budget', tone: budgetTone(input.config) },
    { kind: 'errors', tone: metricTone(rate, THRESHOLDS.errorRate) },
    { kind: 'latency', tone: metricTone(input.summary.ttft_p95_ms, THRESHOLDS.ttftP95Ms) },
  ];
}

const KIND_ORDER: ActionKind[] = ['errors', 'latency', 'breaker', 'budget', 'waste', 'lint', 'keys'];

/** The waste kind with the largest recoverable amount. */
function dominantWaste(rows: [string, WasteFlag][]): string | undefined {
  return rows
    .slice()
    .sort((a, b) => Number(b[1].savings_est_usd) - Number(a[1].savings_est_usd))[0]?.[0];
}

/**
 * Where a payload-lint finding is actually fixed. Only duplicate turns are a
 * pruning control: boilerplate (system prompt over 8k chars) and an oversized
 * tool schema are the caller's own request to trim, and a repeated system
 * prompt is a caching problem. Duplicate-turn findings survive pruning because
 * the lint inspects the payload before pruning and the holdout is sent unpruned.
 */
function lintTarget(
  dominant: string | undefined,
  pruningOn: boolean,
): { href: string; cause?: string } {
  switch (dominant) {
    case 'repeated_system_prompt':
      return { href: '/dashboard/spend#by-prompt', cause: dominant };
    case 'duplicate_turns':
      return pruningOn
        ? { href: '/dashboard/payloads#pruning', cause: 'duplicate_turns_pruned' }
        : { href: '/dashboard/routing#prune', cause: dominant };
    case 'boilerplate':
    case 'oversized_schema':
      return { href: '/dashboard/payloads#lint', cause: dominant };
    default:
      return { href: '/dashboard/payloads#lint' };
  }
}

/** The lint rule that fired most often. */
function dominantLint(byKind: Record<string, number>): string | undefined {
  return Object.entries(byKind)
    .sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Ranked "Do this next" actions: failures before money before hygiene, priced first. */
export function nextActions(input: DecisionInput): NextAction[] {
  const actions: NextAction[] = [];
  const rate = input.summary.requests > 0
    ? input.summary.errors / input.summary.requests
    : null;

  if (metricTone(rate, THRESHOLDS.errorRate) === 'bad') {
    actions.push({
      kind: 'errors',
      severity: 0,
      amount: 0,
      count: input.summary.errors,
      // The control: the fallback chain that keeps a failing provider off the client.
      href: '/dashboard/routing#chain',
    });
  }
  if (metricTone(input.summary.ttft_p95_ms, THRESHOLDS.ttftP95Ms) === 'bad') {
    actions.push({
      kind: 'latency',
      severity: 0,
      amount: 0,
      count: input.summary.requests,
      // Start where the slow provider is named; the control is a tier pair/faster route.
      href: '/dashboard/spend#by-provider',
    });
  }

  const tripped = (input.providers?.providers ?? [])
    .filter(provider => provider.breaker && provider.breaker.state !== 'healthy');
  if (tripped.length > 0) {
    const first = tripped[0];
    actions.push({
      kind: 'breaker',
      severity: 0,
      amount: 0,
      count: tripped.length,
      href: first?.id ? `/dashboard/providers#provider-${first.id}` : '/dashboard/providers',
      ...(first?.id ? { cause: first.id } : {}),
    });
  }

  const config = input.config;
  if (config && config.budget_limit_cents > 0
    && config.current_spend_cents / config.budget_limit_cents >= BUDGET_WARN_RATIO) {
    actions.push({
      kind: 'budget',
      severity: 0,
      amount: (config.budget_limit_cents - config.current_spend_cents) / 100,
      count: 0,
      // The controls card holds the budget and the cheap fallback model.
      href: '/dashboard/routing#controls',
    });
  }

  const wasteRows = Object.entries(input.waste ?? {});
  const recoverable = wasteRows.reduce((total, [, row]) => total + Number(row.savings_est_usd), 0);
  if (recoverable > 0) {
    const dominant = dominantWaste(wasteRows);
    const promptFix = dominant === 'cache_miss_system_prompt';
    actions.push({
      kind: 'waste',
      severity: 1,
      amount: recoverable,
      count: wasteRows.reduce((total, [, row]) => total + row.requests, 0),
      href: promptFix ? '/dashboard/spend#by-prompt' : '/dashboard/routing#tier-pairs',
      ...(dominant ? { cause: dominant } : {}),
    });
  }

  const preflight = input.payloads?.lint.preflight;
  const linted = Number(preflight?.wasted_usd ?? 0);
  if (preflight && preflight.findings > 0 && linted > 0) {
    const dominant = dominantLint(preflight.by_kind);
    const pruningOn
      = input.config?.prune?.enabled === true
        && input.config.prune.drop_duplicate_turns === true;
    const target = lintTarget(dominant, pruningOn);
    actions.push({
      kind: 'lint',
      severity: 1,
      amount: linted,
      count: preflight.findings,
      href: target.href,
      ...(target.cause ? { cause: target.cause } : {}),
    });
  }

  const unlimited = (input.keys?.keys ?? []).filter(
    key =>
      !key.revoked
      && key.spend_limit_cents === 0
      && (key.rpm_limit ?? 0) === 0
      && (key.tpm_limit ?? 0) === 0,
  ).length;
  if (unlimited > 0) {
    actions.push({
      kind: 'keys',
      severity: 2,
      amount: 0,
      count: unlimited,
      href: '/dashboard/settings#keys',
    });
  }

  return actions
    .sort((a, b) =>
      a.severity - b.severity
      || b.amount - a.amount
      || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))
    .slice(0, MAX_ACTIONS);
}

export type CostDriver = { model: string; costUsd: number; share: number };

/** The top `limit` models by spend, each with its share of the total. */
export function topDrivers(
  models: Pick<ModelRow, 'model' | 'cost_usd'>[],
  limit = 3,
): CostDriver[] {
  const total = models.reduce((sum, row) => sum + Number(row.cost_usd), 0);
  if (total <= 0) {
    return [];
  }
  return models
    .filter(row => Number(row.cost_usd) > 0)
    .slice()
    .sort((a, b) => Number(b.cost_usd) - Number(a.cost_usd))
    .slice(0, limit)
    .map(row => ({
      model: row.model,
      costUsd: Number(row.cost_usd),
      share: Number(row.cost_usd) / total,
    }));
}
