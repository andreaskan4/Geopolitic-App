import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { CountryRegions as Data, RegionSummary } from '@geo/shared';
import { useCountryRegions } from '../lib/api';
import { useCssVar } from '../lib/hooks';
import { ELECTION_NOUN, ELECTION_TYPE_LABEL, capitalize, fmtDate, fmtNum, fmtPct, fmtYear, mixColor, partyColor } from '../lib/format';
import { ErrorState, Loading } from '../components/States';
import { RegionMap } from '../components/RegionMap';
import { SegBar } from '../components/Figures';
import { useCountryContext } from './Country';

const plural = (noun: string) => (noun.endsWith('y') ? `${noun.slice(0, -1)}ies` : `${noun}s`);

export function CountryRegions() {
  const { country } = useCountryContext();
  const [params, setParams] = useSearchParams();
  const electionParam = Number(params.get('election')) || undefined;
  const q = useCountryRegions(country.iso3, electionParam);
  if (q.isError) return <ErrorState error={q.error} what="regional results" />;
  if (!q.data) return <Loading label="Loading regional results" />;
  if (!q.data.election || q.data.regions.length < 2) {
    return (
      <p className="empty-note">
        No regional breakdown is available for {country.name}. Regional results come from EU-NED, which covers national and
        European Parliament elections in 31 European countries.
      </p>
    );
  }
  return (
    <div className={q.isPlaceholderData ? 'is-refreshing' : ''}>
      <RegionsView d={q.data} onElection={(id) => setParams(id === q.data!.elections.find((e) => e.type === 'parliament')?.id ? {} : { election: String(id) }, { replace: true })} />
    </div>
  );
}

type Sort = 'name' | 'winner' | 'turnout' | 'party';

