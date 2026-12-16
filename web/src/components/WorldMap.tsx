import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router';
import type { CountrySummary } from '@geo/shared';
import { useWidth } from '../lib/hooks';
import { flag, fmtAgo, fmtPct, isStale, partyColor } from '../lib/format';
import { PartyLogo } from './PartyLogo';
import type { MapRequest, MapResult, View } from './mapWorker';

interface Shape { iso3: string; d: string; fill: string | undefined; label: string; history: boolean; stale: boolean }

/** One worker for the page's lifetime: it keeps parsed atlases, so switching views is quick. */
let worker: Worker | null = null;
const getWorker = () => (worker ??= new Worker(new URL('./mapWorker.ts', import.meta.url), { type: 'module' }));

/** Height as a share of width. Europe is drawn taller on narrow (portrait) screens so it stays usable. */
const aspect = (view: View, width: number) => (view === 'world' ? 0.5 : width < 600 ? 1 : 0.62);

/**
 * The country layer. Memoised so hovering (which only changes the tooltip and highlight)
 * never re-renders ~240 large paths; event handling is delegated to the parent <svg>.
 */
const CountryLayer = memo(function CountryLayer({ empty, shapes }: { empty: string; shapes: Shape[] }) {
  return (
    <g className="map-layer">
      <path d={empty} className="map-country map-country--empty" />
      {shapes.map((s) => (
        <path
          key={s.iso3} d={s.d} data-iso={s.iso3} tabIndex={0} role="link" aria-label={s.label}
          className={`map-country map-country--data${s.history ? ' map-country--history' : ''}${s.stale ? ' map-country--stale' : ''}`}
          style={s.fill ? { fill: s.fill } : undefined}
        />
      ))}
    </g>
  );
});

