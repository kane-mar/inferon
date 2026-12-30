// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { StatementBasis } from '@/libs/InferonApi';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { LockBaselineButton } from '@/features/dashboard/LockBaselineButton';
import { reportDays } from '@/features/dashboard/reportWindow';
import { SavingsStatement } from '@/features/dashboard/SavingsStatement';
import { ShareAuditPanel } from '@/features/dashboard/ShareAuditPanel';
import { WindowChip } from '@/features/dashboard/WindowChip';
import { PageHeader } from '@/features/shell/PageHeader';
import { InferonApi } from '@/libs/InferonApi';
import { currentSession } from '@/libs/session';

/**
 * ITEM-159: the period savings statement — the settlement artifact for a
 * performance-priced engagement. Owner locks the baseline and mints a share
 * link; members read the same statement.
 */
export default async function StatementPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ days?: string; basis?: string }>;
}) {
  const { locale } = await props.params;
  setRequestLocale(locale);

  const session = await currentSession();
  if (!session) {
    redirect('/auth/login');
  }

  const params = await props.searchParams;
  const days = reportDays(params);
  const basis: StatementBasis = params.basis === 'unreduced_cost'
    ? 'unreduced_cost'
    : 'savings_by';
  const t = await getTranslations({ locale, namespace: 'StatementPage' });
  const api = InferonApi.fromEnv();
  const [statement, baselineInfo, shares] = await Promise.all([
    api.savingsStatement(days, basis, 0, session.cookie),
    api.savingsBaseline(session.cookie),
    api.auditShares(session.cookie),
  ]);

  return (
    <div>
      <PageHeader title={t('title')} action={<WindowChip days={days} />} />
      <SavingsStatement
        data={statement}
        exportUrl={format =>
          `/v1/dashboard/api/savings/statement?days=${days}&offset=0&basis=${basis}&format=${format}`}
        basisUrl={next =>
          `/${locale}/dashboard/statement?days=${days}&basis=${next}`}
        lock={baselineInfo.role === 'owner'
          ? <LockBaselineButton days={days} offset={0} />
          : undefined}
        share={<ShareAuditPanel data={shares} sharePath="statement" />}
      />
    </div>
  );
}
