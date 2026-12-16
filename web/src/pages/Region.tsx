import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { RegionDetail, RegionElection } from '@geo/shared';
import { useRegion } from '../lib/api';
import { useCssVar, useDocumentTitle } from '../lib/hooks';
import { ELECTION_NOUN, ELECTION_TYPE_LABEL, capitalize, flag, fmtDate, fmtNum, fmtPct, fmtSigned, fmtYear, mixColor, partyColor } from '../lib/format';
import { ErrorState, Loading, PageLoading } from '../components/States';
import { RegionMap } from '../components/RegionMap';
import { AverageBars, Legend } from '../components/Figures';
import { LineChart } from '../components/LineChart';
import { PartyLogo } from '../components/PartyLogo';

export function Region() {
  const { code = '' } = useParams();
  const q = useRegion(code.toUpperCase());
  useDocumentTitle(q.data ? `${q.data.region.name}, ${q.data.country.name}` : undefined);
  if (q.isError) return <div className="page"><ErrorState error={q.error} what="this region" /></div>;
  if (!q.data) return <PageLoading label="Loading region" />;
  return <div className={`page ${q.isPlaceholderData ? 'is-refreshing' : ''}`}><RegionView key={q.data.region.code} d={q.data} /></div>;
}

function RegionView({ d }: { d: RegionDetail }) {
  const navigate = useNavigate();
  const muted = useCssVar('--map-empty', '#dfe3e8');
  const violet = useCssVar('--violet', '#5b3fa6');
  const sheet = useCssVar('--sheet', '#ffffff');
  const [selected, setSelected] = useState(d.elections.find((e) => e.election.type === 'parliament')?.election.id ?? d.elections[0]?.election.id);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(d.parties.slice(8).map((p) => String(p.id))));
  const cur = d.elections.find((e) => e.election.id === selected);
  const latest = d.elections.find((e) => e.election.type === 'parliament') ?? d.elections[0];
  const winner = latest?.results.find((r) => r.party);
  const standout = latest?.results.filter((r) => r.party && r.nationalShare !== null && r.share >= 3).sort((a, b) => (b.diff ?? 0) - (a.diff ?? 0))[0];

  const series = d.parties.filter((p) => !hidden.has(String(p.id))).map((p) => ({ key: String(p.id), label: p.short, color: p.color }));
  const turnout = useMemo(() => [...d.elections].filter((e) => e.election.type === 'parliament' && e.turnout !== null).reverse()
    .map((e) => ({ date: e.election.date, region: e.turnout!, ...(e.nationalTurnout !== null ? { national: e.nationalTurnout } : {}) })), [d.elections]);

  return (
    <div className="stack">
      <header className="country-head">
        <div className="crumbs">
          <Link to="/">World</Link> / <Link to={`/c/${d.country.iso3}`}>{flag(d.country.iso2)} {d.country.name}</Link> / <Link to={`/c/${d.country.iso3}/regions`}>Regions</Link>
        </div>
        <div className="region-head">
          <div>
            <h1 className="region-title">{d.region.name}</h1>
            <p className="party-head__alt">{capitalize(d.levelName)} of {d.country.name}</p>
            <div className="facts" style={{ marginTop: 'var(--space-4)' }}>
              {winner?.party && latest && (
                <span>Won by <strong><span className="dot" style={{ background: partyColor(winner.party.color), marginRight: 6 }} /><PartyLogo id={winner.party.id} size={18} className="party-logo-mark--inline" /><Link to={`/party/${winner.party.id}`}>{winner.party.short}</Link></strong> with {fmtPct(winner.share)} in {fmtYear(latest.election.date)}</span>
              )}
              {latest?.turnout !== null && latest?.turnout !== undefined && (
                <span>Turnout <strong>{fmtPct(latest.turnout)}</strong>{latest.nationalTurnout !== null ? <span className="faint"> ({fmtPct(latest.nationalTurnout)} nationally)</span> : null}</span>
              )}
              {standout?.party && (standout.diff ?? 0) > 1 && (
                <span>Strongest relative to the country: <strong>{standout.party.short}</strong>, {fmtSigned(standout.diff)} pts</span>
              )}
              <span><strong>{d.elections.length}</strong> elections with results here</span>
            </div>
          </div>
          <div className="region-head__map">
            <RegionMap
              geo={d.geo}
              fill={(c) => (c === d.region.code ? violet : mixColor(sheet, muted, 1))}
              highlight={d.region.code}
              onSelect={(c) => navigate(`/c/${d.country.iso3}/regions/${c}`)}
              tooltip={(c) => <div className="tooltip__title" style={{ margin: 0 }}>{d.geo.features.find((f) => f.id === c)?.properties.name}</div>}
              label={`Map of ${d.country.name} with ${d.region.name} highlighted`}
              maxHeight={240}
            />
          </div>
        </div>
      </header>

      {cur && (
        <section aria-labelledby="result-title">
          <div className="section-head">
            <h2 id="result-title">Result in {d.region.name}</h2>
            <label className="filters__label">
              Election{' '}
              <select className="select" value={cur.election.id} onChange={(e) => setSelected(Number(e.target.value))}>
                {d.elections.map((x) => <option key={x.election.id} value={x.election.id}>{fmtYear(x.election.date)} {ELECTION_TYPE_LABEL[x.election.type]}</option>)}
              </select>
            </label>
          </div>
          <div className="two-col">
            <div className="panel">
              <AverageBars
                values={cur.results.filter((r) => r.party).map((r) => ({ label: r.party!.short, name: r.party!.name, value: r.share, change: r.change, color: r.party!.color, partyId: r.party!.id }))}
                marker={Object.fromEntries(cur.results.filter((r) => r.party && r.nationalShare !== null).map((r) => [r.party!.short, r.nationalShare!]))}
                markerLabel="National result"
                limit={10}
              />
              <p className="avg-note">The tick marks each party's national result. Change is against the previous {ELECTION_NOUN[cur.election.type]} in this {d.levelName}.</p>
            </div>
            <div className="panel">
              <h3 className="panel__title">Compared with the whole country</h3>
              <DiffBars e={cur} />
              <p className="avg-note">Percentage points above or below each party's national share.</p>
            </div>
          </div>
          <div style={{ marginTop: 'var(--space-5)' }}><ResultTable e={cur} /></div>
        </section>
      )}

      {d.history.length >= 2 && (
        <section aria-labelledby="history-title">
          <div className="section-head"><h2 id="history-title">Parliamentary elections over time</h2><p>Vote share in {d.region.name}</p></div>
          <div className="panel">
            <Legend items={d.parties.map((p) => ({ key: String(p.id), label: p.short, color: p.color }))} hidden={hidden}
              onToggle={(k) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
              onOnly={(k) => setHidden(new Set(d.parties.map((p) => String(p.id)).filter((x) => x !== k)))} />
            <LineChart series={series} points={d.history} discrete height={320} ariaLabel={`Vote share by party in ${d.region.name}, by election`} formatX={fmtYear} />
          </div>
        </section>
      )}

      {turnout.length >= 2 && (
        <section aria-labelledby="turnout-title">
          <div className="section-head"><h2 id="turnout-title">Turnout</h2><p>{d.region.name} compared with the whole country</p></div>
          <div className="panel">
            <LineChart
              series={[{ key: 'region', label: d.region.name.length > 14 ? 'Here' : d.region.name, color: violet }, { key: 'national', label: 'National', color: '#87909b' }]}
              points={turnout} discrete height={220} ariaLabel={`Turnout in ${d.region.name} and nationally`} formatX={fmtYear}
            />
          </div>
        </section>
      )}

      <section aria-labelledby="siblings-title">
        <div className="section-head"><h2 id="siblings-title">Other {d.levelName === 'county' ? 'counties' : `${d.levelName}s`} in {d.country.name}</h2></div>
        <div className="chips">
          {d.siblings.filter((s) => s.code !== d.region.code).map((s) => <Link key={s.code} to={`/c/${d.country.iso3}/regions/${s.code}`} className="chip">{s.name}</Link>)}
        </div>
      </section>
    </div>
  );
}

