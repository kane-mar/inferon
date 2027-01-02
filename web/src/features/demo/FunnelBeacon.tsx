// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

'use client';

import { useEffect } from 'react';
import { InferonApi } from '@/libs/InferonApi';

type PublicEvent = 'landing_view' | 'demo_view' | 'estimate_submit';
type TenantEvent = 'finding_viewed';

const visitorId = (): string => {
  const key = 'inferon_visitor';
  try {
    const existing = window.localStorage.getItem(key);
    if (existing) {
      return existing;
    }
    const created = crypto.randomUUID?.() ?? `visitor-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return `visitor-${Date.now()}`;
  }
};

/** ITEM-165: one privacy-safe funnel beacon; failures are silently ignored. */
export const FunnelBeacon = (props: {
  event: PublicEvent | TenantEvent;
  auth?: boolean;
}) => {
  useEffect(() => {
    const api = InferonApi.sameOrigin();
    const ping = props.auth
      ? api.tenantEvent(props.event)
      : api.publicEvent(props.event, visitorId());
    void ping.catch(() => {});
  }, [props.auth, props.event]);

  return null;
};
