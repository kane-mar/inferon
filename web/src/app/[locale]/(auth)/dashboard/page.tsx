// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { NextAction, VerdictTone } from '@/libs/dashboardDecision';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { Card } from '@/features/dashboard/Card';
import { Empty } from '@/features/dashboard/Empty';
import { KpiCard } from '@/features/dashboard/KpiCard';
import { money } from '@/features/dashboard/money';
import { ShareBar } from '@/features/dashboard/OutcomeBar';
import { reportDays } from '@/features/dashboard/reportWindow';
import { SpentSavedChart } from '@/features/dashboard/SpentSavedChart';
import { WindowChip } from '@/features/dashboard/WindowChip';
import { FALLBACK_MODELS, resolveEstimateParams } from '@/features/demo/estimatorParams';
import { showsPreTraffic } from '@/features/onboarding/preTraffic';
import { PreTrafficValue } from '@/features/onboarding/PreTrafficValue';
import { PageHeader } from '@/features/shell/PageHeader';
import { actionStepVariant, nextActions, safetyVerdicts, topDrivers, worstTone } from '@/libs/dashboardDecision';
import {
  centsToUsd,
  errorRatePct,
  formatInt,
  formatMs,
  moneyDeltaPct,
  spentSavedSeries,
} from '@/libs/dashboardMetrics';
import { dateTime } from '@/libs/datetime';
import { Link } from '@/libs/I18nNavigation';
import { InferonApi } from '@/libs/InferonApi';
import { metricTone, THRESHOLDS, toneText } from '@/libs/reportTone';
import { currentSession } from '@/libs/session';
import { summarizeTimelineEntry } from '@/libs/timeline';

/** The timeline kinds a workspace feed can contain, and their label keys. */
const KIND_KEYS = [
  'alert_fired',
  'alert_cleared',
  'breaker_tripped',
  'breaker_cleared',
  'breaker_half_open',
  'config_change',
  'routing_event',
  'policy_version',
] as const;

const STATUS_KEY: Record<VerdictTone, 'status_good' | 'status_warn' | 'status_bad' | 'status_neutral' | 'status_unset'> = {
  good: 'status_good',
  warn: 'status_warn',
  bad: 'status_bad',
  neutral: 'status_neutral',
  unset: 'status_unset',
};

const FEED_LIMIT = 8;

type AdviceKey
  = | 'advice_errors' | 'advice_latency' | 'advice_breaker' | 'advice_budget' | 'advice_keys'
    | 'advice_waste_tier_pair' | 'advice_waste_cache_miss'
    | 'advice_lint_duplicate_turns' | 'advice_lint_duplicate_turns_pruned'
    | 'advice_lint_oversized_schema' | 'advice_lint_boilerplate'
    | 'advice_lint_repeated_system_prompt';

type CtaKey
  = | 'cta_errors' | 'cta_latency' | 'cta_breaker' | 'cta_budget' | 'cta_keys'
    | 'cta_waste' | 'cta_waste_cache_miss' | 'cta_lint' | 'cta_lint_pruned'
    | 'cta_lint_payloads' | 'cta_lint_repeated_system_prompt';

/** What to do about one action: the instruction, not just the destination. */
const adviceKey = (action: NextAction): AdviceKey => {
  switch (action.kind) {
    case 'errors':
      return 'advice_errors';
    case 'latency':
      return 'advice_latency';
    case 'breaker':
      return 'advice_breaker';
    case 'budget':
      return 'advice_budget';
    case 'keys':
      return 'advice_keys';
    case 'waste':
      return action.cause === 'cache_miss_system_prompt'
        ? 'advice_waste_cache_miss'
        : 'advice_waste_tier_pair';
    case 'lint':
      switch (action.cause) {
        case 'repeated_system_prompt':
          return 'advice_lint_repeated_system_prompt';
        case 'oversized_schema':
          return 'advice_lint_oversized_schema';
        case 'boilerplate':
          return 'advice_lint_boilerplate';
        case 'duplicate_turns_pruned':
          return 'advice_lint_duplicate_turns_pruned';
        case 'duplicate_turns':
          return 'advice_lint_duplicate_turns';
        default:
          return 'advice_lint_boilerplate';
      }
  }
};

