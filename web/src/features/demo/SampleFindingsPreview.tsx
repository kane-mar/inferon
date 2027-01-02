// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import { getTranslations } from 'next-intl/server';
import { Card } from '@/features/dashboard/Card';
import { money } from '@/features/dashboard/money';
import { Link } from '@/libs/I18nNavigation';
import { SAMPLE_AUDIT } from './sampleAudit';

/** Clearly-labelled sample findings, for a workspace before its first trace. */
export const SampleFindingsPreview = async (props: { locale: string }) => {
  const t = await getTranslations({ locale: props.locale, namespace: 'PreTraffic' });
  const rows = [
    ['preview_over', SAMPLE_AUDIT.waste.over_provisioned?.savings_est_usd ?? '0'],
    ['preview_misuse', SAMPLE_AUDIT.waste.model_misuse?.savings_est_usd ?? '0'],
    ['preview_repeats', SAMPLE_AUDIT.repeats.wasted_usd],
  ] as const;

  return (
    <Card title={t('preview_title')} icon="warning" tone="warn" status={t('preview_badge')}>
      <ul className="space-y-3 text-sm">
        {rows.map(([key, amount]) => (
          <li key={key} className="flex items-baseline justify-between gap-3">
            <span>{t(key)}</span>
            <span className="font-medium tabular-nums">{money(amount)}</span>
          </li>
        ))}
      </ul>
      <Link
        href="/demo#sample"
        className="
          mt-4 inline-block text-sm text-primary underline-offset-4
          hover:underline
        "
      >
        {t('preview_link')}
      </Link>
    </Card>
  );
};
