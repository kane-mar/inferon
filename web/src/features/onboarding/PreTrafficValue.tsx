// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { SavingsEstimate } from '@/libs/InferonApi';
import { getTranslations } from 'next-intl/server';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { Card } from '@/features/dashboard/Card';
import { money } from '@/features/dashboard/money';
import { SampleFindingsPreview } from '@/features/demo/SampleFindingsPreview';
import { SavingsEstimator } from '@/features/demo/SavingsEstimator';
import { topControls } from '@/features/onboarding/preTraffic';
import { TestRequest } from '@/features/onboarding/TestRequest';
import { Link } from '@/libs/I18nNavigation';

/** What a zero-trace workspace sees instead of empty cards (ITEM-163). */
export const PreTrafficValue = async (props: {
  locale: string;
  models: string[];
  spend: string;
  model: string;
  mix: string;
  estimate: SavingsEstimate | null;
  hasProvider: boolean;
  canTest: boolean;
  days?: number;
}) => {
  const t = await getTranslations({ locale: props.locale, namespace: 'PreTraffic' });
  const e = await getTranslations({ locale: props.locale, namespace: 'Estimator' });
  const controls = topControls(props.estimate);

  return (
    <div className="space-y-6">
      <div className="
        grid grid-cols-1 items-start gap-4
        lg:grid-cols-2
      "
      >
        <Card id="estimate" title={t('estimate_title')} icon="cost" tone="warn">
          <p className="mb-4 text-sm text-muted-foreground">{t('subtitle')}</p>
          <SavingsEstimator
            locale={props.locale}
            models={props.models}
            spend={props.spend}
            model={props.model}
            mix={props.mix}
            estimate={props.estimate}
            days={props.days}
          />
          {props.estimate && controls.length > 0 && (
            <div className="mt-4 rounded-md border bg-panel/50 p-3">
              <div className="text-xs font-medium text-muted-foreground">{t('top_controls')}</div>
              <ol className="mt-2 space-y-1.5 text-sm">
                {controls.map((lever, index) => (
                  <li
                    key={lever}
                    className="flex items-baseline justify-between gap-3"
                  >
                    <span>{`${index + 1}. ${e(`lever_${lever}` as 'lever_tier_pair')}`}</span>
                    <span className="font-medium tabular-nums">
                      {money(props.estimate?.levers[lever])}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <div className="mt-5 flex flex-wrap items-start gap-2">
            {props.hasProvider && props.canTest
              ? <TestRequest />
              : !props.hasProvider
                  ? (
                      <Link href="/dashboard/providers" className={buttonVariants()}>
                        {t('connect_provider')}
                      </Link>
                    )
                  : null}
            <Link href="/dashboard/settings#connect" className={buttonVariants({ variant: 'outline' })}>
              {t('settings_link')}
            </Link>
          </div>
        </Card>
        <SampleFindingsPreview locale={props.locale} />
      </div>
    </div>
  );
};