/** The button names the control it opens. */
const ctaKey = (action: NextAction): CtaKey => {
  switch (action.kind) {
    case 'errors':
      return 'cta_errors';
    case 'latency':
      return 'cta_latency';
    case 'breaker':
      return 'cta_breaker';
    case 'budget':
      return 'cta_budget';
    case 'keys':
      return 'cta_keys';
    case 'waste':
      return action.cause === 'cache_miss_system_prompt' ? 'cta_waste_cache_miss' : 'cta_waste';
    case 'lint':
      switch (action.cause) {
        case 'repeated_system_prompt':
          return 'cta_lint_repeated_system_prompt';
        case 'duplicate_turns':
          return 'cta_lint';
        case 'duplicate_turns_pruned':
          return 'cta_lint_pruned';
        default:
          return 'cta_lint_payloads';
      }
  }
};

type DashboardIndexPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ days?: string; monthly_spend?: string; model?: string; mix?: string }>;
};

/**
 * ITEM-161: the Overview as a one-page decision summary.
 *
 * Four bands: the verdict (safe? what did it cost and save? is quality good?),
 * "Do this next" (ranked, priced actions linked to their control), where the
 * money goes (top drivers and the spent-vs-saved trend), and what changed.
 * A number earns its place with a target, a change or an action; the full
 * metric reports live on the Bill and Quality pages.
 */
