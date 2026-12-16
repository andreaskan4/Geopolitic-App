import { useEffect, useMemo, useRef, useState } from 'react';
import { scaleLinear, scaleUtc } from 'd3-scale';
import { line, curveMonotoneX, curveLinear } from 'd3-shape';
import { bisector } from 'd3-array';
import { useWidth } from '../lib/hooks';
import { fmtDate, partyColor } from '../lib/format';

export interface LineSeries { key: string; label: string; color: string | null }
export interface LinePoint { date: string; [key: string]: number | string }
export interface ScatterPoint { date: string; key: string; value: number }
export interface Marker { date: string; label: string }

interface Props {
  series: LineSeries[];
  points: LinePoint[];
  scatter?: ScatterPoint[];
  markers?: Marker[];
  height?: number;
  unit?: '%' | ' seats';
  /** Draw a dot at every point (election history) instead of a smooth curve. */
  discrete?: boolean;
  ariaLabel: string;
  formatX?: (iso: string) => string;
}

const M = { top: 12, right: 132, bottom: 28, left: 38 };
const toDate = (iso: string) => new Date(iso + 'T00:00:00Z');
const LABEL_GAP = 15;
const MAX_GAP_MS = 9 * 365.25 * 86_400_000;

export function LineChart({ series, points, scatter, markers, height = 340, unit = '%', discrete = false, ariaLabel, formatX = fmtDate }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>(800);
  const [active, setActive] = useState<number | null>(null);
  const narrow = width < 560;
  // Phones get a shorter plot so the chart, its legend and the tooltip fit on one screen.
  height = narrow ? Math.min(height, 280) : height;
  const margin = { ...M, right: narrow ? 52 : M.right, left: narrow ? 30 : M.left };
  const touchRef = useRef(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const innerW = Math.max(100, width - margin.left - margin.right);
  const innerH = height - margin.top - margin.bottom;

  const { x, y, yTicks, xTicks } = useMemo(() => {
    const dates = points.map((p) => toDate(p.date));
    const scatterDates = (scatter ?? []).map((s) => toDate(s.date));
    const allDates = [...dates, ...scatterDates];
    const min = allDates.length ? new Date(Math.min(...allDates.map(Number))) : new Date();
    const max = allDates.length ? new Date(Math.max(...allDates.map(Number))) : new Date();
    if (+min === +max) { min.setUTCDate(min.getUTCDate() - 15); max.setUTCDate(max.getUTCDate() + 15); }
    let vmax = 0;
    for (const p of points) for (const s of series) { const v = p[s.key]; if (typeof v === 'number' && v > vmax) vmax = v; }
    for (const s of scatter ?? []) if (s.value > vmax && series.some((x) => x.key === s.key)) vmax = s.value;
    const step = vmax > 60 ? 20 : vmax > 25 ? 10 : 5;
    const top = Math.max(step, Math.ceil((vmax + 1) / step) * step);
    const xs = scaleUtc().domain([min, max]).range([0, innerW]);
    const ys = scaleLinear().domain([0, top]).range([innerH, 0]);
    return { x: xs, y: ys, yTicks: ys.ticks(Math.min(6, top / step)), xTicks: xs.ticks(Math.max(2, Math.floor(innerW / 110))) };
  }, [points, scatter, series, innerW, innerH]);

  // Break lines across long gaps (e.g. no elections 1933–1949) instead of bridging them.
  const gapped = useMemo(() => {
    if (!discrete) return points;
    const out: LinePoint[] = [];
    points.forEach((p, i) => {
      const prev = points[i - 1];
      if (prev && toDate(p.date).getTime() - toDate(prev.date).getTime() > MAX_GAP_MS) out.push({ date: prev.date, __gap: 1 });
      out.push(p);
    });
    return out;
  }, [points, discrete]);

  const paths = useMemo(() => series.map((s) => {
    const gen = line<LinePoint>()
      .defined((p) => typeof p[s.key] === 'number' && p.__gap === undefined)
      .x((p) => x(toDate(p.date)))
      .y((p) => y(p[s.key] as number))
      .curve(discrete ? curveLinear : curveMonotoneX);
    return { s, d: gen(gapped) ?? '' };
  }), [series, gapped, x, y, discrete]);

  // End labels with collision avoidance: spread vertically, connect with leader lines.
  const endLabels = useMemo(() => {
    // Only label series that are still running at the right edge; the legend covers the rest.
    const recent = innerW * 0.94;
    const items = series.flatMap((s) => {
      for (let i = points.length - 1; i >= 0; i--) {
        const v = points[i]![s.key];
        if (typeof v === 'number') {
          const px = x(toDate(points[i]!.date));
          return px >= recent ? [{ s, v, x: px, y: y(v), ly: y(v) }] : [];
        }
      }
      return [];
    }).sort((a, b) => a.y - b.y);
    for (let i = 1; i < items.length; i++) items[i]!.ly = Math.max(items[i]!.ly, items[i - 1]!.ly + LABEL_GAP);
    const overflow = items.length ? items[items.length - 1]!.ly - (innerH - 4) : 0;
    if (overflow > 0) {
      items[items.length - 1]!.ly -= overflow;
      for (let i = items.length - 2; i >= 0; i--) items[i]!.ly = Math.min(items[i]!.ly, items[i + 1]!.ly - LABEL_GAP);
    }
    return items;
  }, [series, points, x, y, innerH]);

  // Poll dots: one path per party instead of thousands of <circle> elements (4,000+ on a long
  // polling cycle), which made every re-render and every scroll frame noticeably slower.
  const dots = useMemo(() => {
    if (!scatter?.length) return [];
    const r = 2.6;
    const bySeries = new Map<string, string[]>();
    for (const p of scatter) {
      if (!series.some((s) => s.key === p.key)) continue;
      const cx = x(toDate(p.date)), cy = y(p.value);
      const list = bySeries.get(p.key) ?? [];
      list.push(`M${(cx - r).toFixed(1)},${cy.toFixed(1)}a${r},${r} 0 1,0 ${r * 2},0a${r},${r} 0 1,0 ${-r * 2},0`);
      bySeries.set(p.key, list);
    }
    return series.filter((s) => bySeries.has(s.key)).map((s) => ({ s, d: bySeries.get(s.key)!.join('') }));
  }, [scatter, series, x, y]);

  // On touch screens the reading stays after the finger lifts; tapping anywhere else clears it.
  useEffect(() => {
    if (active === null || !touchRef.current) return;
    const clear = (e: PointerEvent) => { if (!svgRef.current?.contains(e.target as Node)) setActive(null); };
    document.addEventListener('pointerdown', clear);
    return () => document.removeEventListener('pointerdown', clear);
  }, [active]);

  const bis = bisector<LinePoint, Date>((p) => toDate(p.date)).center;
  const activePoint = active !== null ? points[active] : undefined;

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    touchRef.current = e.pointerType !== 'mouse';
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    setActive(points.length ? bis(points, x.invert(px)) : null);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!points.length) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); setActive((a) => Math.max(0, (a ?? points.length) - 1)); }
    if (e.key === 'ArrowRight') { e.preventDefault(); setActive((a) => Math.min(points.length - 1, (a ?? points.length - 2) + 1)); }
    if (e.key === 'Home') setActive(0);
    if (e.key === 'End') setActive(points.length - 1);
    if (e.key === 'Escape') setActive(null);
  };

  const tooltipRows = activePoint
    ? series.map((s) => ({ s, v: activePoint[s.key] })).filter((r): r is { s: LineSeries; v: number } => typeof r.v === 'number').sort((a, b) => b.v - a.v)
    : [];
  const ax = activePoint ? x(toDate(activePoint.date)) : 0;
  const fmtV = (v: number) => (unit === '%' ? `${v.toFixed(1)}%` : `${Math.round(v)}${unit}`);
  const yearsOnly = (x.domain()[1]!.getTime() - x.domain()[0]!.getTime()) / 86_400_000 > 900;

  return (
    <div className="chart" ref={ref}>
      <svg ref={svgRef} width={width} height={height} role="img" aria-label={ariaLabel}>
        <g transform={`translate(${margin.left},${margin.top})`}>
          <g className="grid">
            {yTicks.map((t) => <line key={t} x1={0} x2={innerW} y1={y(t)} y2={y(t)} className={t === 0 ? 'zero' : undefined} />)}
          </g>
          <g className="axis">
            {yTicks.map((t) => <text key={t} x={-8} y={y(t)} dy="0.32em" textAnchor="end">{t}{unit === '%' && t === yTicks[yTicks.length - 1] ? '%' : ''}</text>)}
            {xTicks.map((t) => (
              <text key={+t} x={x(t)} y={innerH + 18} textAnchor="middle">
                {yearsOnly ? t.getUTCFullYear() : t.toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' })}
              </text>
            ))}
          </g>
          {markers?.map((m) => {
            const mx = x(toDate(m.date));
            if (mx < 0 || mx > innerW) return null;
            return (
              <g key={m.date}>
                <line className="election-mark" x1={mx} x2={mx} y1={0} y2={innerH} />
                <text className="election-mark-label" x={mx + 4} y={10}>{m.label}</text>
              </g>
            );
          })}
          <g className="poll-dots">
            {dots.map(({ s, d }) => <path key={s.key} className="poll-dot" d={d} fill={partyColor(s.color)} />)}
          </g>
          {paths.map(({ s, d }) => (
            <path key={s.key} className="trend-line" d={d} pathLength={1} fill="none" stroke={partyColor(s.color)} strokeWidth={narrow ? 1.75 : 2} strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {discrete && series.map((s) => points.map((p) => typeof p[s.key] === 'number' && (
            <circle key={s.key + p.date} cx={x(toDate(p.date))} cy={y(p[s.key] as number)} r={4} fill={partyColor(s.color)} stroke="var(--sheet)" strokeWidth={2} />
          )))}
          {endLabels.map((l) => (
            <g key={l.s.key}>
              <circle cx={l.x} cy={l.y} r={4} fill={partyColor(l.s.color)} stroke="var(--sheet)" strokeWidth={2} />
              {Math.abs(l.ly - l.y) > 2 && <polyline className="leader" fill="none" points={`${l.x + 5},${l.y} ${innerW + 8},${l.ly}`} />}
              <text className="end-label" x={innerW + 12} y={l.ly} dy="0.32em">
                {narrow ? null : <tspan>{l.s.label.length > 14 ? l.s.label.slice(0, 13) + '…' : l.s.label} </tspan>}
                <tspan className={narrow ? undefined : 'v'}>{fmtV(l.v)}</tspan>
              </text>
            </g>
          ))}
          {activePoint && (
            <g pointerEvents="none">
              <line className="crosshair" x1={ax} x2={ax} y1={0} y2={innerH} />
              {tooltipRows.map((r) => <circle key={r.s.key} cx={ax} cy={y(r.v)} r={4} fill={partyColor(r.s.color)} stroke="var(--sheet)" strokeWidth={2} />)}
            </g>
          )}
          <rect
            x={0} y={0} width={innerW} height={innerH} fill="transparent" tabIndex={0}
            aria-label="Chart: use left and right arrow keys to read values"
            onPointerDown={onMove} onPointerMove={onMove} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setActive(null); }} onKeyDown={onKey}
            onFocus={() => setActive((a) => a ?? points.length - 1)} onBlur={() => setActive(null)}
            style={{ outline: 'none', touchAction: 'pan-y' }}
          />
        </g>
      </svg>
      {activePoint && tooltipRows.length > 0 && (
        <div className="tooltip" style={tooltipPos(margin.left + ax, width, margin.top)}>
          <div className="tooltip__title">{formatX(activePoint.date)}{discrete ? '' : ', smoothed average'}</div>
          {tooltipRows.slice(0, 12).map((r) => (
            <div className="tooltip__row" key={r.s.key}>
              <i className="tooltip__key" style={{ background: partyColor(r.s.color) }} />
              <b>{fmtV(r.v)}</b>
              <span>{r.s.label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Beside the crosshair, on whichever side has room, and never past the chart's edges. */
function tooltipPos(cx: number, width: number, top: number): React.CSSProperties {
  const w = Math.min(220, width - 16);
  const right = cx + 14;
  const left = right + w <= width ? right : Math.max(0, cx - 14 - w);
  return { left, top: top + 4, width: w };
}
