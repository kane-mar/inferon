// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

'use client';

import type { TestRequestResult } from '@/libs/InferonApi';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { money } from '@/features/dashboard/money';
import { formatMs } from '@/libs/dashboardMetrics';
import { errorMessage } from '@/libs/errors';
import { Link } from '@/libs/I18nNavigation';
import { InferonApi } from '@/libs/InferonApi';

/** ITEM-164: one real capped request through the proxy, then its recorded reading. */
export const TestRequest = () => {
  const t = useTranslations('TestRequest');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TestRequestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await InferonApi.sameOrigin().onboardingTestRequest();
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setResult(response);
    } catch (cause) {
      setError(errorMessage(cause, t('failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <Button type="button" size="sm" disabled={busy} onClick={send}>
        {busy ? t('sending') : t('send')}
      </Button>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {result?.ok && (
        <div className="
          rounded-lg border border-success/30 bg-success-surface p-4 text-sm
        "
        >
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-muted-foreground">{t('recorded')}</dt>
              <dd className="font-medium tabular-nums">{money(result.trace.cost_usd)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-muted-foreground">{t('model')}</dt>
              <dd className="truncate font-mono text-xs">{result.trace.model}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-muted-foreground">{t('latency')}</dt>
              <dd className="tabular-nums">{formatMs(result.trace.latency_ms)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-muted-foreground">{t('tokens')}</dt>
              <dd className="tabular-nums">
                {`${result.trace.prompt_tokens} / ${result.trace.completion_tokens}`}
              </dd>
            </div>
          </dl>

          {result.findings.map(finding => (
            <div key={finding.suggested_model} className="mt-3 border-t pt-3">
              <div className="font-medium">{t('finding_cheaper')}</div>
              <div className="text-muted-foreground">
                {`${t('suggested')}: ${finding.suggested_model}`}
              </div>
              <div className="tabular-nums">
                {`${money(finding.saved_per_1000_calls_usd)} ${t('per_1000')}`}
              </div>
            </div>
          ))}
          {result.findings.length === 0 && (
            <p className="mt-3 border-t pt-3 text-muted-foreground">{t('no_single_finding')}</p>
          )}

          <ul className="
            mt-3 space-y-1 border-t pt-3 text-xs text-muted-foreground
          "
          >
            {result.collecting.map(item => (
              <li key={item.kind}>
                {item.kind === 'repeats'
                  ? `${t('collecting_repeats')}: ${t('calls_left', { count: item.remaining ?? 0 })}`
                  : t('collecting_cache')}
              </li>
            ))}
          </ul>
          <Link
            href="/dashboard"
            className="
              mt-3 inline-block text-sm text-primary underline-offset-4
              hover:underline
            "
          >
            {t('open_dashboard')}
          </Link>
        </div>
      )}
    </div>
  );
};
