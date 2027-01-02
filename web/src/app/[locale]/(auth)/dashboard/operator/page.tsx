// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { OperatorGuard } from '@/libs/InferonApi';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { Adaptation } from '@/features/dashboard/Adaptation';
import { BreakersPanel } from '@/features/dashboard/BreakersPanel';
import { Card } from '@/features/dashboard/Card';
import { Empty } from '@/features/dashboard/Empty';
import { KpiCard } from '@/features/dashboard/KpiCard';
import { money } from '@/features/dashboard/money';
import { WindowChip } from '@/features/dashboard/WindowChip';
import { PageHeader } from '@/features/shell/PageHeader';
import { dateTime } from '@/libs/datetime';
import { InferonApi } from '@/libs/InferonApi';
import { guardOutcomeKeys } from '@/libs/labels';
import { currentSession } from '@/libs/session';
import { summarizeTimelineEntry } from '@/libs/timeline';

/**
 * Guard outcomes from the aggregate: flushed = guarded minus the two fallback
 * outcomes (never negative).
 */
const guardOutcomes = (guard: OperatorGuard) => [
  {
    outcome: 'flushed',
    requests: Math.max(
      0,
      guard.guarded_requests - guard.fallback_requests - guard.fallback_failed,
    ),
  },
  { outcome: 'fallback', requests: guard.fallback_requests },
  { outcome: 'fallback_failed', requests: guard.fallback_failed },
];

const kindKeys = new Set([
  'alert_fired',
  'alert_cleared',
  'breaker_tripped',
  'breaker_cleared',
  'breaker_half_open',
  'config_change',
  'routing_event',
]);

type OperatorPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ days?: string }>;
};

