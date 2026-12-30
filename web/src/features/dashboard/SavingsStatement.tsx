// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { SavingsStatement as Statement, StatementBasis } from '@/libs/InferonApi';
import { getTranslations } from 'next-intl/server';
import { dateOnly, dateTime } from '@/libs/datetime';
import { Card } from './Card';
import { KpiCard } from './KpiCard';
import { money } from './money';

type Props = {
  data: Statement;
  /** JSON/CSV export URLs (dashboard or public token route). */
  exportUrl: (format: 'json' | 'csv') => string;
  /** Where the settlement-basis toggle points, keeping the window. */
  basisUrl: (basis: StatementBasis) => string;
  /** Owner controls, server-rendered by the dashboard page only. */
  lock?: React.ReactNode;
  share?: React.ReactNode;
  /** True on the read-only shared view (no controls). */
  readOnly?: boolean;
};

const SOURCE_KEYS = [
  ['router', 'source_router'],
  ['fallback', 'source_fallback'],
  ['cache', 'source_cache'],
  ['prune', 'source_prune'],
  ['local', 'source_local'],
] as const;

const PREVENTED_KEYS = [
  ['budget', 'source_budget'],
  ['rate_limit', 'source_rate_limit'],
  ['downgrade', 'source_downgrade'],
] as const;

const BASIS_OPTIONS: { basis: StatementBasis; key: 'basis_savings_by' | 'basis_unreduced_cost' }[] = [
  { basis: 'savings_by', key: 'basis_savings_by' },
  { basis: 'unreduced_cost', key: 'basis_unreduced_cost' },
];

/**
 * ITEM-159: the period savings statement — the settlement artifact.
 *
 * One reading order: the money, the baseline it settles against, where each
 * saving and prevention came from, the traffic that is excluded, and the rules
 * the numbers were produced under. Shared by the dashboard and the public link.
 */