export function WorldMap({ countries }: { countries: CountrySummary[] }) {
  const [view, setView] = useState<View>('world');
  const [result, setResult] = useState<MapResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [hoverIso, setHoverIso] = useState<string | null>(null);
  /** Touch screens have no hover: the first tap selects a country and shows a card to open it. */
  const [selected, setSelected] = useState<string | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>(1000);
  const navigate = useNavigate();
  const frameRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const pos = useRef({ x: 0, y: 0 });
  const pointerType = useRef('mouse');
  const requestId = useRef(0);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setSelected(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selected]);

  const byIso = useMemo(() => new Map(countries.map((c) => [c.iso3, c])), [countries]);
  const height = Math.round(width * aspect(view, width));

  useEffect(() => {
    const w = getWorker();
    const id = ++requestId.current;
    const onMessage = (e: MessageEvent<MapResult>) => { if (e.data.id === requestId.current) setResult(e.data); };
    const onError = () => setFailed(true);
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    const req: MapRequest = {
      id, view, width, height,
      // The coarse atlas is plenty for a phone-sized world map and a sixth of the download.
      resolution: view === 'world' && width < 720 ? '110m' : '50m',
      withData: countries.filter((c) => c.leader || c.electionCount > 0).map((c) => c.iso3),
    };
    w.postMessage(req);
    return () => { w.removeEventListener('message', onMessage); w.removeEventListener('error', onError); };
  }, [countries, view, width, height]);

  const layer = useMemo(() => {
    if (!result) return null;
    const shapes: Shape[] = result.shapes.flatMap(([iso3, d]) => {
      const c = byIso.get(iso3);
      if (!c) return [];
      const stale = !!c.leader && isStale(c.latestPoll);
      return [{
        iso3, d, fill: c.leader ? partyColor(c.leader.color) : undefined, history: !c.leader, stale,
        label: !c.leader ? `${c.name}: election history, no polls`
          : stale ? `${c.name}: no current polls; ${c.leader.label} led the last ones, ${fmtAgo(c.latestPoll)}, with ${fmtPct(c.leader.value)}`
          : `${c.name}: ${c.leader.label} leads with ${fmtPct(c.leader.value)}`,
      }];
    });
    return { empty: result.empty, shapes, byIso: new Map(shapes.map((s) => [s.iso3, s])), key: `${result.view}-${result.width}` };
  }, [result, byIso]);
  // While a resize or view change is being projected, keep showing the previous drawing, scaled.
  const scale = result ? width / result.width : 1;

  // Tooltip position is written straight to the DOM: moving within a country causes no React render.
  const placeTip = () => {
    const el = tipRef.current;
    if (!el) return;
    el.style.left = `${Math.max(8, Math.min(pos.current.x + 14, width - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(8, pos.current.y - 10)}px`;
  };
  useLayoutEffect(placeTip);

  const isoFrom = (t: EventTarget | null) => (t instanceof Element ? t.getAttribute('data-iso') : null);
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'mouse') return;
    const r = frameRef.current!.getBoundingClientRect();
    pos.current = { x: e.clientX - r.left, y: e.clientY - r.top };
    const iso = isoFrom(e.target);
    if (iso !== hoverIso) setHoverIso(iso);
    else placeTip();
  };
  const onClick = (e: MouseEvent<SVGSVGElement>) => {
    const iso = isoFrom(e.target);
    if (pointerType.current === 'mouse') { if (iso) navigate(`/c/${iso}`); return; }
    setSelected(iso);
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => { const iso = isoFrom(e.target); if (iso && e.key === 'Enter') navigate(`/c/${iso}`); };
  const onFocus = (e: FocusEvent<SVGSVGElement>) => {
    const iso = isoFrom(e.target);
    if (!iso || pointerType.current !== 'mouse') return;
    const b = (e.target as unknown as SVGGraphicsElement).getBBox();
    pos.current = { x: (b.x + b.width / 2) * scale, y: (b.y + b.height / 2) * scale };
    setHoverIso(iso);
  };

  const hovered = hoverIso ? byIso.get(hoverIso) : undefined;
  const picked = selected ? byIso.get(selected) : undefined;
  const outline = layer?.byIso.get(selected ?? hoverIso ?? '');
  const withPolls = countries.filter((c) => c.leader).length;

  return (
    <div className="map-frame" ref={frameRef}>
      <div ref={ref} className="map-canvas" style={{ aspectRatio: `${1 / aspect(view, width)}` }}>
        <div className="map-controls" role="group" aria-label="Map region">
          <button type="button" aria-pressed={view === 'world'} onClick={() => { setView('world'); setSelected(null); }}>World</button>
          <button type="button" aria-pressed={view === 'europe'} onClick={() => { setView('europe'); setSelected(null); }}>Europe</button>
        </div>
        <svg
          className="map-svg" data-view={result?.view} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img"
          aria-label={`World map: ${withPolls} countries coloured by the party leading their polls`}
          onPointerDown={(e) => { pointerType.current = e.pointerType; }}
          onPointerMove={onMove} onPointerLeave={() => setHoverIso(null)} onClick={onClick} onKeyDown={onKey}
          onFocus={onFocus} onBlur={() => setHoverIso(null)}
        >
          {layer && (
            <g key={layer.key} transform={scale !== 1 ? `scale(${scale})` : undefined}>
              <CountryLayer empty={layer.empty} shapes={layer.shapes} />
              {outline && <path d={outline.d} className="map-hover" />}
            </g>
          )}
        </svg>
        {!layer && <div className="map-placeholder muted">{failed ? 'The map could not be drawn in this browser.' : 'Drawing map…'}</div>}
      </div>
      {hovered && !picked && (
        <div className="tooltip" ref={tipRef}>
          <CountryCard c={hovered} />
        </div>
      )}
      {/* Portalled to <body>: inside the page it would sit in the hero's stacking context, under
          the sections that follow it (seen on tablets, where the sheet overlaps them). */}
      {picked && createPortal(
        <div className="map-sheet" role="dialog" aria-label={picked.name}>
          <div className="map-sheet__body"><CountryCard c={picked} /></div>
          <div className="map-sheet__actions">
            <button type="button" className="btn btn--ghost" onClick={() => setSelected(null)}>Close</button>
            <Link to={`/c/${picked.iso3}`} className="btn btn--primary">Open {picked.name}</Link>
          </div>
        </div>,
        document.body,
      )}
      <div className="map-legend">
        <span>Countries are filled with the colour of the party leading the polling average.<span className="map-legend__touch"> Tap a country to preview it.</span></span>
        <span><i className="map-legend__swatch map-legend__swatch--stale" />No poll in the last six months (faded)</span>
        <span><i className="map-legend__swatch" style={{ background: 'var(--map-history)' }} />Election history only, no polls</span>
        <span><i className="map-legend__swatch" style={{ background: 'var(--map-empty)', outline: '1px solid var(--rule)' }} />No data</span>
      </div>
    </div>
  );
}

function CountryCard({ c }: { c: CountrySummary }) {
  return (
    <>
      <div className="tooltip__title">{flag(c.iso2)} {c.name}</div>
      {c.leader ? (
        <>
          {[c.leader, c.runnerUp].filter(Boolean).map((l) => (
            <div className="tooltip__row" key={l!.label}>
              <i className="tooltip__key" style={{ background: partyColor(l!.color) }} />
              <b>{fmtPct(l!.value)}</b>
              <span className="tooltip__party"><PartyLogo id={l!.partyId} size={18} /><span>{l!.label}</span></span>
            </div>
          ))}
          <div className="tooltip__title" style={{ marginTop: 4, marginBottom: 0 }}>
            {isStale(c.latestPoll) ? `No current polls: these are from the last one, ${fmtAgo(c.latestPoll)}` : `Latest poll ${fmtAgo(c.latestPoll)}`}
          </div>
        </>
      ) : (
        <div className="tooltip__title" style={{ marginBottom: 0 }}>No polls; {c.electionCount} {c.electionCount === 1 ? 'election' : 'elections'} on record{c.lastElection ? `, the latest in ${c.lastElection.slice(0, 4)}` : ''}</div>
      )}
    </>
  );
}
