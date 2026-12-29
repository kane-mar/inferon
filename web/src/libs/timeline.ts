// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

/** ITEM-158: one short reading of an incident timeline entry (label data, not prose). */

export type TimelineEntryLike = {
  kind: string;
  model?: string | null;
  setting?: string | null;
  detail?: unknown;
};

export function summarizeTimelineEntry(entry: TimelineEntryLike): string {
  const detail = (entry.detail ?? {}) as Record<string, unknown>;
  if (entry.kind.startsWith('alert_')) {
    return String(detail.class ?? '');
  }
  if (entry.kind === 'routing_event') {
    const from = detail.from_model ? String(detail.from_model) : '';
    const to = detail.to_model ? String(detail.to_model) : '';
    const move = from && to ? `${from} → ${to}` : '';
    const reason = detail.reason ? String(detail.reason) : '';
    return [move, reason].filter(Boolean).join(' · ');
  }
  if (entry.kind.startsWith('breaker_')) {
    const after = (detail.after ?? {}) as Record<string, unknown>;
    const reason = after.reason ? String(after.reason) : '';
    const actor = detail.actor ? String(detail.actor) : '';
    return [reason, actor].filter(Boolean).join(' · ');
  }
  if (entry.kind === 'policy_version') {
    const version = detail.version != null ? `v${String(detail.version)}` : '';
    const source = detail.source ? String(detail.source) : '';
    return [version, source].filter(Boolean).join(' · ');
  }
  if (entry.setting) {
    return entry.setting;
  }
  return entry.model ?? '';
}
