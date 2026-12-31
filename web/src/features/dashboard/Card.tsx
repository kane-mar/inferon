// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { IconName } from './Icon';
import type { Tone } from '@/libs/reportTone';
import { cn } from '@/utils/Helpers';
import { Icon } from './Icon';
import { StatusPill } from './StatusPill';
import { statusCardClass, statusHeaderClass } from './statusSurfaces';

export const Card = (props: {
  /** Anchor target, so an action link can land on this card (ITEM-161). */
  id?: string;
  title: string;
  /** A line icon for the section; decorative, so the title carries the meaning. */
  icon?: IconName;
  /** A section verdict tints the header and border so status reads at a glance. */
  tone?: Tone | 'unset';
  /** Optional status word shown as a chip beside the title. */
  status?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) => (
  <section
    id={props.id}
    className={cn(
      `
        overflow-hidden rounded-lg border bg-card text-card-foreground
        surface-card
      `,
      statusCardClass(props.tone),
    )}
  >
    <header
      className={cn(
        `
          flex flex-wrap items-center justify-between gap-3 border-b
          surface-depth px-5 py-3.5
        `,
        statusHeaderClass(props.tone),
      )}
    >
      <h2 className="flex items-center gap-2 font-semibold text-balance">
        {props.icon && (
          <Icon name={props.icon} size={16} className="text-muted-foreground" />
        )}
        {props.title}
      </h2>
      <div className="flex items-center gap-2">
        {props.status && <StatusPill tone={props.tone}>{props.status}</StatusPill>}
        {props.action}
      </div>
    </header>

    <div className="p-5">{props.children}</div>
  </section>
);
