// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { showsPreTraffic, topControls } from './preTraffic';

describe('pre-traffic value state', () => {
  it('shows the preview until the first recorded request', () => {
    expect(showsPreTraffic(0)).toBe(true);
    expect(showsPreTraffic(1)).toBe(false);
  });

  it('picks the three biggest levers for the recommended controls', () => {
    const estimate = {
      estimate: true as const,
      monthly_spend_usd: '1000',
      model: 'gpt-4o',
      mix: 'mixed',
      monthly_recoverable_usd: '100',
      annual_recoverable_usd: '1200',
      levers: {
        tier_pair: '60',
        caching: '0',
        pruning: '20',
        local: '15',
        repeats: '5',
      },
    };

    expect(topControls(estimate)).toEqual(['tier_pair', 'pruning', 'local']);
    expect(topControls(null)).toEqual([]);
  });
});
