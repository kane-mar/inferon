// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { AuditData } from '@/features/dashboard/AuditCards';
import type { SpendBreakdownRow } from '@/features/dashboard/SpendBreakdown';
import type { ChartMetric } from '@/libs/dashboardMetrics';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { AuditCards } from '@/features/dashboard/AuditCards';
import { Card } from '@/features/dashboard/Card';
import { Empty } from '@/features/dashboard/Empty';
import { HideZeroCheckbox } from '@/features/dashboard/HideZeroCheckbox';
import { KpiCard } from '@/features/dashboard/KpiCard';
import { money } from '@/features/dashboard/money';
import { ShareBar } from '@/features/dashboard/OutcomeBar';
import { CELL, HEAD_LEFT, HEAD_RIGHT } from '@/features/dashboard/reportFormat';
import { reportDays } from '@/features/dashboard/reportWindow';
import { ShareAuditPanel } from '@/features/dashboard/ShareAuditPanel';
import { SpendBreakdown } from '@/features/dashboard/SpendBreakdown';
import { UsageChart } from '@/features/dashboard/UsageChart';
import { WindowChip } from '@/features/dashboard/WindowChip';
import { FunnelBeacon } from '@/features/demo/FunnelBeacon';
import { SampleFindingsPreview } from '@/features/demo/SampleFindingsPreview';
import { showsPreTraffic } from '@/features/onboarding/preTraffic';
import { PageHeader } from '@/features/shell/PageHeader';
import { CHART_METRICS, formatCompact, formatInt, spendRows } from '@/libs/dashboardMetrics';
import { InferonApi } from '@/libs/InferonApi';
import { share } from '@/libs/segments';
import { currentSession } from '@/libs/session';

/**
 * The bill (ITEM-142): what it cost, and what was avoidable.
 *
 * Spend and the cost audit used to be two tabs, which asked the customer to know
 * that "what did we spend" and "where did it leak" are one question. The buying
 * trigger for this product is a bill that jumped, so they are one page: the
 * breakdown first, then the findings, each with its dollar figure and the control
 * that changes it.
 */