export const SavingsStatement = async (props: Props) => {
  const t = await getTranslations('StatementPage');
  const { data } = props;
  const totals = data.totals;
  const settlement = data.settlement;

  return (
    <div className="space-y-6">
      <div className="
        grid gap-4
        sm:grid-cols-2
        lg:grid-cols-4
      "
      >
        <KpiCard
          label={t('spent')}
          value={money(totals.spent_usd)}
          window={data.window.days}
          icon="spend"
        />
        <KpiCard
          label={t('saved')}
          value={money(totals.saved_usd)}
          window={data.window.days}
          icon="cost"
        />
        <KpiCard
          label={t('prevented')}
          value={money(totals.prevented_usd)}
          window={data.window.days}
          icon="lock"
        />
        <KpiCard
          label={t('settlement')}
          value={money(settlement.value_usd)}
          window={data.window.days}
          icon="ok"
        />
      </div>

      <Card title={t('settlement_title')} icon="ok">
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">{t('basis_label')}</span>
            {BASIS_OPTIONS.map(option => (
              <a
                key={option.basis}
                href={props.basisUrl(option.basis)}
                className={option.basis === settlement.basis
                  ? `
                    rounded-md bg-foreground px-2 py-0.5 text-xs font-medium
                    text-background
                  `
                  : `
                    rounded-md px-2 py-0.5 text-xs text-muted-foreground
                    hover:text-foreground
                  `}
              >
                {t(option.key)}
              </a>
            ))}
          </div>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-2xl font-semibold tabular-nums">
              {money(settlement.value_usd)}
            </span>
            <span className="font-mono text-xs text-muted-foreground">
              {settlement.formula}
            </span>
          </div>
          {data.baseline && settlement.delta_usd != null
            ? (
                <p className="text-muted-foreground">
                  {t('vs_baseline')}
                  {' '}
                  <span className="font-medium text-foreground tabular-nums">
                    {money(settlement.delta_usd)}
                  </span>
                  {settlement.delta_percent && (
                    <span className="tabular-nums">{` (${settlement.delta_percent}%)`}</span>
                  )}
                  {` · ${t('baseline_value')}: ${money(settlement.baseline_value_usd)}`}
                </p>
              )
            : (
                <p className="text-muted-foreground">{t('delta_none')}</p>
              )}
          <p className="text-xs text-muted-foreground">
            {t('window_range', {
              from: dateTime(data.window.start),
              to: dateTime(data.window.end),
            })}
          </p>
        </div>
      </Card>

      <div className="
        grid gap-6
        lg:grid-cols-2
      "
      >
        <Card title={t('saved_by_title')} icon="cost">
          <table className="w-full text-sm">
            <tbody>
              {SOURCE_KEYS.map(([key, label]) => (
                <tr
                  key={key}
                  className="
                    border-b
                    last:border-0
                  "
                >
                  <th
                    scope="row"
                    className="
                      py-1.5 text-left font-normal text-muted-foreground
                    "
                  >
                    {t(label)}
                  </th>
                  <td className="py-1.5 text-right tabular-nums">
                    {money(totals.saved_by[key])}
                  </td>
                </tr>
              ))}
              <tr>
                <th scope="row" className="py-1.5 text-left font-medium">
                  {t('total')}
                </th>
                <td className="py-1.5 text-right font-medium tabular-nums">
                  {money(totals.saved_usd)}
                </td>
              </tr>
            </tbody>
          </table>
        </Card>

        <Card title={t('prevented_by_title')} icon="lock">
          <table className="w-full text-sm">
            <tbody>
              {PREVENTED_KEYS.map(([key, label]) => (
                <tr
                  key={key}
                  className="
                    border-b
                    last:border-0
                  "
                >
                  <th
                    scope="row"
                    className="
                      py-1.5 text-left font-normal text-muted-foreground
                    "
                  >
                    {t(label)}
                  </th>
                  <td className="py-1.5 text-right tabular-nums">
                    {money(totals.prevented_by[key])}
                  </td>
                </tr>
              ))}
              <tr>
                <th scope="row" className="py-1.5 text-left font-medium">
                  {t('total')}
                </th>
                <td className="py-1.5 text-right font-medium tabular-nums">
                  {money(totals.prevented_usd)}
                </td>
              </tr>
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted-foreground">{t('estimated_scope')}</p>
        </Card>
      </div>

      <Card title={t('excluded_title')} icon="audit">
        <table className="w-full text-sm">
          <tbody>
            <tr className="border-b">
              <th
                scope="row"
                className="py-1.5 text-left font-normal text-muted-foreground"
              >
                {t('requests')}
              </th>
              <td className="py-1.5 text-right tabular-nums">{totals.requests}</td>
            </tr>
            <tr className="border-b">
              <th
                scope="row"
                className="py-1.5 text-left font-normal text-muted-foreground"
              >
                {t('excluded_errors')}
              </th>
              <td className="py-1.5 text-right tabular-nums">{totals.excluded.errors}</td>
            </tr>
            <tr className="border-b">
              <th
                scope="row"
                className="py-1.5 text-left font-normal text-muted-foreground"
              >
                {t('excluded_refused')}
              </th>
              <td className="py-1.5 text-right tabular-nums">{totals.excluded.refused}</td>
            </tr>
            <tr>
              <th scope="row" className="py-1.5 text-left font-medium">
                {t('excluded_total')}
              </th>
              <td className="py-1.5 text-right font-medium tabular-nums">
                {totals.excluded.requests}
              </td>
            </tr>
          </tbody>
        </table>
        <p className="mt-3 text-xs text-muted-foreground">
          {data.stated_basis.exclusions}
        </p>
      </Card>

      <Card title={t('baseline_title')} icon="lock">
        {data.baseline
          ? (
              <div className="space-y-3 text-sm">
                <p className="text-muted-foreground">
                  {t('baseline_locked', { date: dateTime(data.baseline.locked_at) })}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('baseline_window', {
                    from: dateOnly(data.baseline.window_start),
                    to: dateOnly(data.baseline.window_end),
                  })}
                </p>
                <dl className="
                  grid gap-2
                  sm:grid-cols-2
                  lg:grid-cols-4
                "
                >
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('spent')}</dt>
                    <dd className="tabular-nums">{money(data.baseline.totals.spent_usd)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('saved')}</dt>
                    <dd className="tabular-nums">{money(data.baseline.totals.saved_usd)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('prevented')}</dt>
                    <dd className="tabular-nums">
                      {money(data.baseline.totals.prevented_usd)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('requests')}</dt>
                    <dd className="tabular-nums">{data.baseline.totals.requests}</dd>
                  </div>
                </dl>
              </div>
            )
          : (
              <div className="space-y-3 text-sm">
                <p className="text-muted-foreground">{t('baseline_none')}</p>
                {!props.readOnly && (
                  props.lock ?? (
                    <p className="text-xs text-muted-foreground">{t('member_only')}</p>
                  )
                )}
              </div>
            )}
      </Card>

      <Card title={t('basis_title')} icon="audit">
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="font-medium">{t('basis_clock')}</dt>
            <dd className="text-muted-foreground">
              {`${data.stated_basis.clock_start}: ${data.stated_basis.clock_note}`}
            </dd>
          </div>
          <div>
            <dt className="font-medium">{t('basis_pricing')}</dt>
            <dd className="text-muted-foreground">{data.stated_basis.pricing}</dd>
          </div>
          <div>
            <dt className="font-medium">{t('basis_estimated')}</dt>
            <dd className="text-muted-foreground">{data.stated_basis.estimated.join(', ')}</dd>
          </div>
          <div>
            <dt className="font-medium">{t('basis_attribution')}</dt>
            <dd className="text-muted-foreground">{data.stated_basis.attribution}</dd>
          </div>
          <div>
            <dt className="font-medium">{t('basis_currency')}</dt>
            <dd className="text-muted-foreground">
              {`${data.stated_basis.currency} · ${data.stated_basis.money_format}`}
            </dd>
          </div>
        </dl>
      </Card>

      <Card title={t('export_title')} icon="cost">
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <a className="underline underline-offset-4" href={props.exportUrl('json')}>
            {t('export_json')}
          </a>
          <a className="underline underline-offset-4" href={props.exportUrl('csv')}>
            {t('export_csv')}
          </a>
        </div>
      </Card>

      {props.share && (
        <Card title={t('share_title')} icon="lock">
          {props.share}
        </Card>
      )}
    </div>
  );
};
