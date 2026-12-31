// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { RepeatReport } from '@/libs/InferonApi';
import { getTranslations } from 'next-intl/server';
import { formatInt } from '@/libs/dashboardMetrics';
import { errorClassKeys } from '@/libs/labels';
import { metricTone, THRESHOLDS } from '@/libs/reportTone';
import { Card } from './Card';
import { Finding } from './Finding';
import { money } from './money';
import { HEAD_LEFT, HEAD_RIGHT, percent, promptLabel, shortHash } from './reportFormat';

/** A waste flag as both the dashboard and the public report expose it. */
export type WasteEntry = {
  requests: number;
  spend_usd: string;
  savings_est_usd: string;
};

/** Everything the seven findings need, independent of where it was loaded from. */
export type AuditData = {
  requests: number;
  cost: string;
  savings: {
    total: string;
    router: string;
    fallback: string;
    cache: string;
    affinity: number;
  };
  waste: Record<string, WasteEntry>;
  repeats: RepeatReport;
  top: {
    model?: { name: string; cost: string };
    provider?: { name: string; cost: string };
    key?: { name: string; cost: string };
  };
  quality: {
    errorRate: number | null;
    truncatedRate: number | null;
    guardFallbackRate: number | null;
    topFailure?: [string, number];
  };
};

/**
 * The seven named findings, shared by the tenant's live page and the read-only
 * public report, so both always show the same thing.
 */
export const AuditCards = async (props: { locale: string; data: AuditData }) => {
  const { locale, data } = props;
  const t = await getTranslations({ locale, namespace: 'AuditPage' });
  // ITEM-125: name the failure in words; the code stays beside the count.
  const causes = await getTranslations({ locale, namespace: 'ErrorClass' });
  const failure = (() => {
    const top = data.quality.topFailure;
    if (!top) {
      return t('none');
    }
    const key = errorClassKeys(top[0]);
    return key ? `${causes(key)} · ${formatInt(top[1])}` : `${top[0]} · ${formatInt(top[1])}`;
  })();
  const over = data.waste.over_provisioned;
  const misuse = data.waste.model_misuse;
  const cached = data.waste.cache_miss;
  const repeats = data.repeats;

  const named = (row?: { name: string; cost: string }): string =>
    row ? `${row.name} · ${money(row.cost)}` : t('none');

  return (
    <>
      <div className="
        grid grid-cols-1 gap-4
        lg:grid-cols-2
      "
      >
        <Finding
          title={t('f1_title')}
          tone={over?.requests ? 'warn' : undefined}
          highlight={money(over?.savings_est_usd ?? '0')}
          metrics={[
            { label: t('requests'), value: formatInt(over?.requests ?? 0) },
            { label: t('spend'), value: money(over?.spend_usd ?? '0') },
            { label: t('recoverable'), value: money(over?.savings_est_usd ?? '0') },
          ]}
        />
        <Finding
          title={t('f2_title')}
          tone={misuse?.requests ? 'warn' : undefined}
          highlight={money(misuse?.savings_est_usd ?? '0')}
          metrics={[
            { label: t('requests'), value: formatInt(misuse?.requests ?? 0) },
            { label: t('spend'), value: money(misuse?.spend_usd ?? '0') },
            { label: t('recoverable'), value: money(misuse?.savings_est_usd ?? '0') },
          ]}
        />
        <Finding
          title={t('f3_title')}
          tone={cached?.requests ? 'warn' : undefined}
          highlight={money(cached?.spend_usd ?? '0')}
          metrics={[
            { label: t('requests'), value: formatInt(cached?.requests ?? 0) },
            { label: t('spend'), value: money(cached?.spend_usd ?? '0') },
          ]}
        />
        <Finding
          title={t('f4_title')}
          tone={Number(data.savings.total) > 0 ? 'good' : undefined}
          highlight={money(data.savings.total)}
          metrics={[
            { label: t('router'), value: money(data.savings.router) },
            { label: t('fallback'), value: money(data.savings.fallback) },
            { label: t('cache'), value: money(data.savings.cache) },
            { label: t('affinity_requests'), value: formatInt(data.savings.affinity) },
          ]}
        />
        <Finding
          title={t('f5_title')}
          highlight={money(data.cost)}
          metrics={[
            { label: t('top_model'), value: named(data.top.model) },
            { label: t('top_provider'), value: named(data.top.provider) },
            { label: t('top_key'), value: named(data.top.key) },
          ]}
        />
        <Finding
          title={t('f6_title')}
          tone={metricTone(data.quality.errorRate, THRESHOLDS.errorRate)}
          highlight={percent(data.quality.errorRate)}
          metrics={[
            { label: t('truncated_rate'), value: percent(data.quality.truncatedRate) },
            { label: t('guard_fallback_rate'), value: percent(data.quality.guardFallbackRate) },
            {
              label: t('top_error_class'),
              value: failure,
            },
          ]}
        />
      </div>

      {/* ITEM-160: repeated calls and agent loops, priced at recorded cost. */}
      <div className="mt-4">
        <Card
          title={t('f7_title')}
          icon="cost"
          tone={Number(repeats.wasted_usd) > 0 ? 'warn' : 'good'}
          action={<span className="text-lg font-semibold tabular-nums">{money(repeats.wasted_usd)}</span>}
        >
          <dl className="mt-1 space-y-1.5 text-sm">
            {[
              { label: t('f7_prompts'), value: formatInt(repeats.repeated_prompts) },
              { label: t('f7_repeat_calls'), value: formatInt(repeats.repeat_calls) },
              { label: t('f7_loops'), value: formatInt(repeats.loops) },
            ].map(metric => (
              <div
                key={metric.label}
                className="flex items-baseline justify-between gap-3"
              >
                <dt className="text-muted-foreground">{metric.label}</dt>
                <dd className="tabular-nums">{metric.value}</dd>
              </div>
            ))}
          </dl>
          {repeats.top.length > 0 && (
            <table className="mt-4 w-full text-left">
              <thead>
                <tr className="border-b">
                  <th className={HEAD_LEFT}>{t('f7_prompt')}</th>
                  <th className={HEAD_LEFT}>{t('f7_shape')}</th>
                  <th className={HEAD_RIGHT}>{t('f7_calls')}</th>
                  <th className={HEAD_RIGHT}>{t('f7_repeats')}</th>
                  <th className={HEAD_RIGHT}>{t('f7_cost')}</th>
                </tr>
              </thead>
              <tbody>
                {repeats.top.map(prompt => (
                  <tr
                    key={prompt.sample_trace_id ?? promptLabel(prompt)}
                    className="
                      border-b
                      last:border-0
                    "
                  >
                    <td className="py-2 font-mono text-xs" title={promptLabel(prompt)}>
                      {shortHash(promptLabel(prompt))}
                    </td>
                    <td className="py-2">{t(`f7_shape_${prompt.shape}`)}</td>
                    <td className="py-2 text-right tabular-nums">{formatInt(prompt.calls)}</td>
                    <td className="py-2 text-right tabular-nums">
                      {formatInt(prompt.repeat_calls)}
                    </td>
                    <td className="py-2 text-right tabular-nums">{money(prompt.wasted_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
};
