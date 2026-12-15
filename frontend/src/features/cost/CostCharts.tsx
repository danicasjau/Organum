import { useRef, useState } from 'react';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { money, type CostItem, type CostSource } from '../../lib/api/v04';
import { barChartData, compact, niceMax, spendByTag } from './chartModel';
import { totals } from './costModel';
import './charts.css';

function Bar({
  value,
  max,
  slot,
  title,
}: {
  value: number;
  max: number;
  slot: number;
  title: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useCssVarRef(ref, '--len', `${max > 0 ? (Math.max(0, value) / max) * 100 : 0}%`);
  useCssVarRef(ref, '--ink', `var(--chart-${slot})`);
  return (
    <div className="org-vbar" tabIndex={0} title={title} aria-label={title}>
      <div ref={ref} className="org-vbar__fill" />
      <span className="org-vbar__value">{compact(value)}</span>
    </div>
  );
}

function Legend({ names }: { names: ReadonlyArray<string> }) {
  return (
    <div className="org-vlegend">
      {names.map((n, i) => (
        <LegendKey key={n} name={n} slot={i + 1} />
      ))}
    </div>
  );
}

function LegendKey({ name, slot }: { name: string; slot: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useCssVarRef(ref, '--ink', `var(--chart-${slot})`);
  return (
    <span className="org-vlegend__item">
      <span ref={ref} className="org-vlegend__key" aria-hidden="true" />
      {name}
    </span>
  );
}

/** Horizontal bars, grouped by category. The colour belongs to the series, never to its rank. */
export function GroupedBars({
  title,
  series,
  rows,
}: {
  title: string;
  series: ReadonlyArray<string>;
  rows: ReadonlyArray<{ label: string; values: ReadonlyArray<number> }>;
}) {
  const max = Math.max(0, ...rows.flatMap((r) => r.values));
  return (
    <figure className="org-vchart">
      <figcaption>{title}</figcaption>
      {series.length > 1 && <Legend names={series} />}
      {rows.length === 0 && <p className="org-vchart__empty">No data yet.</p>}
      {rows.map((r) => (
        <div key={r.label} className="org-vgroup">
          <span className="org-vgroup__label" title={r.label}>
            {r.label}
          </span>
          <div className="org-vgroup__bars">
            {r.values.map((v, i) => (
              <Bar
                key={series[i]}
                value={v}
                max={max}
                slot={i + 1}
                title={`${r.label}, ${series[i]}: ${money(v)}`}
              />
            ))}
          </div>
        </div>
      ))}
    </figure>
  );
}

const W = 640;
const H = 220;
const PAD = { l: 52, r: 64, t: 12, b: 24 };

/** One measure over the months, with a crosshair that also works from the keyboard. */
export function MonthChart({
  title,
  months,
  values,
  kind,
}: {
  title: string;
  months: ReadonlyArray<string>;
  values: ReadonlyArray<number>;
  kind: 'columns' | 'line';
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (months.length === 0) {
    return (
      <figure className="org-vchart">
        <figcaption>{title}</figcaption>
        <p className="org-vchart__empty">No data yet.</p>
      </figure>
    );
  }
  const max = niceMax(Math.max(0, ...values));
  const min = -niceMax(Math.max(0, ...values.map((v) => -v)));
  const span = max - min || 1;
  const band = (W - PAD.l - PAD.r) / months.length;
  const x = (i: number) => PAD.l + band * (i + 0.5);
  const y = (v: number) => PAD.t + ((max - v) / span) * (H - PAD.t - PAD.b);
  const ticks = [...new Set([min, 0, max / 2, max])].filter((t) => t >= min);
  const every = Math.ceil(months.length / 8);
  const last = values.length - 1;
  const peak = values.indexOf(Math.max(...values));
  const label = kind === 'line' ? last : peak;
  const width = Math.min(24, Math.max(2, band - 2));
  const at = hover ?? null;
  return (
    <figure className="org-vchart">
      <figcaption>{title}</figcaption>
      <svg
        className="org-vsvg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${title}. ${months[0]} to ${months[last]}. Use the arrow keys to read each month.`}
        tabIndex={0}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const i = Math.floor((((e.clientX - r.left) / r.width) * W - PAD.l) / band);
          setHover(Math.max(0, Math.min(last, i)));
        }}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (!d) return;
          e.preventDefault();
          setHover(Math.max(0, Math.min(last, (hover ?? (d > 0 ? -1 : last + 1)) + d)));
        }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="org-vsvg__grid" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
            <text className="org-vsvg__tick" x={PAD.l - 6} y={y(t) + 4} textAnchor="end">
              {compact(t)}
            </text>
          </g>
        ))}
        {months.map((m, i) =>
          i % every === 0 ? (
            <text key={m} className="org-vsvg__tick" x={x(i)} y={H - 6} textAnchor="middle">
              {m}
            </text>
          ) : null,
        )}
        {kind === 'columns'
          ? values.map((v, i) => (
              <path
                key={months[i]}
                className="org-vsvg__col"
                data-hover={i === at ? 'true' : undefined}
                d={barChartData(x(i) - width / 2, y(0), width, y(v))}
              />
            ))
          : values.length > 0 && (
              <>
                <path
                  className="org-vsvg__line"
                  d={values.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${y(v)}`).join('')}
                />
                <circle className="org-vsvg__dot" cx={x(last)} cy={y(values[last] ?? 0)} r={4} />
              </>
            )}
        {at === null && (
          <text
            className="org-vsvg__value"
            x={kind === 'line' ? x(label) + 8 : x(label)}
            y={kind === 'line' ? y(values[label] ?? 0) + 4 : y(values[label] ?? 0) - 4}
            textAnchor={kind === 'line' ? 'start' : 'middle'}
          >
            {compact(values[label] ?? 0)}
          </text>
        )}
        {at !== null && (
          <>
            <line className="org-vsvg__cross" x1={x(at)} x2={x(at)} y1={PAD.t} y2={H - PAD.b} />
            {kind === 'line' && (
              <circle className="org-vsvg__dot" cx={x(at)} cy={y(values[at] ?? 0)} r={4} />
            )}
          </>
        )}
      </svg>
      <div className="org-vchart__read" aria-live="polite">
        {at === null ? (
          <span>&nbsp;</span>
        ) : (
          <>
            <strong>{money(values[at] ?? 0)}</strong> {months[at]}
          </>
        )}
      </div>
    </figure>
  );
}

export interface ChartSeries {
  name: string;
  /** null: no value that month (the line has a gap there). */
  values: ReadonlyArray<number | null>;
  kind: 'columns' | 'line';
  dashed?: boolean;
}

/** Several measures over the same months: columns side by side, lines on top. */
export function SeriesChart({
  title,
  months,
  series,
}: {
  title: string;
  months: ReadonlyArray<string>;
  series: ReadonlyArray<ChartSeries>;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (months.length === 0) {
    return (
      <figure className="org-vchart">
        <figcaption>{title}</figcaption>
        <p className="org-vchart__empty">No data yet.</p>
      </figure>
    );
  }
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const max = niceMax(Math.max(0, ...all));
  const min = -niceMax(Math.max(0, ...all.map((v) => -v)));
  const span = max - min || 1;
  const band = (W - PAD.l - PAD.r) / months.length;
  const x = (i: number) => PAD.l + band * (i + 0.5);
  const y = (v: number) => PAD.t + ((max - v) / span) * (H - PAD.t - PAD.b);
  const ticks = [...new Set([min, 0, max / 2, max])].filter((t) => t >= min);
  const every = Math.ceil(months.length / 8);
  const last = months.length - 1;
  const cols = series.filter((s) => s.kind === 'columns');
  const width = Math.min(18, Math.max(2, (band - 2) / Math.max(1, cols.length)));
  const slot = (s: ChartSeries) => series.indexOf(s) + 1;
  /** Line path with gaps where a month has no value. */
  const line = (values: ReadonlyArray<number | null>) => {
    let d = '';
    let open = false;
    values.forEach((v, i) => {
      if (v === null) {
        open = false;
        return;
      }
      d += `${open ? 'L' : 'M'}${x(i)} ${y(v)}`;
      open = true;
    });
    return d;
  };
  return (
    <figure className="org-vchart">
      <figcaption>{title}</figcaption>
      <div className="org-vlegend">
        {series.map((s) => (
          <LegendKey key={s.name} name={s.name} slot={slot(s)} />
        ))}
      </div>
      <svg
        className="org-vsvg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${title}: ${series.map((s) => s.name).join(', ')}. ${months[0]} to ${months[last]}. Use the arrow keys to read each month.`}
        tabIndex={0}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const i = Math.floor((((e.clientX - r.left) / r.width) * W - PAD.l) / band);
          setHover(Math.max(0, Math.min(last, i)));
        }}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (!d) return;
          e.preventDefault();
          setHover(Math.max(0, Math.min(last, (hover ?? (d > 0 ? -1 : last + 1)) + d)));
        }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="org-vsvg__grid" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
            <text className="org-vsvg__tick" x={PAD.l - 6} y={y(t) + 4} textAnchor="end">
              {compact(t)}
            </text>
          </g>
        ))}
        {months.map((m, i) =>
          i % every === 0 ? (
            <text key={m} className="org-vsvg__tick" x={x(i)} y={H - 6} textAnchor="middle">
              {m}
            </text>
          ) : null,
        )}
        {cols.map((s, n) =>
          s.values.map((v, i) =>
            v === null ? null : (
              <path
                key={`${s.name}${months[i]}`}
                className="org-vsvg__col"
                data-slot={slot(s)}
                data-hover={i === hover ? 'true' : undefined}
                d={barChartData(
                  x(i) - (width * cols.length) / 2 + n * width,
                  y(0),
                  Math.max(1, width - 1),
                  y(v),
                )}
              />
            ),
          ),
        )}
        {series
          .filter((s) => s.kind === 'line')
          .map((s) => (
            <path
              key={s.name}
              className="org-vsvg__line"
              data-slot={slot(s)}
              data-dashed={s.dashed ? 'true' : undefined}
              d={line(s.values)}
            />
          ))}
        {hover !== null && (
          <line className="org-vsvg__cross" x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} />
        )}
      </svg>
      <div className="org-vchart__read" aria-live="polite">
        {hover === null ? (
          <span>&nbsp;</span>
        ) : (
          <>
            {months[hover]}:{' '}
            {series.map((s, n) => {
              const v = s.values[hover] ?? null;
              return (
                <span key={s.name}>
                  {n ? ' · ' : ''}
                  {s.name} <strong>{v === null ? '—' : money(v)}</strong>
                </span>
              );
            })}
          </>
        )}
      </div>
    </figure>
  );
}

export function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="org-vtile">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

/** Graphs for any set of costs and money sources: one project, or all of them. */
export function CostGraphs({
  items,
  sources,
}: {
  items: ReadonlyArray<CostItem>;
  sources: ReadonlyArray<CostSource>;
}) {
  const flow = totals(items);
  const origin = (o: 'public' | 'private', k: 'expected' | 'granted') =>
    sources.filter((s) => s.origin === o).reduce((n, s) => n + s[k], 0);
  return (
    <div className="org-vgrid">
      <MonthChart
        title="Projected cost per month"
        months={flow.months}
        values={flow.spent}
        kind="columns"
      />
      <MonthChart
        title="Cumulative projected cost"
        months={flow.months}
        values={flow.cumulative}
        kind="line"
      />
      <GroupedBars
        title="Projected cost by tag"
        series={['Projected']}
        rows={spendByTag(items).map(([label, v]) => ({ label, values: [v] }))}
      />
      <GroupedBars
        title="Financing by origin"
        series={['Expected', 'Granted']}
        rows={(['public', 'private'] as const).map((o) => ({
          label: o === 'public' ? 'Public' : 'Private',
          values: [origin(o, 'expected'), origin(o, 'granted')],
        }))}
      />
    </div>
  );
}
