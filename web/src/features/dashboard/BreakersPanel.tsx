// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

'use client';

import type { Auth, BreakerAction, OperatorBreaker } from '@/libs/InferonApi';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/libs/errors';
import { InferonApi } from '@/libs/InferonApi';

/**
 * ITEM-157: the operator's view of every provider's circuit breaker, with the
 * manual override. A trip recorded by hand and an automatic one live in the
 * same state and the same audit trail.
 */
export const BreakersPanel = (props: { breakers: OperatorBreaker[]; auth: Auth }) => {
  const t = useTranslations('OperatorPage');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (providerId: string, action: BreakerAction) => {
    setBusy(true);
    setError(null);
    try {
      await InferonApi.fromEnv().operatorBreakerSet(providerId, action, props.auth);
      router.refresh();
    } catch (cause) {
      setError(errorMessage(cause, t('error')));
    } finally {
      setBusy(false);
    }
  };

  if (props.breakers.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('no_data')}</p>;
  }

  return (
    <div className="space-y-3">
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b text-muted-foreground">
              <th className="py-2 font-medium">{t('provider')}</th>
              <th className="py-2 font-medium">{t('tenant')}</th>
              <th className="py-2 font-medium">{t('state')}</th>
              <th className="py-2 font-medium">{t('reason')}</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {props.breakers.map(breaker => (
              <tr
                key={breaker.provider_id}
                className="
                  border-b
                  last:border-0
                "
              >
                <td className="py-2">{breaker.name}</td>
                <td className="py-2 font-mono text-xs">{breaker.tenant_id.slice(0, 8)}</td>
                <td className="py-2">
                  {t(`breaker_${breaker.state}`)}
                  {breaker.frozen ? ` · ${t('frozen')}` : ''}
                </td>
                <td className="py-2 text-xs text-muted-foreground">{breaker.last_reason ?? '—'}</td>
                <td className="py-2 text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => act(breaker.provider_id, breaker.state === 'healthy' ? 'trip' : 'clear')}
                  >
                    {breaker.state === 'healthy' ? t('breaker_trip') : t('breaker_clear')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => act(breaker.provider_id, breaker.frozen ? 'unfreeze' : 'freeze')}
                  >
                    {breaker.frozen ? t('breaker_unfreeze') : t('breaker_freeze')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
