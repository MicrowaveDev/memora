// Grouped bar chart, hand-drawn to the dataviz spec used across the project:
// <=24px bars, square ends (no rounded corners — matches the rest of the
// page), a hairline grid, and direct value labels (only 10 marks total, so
// every one is labeled rather than relying on the axis alone).
//
// Colors: neutral-500 (#a3a3a3) for the keyword-only baseline, brand-600
// (#1f7a3d) for Memora hybrid — validated for colorblind-safe contrast
// (CVD ΔE 10.7, normal-vision ΔE 18.4, both above the required floors).
//
// No <title> elements anywhere in this SVG: React 19 hoists any <title> it
// renders into <head>, regardless of nesting — including one buried inside
// an SVG <rect> for a hover tooltip — which produces a server/client
// hydration mismatch (the tag "moves" during hydration). The chart is
// described instead via a single aria-label on the <svg>, and every bar is
// already directly labeled with its value, so no information is lost.

export interface MetricRow {
  label: string;
  keyword: number;
  hybrid: number;
}

export const METRICS: MetricRow[] = [
  { label: 'Recall@1', keyword: 0.21, hybrid: 0.67 },
  { label: 'Recall@5', keyword: 0.25, hybrid: 0.96 },
  { label: 'Precision@5', keyword: 0.19, hybrid: 0.19 },
  { label: 'HitRate@5', keyword: 0.25, hybrid: 0.96 },
  { label: 'MRR', keyword: 0.23, hybrid: 0.78 },
];

const COLOR_KEYWORD = '#a3a3a3';
const COLOR_HYBRID = '#1f7a3d';

const W = 900;
const H = 320;
const PAD_LEFT = 42;
const PAD_RIGHT = 16;
const PAD_TOP = 20;
const PAD_BOTTOM = 40;
const BAR_W = 24;
const GAP = 3;

const PLOT_W = W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = H - PAD_TOP - PAD_BOTTOM;
const GROUP_W = PLOT_W / METRICS.length;
const GRID_TICKS = [0, 0.25, 0.5, 0.75, 1.0];

const CHART_DESCRIPTION =
  'Retrieval metrics: keyword-only baseline vs. Memora hybrid retrieval. ' +
  'Grouped bar chart across five metrics. Memora hybrid outperforms keyword-only ' +
  'search on every metric except Precision at 5, where both score 0.19.';

export default function EvaluationChart() {
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block w-full h-auto"
      role="img"
      aria-label={CHART_DESCRIPTION}
    >
      {GRID_TICKS.map((t) => {
        const y = PAD_TOP + PLOT_H * (1 - t);
        return (
          <g key={t}>
            <line x1={PAD_LEFT} x2={W - PAD_RIGHT} y1={y} y2={y} className="gridline" />
            <text x={PAD_LEFT - 10} y={y + 4} textAnchor="end" className="axis-tick">
              {t.toFixed(2)}
            </text>
          </g>
        );
      })}

      {METRICS.map((m, i) => {
        const cx = PAD_LEFT + GROUP_W * i + GROUP_W / 2;
        const pairs = [
          { v: m.keyword, color: COLOR_KEYWORD, name: 'Keyword only' },
          { v: m.hybrid, color: COLOR_HYBRID, name: 'Memora hybrid' },
        ];
        const totalW = BAR_W * 2 + GAP;
        let x = cx - totalW / 2;

        return (
          <g key={m.label}>
            {pairs.map((p) => {
              const barH = Math.max(2, PLOT_H * p.v);
              const y = PAD_TOP + PLOT_H - barH;
              const barX = x;
              x += BAR_W + GAP;
              return (
                <g key={p.name}>
                  <rect x={barX} y={y} width={BAR_W} height={barH} fill={p.color} className="bar" />
                  <text x={barX + BAR_W / 2} y={y - 7} textAnchor="middle" className="bar-value">
                    {p.v.toFixed(2)}
                  </text>
                </g>
              );
            })}
            <text x={cx} y={H - PAD_BOTTOM + 22} textAnchor="middle" className="axis-label">
              {m.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
