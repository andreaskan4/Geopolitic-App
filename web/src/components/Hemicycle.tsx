import { useMemo, useState } from 'react';
import { partyColor } from '../lib/format';

export interface SeatGroup { key: string; label: string; seats: number; color: string | null }

/**
 * Parliament seat diagram. Seats sit on concentric arcs; groups are laid out
 * left to right in the order given (callers sort by left–right position).
 */
export function Hemicycle({ groups, width = 440 }: { groups: SeatGroup[]; width?: number }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = groups.reduce((a, g) => a + g.seats, 0);

  const seats = useMemo(() => {
    if (total === 0) return [];
    const rows = Math.max(1, Math.min(30, Math.round(Math.sqrt(total / 3.2))));
    const r0 = rows === 1 ? 1 : 0.38;
    const radii = Array.from({ length: rows }, (_, k) => (rows === 1 ? 1 : r0 + ((1 - r0) * k) / (rows - 1)));
    const sumR = radii.reduce((a, r) => a + r, 0);
    const counts = radii.map((r) => Math.max(1, Math.round((total * r) / sumR)));
    // Fix rounding drift on the outer rows.
    let diff = total - counts.reduce((a, c) => a + c, 0);
    for (let k = rows - 1; diff !== 0; k = (k - 1 + rows) % rows) {
      if (diff > 0) { counts[k]!++; diff--; } else if (counts[k]! > 1) { counts[k]!--; diff++; }
    }
    const pts: { x: number; y: number; a: number; r: number }[] = [];
    radii.forEach((r, k) => {
      const n = counts[k]!;
      for (let j = 0; j < n; j++) {
        const a = n === 1 ? Math.PI / 2 : Math.PI * (1 - j / (n - 1));
        pts.push({ x: r * Math.cos(a), y: r * Math.sin(a), a, r });
      }
    });
    pts.sort((p, q) => q.a - p.a || p.r - q.r);
    const dot = rows === 1 ? Math.min(0.08, 2 / total) : ((1 - r0) / (rows - 1)) * 0.42;
    const assigned: { x: number; y: number; g: SeatGroup }[] = [];
    let i = 0;
    for (const g of groups) for (let s = 0; s < g.seats; s++) { const p = pts[i++]; if (p) assigned.push({ x: p.x, y: p.y, g }); }
    return assigned.map((s) => ({ ...s, dot }));
  }, [groups, total]);

  if (!total) return null;
  const h = width / 2 + 10;
  const scale = width / 2 - 12;
  const dotR = (seats[0]?.dot ?? 0.02) * scale;
  const majority = Math.floor(total / 2) + 1;
  return (
    <svg width="100%" viewBox={`0 0 ${width} ${h}`} role="img" aria-label={`Seat diagram, ${total} seats: ${groups.map((g) => `${g.label} ${g.seats}`).join(', ')}`} style={{ maxWidth: width }}>
      <g transform={`translate(${width / 2},${h - 6})`}>
        {seats.map((s, i) => (
          <circle key={i} cx={s.x * scale} cy={-s.y * scale} r={Math.max(1.2, dotR)} fill={partyColor(s.g.color)}
            opacity={hover && hover !== s.g.key ? 0.25 : 1}
            onPointerEnter={() => setHover(s.g.key)} onPointerLeave={() => setHover(null)}>
            <title>{`${s.g.label}: ${s.g.seats} seats`}</title>
          </circle>
        ))}
        <text y={-14} textAnchor="middle" style={{ fontSize: 30, fontWeight: 800, fontStretch: '75%', fill: 'var(--ink)' }}>{total}</text>
        <text y={4} textAnchor="middle" style={{ fontSize: 12, fill: 'var(--ink-2)' }}>{majority} for majority</text>
      </g>
    </svg>
  );
}
