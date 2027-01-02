// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { KeyRow, ModelRow } from './InferonApi';
import { describe, expect, it } from 'vitest';
import { actionStepVariant, MAX_ACTIONS, nextActions, safetyVerdicts, topDrivers, worstTone } from './dashboardDecision';

const summary = (overrides: Partial<Parameters<typeof nextActions>[0]['summary']> = {}) => ({
  requests: 100,
  errors: 0,
  ttft_p95_ms: 800,
  ...overrides,
});

const key = (overrides: Partial<KeyRow> = {}): KeyRow => ({
  id: 'k1',
  label: 'dev',
  created_at: '2026-12-01',
  revoked: false,
  revoked_at: null,
  last_used_at: null,
  spend_limit_cents: 0,
  rpm_limit: 0,
  tpm_limit: 0,
  ...overrides,
});

const model = (name: string, cost: string): ModelRow => ({
  model: name,
  requests: 10,
  prompt_tokens: 100,
  completion_tokens: 50,
  cost_usd: cost,
  cached_prompt_tokens: 0,
  cache_savings_usd: '0',
  savings_usd: '0',
  frontier_cost_usd: cost,
});

describe('safetyVerdicts', () => {
  it('a healthy workspace reads good on all three checks', () => {
    const verdicts = safetyVerdicts({
      summary: summary(),
      config: { budget_limit_cents: 10_000, current_spend_cents: 1_000 },
    });

    expect(verdicts).toEqual([
      { kind: 'budget', tone: 'good' },
      { kind: 'errors', tone: 'good' },
      { kind: 'latency', tone: 'good' },
    ]);
  });

  it('budget at 85% warns, at the cap fails, and with no budget it is unset', () => {
    const at = (spend: number) => safetyVerdicts({
      summary: summary(),
      config: { budget_limit_cents: 10_000, current_spend_cents: spend },
    })[0];

    expect(at(8_499).tone).toBe('good');
    expect(at(8_500).tone).toBe('warn');
    expect(at(10_000).tone).toBe('bad');
    expect(safetyVerdicts({ summary: summary(), config: null })[0].tone).toBe('unset');
    expect(
      safetyVerdicts({
        summary: summary(),
        config: { budget_limit_cents: 0, current_spend_cents: 500 },
      })[0].tone,
    ).toBe('unset');
  });

  it('error rate and p95 follow the shared thresholds', () => {
    const errors = (rate: number) => safetyVerdicts({
      summary: summary({ requests: 1000, errors: Math.round(rate * 1000) }),
      config: null,
    })[1].tone;

    expect(errors(0.005)).toBe('good');
    expect(errors(0.03)).toBe('warn');
    expect(errors(0.08)).toBe('bad');

    const latency = (ms: number | null) => safetyVerdicts({
      summary: summary({ ttft_p95_ms: ms }),
      config: null,
    })[2].tone;

    expect(latency(800)).toBe('good');
    expect(latency(2_000)).toBe('warn');
    expect(latency(4_000)).toBe('bad');
    expect(latency(null)).toBe('neutral');
  });
});

