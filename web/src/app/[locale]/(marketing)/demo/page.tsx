// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AuthLink } from '@/components/AuthLink';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { AuditCards } from '@/features/dashboard/AuditCards';
import { Card } from '@/features/dashboard/Card';
import { money } from '@/features/dashboard/money';
import { FALLBACK_MODELS, resolveEstimateParams } from '@/features/demo/estimatorParams';
import { FunnelBeacon } from '@/features/demo/FunnelBeacon';
import { SAMPLE_AUDIT } from '@/features/demo/sampleAudit';
import { SavingsEstimator } from '@/features/demo/SavingsEstimator';
import { LandingFooter } from '@/features/landing/LandingFooter';
import { LandingHeader } from '@/features/landing/LandingHeader';
import { PageHeader } from '@/features/shell/PageHeader';
import { Link } from '@/libs/I18nNavigation';
import { InferonApi } from '@/libs/InferonApi';

type DemoPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ monthly_spend?: string; model?: string; mix?: string }>;
};

export async function generateMetadata(props: DemoPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'DemoPage' });
  return { title: t('meta_title'), description: t('meta_description') };
}

export default async function DemoPage(props: DemoPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const search = await props.searchParams;
  const t = await getTranslations({ locale, namespace: 'DemoPage' });
  const api = InferonApi.fromEnv();

  const pricing = await api.publicPricing().catch(() => null);
  const models = pricing?.models.map(model => model.id) ?? FALLBACK_MODELS;
  const { spend, model, mix } = resolveEstimateParams(search, models);
  const estimate = await api.publicEstimate({ monthly_spend: spend, model, mix }).catch(() => null);
  const submitted = Boolean(search.monthly_spend || search.model || search.mix);

  return (
    <>
      <FunnelBeacon event="demo_view" />
      {submitted && <FunnelBeacon event="estimate_submit" />}
      <LandingHeader />
      <main className="mx-auto max-w-7xl px-3 pt-8 pb-16">
        <PageHeader
          title={t('title')}
          description={t('subtitle')}
          action={(
            <span className="
              inline-flex items-center gap-2 rounded-sm border border-warning/35
              bg-warning-surface px-2.5 py-1 text-xs font-medium text-warning
            "
            >
              {t('sample_badge')}
            </span>
          )}
        />

        <div className="
          mt-6 grid grid-cols-1 gap-4
          lg:grid-cols-2
        "
        >
          <Card title={t('next_title')} icon="warning" tone="warn">
            <ul className="space-y-3 text-sm">
              {[
                ['next_1', '11.92'],
                ['next_2', '9.80'],
                ['next_3', '4.27'],
              ].map(([key, amount]) => (
                <li
                  key={key}
                  className="flex items-baseline justify-between gap-3"
                >
                  <span>{t(key as 'next_1')}</span>
                  <span className="font-medium tabular-nums">{money(amount)}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card id="estimate" title={t('estimate_title')} icon="cost">
            <SavingsEstimator
              locale={locale}
              models={models}
              spend={spend}
              model={model}
              mix={mix}
              estimate={estimate}
            />
          </Card>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          <AuthLink className={buttonVariants()}>{t('cta')}</AuthLink>
          <Link href="/dashboard" className={buttonVariants({ variant: 'outline' })}>
            {t('open_dashboard')}
          </Link>
        </div>

        <div id="sample" className="mt-10">
          <div className="mb-4 flex items-center gap-3">
            <h2 className="font-heading text-xl font-semibold">{t('sample_title')}</h2>
            <span className="
              rounded-sm border border-warning/35 bg-warning-surface px-2 py-0.5
              text-xs font-medium text-warning
            "
            >
              {t('sample_badge')}
            </span>
          </div>
          <AuditCards locale={locale} data={SAMPLE_AUDIT} />
        </div>
      </main>
      <LandingFooter />
    </>
  );
}
