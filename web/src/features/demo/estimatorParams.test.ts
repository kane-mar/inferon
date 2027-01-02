// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { resolveEstimateParams } from './estimatorParams';

describe('resolveEstimateParams', () => {
  it('pre-fills a useful estimate when there is no query', () => {
    expect(resolveEstimateParams({}, ['gpt-4o', 'deepseek-flash'])).toEqual({
      spend: '1000',
      model: 'gpt-4o',
      mix: 'mixed',
    });
  });

  it('honours valid query values and ignores unknown ones', () => {
    expect(resolveEstimateParams(
      { monthly_spend: '2500', model: 'deepseek-flash', mix: 'small' },
      ['gpt-4o', 'deepseek-flash'],
    )).toEqual({ spend: '2500', model: 'deepseek-flash', mix: 'small' });

    expect(resolveEstimateParams(
      { monthly_spend: '2500', model: 'not-a-model', mix: 'other' },
      ['gpt-4o', 'deepseek-flash'],
    )).toEqual({ spend: '2500', model: 'gpt-4o', mix: 'mixed' });
  });
});