describe('nextActions', () => {
  it('a healthy workspace has no actions', () => {
    expect(nextActions({
      summary: summary(),
      waste: {},
      payloads: null,
      config: { budget_limit_cents: 10_000, current_spend_cents: 500 },
      keys: { keys: [key({ spend_limit_cents: 100, rpm_limit: 10 })] },
      providers: { providers: [] },
    })).toEqual([]);
  });

  it('a failing error rate is a severity-0 action linked to routing', () => {
    const actions = nextActions({ summary: summary({ errors: 9 }) });

    expect(actions[0]).toMatchObject({
      kind: 'errors',
      severity: 0,
      href: '/dashboard/routing#chain',
    });
  });

  it('a slow p95 names the slow provider table', () => {
    const actions = nextActions({ summary: summary({ ttft_p95_ms: 4_000 }) });

    expect(actions.map(a => a.kind)).toContain('latency');
    expect(actions.find(a => a.kind === 'latency')?.href).toBe('/dashboard/spend#by-provider');
  });

  it('a tripped or half-open provider is an action linked to providers', () => {
    const actions = nextActions({
      summary: summary(),
      providers: {
        providers: [
          { id: 'p1', breaker: { state: 'tripped' } } as never,
          { id: 'p2', breaker: { state: 'healthy' } } as never,
          { id: 'p3' } as never,
        ],
      },
    });

    expect(actions).toEqual([{
      kind: 'breaker',
      severity: 0,
      amount: 0,
      count: 1,
      href: '/dashboard/providers#provider-p1',
      cause: 'p1',
    }]);
  });

  it('priced waste and lint findings carry their dollar figures and the control they fix', () => {
    const actions = nextActions({
      summary: summary(),
      waste: {
        over_provisioned: { requests: 4, spend_usd: '3', savings_est_usd: '2.50' },
        cache_miss_system_prompt: { requests: 2, spend_usd: '1', savings_est_usd: '0.50' },
      },
      payloads: {
        lint: {
          preflight: { findings: 3, wasted_usd: '5', by_kind: { duplicate_turns: 3 } },
        } as never,
      },
    });
    const byKind = Object.fromEntries(actions.map(a => [a.kind, a]));

    expect(byKind.lint).toMatchObject({
      severity: 1,
      amount: 5,
      count: 3,
      href: '/dashboard/routing#prune',
      cause: 'duplicate_turns',
    });
    expect(byKind.waste).toMatchObject({
      severity: 1,
      amount: 3,
      count: 6,
      href: '/dashboard/routing#tier-pairs',
      cause: 'over_provisioned',
    });
    expect(actions.findIndex(a => a.kind === 'lint')).toBeLessThan(actions.findIndex(a => a.kind === 'waste'));
  });

  it('a cache-miss waste and a repeated system prompt point at the prompt table', () => {
    const waste = nextActions({
      summary: summary(),
      waste: {
        over_provisioned: { requests: 1, spend_usd: '0.1', savings_est_usd: '0.10' },
        cache_miss_system_prompt: { requests: 9, spend_usd: '4', savings_est_usd: '4.00' },
      },
    }).find(a => a.kind === 'waste');

    expect(waste).toMatchObject({
      href: '/dashboard/spend#by-prompt',
      cause: 'cache_miss_system_prompt',
    });

    const lint = nextActions({
      summary: summary(),
      payloads: {
        lint: {
          preflight: {
            findings: 4,
            wasted_usd: '2',
            by_kind: { repeated_system_prompt: 4, boilerplate: 1 },
          },
        } as never,
      },
    }).find(a => a.kind === 'lint');

    expect(lint).toMatchObject({
      href: '/dashboard/spend#by-prompt',
      cause: 'repeated_system_prompt',
    });
  });

  it('boilerplate and oversized-schema lint are prompt-side fixes on the payload lint', () => {
    const lint = (byKind: Record<string, number>) => nextActions({
      summary: summary(),
      payloads: {
        lint: { preflight: { findings: 5, wasted_usd: '3', by_kind: byKind } } as never,
      },
    }).find(a => a.kind === 'lint');

    expect(lint({ boilerplate: 5 })).toMatchObject({
      href: '/dashboard/payloads#lint',
      cause: 'boilerplate',
    });
    expect(lint({ oversized_schema: 5 })).toMatchObject({
      href: '/dashboard/payloads#lint',
      cause: 'oversized_schema',
    });
  });

  it('duplicate turns with pruning already on point at the pruning result, not a toggle', () => {
    const lint = nextActions({
      summary: summary(),
      config: {
        budget_limit_cents: 0,
        current_spend_cents: 0,
        prune: { enabled: true, drop_duplicate_turns: true },
      },
      payloads: {
        lint: { preflight: { findings: 4, wasted_usd: '2', by_kind: { duplicate_turns: 4 } } } as never,
      },
    }).find(a => a.kind === 'lint');

    expect(lint).toMatchObject({
      href: '/dashboard/payloads#pruning',
      cause: 'duplicate_turns_pruned',
    });

    const off = nextActions({
      summary: summary(),
      config: {
        budget_limit_cents: 0,
        current_spend_cents: 0,
        prune: { enabled: false, drop_duplicate_turns: true },
      },
      payloads: {
        lint: { preflight: { findings: 4, wasted_usd: '2', by_kind: { duplicate_turns: 4 } } } as never,
      },
    }).find(a => a.kind === 'lint');

    expect(off).toMatchObject({
      href: '/dashboard/routing#prune',
      cause: 'duplicate_turns',
    });
  });

  it('a budget at 85% is an action showing what is left, linked to the controls', () => {
    const actions = nextActions({
      summary: summary(),
      config: { budget_limit_cents: 10_000, current_spend_cents: 9_000 },
    });

    expect(actions).toEqual([{
      kind: 'budget',
      severity: 0,
      amount: 10,
      count: 0,
      href: '/dashboard/routing#controls',
    }]);
  });

  it('keys with no limit at all are the last, hygiene-ranked action', () => {
    const actions = nextActions({
      summary: summary(),
      keys: {
        keys: [
          key(),
          key({ id: 'k2', revoked: true }),
          key({ id: 'k3', spend_limit_cents: 500 }),
          key({ id: 'k4', rpm_limit: 60 }),
          key({ id: 'k5', tpm_limit: 1000 }),
        ],
      },
    });

    expect(actions).toEqual([{
      kind: 'keys',
      severity: 2,
      amount: 0,
      count: 1,
      href: '/dashboard/settings#keys',
    }]);
  });

  it('is capped at MAX_ACTIONS and keeps failures before money before hygiene', () => {
    const actions = nextActions({
      summary: summary({ errors: 9, ttft_p95_ms: 4_000 }),
      providers: { providers: [{ id: 'p1', breaker: { state: 'tripped' } } as never] },
      waste: { over_provisioned: { requests: 4, spend_usd: '3', savings_est_usd: '9' } },
      keys: { keys: [key()] },
    });

    expect(actions).toHaveLength(MAX_ACTIONS);
    expect(actions.map(a => a.severity)).toEqual([0, 0, 0, 1]);
    expect(actions.map(a => a.kind).slice(0, 3).sort()).toEqual(['breaker', 'errors', 'latency']);
  });
});

