// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

'use client';

import type { WebhooksResponse } from '@/libs/InferonApi';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { dateTime } from '@/libs/datetime';
import { errorMessage } from '@/libs/errors';
import { InferonApi } from '@/libs/InferonApi';
import { FIELD_INPUT } from './formStyles';

/**
 * ITEM-156: signed alert webhooks.
 *
 * A workspace owner adds an HTTPS destination, picks the signal families it
 * wants, and gets the signing secret once. The table shows the latest delivery
 * (status, HTTP code, error) so a broken receiver is visible without the log.
 */
export const WebhooksPanel = (props: { data: WebhooksResponse }) => {
  const t = useTranslations('WebhooksPanel');
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [families, setFamilies] = useState<string[]>(props.data.families);
  const [secret, setSecret] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canEdit = props.data.role === 'owner';

  const familyLabel = (family: string) => {
    switch (family) {
      case 'spend':
        return t('family_spend');
      case 'waste':
        return t('family_waste');
      case 'errors':
        return t('family_errors');
      case 'latency':
        return t('family_latency');
      case 'providers':
        return t('family_providers');
      default:
        return family;
    }
  };

  const toggle = (family: string) => {
    setFamilies(current =>
      current.includes(family)
        ? current.filter(item => item !== family)
        : [...current, family],
    );
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      router.refresh();
    } catch (cause) {
      setError(errorMessage(cause, t('error')));
    } finally {
      setBusy(false);
    }
  };

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    setOutcome(null);
    setSecret(null);
    void run(async () => {
      const created = await InferonApi.sameOrigin().createWebhook(url, families);
      setSecret(created.secret);
      setUrl('');
    });
  };

  const test = (id: string) => {
    setOutcome(null);
    void run(async () => {
      const result = await InferonApi.sameOrigin().testWebhook(id);
      setOutcome(result.ok ? t('test_ok') : t('test_failed'));
    });
  };

  return (
    <div className="space-y-6">
      {canEdit
        ? (
            <form onSubmit={add} className="flex flex-wrap items-end gap-3">
              <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm">
                <span className="text-muted-foreground">{t('url_field')}</span>
                <input
                  className={FIELD_INPUT}
                  value={url}
                  onChange={event => setUrl(event.target.value)}
                  placeholder={t('url_placeholder')}
                  required
                  type="url"
                />
              </label>
              <fieldset className="flex flex-wrap items-center gap-2 text-sm">
                <legend className="text-muted-foreground">{t('families_field')}</legend>
                {props.data.families.map(family => (
                  <label key={family} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={families.includes(family)}
                      onChange={() => toggle(family)}
                    />
                    <span>{familyLabel(family)}</span>
                  </label>
                ))}
              </fieldset>
              <Button type="submit" disabled={busy || families.length === 0}>
                {t('add')}
              </Button>
            </form>
          )
        : null}

      {secret
        ? (
            <div className="
              rounded-sm border border-warning/40 bg-warning/10 p-3 text-sm
              text-warning
            "
            >
              <div className="font-medium">{t('secret_created')}</div>
              <code className="mt-1 block break-all">{secret}</code>
              <div className="mt-1 text-xs opacity-80">{t('secret_once')}</div>
            </div>
          )
        : null}

      {outcome ? <p className="text-sm text-muted-foreground">{outcome}</p> : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      {props.data.webhooks.length === 0
        ? <p className="text-sm text-muted-foreground">{t('none')}</p>
        : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="py-2 font-medium">{t('url_field')}</th>
                    <th className="py-2 font-medium">{t('families_field')}</th>
                    <th className="py-2 font-medium">{t('last_delivery')}</th>
                    {canEdit ? <th className="py-2" /> : null}
                  </tr>
                </thead>
                <tbody>
                  {props.data.webhooks.map(webhook => (
                    <tr
                      key={webhook.id}
                      className="
                        border-b
                        last:border-0
                      "
                    >
                      <td className="max-w-72 truncate py-2 font-mono text-xs" title={webhook.url}>
                        {webhook.url}
                      </td>
                      <td className="py-2 font-mono text-xs">
                        {webhook.families.join(', ')}
                      </td>
                      <td className="py-2 text-xs">
                        {webhook.last_delivery
                          ? (
                              <span title={webhook.last_delivery.at ?? undefined}>
                                {webhook.last_delivery.status}
                                {webhook.last_delivery.http_status
                                  ? ` · ${webhook.last_delivery.http_status}`
                                  : ''}
                                {webhook.last_delivery.at
                                  ? ` · ${dateTime(webhook.last_delivery.at)}`
                                  : ''}
                              </span>
                            )
                          : '—'}
                      </td>
                      {canEdit
                        ? (
                            <td className="py-2 text-right">
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() => test(webhook.id)}
                              >
                                {t('test')}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() => void run(async () => {
                                  await InferonApi.sameOrigin().removeWebhook(webhook.id);
                                })}
                              >
                                {t('remove')}
                              </Button>
                            </td>
                          )
                        : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
    </div>
  );
};
