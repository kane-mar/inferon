// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { ChartMetric } from '@/libs/dashboardMetrics';
import { CHART_METRICS } from '@/libs/dashboardMetrics';
import { Link } from '@/libs/I18nNavigation';

const href = (basePath: string, days: number, metric: ChartMetric) => ({
  pathname: basePath,
  query: {
    days,
    ...(metric !== 'requests' ? { metric } : {}),
  },
});

const pill = (active: boolean): string =>
  active
    ? 'rounded-md bg-primary px-2.5 py-1 font-medium text-primary-foreground'
    : `
      rounded-md px-2.5 py-1 text-muted-foreground
      hover:bg-muted hover:text-foreground
    `;

/**
 * The five-metric chart tabs (ITEM-152). They move with the chart: the Overview
 * keeps only the spent-vs-saved trend (ITEM-161), so the tabs live on the Bill
 * and Quality pages, each on its own base path.
 */
export const MetricTabs = (props: {
  basePath: string;
  days: number;
  metric: ChartMetric;
  labels: Record<ChartMetric, string>;
}) => (
  <div className="flex flex-wrap gap-1 text-sm">
    {CHART_METRICS.map(metric => (
      <Link
        key={metric}
        href={href(props.basePath, props.days, metric)}
        className={pill(metric === props.metric)}
      >
        {props.labels[metric]}
      </Link>
    ))}
  </div>
);
