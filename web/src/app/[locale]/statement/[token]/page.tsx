// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { StatementBasis } from '@/libs/InferonApi';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { SavingsStatement } from '@/features/dashboard/SavingsStatement';
import { WindowChip } from '@/features/dashboard/WindowChip';
import { PageHeader } from '@/features/shell/PageHeader';
import { InferonApi } from '@/libs/InferonApi';

const WINDOWS = [7, 30, 90] as const;

/**
 * ITEM-159: the public, read-only savings statement behind a share token. No
 * session: the token resolves to the tenant server-side, and the artifact is
 * aggregates and a frozen baseline only.
 */
export default async function PublicStatementPage(props: {
  params: Promise<{ locale: string; token: string }>;
  searchParams: Promise<{ days?: string; basis?: string }>;
}) {
  const { locale, token } = await props.params;
  setRequestLocale(locale);

  const params = await props.searchParams;
  const requested = Number(params.days);
  const days = (WINDOWS as readonly number[]).includes(requested) ? requested : 30;
  const basis: StatementBasis = params.basis === 'unreduced_cost'
    ? 'unreduced_cost'
    : 'savings_by';
  const t = await getTranslations({ locale, namespace: 'StatementPage' });
  const statement = await InferonApi.fromEnv()
    .publicSavingsStatement(token, days, basis)
    .catch(() => null);

  if (!statement) {
    return (
      <main className="mx-auto max-w-xl p-10 text-center">
        <h1 className="text-2xl font-semibold">{t('invalid_title')}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t('invalid_text')}</p>
      </main>
    );
  }

  return (
    <main className="
      mx-auto max-w-5xl p-6
      lg:p-10
    "
    >
      <PageHeader
        title={t('public_title')}
        description={t('public_text')}
        action={<WindowChip days={days} />}
      />
      <SavingsStatement
        readOnly
        data={statement}
        exportUrl={format =>
          `/v1/public/savings/statement/${token}?days=${days}&basis=${basis}&format=${format}`}
        basisUrl={next => `/${locale}/statement/${token}?days=${days}&basis=${next}`}
      />
    </main>
  );
}
