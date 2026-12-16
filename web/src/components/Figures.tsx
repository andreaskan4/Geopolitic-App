import { useState } from 'react';
import { Link } from 'react-router';
import type { AverageEntry } from '@geo/shared';
import { useWidth } from '../lib/hooks';
import { fmtPct, fmtSigned, inkOn, partyColor } from '../lib/format';
import { PartyLogo } from './PartyLogo';

export interface SegPart { key: string; label: string; value: number; color: string | null }

/**
 * Tall segmented bar: one whole split into parts, values printed inside only
 * where they fit. Hover/focus and the accessible name carry every value.
 */
export function SegBar({ parts, total, thin = false, unit = '%' }: { parts: SegPart[]; total?: number; thin?: boolean; unit?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>(300);
  const [hover, setHover] = useState<string | null>(null);
  const sum = total ?? parts.reduce((a, p) => a + p.value, 0);
  if (!sum) return null;
  const label = parts.map((p) => `${p.label} ${p.value}${unit}`).join(', ');
  const visible = parts.filter((p) => p.value > 0);
  const remainder = total ? Math.max(0, total - parts.reduce((a, p) => a + p.value, 0)) : 0;
  return (
    <div ref={ref} className={`segbar ${thin ? 'segbar--thin' : ''}`} role="img" aria-label={label} style={{ position: 'relative' }}>
      {visible.map((p) => {
        const w = (p.value / sum) * width;
        const num = unit === '%' ? `${Math.round(p.value)}` : `${p.value}`;
        // Name + value when it fits, value alone when only that fits, else nothing.
        const named = `${p.label} ${num}`;
        const text = !thin && w >= named.length * 7 + 12 ? named : num;
        const fits = !thin && w >= text.length * 7.5 + 12;
        return (
          <div
            key={p.key} className="segbar__part" title={`${p.label}: ${p.value}${unit}`}
            style={{ flex: `${p.value} 1 0`, background: partyColor(p.color), color: inkOn(p.color), opacity: hover && hover !== p.key ? 0.6 : 1 }}
            onPointerEnter={() => setHover(p.key)} onPointerLeave={() => setHover(null)}
          >
            {fits && <span>{text}</span>}
          </div>
        );
      })}
      {remainder > 0 && <div className="segbar__part" style={{ flex: `${remainder} 1 0`, background: 'var(--rule-soft)' }} title={`Others ${remainder.toFixed(1)}${unit}`} />}
    </div>
  );
}

/** Ranked horizontal bars for a polling average or election result. */
export function AverageBars({ values, max, unit = '%', marker, markerLabel = 'Last election', linkParties = true, limit }: {
  values: (Pick<AverageEntry, 'label' | 'value' | 'change' | 'color' | 'partyId'> & { name?: string })[];
  max?: number;
  unit?: '%' | ' seats';
  /** Optional comparison tick per label (e.g. last election). */
  marker?: Record<string, number>;
  markerLabel?: string;
  linkParties?: boolean;
  limit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const top = max ?? Math.max(10, ...values.map((v) => v.value), ...Object.values(marker ?? {}));
  const shown = limit && !expanded ? values.slice(0, limit) : values;
  return (
    <>
      <ul className="avg-list">
        {shown.map((v, i) => {
          const name = v.name && v.name !== v.label ? `${v.label}` : v.label;
          const m = marker?.[v.label];
          return (
            <li className="avg-row" key={v.label} style={{ '--i': i } as React.CSSProperties}>
              <div className="avg-row__name" title={v.name ?? v.label}>
                <span className="swatch" style={{ background: partyColor(v.color) }} />
                <PartyLogo id={v.partyId} size={20} />
                {linkParties && v.partyId ? <Link to={`/party/${v.partyId}`}>{name}</Link> : <span className="label">{name}</span>}
              </div>
              <div className="avg-row__track">
                <div className="avg-row__bar" style={{ width: `${(v.value / top) * 100}%`, background: partyColor(v.color) }} />
                {m !== undefined && <div className="avg-row__marker" style={{ left: `calc(${(m / top) * 100}% - 1px)` }} title={`${markerLabel}: ${fmtPct(m)}`} />}
              </div>
              <div className="avg-row__value">{unit === '%' ? fmtPct(v.value) : `${v.value}`}</div>
              <div className={`avg-row__change ${v.change && v.change > 0 ? 'up' : v.change && v.change < 0 ? 'down' : 'faint'}`}>
                {v.change !== null && v.change !== undefined ? fmtSigned(v.change) : ''}
              </div>
            </li>
          );
        })}
      </ul>
      {limit && values.length > limit && (
        <button type="button" className="btn-link" style={{ marginTop: 8 }} onClick={() => setExpanded((e) => !e)}>
          {expanded ? 'Show fewer parties' : `Show all ${values.length} parties`}
        </button>
      )}
    </>
  );
}

/** Interactive legend that toggles series visibility. */
export function Legend({ items, hidden, onToggle, onOnly }: {
  items: { key: string; label: string; color: string | null }[];
  hidden: Set<string>;
  onToggle: (key: string) => void;
  onOnly?: (key: string) => void;
}) {
  return (
    <div className="legend" role="group" aria-label="Show or hide parties">
      {items.map((it) => (
        <button key={it.key} type="button" aria-pressed={!hidden.has(it.key)} onClick={() => onToggle(it.key)}
          onDoubleClick={() => onOnly?.(it.key)} title="Click to show or hide; double-click to show only this party">
          <i className="tooltip__key" style={{ background: partyColor(it.color) }} />
          {it.label}
        </button>
      ))}
    </div>
  );
}
