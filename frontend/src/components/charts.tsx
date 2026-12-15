/**
 * Small SVG charts for the reports page. Grid, axis and label colours follow the theme (CSS variables).
 * Palette: validated reference categorical slots 1-2 (blue, orange); slot 2 sits below 3:1
 * contrast on white, so every chart here also has a table view and direct labels.
 */
import { ReactNode, useEffect, useRef, useState } from 'react';

export const SERIES = ['#257de0', '#f47230'] as const;
const GRID = 'var(--border)';
const AXIS_TEXT = 'var(--muted)';

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** "Nice" axis maximum and 4-5 ticks. */
function ticks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

export const compact = (n: number) =>
  Math.abs(n) >= 1e9 ? `${+(n / 1e9).toFixed(1)}B` : Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e3 ? `${+(n / 1e3).toFixed(1)}K` : String(n);

export interface Series { name: string; values: number[] }

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <div className="chart-legend">
      {series.map((s, i) => (
        <span key={s.name}><i style={{ background: SERIES[i] }} />{s.name}</span>
      ))}
    </div>
  );
}

function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const left = Math.min(Math.max(x + 12, 0), width - 190);
  return <div className="chart-tip" style={{ left, top: Math.max(0, y - 10) }} role="status">{children}</div>;
}

/** Line chart over dates (or any ordered labels), one shared y-axis. Crosshair + tooltip on hover. */
export function LineChart({ labels, series, format, height = 240, ariaLabel }: {
  labels: string[];
  series: Series[];
  format: (n: number) => string;
  height?: number;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 52, r: 96, t: 12, b: 28 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const yt = ticks(max);
  const yMax = yt[yt.length - 1];
  const x = (i: number) => pad.l + (labels.length <= 1 ? iw / 2 : (i / (labels.length - 1)) * iw);
  const y = (v: number) => pad.t + ih - (v / yMax) * ih;
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(iw / 80))));

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - r.left) / r.width;
    setHover(Math.round(rel * (labels.length - 1)));
  };

  // Direct labels at the line ends, nudged apart when they would collide.
  const ends = series.map((s, i) => ({ i, y: y(s.values[s.values.length - 1] ?? 0) }));
  ends.sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;

  return (
    <div className="chart" ref={ref}>
      <Legend series={series} />
      <svg width={width} height={height} role="img" aria-label={ariaLabel}>
        {yt.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={pad.l + iw} y1={y(v)} y2={y(v)} stroke={GRID} strokeWidth={1} />
            <text x={pad.l - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize={11} fill={AXIS_TEXT}>{compact(v)}</text>
          </g>
        ))}
        {labels.map((l, i) => (i % every === 0 || i === labels.length - 1) && (
          <text key={l} x={x(i)} y={height - 8} textAnchor="middle" fontSize={11} fill={AXIS_TEXT}>{l}</text>
        ))}
        {series.map((s, si) => (
          <g key={s.name}>
            {s.values.length > 1 && (
              <polyline fill="none" stroke={SERIES[si]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
                points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
            )}
            {s.values.length === 1 && <circle cx={x(0)} cy={y(s.values[0])} r={4} fill={SERIES[si]} stroke="var(--panel)" strokeWidth={2} />}
          </g>
        ))}
        {ends.map(({ i, y: ly }) => (
          <text key={series[i].name} x={pad.l + iw + 8} y={ly} dy="0.32em" fontSize={11.5} fill="var(--text)">
            <tspan fill={SERIES[i]}>● </tspan>{series[i].name}
          </text>
        ))}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="#9aa5b4" strokeWidth={1} />
            {series.map((s, si) => <circle key={s.name} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={4} fill={SERIES[si]} stroke="var(--panel)" strokeWidth={2} />)}
          </g>
        )}
        <rect x={pad.l} y={pad.t} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      {hover !== null && (
        <Tooltip x={x(hover)} y={pad.t} width={width}>
          <div className="tip-head">{labels[hover]}</div>
          {series.map((s, si) => (
            <div key={s.name} className="tip-row"><i style={{ background: SERIES[si] }} /><b>{format(s.values[hover] ?? 0)}</b> <span>{s.name}</span></div>
          ))}
        </Tooltip>
      )}
    </div>
  );
}

/** Grouped vertical bars, one shared y-axis. Each bar is its own hover target. */
export function BarChart({ labels, series, format, height = 240, ariaLabel }: {
  labels: string[];
  series: Series[];
  format: (n: number) => string;
  height?: number;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ g: number; s: number } | null>(null);
  const pad = { l: 44, r: 8, t: 16, b: 28 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const yt = ticks(max);
  const yMax = yt[yt.length - 1];
  const y = (v: number) => pad.t + ih - (v / yMax) * ih;
  const band = iw / Math.max(1, labels.length);
  const gap = 2;
  const barW = Math.max(3, Math.min(28, (band * 0.7 - gap * (series.length - 1)) / series.length));
  const groupW = barW * series.length + gap * (series.length - 1);
  const bx = (g: number, s: number) => pad.l + g * band + (band - groupW) / 2 + s * (barW + gap);
  const r = Math.min(4, barW / 2);

  // Rounded top only: path from baseline.
  const barPath = (x0: number, top: number, w: number) => {
    const base = pad.t + ih;
    const h = base - top;
    if (h <= 0) return '';
    const rr = Math.min(r, h);
    return `M${x0},${base}V${top + rr}Q${x0},${top} ${x0 + rr},${top}H${x0 + w - rr}Q${x0 + w},${top} ${x0 + w},${top + rr}V${base}Z`;
  };

  return (
    <div className="chart" ref={ref}>
      <Legend series={series} />
      <svg width={width} height={height} role="img" aria-label={ariaLabel}>
        {yt.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={pad.l + iw} y1={y(v)} y2={y(v)} stroke={GRID} strokeWidth={1} />
            <text x={pad.l - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize={11} fill={AXIS_TEXT}>{compact(v)}</text>
          </g>
        ))}
        {labels.map((l, g) => (
          <text key={l} x={pad.l + g * band + band / 2} y={height - 8} textAnchor="middle" fontSize={11} fill={AXIS_TEXT}>{l}</text>
        ))}
        {labels.map((l, g) => series.map((s, si) => {
          const v = s.values[g] ?? 0;
          const x0 = bx(g, si);
          const active = hover?.g === g && hover.s === si;
          return (
            <g key={`${l}-${s.name}`}>
              <path d={barPath(x0, y(v), barW)} fill={SERIES[si]} opacity={hover && !active ? 0.55 : 1} />
              <rect x={x0 - gap / 2} y={pad.t} width={barW + gap} height={ih} fill="transparent" tabIndex={0}
                aria-label={`${l}, ${s.name}: ${format(v)}`}
                onPointerEnter={() => setHover({ g, s: si })} onPointerLeave={() => setHover(null)}
                onFocus={() => setHover({ g, s: si })} onBlur={() => setHover(null)} />
            </g>
          );
        }))}
      </svg>
      {hover && (
        <Tooltip x={bx(hover.g, hover.s)} y={y(series[hover.s].values[hover.g] ?? 0)} width={width}>
          <div className="tip-head">{labels[hover.g]}</div>
          <div className="tip-row"><i style={{ background: SERIES[hover.s] }} /><b>{format(series[hover.s].values[hover.g] ?? 0)}</b> <span>{series[hover.s].name}</span></div>
        </Tooltip>
      )}
    </div>
  );
}

/** A bar inside a table cell: share of the column maximum, single hue. */
export function CellBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(value > 0 ? 2 : 0, (value / max) * 100) : 0;
  return <span className="cell-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>;
}
