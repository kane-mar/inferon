// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { EstimateLever, SavingsEstimate } from '@/libs/InferonApi';

/** The pre-traffic preview is only for a workspace with no recorded request. */
export const showsPreTraffic = (requests: number): boolean => requests === 0;

/** The three biggest levers in the tailored estimate, largest first. */
export const topControls = (
  estimate: SavingsEstimate | null,
  limit = 3,
): EstimateLever[] => {
  if (!estimate) {
    return [];
  }
  return (Object.entries(estimate.levers) as [EstimateLever, string][])
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, limit)
    .map(([key]) => key);
};
