// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { ToneInput } from './statusSurfaces';
import { cn } from '@/utils/Helpers';
import { statusPillClass } from './statusSurfaces';

/**
 * A verdict as a chip: the word plus a colour dot, so the state is readable
 * without relying on colour alone.
 */
export const StatusPill = (props: { tone?: ToneInput; children: React.ReactNode }) => (
  <span
    className={cn(
      `
        inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-xs
        font-medium whitespace-nowrap
      `,
      statusPillClass(props.tone),
    )}
  >
    <span aria-hidden className="size-1.5 rounded-full bg-current" />
    {props.children}
  </span>
);
