import { memo, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from 'react';
import { geoArea, geoAzimuthalEqualArea, geoCentroid, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import type { GeoCollection, GeoFeature } from '@geo/shared';
import { useWidth } from '../lib/hooks';

/** Overseas regions drawn as insets so they don't shrink the mainland to a dot. */
const REMOTE = /^(FRY|ES70|PT20|PT30)/;

type Ring = number[][];
interface Geometry { type: 'Polygon' | 'MultiPolygon'; coordinates: Ring[] | Ring[][] }

/** d3-geo wants clockwise outer rings; flip any feature that would cover the whole globe. */
function rewind(f: GeoFeature): GeoFeature {
  if (geoArea(f as unknown as GeoPermissibleObjects) <= 2 * Math.PI) return f;
  const g = f.geometry as Geometry;
  const coordinates = g.type === 'Polygon'
    ? (g.coordinates as Ring[]).map((r) => [...r].reverse())
    : (g.coordinates as Ring[][]).map((p) => p.map((r) => [...r].reverse()));
  return { ...f, geometry: { ...g, coordinates } };
}

interface Props {
  geo: GeoCollection;
  /** Fill per region code; null draws the region as "no data". */
  fill: (code: string) => string | null;
  highlight?: string;
  onSelect?: (code: string) => void;
  tooltip?: (code: string) => ReactNode;
  label: string;
  maxHeight?: number;
  /** Accessible name for a region, e.g. "Bavaria: CSU 37%". */
  describe?: (code: string) => string;
}

export function RegionMap({ geo, fill, highlight, onSelect, tooltip, label, maxHeight = 560, describe }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>(600);
  const frame = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const pointerType = useRef('mouse');
  const pos = useRef({ x: 0, y: 0 });
  const [hover, setHover] = useState<string | null>(null);

  const features = useMemo(() => geo.features.map(rewind), [geo]);
  const main = useMemo(() => features.filter((f) => !REMOTE.test(f.id)), [features]);
  const remote = useMemo(() => features.filter((f) => REMOTE.test(f.id)), [features]);

  const { path, height } = useMemo(() => {
    const coll = { type: 'FeatureCollection', features: main.length ? main : features } as unknown as GeoPermissibleObjects;
    const [lon, lat] = geoCentroid(coll);
    const projection = geoAzimuthalEqualArea().rotate([-lon, -lat]);
    projection.fitWidth(width - 16, coll);
    let p = geoPath(projection).digits(1);
    let [[, y0], [, y1]] = p.bounds(coll);
    let h = y1 - y0 + 16;
    if (h > maxHeight) {
      projection.fitExtent([[8, 8], [width - 8, maxHeight - 8]], coll);
      p = geoPath(projection).digits(1);
      [[, y0], [, y1]] = p.bounds(coll);
      h = maxHeight;
    } else {
      projection.translate([projection.translate()[0] + 8, projection.translate()[1] + 8]);
      p = geoPath(projection).digits(1);
    }
    return { path: p, height: Math.max(160, Math.round(h)) };
  }, [main, features, width, maxHeight]);

  // Insets for overseas regions, bottom-left.
  const insets = useMemo(() => remote.map((f, i) => {
    const size = Math.min(88, width / 6);
    const proj = geoAzimuthalEqualArea().rotate(geoCentroid(f as unknown as GeoPermissibleObjects).map((v) => -v) as [number, number])
      .fitExtent([[6 + i * (size + 8), height - size - 6], [6 + i * (size + 8) + size, height - 6]], f as unknown as GeoPermissibleObjects);
    return { f, d: geoPath(proj)(f as unknown as GeoPermissibleObjects) ?? '', box: { x: 6 + i * (size + 8), y: height - size - 6, size } };
  }), [remote, width, height]);

  // Path data and fills are computed once per input; hovering only re-renders the tooltip and outline.
  const shapes = useMemo(() => {
    const mk = (f: GeoFeature, d: string) => ({ code: f.id, d, color: fill(f.id), label: describe?.(f.id) ?? f.properties.name });
    return {
      main: main.map((f) => mk(f, path(f as unknown as GeoPermissibleObjects) ?? '')),
      insets: insets.map(({ f, d, box }) => ({ ...mk(f, d), box })),
    };
  }, [main, insets, path, fill, describe]);
  const dByCode = useMemo(() => new Map([...shapes.main, ...shapes.insets].map((s) => [s.code, s.d])), [shapes]);

  const placeTip = () => {
    const el = tipRef.current;
    if (!el) return;
    el.style.left = `${Math.max(4, Math.min(pos.current.x + 14, width - el.offsetWidth - 4))}px`;
    el.style.top = `${Math.max(8, pos.current.y - 10)}px`;
  };
  useLayoutEffect(placeTip);

  const codeFrom = (t: EventTarget | null) => (t instanceof Element ? t.getAttribute('data-code') : null);
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'mouse') return;
    const r = frame.current!.getBoundingClientRect();
    pos.current = { x: e.clientX - r.left, y: e.clientY - r.top };
    const code = codeFrom(e.target);
    if (code !== hover) setHover(code);
    else placeTip();
  };
  const onFocus = (e: FocusEvent<SVGSVGElement>) => {
    const code = codeFrom(e.target);
    if (!code) return;
    const b = (e.target as unknown as SVGGraphicsElement).getBBox();
    pos.current = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    setHover(code);
  };

  const tip = hover && tooltip ? tooltip(hover) : null;
  return (
    <div className="region-map" ref={frame}>
      <div ref={ref}>
        <svg
          width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="region-map__svg"
          onPointerDown={(e) => { pointerType.current = e.pointerType; }}
          onPointerMove={onMove} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHover(null); }} onFocus={onFocus} onBlur={() => setHover(null)}
          onClick={(e) => {
            const c = codeFrom(e.target);
            // Touch: the first tap shows the region's figures, a second tap on it opens the region.
            if (pointerType.current !== 'mouse' && c !== hover) {
              const r = frame.current!.getBoundingClientRect();
              pos.current = { x: e.clientX - r.left, y: e.clientY - r.top };
              setHover(c);
              return;
            }
            if (c) onSelect?.(c);
          }}
          onKeyDown={(e) => { const c = codeFrom(e.target); if (c && e.key === 'Enter') onSelect?.(c); }}
        >
          <RegionLayer shapes={shapes} highlight={highlight} interactive={!!onSelect} />
          {hover && dByCode.get(hover) && <path d={dByCode.get(hover)} className="region-hover" />}
        </svg>
      </div>
      {hover && tip && <div className="tooltip" ref={tipRef}>{tip}</div>}
    </div>
  );
}

interface RegionShape { code: string; d: string; color: string | null; label: string }

const RegionLayer = memo(function RegionLayer({ shapes, highlight, interactive }: {
  shapes: { main: RegionShape[]; insets: (RegionShape & { box: { x: number; y: number; size: number } })[] };
  highlight?: string; interactive: boolean;
}) {
  const shape = (s: RegionShape) => (
    <path
      key={s.code} d={s.d} data-code={s.code}
      className={`region ${s.color ? '' : 'region--empty'} ${s.code === highlight ? 'region--highlight' : ''} ${interactive ? 'region--link' : ''}`}
      style={s.color ? { fill: s.color } : undefined}
      tabIndex={interactive ? 0 : undefined}
      role={interactive ? 'link' : undefined}
      aria-label={s.label}
    />
  );
  return (
    <>
      {shapes.main.map(shape)}
      {shapes.insets.map((s) => (
        <g key={s.code}>
          <rect x={s.box.x - 3} y={s.box.y - 3} width={s.box.size + 6} height={s.box.size + 6} className="region-map__inset" rx={4} />
          {shape(s)}
        </g>
      ))}
    </>
  );
});