function ResultTable({ e }: { e: RegionElection }) {
  return (
    <div className="panel panel--flush">
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Party</th><th className="r">Votes</th><th className="r">Share</th><th className="r">Change</th><th className="r">Nationally</th><th className="r">Difference</th></tr></thead>
          <tbody>
            {e.results.map((r) => (
              <tr key={r.party?.id ?? 'others'}>
                <td>{r.party ? <><span className="swatch" style={{ background: partyColor(r.party.color) }} /> <PartyLogo id={r.party.id} size={18} className="party-logo-mark--inline" /><Link to={`/party/${r.party.id}`}>{r.party.short}</Link></> : <span className="muted">Others</span>}</td>
                <td className="r">{fmtNum(r.votes)}</td>
                <td className="r">{fmtPct(r.share)}</td>
                <td className={`r ${r.change && r.change > 0 ? 'up' : r.change && r.change < 0 ? 'down' : ''}`}>{fmtSigned(r.change)}</td>
                <td className="r muted">{r.party ? fmtPct(r.nationalShare) : ''}</td>
                <td className="r">{r.party ? fmtSigned(r.diff) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="avg-note" style={{ padding: '0 var(--space-4) var(--space-3)' }}>
        {fmtNum(e.valid)} valid votes{e.turnout !== null ? `, turnout ${fmtPct(e.turnout)}` : ''}. {fmtDate(e.election.date)}.
      </p>
    </div>
  );
}

/** Diverging bars: regional minus national share for parties above 1% in either. */
function DiffBars({ e }: { e: RegionElection }) {
  const rows = e.results.filter((r) => r.party && r.diff !== null && (r.share >= 1 || (r.nationalShare ?? 0) >= 1))
    .sort((a, b) => (b.diff ?? 0) - (a.diff ?? 0));
  // One regional party (the CSU in Bavaria: +31) would flatten everything else: cap the scale
  // at 1.5× the second-largest gap and mark bars that run past it.
  const sorted = rows.map((r) => Math.abs(r.diff ?? 0)).sort((a, b) => b - a);
  const max = Math.max(2, Math.min(sorted[0] ?? 0, (sorted[1] ?? sorted[0] ?? 0) * 1.5));
  return (
    <ul className="diff-list">
      {rows.map((r) => {
        const v = r.diff!;
        const clipped = Math.abs(v) > max;
        const w = (Math.min(Math.abs(v), max) / max) * 50;
        return (
          <li key={r.party!.id}>
            <span className="diff-list__name"><span className="swatch" style={{ background: partyColor(r.party!.color) }} />{r.party!.short}</span>
            <span className="diff-list__track" aria-hidden>
              <span className="diff-list__axis" />
              <span className={`diff-list__bar ${clipped ? (v > 0 ? 'diff-list__bar--clip-r' : 'diff-list__bar--clip-l') : ''}`} style={{ background: partyColor(r.party!.color), left: v >= 0 ? '50%' : `${50 - w}%`, width: `${w}%` }} />
            </span>
            <span className={`diff-list__value num ${v > 0 ? 'up' : v < 0 ? 'down' : 'faint'}`}>{fmtSigned(v)}</span>
          </li>
        );
      })}
    </ul>
  );
}