export default async function DashboardIndexPage(props: DashboardIndexPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);

  const session = await currentSession();
  if (!session) {
    redirect('/auth/login');
  }

  const search = await props.searchParams;
  const days = reportDays(search);
  const t = await getTranslations({ locale, namespace: 'DashboardIndexPage' });
  const api = InferonApi.fromEnv();
  // Each report's failure costs its own band, never the page (AC6).
  const [
    summary,
    previous,
    series,
    quality,
    waste,
    payloads,
    config,
    keys,
    providers,
    byModel,
    changes,
  ] = await Promise.all([
    api.summary(days, 0, session.cookie).catch(() => null),
    api.summary(days, days, session.cookie).catch(() => null),
    api.timeseries(days, 0, session.cookie).catch(() => null),
    api.quality(days, session.cookie).catch(() => null),
    api.waste(days, session.cookie).catch(() => null),
    api.payloads(days, session.cookie).catch(() => null),
    api.config(session.cookie).catch(() => null),
    api.keys(session.cookie).catch(() => null),
    api.providers(session.cookie).catch(() => null),
    api.byModel(days, session.cookie).catch(() => null),
    api.changes(days, session.cookie).catch(() => null),
  ]);

  const header = (
    <PageHeader title={t('title_bar')} action={<WindowChip days={days} />} />
  );

  if (!summary) {
    return (
      <>
        {header}
        <div className="mt-6">
          <Empty label={t('report_unavailable')} />
        </div>
      </>
    );
  }

  if (showsPreTraffic(summary.requests)) {
    const pricing = await api.publicPricing().catch(() => null);
    const models = pricing?.models.map(model => model.id) ?? FALLBACK_MODELS;
    const params = resolveEstimateParams(search, models);
    const estimate = await api.publicEstimate({
      monthly_spend: params.spend,
      model: params.model,
      mix: params.mix,
    }).catch(() => null);
    return (
      <>
        {header}
        <div className="mt-6">
          <PreTrafficValue
            locale={locale}
            models={models}
            spend={params.spend}
            model={params.model}
            mix={params.mix}
            estimate={estimate}
            hasProvider={Boolean(providers?.providers.length)}
            canTest={providers?.role === 'owner'}
            days={days}
          />
        </div>
      </>
    );
  }

  const deltaOf = (current: string, before: string | undefined) =>
    (previous && before != null ? moneyDeltaPct(current, before) : null);

  const [budgetVerdict, errorVerdict, latencyVerdict] = safetyVerdicts({ summary, config });
  const actions = nextActions({ summary, waste, payloads, config, keys, providers });
  const drivers = topDrivers(byModel?.models ?? []);
  const spentSaved = series ? spentSavedSeries(series.points) : null;

  const errorRate = errorRatePct(summary.requests, summary.errors);
  const overall = quality?.overall;
  const passRate = overall?.success_rate ?? null;
  const safetyTone = worstTone([budgetVerdict.tone, errorVerdict.tone, latencyVerdict.tone]);
  const qualityTone = overall
    ? worstTone([
        metricTone(passRate, THRESHOLDS.okRate),
        overall.guard_fallback > 0 ? 'warn' : 'good',
      ])
    : 'neutral';
  const feed = [...(changes?.timeline ?? [])].slice(0, FEED_LIMIT);

  const verdictRow = (
    label: string,
    value: string,
    basis: string,
    tone: VerdictTone,
  ) => (
    <div className="
      flex items-baseline justify-between gap-3 border-b py-2
      last:border-0
    "
    >
      <div>
        <div className="text-sm text-muted-foreground">{label}</div>
        <div className="text-xs text-muted-foreground">{basis}</div>
      </div>
      <div className="text-right">
        <div className="text-sm tabular-nums">{value}</div>
        <div className={`
          text-xs
          ${tone === 'good' ? '' : toneText(tone === 'unset' ? 'neutral' : tone)}
        `}
        >
          {t(STATUS_KEY[tone])}
        </div>
      </div>
    </div>
  );

  const evidence = (action: (typeof actions)[number]): string => {
    switch (action.kind) {
      case 'errors':
        return t('evidence_errors', { count: action.count });
      case 'latency':
        return t('evidence_latency', { ms: formatMs(summary.ttft_p95_ms) });
      case 'breaker':
        return t('evidence_breaker', { count: action.count });
      case 'budget':
        return t('evidence_budget', { amount: money(action.amount) });
      case 'waste':
        return t('evidence_waste', { amount: money(action.amount), count: action.count });
      case 'lint':
        return t('evidence_lint', { amount: money(action.amount), count: action.count });
      case 'keys':
        return t('evidence_keys', { count: action.count });
    }
  };

  const kindLabel = (kind: string): string => {
    const known = (KIND_KEYS as readonly string[]).includes(kind);
    return known ? t(`kind_${kind}` as Parameters<typeof t>[0]) : kind;
  };

  return (
    <>
      {header}

      {/* ITEM-161: the value case, with a change against the previous period. */}
      <div className="
        mt-6 grid grid-cols-1 gap-3
        sm:grid-cols-3
      "
      >
        <KpiCard
          label={t('spent')}
          icon="cost"
          value={money(summary.value.spent_usd)}
          window={days}
          delta={deltaOf(summary.value.spent_usd, previous?.value.spent_usd)}
          goodWhen="down"
        />
        <KpiCard
          label={t('saved')}
          icon="down"
          value={money(summary.value.saved_usd)}
          window={days}
          delta={deltaOf(summary.value.saved_usd, previous?.value.saved_usd)}
          goodWhen="up"
        />
        <KpiCard
          label={t('prevented')}
          icon="ok"
          value={money(summary.value.prevented_usd)}
          window={days}
          delta={deltaOf(summary.value.prevented_usd, previous?.value.prevented_usd)}
          goodWhen="up"
        />
      </div>

      <div className="
        mt-4 grid grid-cols-1 gap-4
        lg:grid-cols-2
      "
      >
        <Card
          title={t('safety')}
          icon="ok"
          tone={safetyTone}
          status={t(STATUS_KEY[safetyTone])}
        >
          {verdictRow(
            t('budget'),
            config && config.budget_limit_cents > 0
              ? `${Math.round((config.current_spend_cents / config.budget_limit_cents) * 100)}%`
              : '—',
            config && config.budget_limit_cents > 0
              ? `${money(centsToUsd(config.budget_limit_cents))} ${t('budget_limit')}`
              : t('no_budget'),
            budgetVerdict.tone,
          )}
          {verdictRow(
            t('error_rate'),
            errorRate == null ? '—' : `${errorRate.toFixed(1)}%`,
            `${t('target_error')} · n = ${formatInt(summary.requests)}`,
            errorVerdict.tone,
          )}
          {verdictRow(
            t('p95_ttft'),
            formatMs(summary.ttft_p95_ms),
            t('target_ttft'),
            latencyVerdict.tone,
          )}
        </Card>

        <Card
          title={t('quality_title')}
          icon="quality"
          tone={qualityTone}
          status={t(STATUS_KEY[qualityTone])}
        >
          {overall
            ? (
                <>
                  {verdictRow(
                    t('pass_rate'),
                    passRate == null ? '—' : `${(passRate * 100).toFixed(1)}%`,
                    `${t('target_pass')} · n = ${formatInt(overall.requests)}`,
                    metricTone(passRate, THRESHOLDS.okRate),
                  )}
                  {verdictRow(
                    t('fallbacks'),
                    formatInt(overall.guard_fallback),
                    t('fallbacks_basis'),
                    overall.guard_fallback > 0 ? 'warn' : 'good',
                  )}
                </>
              )
            : <Empty label={t('no_data')} />}
        </Card>
      </div>

      <div className="mt-6">
        <Card
          title={t('next_title')}
          icon="warning"
          tone={actions.length === 0 ? 'good' : 'warn'}
          status={actions.length === 0 ? t('status_good') : t('attention')}
        >
          {actions.length === 0
            ? <Empty label={t('next_none')} />
            : (
                <ul className="divide-y">
                  {actions.map((action) => {
                    const variant = actionStepVariant(action);
                    return (
                      <li key={`${action.kind}-${variant}`} className="py-3">
                        <div className="
                          flex flex-wrap items-center justify-between gap-3
                        "
                        >
                          <div className="space-y-0.5">
                            <div className="text-sm font-medium">
                              {t(`decision_${action.kind}`)}
                            </div>
                            <div className="text-sm">{t(adviceKey(action))}</div>
                            <div className="text-xs text-muted-foreground">
                              {evidence(action)}
                            </div>
                          </div>
                          <Link
                            href={action.href}
                            className={buttonVariants({ variant: 'outline', size: 'sm' })}
                          >
                            {t(ctaKey(action))}
                          </Link>
                        </div>
                        <details className="group mt-2">
                          <summary
                            className="
                              inline-flex cursor-pointer list-none items-center
                              gap-1 text-xs font-medium text-accent-ink
                              hover:underline
                              [&::-webkit-details-marker]:hidden
                            "
                          >
                            <span className="group-open:hidden">{t('more')}</span>
                            <span className="
                              hidden
                              group-open:inline
                            "
                            >
                              {t('less')}
                            </span>
                          </summary>
                          <ol className="
                            mt-2 space-y-1.5 rounded-md border bg-panel/50 p-3
                            text-sm
                          "
                          >
                            {[1, 2, 3].map(index => (
                              <li key={index} className="flex gap-2">
                                <span
                                  aria-hidden
                                  className="
                                    flex size-5 shrink-0 items-center
                                    justify-center rounded-full bg-card text-xs
                                    font-medium text-muted-foreground
                                    tabular-nums
                                  "
                                >
                                  {index}
                                </span>
                                <span>
                                  {t(`step_${variant}_${index}` as 'step_errors_1')}
                                </span>
                              </li>
                            ))}
                          </ol>
                        </details>
                      </li>
                    );
                  })}
                </ul>
              )}
        </Card>
      </div>

      <div className="
        mt-6 grid grid-cols-1 gap-4
        lg:grid-cols-2
      "
      >
        <Card title={t('money_goes')} icon="cost">
          {drivers.length === 0
            ? <Empty label={t('no_data')} />
            : (
                <ul className="space-y-3">
                  {drivers.map(driver => (
                    <li key={driver.model}>
                      <div className="
                        flex items-baseline justify-between gap-3 text-sm
                      "
                      >
                        <span className="truncate">{driver.model}</span>
                        <span className="flex items-center gap-3 tabular-nums">
                          <span>{money(driver.costUsd)}</span>
                          <span className="text-muted-foreground">
                            {`${(driver.share * 100).toFixed(0)}%`}
                          </span>
                        </span>
                      </div>
                      <ShareBar share={driver.share * 100} />
                    </li>
                  ))}
                </ul>
              )}
        </Card>

        <Card title={t('spent_vs_saved')} icon="activity">
          {!spentSaved
            ? <Empty label={t('no_data')} />
            : (
                <SpentSavedChart
                  labels={spentSaved.labels}
                  spent={spentSaved.spent}
                  saved={spentSaved.saved}
                  spentLabel={t('spent')}
                  savedLabel={t('saved')}
                />
              )}
        </Card>
      </div>

      <div className="mt-6">
        <Card title={t('changes_title')} icon="layers">
          {feed.length === 0
            ? <Empty label={t('no_changes')} />
            : (
                <ul className="divide-y">
                  {feed.map(entry => (
                    <li
                      key={`${entry.at}-${entry.kind}-${entry.tenant_id}-${entry.model ?? ''}-${entry.setting ?? ''}-${JSON.stringify(entry.detail)}`}
                      className="
                        flex flex-wrap items-baseline justify-between gap-3 py-2
                        text-sm
                      "
                    >
                      <span>
                        {kindLabel(entry.kind)}
                        {' · '}
                        <span className="
                          font-mono text-xs text-muted-foreground
                        "
                        >
                          {summarizeTimelineEntry(entry)}
                        </span>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        <span title={entry.at}>{dateTime(entry.at)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
        </Card>
      </div>
    </>
  );
}

export const dynamic = 'force-dynamic';