describe('topDrivers', () => {
  it('returns the three biggest costs with their share of the total', () => {
    const drivers = topDrivers([
      model('small', '10'),
      model('big', '60'),
      model('mid', '30'),
      model('free', '0'),
    ]);

    expect(drivers.map(d => d.model)).toEqual(['big', 'mid', 'small']);
    expect(drivers.map(d => Number(d.share.toFixed(2)))).toEqual([0.6, 0.3, 0.1]);
  });

  it('returns nothing when there is no spend', () => {
    expect(topDrivers([model('free', '0')])).toEqual([]);
    expect(topDrivers([])).toEqual([]);
  });
});

describe('worstTone', () => {
  it('prioritises bad, then warn, and ignores unset when a real verdict exists', () => {
    expect(worstTone(['good', 'unset'])).toBe('good');
    expect(worstTone(['good', 'warn'])).toBe('warn');
    expect(worstTone(['warn', 'bad'])).toBe('bad');
    expect(worstTone(['unset'])).toBe('unset');
    expect(worstTone([])).toBe('neutral');
  });
});

describe('actionStepVariant', () => {
  const action = (kind: Parameters<typeof actionStepVariant>[0]['kind'], cause?: string) => ({
    kind,
    severity: 1 as const,
    amount: 0,
    count: 0,
    href: '/dashboard',
    ...(cause ? { cause } : {}),
  });

  it('maps every action kind to its step list variant', () => {
    expect(actionStepVariant(action('errors'))).toBe('errors');
    expect(actionStepVariant(action('latency'))).toBe('latency');
    expect(actionStepVariant(action('breaker'))).toBe('breaker');
    expect(actionStepVariant(action('budget'))).toBe('budget');
    expect(actionStepVariant(action('keys'))).toBe('keys');
    expect(actionStepVariant(action('waste'))).toBe('waste_tier');
    expect(actionStepVariant(action('waste', 'cache_miss_system_prompt'))).toBe('waste_cache');
  });

  it('splits lint findings by the rule that caused them', () => {
    expect(actionStepVariant(action('lint', 'repeated_system_prompt'))).toBe('lint_repeated_system');
    expect(actionStepVariant(action('lint', 'duplicate_turns'))).toBe('lint_duplicate');
    expect(actionStepVariant(action('lint', 'duplicate_turns_pruned'))).toBe('lint_duplicate_pruned');
    expect(actionStepVariant(action('lint', 'oversized_schema'))).toBe('lint_schema');
    expect(actionStepVariant(action('lint', 'boilerplate'))).toBe('lint_boilerplate');
    expect(actionStepVariant(action('lint'))).toBe('lint_boilerplate');
  });
});
