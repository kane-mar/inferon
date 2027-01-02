// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { EstimateLever, SavingsEstimate } from '@/libs/InferonApi';
import { getTranslations } from 'next-intl/server';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { money } from '@/features/dashboard/money';

const LEVERS: { key: EstimateLever; label: string }[] = [
  { key: 'tier_pair', label: 'lever_tier_pair' },
  { key: 'caching', label: 'lever_caching' },
  { key: 'pruning', label: 'lever_pruning' },
  { key: 'local', label: 'lever_local' },
  { key: 'repeats', label: 'lever_repeats' },
];

/** The public estimator form and result; used by /demo and the pre-traffic dashboard. */
export const SavingsEstimator = async (props: {
  locale: string;
  models: string[];
  spend: string;
  model: string;
  mix: string;
  estimate: SavingsEstimate | null;
  days?: number;
}) => {
  const t = await getTranslations({ locale: props.locale, namespace: 'Estimator' });
  const { estimate } = props;

  return (
    <>
      <form method="get" className="space-y-3">
        {props.days !== undefined && <input type="hidden" name="days" value={props.days} />}
        <div className="
          grid gap-3
          sm:grid-cols-3
        "
        >
          <label className="block text-sm">
            <span className="text-muted-foreground">{t('spend_label')}</span>
            <input
              name="monthly_spend"
              type="number"
              min="0"
              step="10"
              defaultValue={props.spend}
              className="
                mt-1 w-full rounded-md border bg-background px-3 py-1.5 text-sm
                tabular-nums
              "
            />
          </label>
          <label className="block text-sm">
            <span className="text-muted-foreground">{t('model_label')}</span>
            <select
              name="model"
              defaultValue={props.model}
              className="
                mt-1 w-full rounded-md border bg-background px-3 py-1.5 text-sm
              "
            >
              {props.models.map(id => <option key={id} value={id}>{id}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-muted-foreground">{t('mix_label')}</span>
            <select
              name="mix"
              defaultValue={props.mix}
              className="
                mt-1 w-full rounded-md border bg-background px-3 py-1.5 text-sm
              "
            >
              <option value="small">{t('mix_small')}</option>
              <option value="mixed">{t('mix_mixed')}</option>
              <option value="tool_heavy">{t('mix_tool_heavy')}</option>
            </select>
          </label>
        </div>
        <button type="submit" className={buttonVariants({ size: 'sm' })}>
          {t('show_estimate')}
        </button>
      </form>

      {estimate
        ? (
            <div className="mt-5 rounded-lg border bg-panel/60 p-4">
              <div className="text-xs text-muted-foreground">{t('monthly_recovery')}</div>
              <div className="
                mt-1 font-heading text-3xl font-semibold tabular-nums
              "
              >
                {money(estimate.monthly_recoverable_usd)}
              </div>
              <div className="mt-1 text-sm text-muted-foreground">
                {`${t('annual_recovery')}: ${money(estimate.annual_recoverable_usd)}`}
              </div>
              <dl className="
                mt-4 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm
                sm:grid-cols-3
              "
              >
                {LEVERS.map(lever => (
                  <div
                    key={lever.key}
                    className="flex items-baseline justify-between gap-2"
                  >
                    <dt className="text-muted-foreground">
                      {t(lever.label as 'lever_tier_pair')}
                    </dt>
                    <dd className="tabular-nums">{money(estimate.levers[lever.key])}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-xs font-medium text-warning">{t('estimate_note')}</p>
            </div>
          )
        : <p className="mt-4 text-sm text-destructive">{t('estimate_error')}</p>}

      <ul className="mt-4 space-y-1 text-xs text-muted-foreground">
        <li>{t('assumption_1')}</li>
        <li>{t('assumption_2')}</li>
        <li>{t('assumption_3')}</li>
      </ul>
    </>
  );
};