export default async function SpendReportPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ days?: string; hide_zero?: string; metric?: string }>;
}) {
  const { locale } = await props.params;
  setRequestLocale(locale);

  const session = await currentSession();
  if (!session) {
    redirect('/auth/login');
  }

  const params = await props.searchParams;
  const days = reportDays(params);
  const hideZero = params.hide_zero === '1';
  const metric: ChartMetric = (CHART_METRICS as readonly string[]).includes(params.metric ?? '')
    ? (params.metric as ChartMetric)
    : 'requests';
  const usage = await getTranslations({ locale, namespace: 'UsageChart' });
  const t = await getTranslations({ locale, namespace: 'DashboardIndexPage' });
  const heading = await getTranslations({ locale, namespace: 'SpendReportPage' });
  const auditCopy = await getTranslations({ locale, namespace: 'AuditPage' });
  const api = InferonApi.fromEnv();

  // ITEM-103: the unit of work — what one client transaction costs — is a spend
  // question, so it lives here rather than beside the latency numbers.
  // ITEM-142: the audit's inputs come with them: one page, one window, one fetch.
  const [byModel, byProvider, byKey, byPrompt, keys, sessions, summary, waste, repeats, quality, shares, series]
    = await Promise.all([
      api.byModel(days, session.cookie),
      api.byProvider(days, 0, session.cookie),
      api.byKey(days, 0, session.cookie),
      api.byPrompt(days, 10, session.cookie),
      api.keys(session.cookie),
      api.sessions(days, session.cookie),
      api.summary(days, 0, session.cookie),
      api.waste(days, session.cookie),
      api.repeats(days, session.cookie),
      api.quality(days, session.cookie),
      api.auditShares(session.cookie),
      api.timeseries(days, 0, session.cookie),
    ]);

  if (showsPreTraffic(summary.requests)) {
    return (
      <>
        <PageHeader
          title={heading('title_bar')}
          action={<WindowChip days={days} />}
        />
        <div className="mt-6">
          <SampleFindingsPreview locale={locale} />
        </div>
      </>
    );
  }

  const overall = quality.overall;
  const topModel = byModel.models[0];
  const topProvider = byProvider.providers[0];
  const topKey = byKey.keys[0];
  const audit: AuditData = {
    requests: summary.requests,
    cost: summary.total_cost_usd,
    savings: {
      total: summary.total_savings_usd,
      router: summary.router_savings_usd,
      fallback: summary.fallback_savings_usd,
      cache: summary.cache_savings_usd,
      affinity: summary.cache_affinity_requests,
    },
    waste,
    repeats,
    top: {
      model: topModel ? { name: topModel.model, cost: topModel.cost_usd } : undefined,
      provider: topProvider
        ? { name: topProvider.name, cost: topProvider.cost_usd }
        : undefined,
      key: topKey ? { name: topKey.label, cost: topKey.cost_usd } : undefined,
    },
    quality: {
      errorRate: overall.error_rate,
      truncatedRate: overall.truncated_rate,
      guardFallbackRate: overall.guard_fallback_rate,
      topFailure: Object.entries(overall.errors_by_class).sort((a, b) => b[1] - a[1])[0],
    },
  };

  const models = spendRows(byModel.models, hideZero);
  const providers = spendRows(byProvider.providers, hideZero);
  const keySource = spendRows(byKey.keys, hideZero);
  const canEdit = keys.role === 'owner';

  const providerRows: SpendBreakdownRow[] = providers.map(provider => ({
    id: provider.provider_id,
    label: provider.name,
    meta: provider.kind === 'shared' ? undefined : provider.kind,
    costUsd: provider.cost_usd,
    previousCostUsd: null,
    requests: provider.requests,
    tokens: provider.prompt_tokens + provider.completion_tokens,
    limitCents: provider.spend_limit_cents,
    errorRate: provider.error_rate,
    p95Ms: provider.ttft_p95_ms,
  }));

  const keyRows: SpendBreakdownRow[] = keySource.map(key => ({
    id: key.key_id,
    label: key.label,
    costUsd: key.cost_usd,
    previousCostUsd: null,
    requests: key.requests,
    tokens: key.prompt_tokens + key.completion_tokens,
    limitCents: key.spend_limit_cents,
    rpmLimit: key.rpm_limit,
    tpmLimit: key.tpm_limit,
  }));

  return (
    <>
      <FunnelBeacon event="finding_viewed" auth />
      <PageHeader
        title={heading('title_bar')}
        action={(
          <div className="flex items-center gap-3">
            <Suspense fallback={null}>
              <HideZeroCheckbox checked={hideZero} label={t('hide_zero')} />
            </Suspense>
            <WindowChip days={days} />
          </div>
        )}
      />

      {/* ITEM-148: the page opened straight into five stacked cards. The three
          numbers it exists to answer come first, then the breakdown. */}
      <div className="
        mt-6 grid grid-cols-2 gap-3
        lg:grid-cols-4
      "
      >
        <KpiCard
          label={t('spent')}
          icon="cost"
          value={money(summary.total_cost_usd)}
          window={days}
        />
        <KpiCard
          label={t('requests')}
          icon="activity"
          value={formatInt(summary.requests)}
          window={days}
        />
        <KpiCard
          label={heading('transactions_p50')}
          icon="latency"
          value={money(sessions.distribution.p50_cost_usd)}
          window={days}
        />
        <KpiCard
          label={t('saved')}
          icon="down"
          value={money(summary.value.saved_usd)}
          window={days}
        />
      </div>

      {/* ITEM-161: the five-metric usage chart (with its tabs) moved off the
          Overview onto the money and quality reports. */}
      <div className="mt-6">
        <UsageChart
          series={series}
          days={days}
          metric={metric}
          basePath="/dashboard/spend"
          measure={usage('measure')}
          labels={{
            requests: usage('requests'),
            cost: usage('cost'),
            tokens: usage('tokens'),
            ttft: usage('ttft'),
            errors: usage('errors'),
          }}
        />
      </div>

      <div className="
        mt-6 grid grid-cols-1 gap-6
        lg:grid-cols-2
      "
      >
        <Card id="by-model" title={t('by_model')} icon="cost">
          {models.length === 0
            ? <Empty label={t('no_data')} />
            : (
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-card">
                    <tr className="border-b text-muted-foreground">
                      <th className={HEAD_LEFT}>{t('model')}</th>
                      <th className={HEAD_RIGHT}>{t('requests')}</th>
                      <th className={HEAD_RIGHT}>{t('tokens')}</th>
                      <th className={HEAD_RIGHT}>{t('cached')}</th>
                      <th className={HEAD_RIGHT}>{t('cost')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {models.map(model => (
                      <tr
                        key={model.model}
                        className="
                          border-b
                          last:border-0
                        "
                      >
                        <td className="py-2">{model.model}</td>
                        <td className="py-2 text-right tabular-nums">{formatInt(model.requests)}</td>
                        <td className="py-2 text-right tabular-nums">
                          {formatCompact(model.prompt_tokens + model.completion_tokens)}
                        </td>
                        <td className="
                          py-2 text-right text-muted-foreground tabular-nums
                        "
                        >
                          {model.prompt_tokens > 0
                            ? `${Math.round((model.cached_prompt_tokens / model.prompt_tokens) * 100)}%`
                            : '—'}
                        </td>
                        <td className="py-2 text-right tabular-nums">
                          {money(model.cost_usd)}
                          <ShareBar share={share(Number(model.cost_usd), Number(summary.total_cost_usd))} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
        </Card>

        <Card id="by-provider" title={t('by_provider')} icon="store">
          {providerRows.length === 0
            ? <Empty label={t('no_data')} />
            : (
                <SpendBreakdown
                  kind="provider"
                  rows={providerRows}
                  canEdit={canEdit}
                  emptyLabel={t('no_data')}
                />
              )}
        </Card>

        <Card id="by-key" title={t('by_key')} icon="lock">
          {keyRows.length === 0
            ? <Empty label={t('no_data')} />
            : (
                <SpendBreakdown
                  kind="key"
                  rows={keyRows}
                  canEdit={canEdit}
                  emptyLabel={t('no_data')}
                />
              )}
        </Card>

        <Card id="by-prompt" title={t('by_prompt')} icon="layers">
          {byPrompt.prompts.length === 0
            ? (
                <p className="text-sm text-muted-foreground">{t('no_data')}</p>
              )
            : (
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-card">
                    <tr className="border-b text-muted-foreground">
                      <th className={HEAD_LEFT}>{t('prompt_hash')}</th>
                      <th className={HEAD_RIGHT}>{t('requests')}</th>
                      <th className={HEAD_RIGHT}>{t('prompt_tokens')}</th>
                      <th className={HEAD_RIGHT}>{t('cached')}</th>
                      <th className={HEAD_RIGHT}>{t('cost')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byPrompt.prompts.map(prompt => (
                      <tr
                        key={prompt.system_prompt_hash}
                        className="
                          border-b
                          last:border-0
                        "
                      >
                        <td className="py-2 font-mono text-xs">
                          {prompt.system_prompt_hash}
                        </td>
                        <td className="py-2 text-right tabular-nums">
                          {formatInt(prompt.requests)}
                        </td>
                        <td className="py-2 text-right tabular-nums">
                          {formatCompact(prompt.prompt_tokens)}
                        </td>
                        <td className="
                          py-2 text-right text-muted-foreground tabular-nums
                        "
                        >
                          {prompt.prompt_tokens > 0
                            ? `${Math.round((prompt.cached_prompt_tokens / prompt.prompt_tokens) * 100)}%`
                            : '—'}
                        </td>
                        <td className="py-2 text-right tabular-nums">
                          {money(prompt.cost_usd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
        </Card>
      </div>

      {/* ITEM-142: the second half of the same question — where it leaked, and
          the control that changes it. */}
      <div className="mt-6">
        <h2 className="text-lg font-semibold text-balance">{auditCopy('title_bar')}</h2>
      </div>
      <div className="mt-6">
        <AuditCards locale={locale} data={audit} />
      </div>

      {canEdit && (
        <div className="mt-6">
          <Card title={auditCopy('share_title')} icon="lock">
            <ShareAuditPanel data={shares} />
          </Card>
        </div>
      )}

      {/* The unit of work: what one client transaction actually costs. */}
      <div className="mt-6">
        <Card title={heading('transactions')} icon="activity">
          <div className="grid grid-cols-3 gap-3">
            <KpiCard
              label={heading('transactions_p50')}
              icon="latency"
              value={money(sessions.distribution.p50_cost_usd)}
              window={days}
            />
            <KpiCard
              label={heading('transactions_p95')}
              icon="latency"
              value={money(sessions.distribution.p95_cost_usd)}
              window={days}
            />
            <KpiCard
              label={heading('transactions_count')}
              icon="activity"
              value={formatInt(sessions.distribution.sessions)}
              window={days}
            />
          </div>
          {sessions.sessions.length > 0 && (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b">
                    <th className={HEAD_LEFT}>{heading('transaction')}</th>
                    <th className={HEAD_LEFT}>{heading('turns')}</th>
                    <th className={HEAD_LEFT}>{heading('models')}</th>
                    <th className={HEAD_LEFT}>{heading('cost')}</th>
                    <th className={HEAD_LEFT}>{heading('errors')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.sessions.slice(0, 5).map(row => (
                    <tr
                      key={row.session}
                      className="
                        border-b
                        last:border-0
                      "
                    >
                      <td className={`
                        ${CELL}
                        font-mono text-xs
                      `}
                      >
                        {row.session}
                      </td>
                      <td className={CELL}>{formatInt(row.turns)}</td>
                      <td className={CELL}>{formatInt(row.models)}</td>
                      <td className={CELL}>{money(row.cost_usd)}</td>
                      <td className={CELL}>{formatInt(row.errors)}</td>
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
