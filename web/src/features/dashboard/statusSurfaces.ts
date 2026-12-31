// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { Tone } from '@/libs/reportTone';

export type ToneInput = Tone | 'unset' | undefined;

/** A neutral/unset verdict reads as neutral, not as a colour. */
export const statusTone = (tone: ToneInput): Tone =>
  tone === 'good' || tone === 'warn' || tone === 'bad' ? tone : 'neutral';

const CARD: Record<Tone, string> = {
  good: 'border-success/35',
  warn: 'border-warning/40',
  bad: 'border-destructive/40',
  neutral: 'border-border',
};

const HEADER: Record<Tone, string> = {
  good: 'bg-success-surface',
  warn: 'bg-warning-surface',
  bad: 'bg-destructive-surface',
  neutral: 'bg-panel/70',
};

const PILL: Record<Tone, string> = {
  good: 'border-success/30 bg-card/85 text-success',
  warn: 'border-warning/35 bg-card/85 text-warning',
  bad: 'border-destructive/35 bg-card/85 text-destructive',
  neutral: 'border-border bg-card/85 text-muted-foreground',
};

/** The border a card takes for its section's verdict. */
export const statusCardClass = (tone: ToneInput): string => CARD[statusTone(tone)];

/** The tinted header a card takes for its section's verdict. */
export const statusHeaderClass = (tone: ToneInput): string => HEADER[statusTone(tone)];

export const statusPillClass = (tone: ToneInput): string => PILL[statusTone(tone)];
