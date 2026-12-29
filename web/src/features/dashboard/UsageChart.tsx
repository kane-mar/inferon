// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { ChartMetric } from '@/libs/dashboardMetrics';
import type { Timeseries } from '@/libs/InferonApi';
import { chartSeries, formatInt, formatMs } from '@/libs/dashboardMetrics';
import { AreaChart } from './AreaChart';
import { ChartCard } from './ChartCard';
import { MetricTabs } from './DashboardToolbar';
import { money } from './money';
import { StackedBars } from './StackedBars';

/**
 * The five-metric usage chart with its tabs (ITEM-152), moved off the Overview
 * onto the Bill and Quality pages (ITEM-161). One measure at a time; columns for
 * the two-part measures (cost, tokens), a smooth area for the rest.
 */
export const UsageChart = (props: {
  series: Timeseries;
  previous?: Timeseries | null;
  days: number;
  metric: ChartMetric;
  basePath: string;
  measure: string;
  labels: Record<ChartMetric, string>;
}) => (
  <ChartCard
    measure={props.measure}
    action={(
      <MetricTabs
        basePath={props.basePath}
        days={props.days}
        metric={props.metric}
        labels={props.labels}
      />
    )}
  >
    {props.metric === 'cost' || props.metric === 'tokens'
      ? (
          <StackedBars
            labels={props.series.points.map(point => point.date)}
            values={props.series.points.map(point => (props.metric === 'tokens'
              ? [point.prompt_tokens, point.completion_tokens] as [number, number]
              : [Number(point.cost_usd), 0] as [number, number]))}
            palette={props.metric === 'tokens' ? 'tokens' : 'cost'}
            format={props.metric === 'tokens' ? formatInt : value => money(value)}
          />
        )
      : (
          <AreaChart
            labels={props.series.points.map(point => point.date)}
            values={chartSeries(props.series.points, props.metric).map(value => value ?? 0)}
            previous={props.previous
              ? chartSeries(props.previous.points, props.metric).map(value => value ?? 0)
              : undefined}
            format={props.metric === 'ttft' ? formatMs : formatInt}
          />
        )}
  </ChartCard>
);