export default async function OperatorPage(props: OperatorPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);

  const session = await currentSession();
  if (!session) {
    redirect('/auth/login');
  }
  if (!session.me.is_operator) {
    redirect('/dashboard');
  }

  const days = (await props.searchParams).days === '7' ? 7 : 30;
  const t = await getTranslations({
    locale,
    namespace: 'OperatorPage',
  });
  // ITEM-125: an outcome is a sentence. The stored value stays as the hint.
  const outcomes = await getTranslations({ locale, namespace: 'Outcome' });
  const api = InferonApi.fromEnv();
  const auth = { cookie: session.cookie };
  const [summary, tenants, guard, alerts, activation, evolution, breakers, incidents, slo] = await Promise.all([
    api.operatorSummary(days, auth),
    api.operatorTenants(days, auth),
    api.operatorGuard(days, auth),
    api.operatorAlerts(days, auth),
    api.operatorActivation(days, auth),
    api.operatorEvolution(auth),
    api.operatorBreakers(auth),
    api.operatorIncidents(days, auth),
    api.operatorSlo(days, auth),
  ]);
  const kindLabel = (kind: string) => {
    const key = `kind_${kind}` as Parameters<typeof t>[0];
    return kindKeys.has(kind) ? t(key) : kind;
  };
  const sloVerdict = (row: (typeof slo.workspaces)[number]) => {
    if (!row.sample_ok) {
      return t('slo_insufficient');
    }
    return row.met ? t('slo_met') : t('slo_breached');
  };

  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <PageHeader
          title={t('title_bar')}
        />
        <WindowChip days={days} />
      </div>

      <div className="
        grid grid-cols-1 gap-3
        sm:grid-cols-3
      "
      >
        <KpiCard label={t('requests')} icon="activity" value={String(summary.requests)} unit={t('requests_unit')} window={days} />
        <KpiCard label={t('errors')} icon="warning" value={String(summary.errors)} unit={t('requests_unit')} window={days} />
        <KpiCard label={t('total_cost')} icon="cost" value={money(summary.total_cost_usd)} window={days} />
      </div>

      <div className="
        mt-4 grid grid-cols-1 gap-4
        lg:grid-cols-2
      "
      >
        <Adaptation tenants={tenants.tenants} auth={auth} />

        <Card title={t('engagement')} icon="activity">
          <div className="
            grid grid-cols-2 gap-3
            sm:grid-cols-4
          "
          >
            <KpiCard label={t('active_tenants')} icon="store" value={String(activation.active_tenants)} />
            <KpiCard label={t('active_keys')} icon="lock" value={String(activation.active_keys)} />
            <KpiCard
              label={t('requests_per_dev')}
              icon="activity"
              value={
                activation.requests_per_active_tenant == null
                  ? '—'
                  : activation.requests_per_active_tenant.toFixed(1)
              }
            />
            <KpiCard label={t('signups')} icon="up" value={String(activation.signups)} />
          </div>
        </Card>

        <Card title={t('funnel')} icon="layers">
          <ul className="text-sm">
            {([
              [t('signed_up'), activation.funnel.signed_up],
              [t('created_provider'), activation.funnel.created_provider],
              [t('first_request'), activation.funnel.first_request],
              [t('returned'), activation.funnel.returned],
            ] as const).map(([label, count]) => (
              <li
                key={label}
                className="
                  flex justify-between border-b py-2
                  last:border-0
                "
              >
                <span className="text-muted-foreground">{label}</span>
                <span className="tabular-nums">{count}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="
        mt-4 grid grid-cols-1 gap-4
        lg:grid-cols-2
      "
      >
        <Card title={t('value_funnel')} icon="activity">
          <ul className="text-sm">
            {([
              [t('landing_views'), activation.value_funnel.counts.landing_views, null],
              [t('demo_views'), activation.value_funnel.counts.demo_views, activation.value_funnel.rates.demo_per_view],
              [t('estimate_submits'), activation.value_funnel.counts.estimate_submits, activation.value_funnel.rates.estimate_per_demo],
              [t('signups'), activation.value_funnel.counts.signups, null],
              [t('created_provider'), activation.value_funnel.counts.created_provider, activation.value_funnel.rates.provider_per_signup],
              [t('first_request'), activation.value_funnel.counts.first_request, activation.value_funnel.rates.request_per_provider],
              [t('finding_views'), activation.value_funnel.counts.finding_views, activation.value_funnel.rates.finding_per_request],
              [t('first_actions'), activation.value_funnel.counts.first_actions, activation.value_funnel.rates.action_per_finding],
            ] as const).map(([label, count, rate]) => (
              <li
                key={label}
                className="
                  flex justify-between border-b py-2
                  last:border-0
                "
              >
                <span className="text-muted-foreground">{label}</span>
                <span className="tabular-nums">
                  {count}
                  {rate != null && (
                    <span className="ml-2 text-muted-foreground">{`${Math.round(rate * 100)}%`}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            {`${t('excluded_tenants')}: ${activation.excluded_unowned_tenants}`}
          </p>
        </Card>

        <Card title={t('time_to_value')} icon="latency">
          {activation.time_to_value.workspaces === 0
            ? <Empty label={t('no_value_data')} />
            : (
                <ul className="text-sm">
                  {([
                    [t('signup_to_request'), activation.time_to_value.signup_to_request_secs],
                    [t('provider_to_request'), activation.time_to_value.provider_to_request_secs],
                    [t('signup_to_finding'), activation.time_to_value.signup_to_finding_secs],
                  ] as const).map(([label, secs]) => (
                    <li
                      key={label}
                      className="
                        flex justify-between border-b py-2
                        last:border-0
                      "
                    >
                      <span className="text-muted-foreground">{label}</span>
                      <span className="tabular-nums">
                        {secs == null ? '—' : `${Math.round(secs)} s`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
        </Card>
      </div>

      <div className="
        mt-4 grid grid-cols-1 gap-4
        lg:grid-cols-2
      "
      >
        <Card title={t('tenants')} icon="store">
          {tenants.tenants.length === 0
            ? (
                <Empty label={t('no_data')} />
              )
            : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-card">
                      <tr className="border-b text-muted-foreground">
                        <th className="py-2 font-medium">{t('tenant')}</th>
                        <th className="py-2 font-medium">{t('requests')}</th>
                        <th className="py-2 font-medium">{t('errors')}</th>
                        <th className="py-2 font-medium">{t('cost')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tenants.tenants.map(tenant => (
                        <tr
                          key={tenant.tenant_id}
                          className="
                            border-b
                            last:border-0
                          "
                        >
                          <td className="py-2 font-mono text-xs">{tenant.tenant_id}</td>
                          <td className="py-2 tabular-nums">{tenant.requests}</td>
                          <td className="py-2 tabular-nums">{tenant.errors}</td>
                          <td className="py-2 tabular-nums">{money(tenant.cost_usd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
        </Card>

        <Card title={t('guard')} icon="quality">
          {guard.guarded_requests === 0
            ? (
                <Empty label={t('no_data')} />
              )
            : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-card">
                      <tr className="border-b text-muted-foreground">
                        <th className="py-2 font-medium">{t('outcome')}</th>
                        <th className="py-2 font-medium">{t('requests')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {guardOutcomes(guard).map(outcome => (
                        <tr
                          key={outcome.outcome}
                          className="
                            border-b
                            last:border-0
                          "
                        >
                          <td className="py-2">
                            {(() => {
                              const key = guardOutcomeKeys(outcome.outcome);
                              if (!key) {
                                return outcome.outcome;
                              }
                              return (
                                <div>
                                  <div>{outcomes(key)}</div>
                                  <code className="
                                    text-xs text-muted-foreground
                                  "
                                  >
                                    {outcome.outcome}
                                  </code>
                                </div>
                              );
                            })()}
                          </td>
                          <td className="py-2 tabular-nums">{outcome.requests}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
        </Card>
      </div>

      <div className="mt-6">
        <Card title={t('alerts')} icon="warning">
          {alerts.alerts.length === 0
            ? (
                <Empty label={t('no_data')} />
              )
            : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-card">
                      <tr className="border-b text-muted-foreground">
                        <th className="py-2 font-medium">{t('tenant')}</th>
                        <th className="py-2 font-medium">{t('class')}</th>
                        <th className="py-2 font-medium">{t('status_label')}</th>
                        <th className="py-2 font-medium">{t('first_fired')}</th>
                        <th className="py-2 font-medium">{t('last_fired')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {alerts.alerts.map(alert => (
                        <tr
                          key={`${alert.tenant_id}-${alert.class}-${alert.first_fired_at}`}
                          className="
                            border-b
                            last:border-0
                          "
                        >
                          <td className="py-2 font-mono text-xs">{alert.tenant_id}</td>
                          <td className="py-2">
                            {alert.provider_name ?? alert.class}
                          </td>
                          <td className="py-2">{alert.status}</td>
                          <td className="py-2">
                            <span title={alert.first_fired_at}>
                              {dateTime(alert.first_fired_at)}
                            </span>
                          </td>
                          <td className="py-2">
                            <span title={alert.last_fired_at}>
                              {dateTime(alert.last_fired_at)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
        </Card>

        <Card title={t('evolution')} icon="layers">
          {evolution.jobs.length === 0
            ? (
                <Empty label={t('no_data')} />
              )
            : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-card">
                      <tr className="border-b text-muted-foreground">
                        <th className="py-2 font-medium">{t('tenant')}</th>
                        <th className="py-2 font-medium">{t('adapter')}</th>
                        <th className="py-2 font-medium">{t('state')}</th>
                        <th className="py-2 font-medium">{t('fallback_rate')}</th>
                        <th className="py-2 font-medium">{t('detected_at')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {evolution.jobs.map(job => (
                        <tr
                          key={job.id}
                          className="
                            border-b
                            last:border-0
                          "
                        >
                          <td className="py-2 font-mono text-xs">{job.tenant_id}</td>
                          <td className="py-2">{job.adapter}</td>
                          <td className="py-2">{job.state}</td>
                          <td className="py-2">
                            {job.evidence.rate === undefined
                              ? '—'
                              : `${(job.evidence.rate * 100).toFixed(1)}%`}
                          </td>
                          <td className="py-2">
                            <span title={job.created_at}>
                              {dateTime(job.created_at)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
        </Card>
      </div>
      <div className="
        mt-4 grid grid-cols-1 gap-4
        lg:grid-cols-2
      "
      >
        <Card title={t('breakers')} icon="warning">
          <BreakersPanel breakers={breakers.breakers} auth={auth} />
        </Card>

        <Card title={t('slo')} icon="quality">
          {slo.workspaces.length === 0
            ? (
                <Empty label={t('no_data')} />
              )
            : (
                <div className="overflow-x-auto">
                  <p className="mb-2 text-xs text-muted-foreground">{t('slo_basis')}</p>
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-card">
                      <tr className="border-b text-muted-foreground">
                        <th className="py-2 font-medium">{t('tenant')}</th>
                        <th className="py-2 font-medium">{t('requests')}</th>
                        <th className="py-2 font-medium">{t('error_rate')}</th>
                        <th className="py-2 font-medium">{t('error_budget')}</th>
                        <th className="py-2 font-medium">{t('slo_p95')}</th>
                        <th className="py-2 font-medium">{t('state')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {slo.workspaces.map(row => (
                        <tr
                          key={row.tenant_id}
                          className="
                            border-b
                            last:border-0
                          "
                        >
                          <td className="py-2 font-mono text-xs">{row.tenant_id.slice(0, 8)}</td>
                          <td className="py-2 tabular-nums">{row.requests}</td>
                          <td className="py-2 tabular-nums">
                            {(row.error_rate * 100).toFixed(2)}
                            %
                          </td>
                          <td className="py-2 tabular-nums">{row.error_budget_remaining}</td>
                          <td className="py-2 tabular-nums">
                            {row.small_p95_ttft_ms == null
                              ? '—'
                              : `${Math.round(row.small_p95_ttft_ms)} ms`}
                          </td>
                          <td className="py-2">{sloVerdict(row)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
        </Card>
      </div>

      <div className="mt-6">
        <Card title={t('incidents')} icon="activity">
          {incidents.timeline.length === 0
            ? (
                <Empty label={t('no_data')} />
              )
            : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-card">
                      <tr className="border-b text-muted-foreground">
                        <th className="py-2 font-medium">{t('at')}</th>
                        <th className="py-2 font-medium">{t('kind')}</th>
                        <th className="py-2 font-medium">{t('tenant')}</th>
                        <th className="py-2 font-medium">{t('detail')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {incidents.timeline.map(entry => (
                        <tr
                          key={`${entry.at}-${entry.kind}-${entry.tenant_id}-${entry.model ?? ''}-${entry.setting ?? ''}-${JSON.stringify(entry.detail)}`}
                          className="
                            border-b
                            last:border-0
                          "
                        >
                          <td className="py-2 whitespace-nowrap">
                            <span title={entry.at}>{dateTime(entry.at)}</span>
                          </td>
                          <td className="py-2">{kindLabel(entry.kind)}</td>
                          <td className="py-2 font-mono text-xs">{entry.tenant_id.slice(0, 8)}</td>
                          <td className="py-2 font-mono text-xs">{summarizeTimelineEntry(entry)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
        </Card>
      </div>

    </>
  );
}
