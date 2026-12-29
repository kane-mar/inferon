// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import { monotonePath, ticks } from '@/libs/chart';
import { money } from './money';

/**
 * ITEM-161: spent vs saved over time — the one trend the decision page keeps.
 *
 * Two smooth lines on the shared chart style: spent in the data ink, saved in
 * the cost ink. The legend is the two totals, so the shape and the number sit
 * together.
 */
export const SpentSavedChart = (props: {
  labels: string[];
  spent: number[];
  saved: number[];
  spentLabel: string;
  savedLabel: string;
}) => {
  const width = 760;
  const height = 200;
  const padLeft = 52;
  const padRight = 4;
  const padTop = 10;
  const padBottom = 26;
  const innerW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const max = Math.max(...props.spent, ...props.saved, 0);
  const [, mid, top] = ticks(max);
  const transform = `translate(${padLeft} ${padTop}) scale(${innerW} ${plotH})`;
  const spentTotal = props.spent.reduce((sum, value) => sum + value, 0);
  const savedTotal = props.saved.reduce((sum, value) => sum + value, 0);

  return (
    <div>
      <div className="
        flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground
      "
      >
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-4 bg-chart-line" />
          {props.spentLabel}
          {' · '}
          <span className="tabular-nums">{money(spentTotal)}</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-4 bg-chart-cost" />
          {props.savedLabel}
          {' · '}
          <span className="tabular-nums">{money(savedTotal)}</span>
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="mt-3 w-full"
        role="img"
        aria-label={`${props.spentLabel} / ${props.savedLabel}`}
      >
        {[0, mid, top].map((tick, index) => {
          const y = padTop + plotH - (tick / (top || 1)) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="var(--chart-grid)"
                strokeWidth={1}
              />
              <text
                x={padLeft - 8}
                y={y + (index === 0 ? 0 : 3)}
                textAnchor="end"
                fontSize={10}
                fill="var(--chart-axis-ink)"
              >
                {money(tick)}
              </text>
            </g>
          );
        })}
        <g transform={transform} style={{ vectorEffect: 'non-scaling-stroke' }}>
          <path
            d={monotonePath(props.spent, top, plotH)}
            fill="none"
            stroke="var(--chart-line)"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={monotonePath(props.saved, top, plotH)}
            fill="none"
            stroke="var(--chart-cost)"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </svg>
    </div>
  );
};
