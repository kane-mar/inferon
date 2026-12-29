// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { summarizeTimelineEntry } from './timeline';

describe('summarizeTimelineEntry', () => {
  it('names the alert class for lifecycle entries', () => {
    expect(summarizeTimelineEntry({ kind: 'alert_fired', detail: { class: 'error_rate' } }))
      .toBe('error_rate');
  });

  it('shows the model move and its reason for a routing event', () => {
    expect(summarizeTimelineEntry({
      kind: 'routing_event',
      detail: { from_model: 'deepseek-chat', to_model: 'deepseek-flash', reason: 'budget' },
    })).toBe('deepseek-chat → deepseek-flash · budget');
  });

  it('shows the reason and actor for a breaker change', () => {
    expect(summarizeTimelineEntry({
      kind: 'breaker_tripped',
      detail: { actor: 'system', after: { state: 'tripped', reason: 'signal' } },
    })).toBe('signal · system');
  });

  it('names the setting for a config change', () => {
    expect(summarizeTimelineEntry({ kind: 'config_change', setting: 'router_threshold' }))
      .toBe('router_threshold');
  });

  it('reads a policy version and who published it', () => {
    expect(summarizeTimelineEntry({
      kind: 'policy_version',
      detail: { version: 7, source: 'operator' },
    })).toBe('v7 · operator');
  });

  it('falls back to the model, then empty', () => {
    expect(summarizeTimelineEntry({ kind: 'other', model: 'gpt-x' })).toBe('gpt-x');
    expect(summarizeTimelineEntry({ kind: 'other' })).toBe('');
  });
});