function RegionsView({ d, onElection }: { d: Data; onElection: (id: number) => void }) {
  const navigate = useNavigate();
  const sheet = useCssVar('--sheet', '#ffffff');
  const [mode, setMode] = useState<string>('winner');
  const [sort, setSort] = useState<Sort>('name');
  const e = d.election!;
  const noun = d.levelName;
  const partyMode = mode !== 'winner' && d.parties.some((p) => String(p.id) === mode) ? d.parties.find((p) => String(p.id) === mode)! : null;
  const byCode = useMemo(() => new Map(d.regions.map((r) => [r.code, r])), [d.regions]);
  const maxShare = partyMode ? Math.max(1, ...d.regions.map((r) => r.shares[partyMode.id] ?? 0)) : 0;
  const minShare = partyMode ? Math.min(...d.regions.map((r) => r.shares[partyMode.id] ?? 0)) : 0;

  const wins = useMemo(() => {
    const m = new Map<number, { party: NonNullable<NonNullable<RegionSummary['winner']>['party']>; n: number }>();
    for (const r of d.regions) if (r.winner?.party) {
      const cur = m.get(r.winner.party.id) ?? { party: r.winner.party, n: 0 };
      cur.n++;
      m.set(r.winner.party.id, cur);
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [d.regions]);

  const fill = (code: string) => {
    const r = byCode.get(code);
    if (!r) return null;
    if (partyMode) {
      const s = r.shares[partyMode.id] ?? 0;
      return mixColor(sheet, partyColor(partyMode.color), 0.1 + 0.9 * (s / maxShare));
    }
    return r.winner?.party ? partyColor(r.winner.party.color) : null;
  };

  const rows = [...d.regions].sort((a, b) => {
    if (sort === 'winner') return (b.winner?.share ?? 0) - (a.winner?.share ?? 0);
    if (sort === 'turnout') return (b.turnout ?? 0) - (a.turnout ?? 0);
    if (sort === 'party' && partyMode) return (b.shares[partyMode.id] ?? 0) - (a.shares[partyMode.id] ?? 0);
    return a.name.localeCompare(b.name);
  });
  const lead = wins[0];

  return (
    <div className="stack">
      <section aria-labelledby="regions-title">
        <div className="section-head">
          <h2 id="regions-title">Results by {noun}</h2>
          <p>{d.regions.length} {plural(noun)}, {ELECTION_NOUN[e.type]} of {fmtDate(e.date)}</p>
        </div>
        <div className="filters" style={{ marginBottom: 'var(--space-4)' }}>
          <label className="filters__label">
            Election{' '}
            <select className="select" value={e.id} onChange={(ev) => onElection(Number(ev.target.value))}>
              {d.elections.map((x) => <option key={x.id} value={x.id}>{fmtYear(x.date)} {ELECTION_TYPE_LABEL[x.type]} ({fmtDate(x.date)})</option>)}
            </select>
          </label>
          <label className="filters__label">
            Colour by{' '}
            <select className="select" value={partyMode ? mode : 'winner'} onChange={(ev) => { setMode(ev.target.value); if (ev.target.value !== 'winner') setSort('party'); else if (sort === 'party') setSort('name'); }}>
              <option value="winner">Winning party</option>
              {d.parties.slice(0, 12).map((p) => <option key={p.id} value={p.id}>Vote share of {p.short} ({fmtPct(p.share)} nationally)</option>)}
            </select>
          </label>
        </div>
        <div className="two-col">
          <div className="panel panel--flush">
            <RegionMap
              geo={d.geo}
              fill={fill}
              label={partyMode ? `${partyMode.short} vote share by ${noun}` : `Winning party by ${noun}`}
              onSelect={(code) => navigate(`/c/${d.country.iso3}/regions/${code}`)}
              describe={(code) => {
                const r = byCode.get(code);
                if (!r) return code;
                return partyMode ? `${r.name}: ${partyMode.short} ${fmtPct(r.shares[partyMode.id] ?? 0)}` : `${r.name}: ${r.winner?.party?.short ?? 'no data'} ${fmtPct(r.winner?.share)}`;
              }}
              tooltip={(code) => <RegionTip r={byCode.get(code)} partyId={partyMode?.id} />}
            />
            <div className="map-legend">
              {partyMode ? (
                <span className="ramp-legend">
                  <span className="num">{fmtPct(minShare, 0)}</span>
                  <i style={{ background: `linear-gradient(90deg, ${mixColor(sheet, partyColor(partyMode.color), 0.1 + 0.9 * (minShare / maxShare))}, ${partyColor(partyMode.color)})` }} />
                  <span className="num">{fmtPct(maxShare, 0)}</span>
                  <span>{partyMode.short} vote share</span>
                </span>
              ) : (
                wins.map((w) => (
                  <span key={w.party.id}><i className="map-legend__swatch" style={{ background: partyColor(w.party.color) }} />{w.party.short} won {w.n}</span>
                ))
              )}
            </div>
          </div>
          <div className="stack stack--tight">
            <div>
              <p className="lede">
                {lead ? <><strong>{lead.party.name}</strong> came first in {lead.n} of {d.regions.length} {plural(noun)}.</> : null}
                {d.turnout !== null && <> Turnout was {fmtPct(d.turnout)} nationally.</>}
              </p>
            </div>
            <div className="panel">
              <h3 className="panel__title">National result, summed over {plural(noun)}</h3>
              <SegBar parts={d.parties.slice(0, 8).map((p) => ({ key: String(p.id), label: p.short, value: p.share, color: p.color }))} total={100} />
              <ul className="share-list">
                {d.parties.slice(0, 8).map((p) => (
                  <li key={p.id}>
                    <span className="swatch" style={{ background: partyColor(p.color) }} />
                    <Link to={`/party/${p.id}`}>{p.short}</Link>
                    <span className="num">{fmtPct(p.share)}</span>
                  </li>
                ))}
              </ul>
              <p className="avg-note">Regional data counts votes cast in the country only, so national figures can differ slightly from official results.</p>
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="region-table-title">
        <div className="section-head">
          <h2 id="region-table-title">Every {noun}</h2>
          <div className="seg" role="group" aria-label="Sort regions">
            <button type="button" aria-pressed={sort === 'name'} onClick={() => setSort('name')}>Name</button>
            <button type="button" aria-pressed={sort === 'winner'} onClick={() => setSort('winner')}>Winner's share</button>
            <button type="button" aria-pressed={sort === 'turnout'} onClick={() => setSort('turnout')}>Turnout</button>
            {partyMode && <button type="button" aria-pressed={sort === 'party'} onClick={() => setSort('party')}>{partyMode.short}</button>}
          </div>
        </div>
        <div className="panel panel--flush">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{capitalize(noun)}</th><th>Winner</th><th className="r">Share</th><th className="r">Lead</th>
                  {partyMode && <th className="r">{partyMode.short}</th>}
                  <th className="r">Turnout</th><th className="r">Valid votes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.code}>
                    <td><Link to={`/c/${d.country.iso3}/regions/${r.code}`}>{r.name}</Link></td>
                    <td>{r.winner?.party && <><span className="swatch" style={{ background: partyColor(r.winner.party.color) }} />{r.winner.party.short}</>}</td>
                    <td className="r">{fmtPct(r.winner?.share)}</td>
                    <td className="r">{r.margin !== null ? `${r.margin.toFixed(1)} pts` : ''}</td>
                    {partyMode && <td className="r">{fmtPct(r.shares[partyMode.id] ?? 0)}</td>}
                    <td className="r">{fmtPct(r.turnout)}</td>
                    <td className="r">{fmtNum(r.valid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <p className="avg-note">
          Source: <a href="https://doi.org/10.7910/DVN/IQRYP5" target="_blank" rel="noreferrer">EU-NED</a> (Schraff, Vergioglou &amp; Demirci, CC0), boundaries © EuroGeographics.
        </p>
      </section>
    </div>
  );
}

function RegionTip({ r, partyId }: { r: RegionSummary | undefined; partyId?: number }) {
  if (!r) return null;
  return (
    <>
      <div className="tooltip__title">{r.name}</div>
      {[r.winner, r.runnerUp].filter(Boolean).map((w) => (
        <div className="tooltip__row" key={w!.party?.id ?? 'o'}>
          <i className="tooltip__key" style={{ background: partyColor(w!.party?.color) }} />
          <b>{fmtPct(w!.share)}</b><span>{w!.party?.short}</span>
        </div>
      ))}
      {partyId !== undefined && r.winner?.party?.id !== partyId && r.runnerUp?.party?.id !== partyId && (
        <div className="tooltip__row"><span>Selected party</span><b>{fmtPct(r.shares[partyId] ?? 0)}</b></div>
      )}
      {r.turnout !== null && <div className="tooltip__title" style={{ marginTop: 4, marginBottom: 0 }}>Turnout {fmtPct(r.turnout)}</div>}
    </>
  );
}
