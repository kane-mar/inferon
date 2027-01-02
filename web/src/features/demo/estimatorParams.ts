// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

export const FALLBACK_MODELS = [
  'gpt-4o',
  'deepseek-v4-pro',
  'deepseek-flash',
  'gpt-4o-mini',
  'claude-sonnet-4',
  'claude-3-5-haiku',
];

export const MIXES = ['small', 'mixed', 'tool_heavy'] as const;
export type WorkloadMix = (typeof MIXES)[number];

export type EstimateParams = { spend: string; model: string; mix: WorkloadMix };

/** Query params win when valid; otherwise the pre-filled estimate is used. */
export const resolveEstimateParams = (
  search: { monthly_spend?: string; model?: string; mix?: string },
  models: string[],
): EstimateParams => {
  const spend = search.monthly_spend?.trim() || '1000';
  const list = models.length > 0 ? models : FALLBACK_MODELS;
  const model = search.model && list.includes(search.model)
    ? search.model
    : list.includes('gpt-4o')
      ? 'gpt-4o'
      : list[0] ?? 'gpt-4o';
  const mix = MIXES.includes(search.mix as WorkloadMix)
    ? search.mix as WorkloadMix
    : 'mixed';
  return { spend, model, mix };
};
