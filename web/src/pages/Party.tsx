import { useMemo } from 'react';
import { Link, NavLink, Outlet, useNavigate, useOutletContext, useParams } from 'react-router';
import type { PartyDetail, PartyRegionalStrength } from '@geo/shared';
import { useParty, usePartyRegions } from '../lib/api';
import { useCssVar } from '../lib/hooks';
import { mixColor } from '../lib/format';
import { RegionMap } from '../components/RegionMap';
import { useDocumentTitle } from '../lib/hooks';
import { ELECTION_NOUN, ELECTION_TYPE_LABEL, FAMILY_LABEL, flag, fmtDate, fmtNum, fmtPct, fmtSigned, fmtYear, partyColor } from '../lib/format';
import { LineChart } from '../components/LineChart';
import { Tabs, TabPanel } from '../components/Tabs';
import { ErrorState, Loading, PageLoading } from '../components/States';
import { CabinetList } from './Election';
import { PartyLogo } from '../components/PartyLogo';

export function usePartyContext() {
  return useOutletContext<PartyDetail>();
}

export function Party() {
  const id = Number(useParams().id);
  const q = useParty(id);
  useDocumentTitle(q.data ? `${q.data.party.name} (${q.data.country.name})` : undefined);
  if (q.isError) return <div className="page"><ErrorState error={q.error} what="this party" /></div>;
  if (!q.data) return <PageLoading label="Loading party" />;
  const { party, country } = q.data;
  const color = partyColor(party.color);
  return (
    <div className={`page ${q.isPlaceholderData ? 'is-refreshing' : ''}`} key={party.id}>
      <header className="party-head">
        <div className="party-head__bar" style={{ background: color }} aria-hidden />
        <div>
          <div className="crumbs"><Link to="/">World</Link> / <Link to={`/c/${country.iso3}`}>{flag(country.iso2)} {country.name}</Link> / <Link to={`/c/${country.iso3}/parties`}>Parties</Link></div>
          <div className="party-title">
            <PartyLogo id={party.id} size={64} className="party-logo-mark--lg" />
            <h1>{party.name}</h1>
          </div>
          <p className="party-head__alt">
            {[party.short !== party.name ? party.short : null,
              party.nameEnglish && party.nameEnglish !== party.name ? party.nameEnglish : null,
              party.family ? `${FAMILY_LABEL[party.family] ?? party.familyName} family` : null].filter(Boolean).join(', ')}
            {party.wikipediaUrl && <> <a href={party.wikipediaUrl} target="_blank" rel="noreferrer" style={{ fontSize: 'var(--t-sm)' }}>Wikipedia article</a></>}
          </p>
        </div>
      </header>
      <Tabs label={`${party.short} sections`}>
        <NavLink to="" end>Overview</NavLink>
        <NavLink to="profile">Positions and policies</NavLink>
        <NavLink to="members">Members</NavLink>
      </Tabs>
      <TabPanel context={q.data} />
    </div>
  );
}

export function PartyOverview() {
  const d = usePartyContext();
  const regional = usePartyRegions(d.party.id);
  return <PartyView d={d} regional={regional.data ?? null} />;
}

function PartyView({ d, regional }: { d: PartyDetail; regional: PartyRegionalStrength | null }) {
  const { party, stats, country, polling } = d;
  const color = partyColor(party.color);
  const parl = d.elections.filter((e) => e.type === 'parliament');
  const ep = d.elections.filter((e) => e.type === 'ep');
  const years = stats.daysInGovernment / 365.25;

  const historySeries = [{ key: 'v', label: party.short, color: party.color }];
  const historyPoints = parl.filter((e) => e.voteShare !== null).map((e) => ({ date: e.date, v: e.voteShare! }));
  const epPoints = ep.filter((e) => e.voteShare !== null).map((e) => ({ date: e.date, v: e.voteShare! }));

  return (
    <div className="stack">
      <div className="tiles" role="list">
        {polling?.average !== null && polling?.average !== undefined && (
          <Tile label="Polling now" value={fmtPct(polling.average)} sub={`${ordinal(polling.rank!)} place${polling.change !== null ? `, ${fmtSigned(polling.change)} in a month` : ''}`} />
        )}
        <Tile label="Last election" value={stats.lastVote !== null ? fmtPct(stats.lastVote) : '—'} sub={stats.lastElection ? fmtDate(stats.lastElection) : 'No results on record'} />
        <Tile label="Best result" value={stats.bestVote ? fmtPct(stats.bestVote.value) : '—'} sub={stats.bestVote ? fmtYear(stats.bestVote.date) : undefined} />
        <Tile label="Elections contested" value={fmtNum(stats.electionsContested)} sub={stats.firstElection ? `since ${fmtYear(stats.firstElection)}, ${stats.wins} won` : undefined} />
        <Tile label="Time in government" value={stats.cabinets ? `${years >= 1 ? years.toFixed(1) + ' years' : Math.round(stats.daysInGovernment) + ' days'}` : 'Never'}
          sub={stats.cabinets ? `${stats.cabinets} cabinets, ${stats.pmCabinets} led${stats.currentlyInGovernment ? ', in office now' : ''}` : 'No cabinet on record'} />
      </div>

      <div className="two-col">
        <section aria-labelledby="hist-title">
          <div className="section-head"><h2 id="hist-title">Election results</h2><p>Vote share in national parliamentary elections</p></div>
          <div className="panel">
            {historyPoints.length >= 2 ? (
              <LineChart series={historySeries} points={historyPoints} discrete height={280} ariaLabel={`${party.short} vote share by election`} />
            ) : <p className="empty-note">{historyPoints.length === 1 ? `One election on record: ${fmtPct(historyPoints[0]!.v)} in ${fmtYear(historyPoints[0]!.date)}.` : 'No parliamentary results on record for this party.'}</p>}
            {epPoints.length >= 2 && (
              <p className="avg-note">European Parliament results: {epPoints.map((p) => `${fmtYear(p.date)} ${fmtPct(p.v)}`).join(', ')}.</p>
            )}
          </div>
        </section>
        {regional && regional.regions.length > 1 ? <RegionalStrength r={regional} d={d} /> : (
          <section aria-labelledby="pos-title">
            <div className="section-head"><h2 id="pos-title">Political position</h2><Link to="profile">More on its positions</Link></div>
            <PositionScales d={d} />
          </section>
        )}
      </div>

      {polling && polling.trend.length > 1 && (
        <section aria-labelledby="poll-title">
          <div className="section-head">
            <h2 id="poll-title">Polling trend</h2>
            <Link to={`/c/${country.iso3}?series=${polling.seriesId}`}>See all {country.name} polls</Link>
          </div>
          <div className="panel">
            <LineChart series={[{ key: 'value', label: polling.label, color: party.color }]} points={polling.trend} height={240}
              markers={undefined} ariaLabel={`${party.short} polling trend`} />
            {polling.lastElection !== null && <p className="avg-note">At the last election it won {fmtPct(polling.lastElection)}.</p>}
          </div>
        </section>
      )}

      {d.cabinets.length > 0 && <GovernmentSection d={d} />}

      {d.elections.length > 0 && (
        <section aria-labelledby="elections-title">
          <div className="section-head"><h2 id="elections-title">Every election</h2></div>
          <div className="panel panel--flush">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th>Type</th><th className="r">Votes</th><th className="r">Place</th><th className="r">Seats</th><th>Government after</th></tr></thead>
                <tbody>
                  {[...d.elections].reverse().map((e) => (
                    <tr key={e.electionId}>
                      <td><Link to={`/election/${e.electionId}`}>{fmtDate(e.date)}</Link></td>
                      <td className="muted">{ELECTION_TYPE_LABEL[e.type]}</td>
                      <td className="r">{fmtPct(e.voteShare)}</td>
                      <td className="r">{e.rank ?? ''}</td>
                      <td className="r">{e.seats !== null ? `${e.seats}${e.seatsTotal ? ` / ${e.seatsTotal}` : ''}` : ''}</td>
                      <td>{e.type === 'parliament' ? (e.inGovernmentAfter ? 'Yes' : <span className="faint">No</span>) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {d.siblings.length > 0 && (
        <section aria-labelledby="others-title">
          <div className="section-head"><h2 id="others-title">Other parties in {country.name}</h2></div>
          <div className="chips">
            {d.siblings.map((s) => (
              <Link key={s.id} to={`/party/${s.id}`} className="chip"><span className="swatch" style={{ background: partyColor(s.color) }} />{s.short}{s.lastVote !== null && <span className="faint num">{fmtPct(s.lastVote, 0)}</span>}</Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function GovernmentSection({ d }: { d: PartyDetail }) {
  const color = partyColor(d.party.color);
  const span = useMemo(() => {
    const start = Date.parse(d.cabinets[0]!.startDate);
    const first = d.stats.firstElection ? Math.min(start, Date.parse(d.stats.firstElection)) : start;
    return { from: first, to: Date.now() };
  }, [d]);
  const pct = (t: number) => ((t - span.from) / (span.to - span.from)) * 100;
  return (
    <section aria-labelledby="gov-title">
      <div className="section-head"><h2 id="gov-title">In government</h2><p>Darker blocks are cabinets this party led</p></div>
      <div className="panel">
        <div className="gov-strip" role="img" aria-label={`${d.party.short} was in ${d.cabinets.length} cabinets`}>
          {d.cabinets.map((c) => {
            const a = Date.parse(c.startDate);
            const b = c.endDate ? Date.parse(c.endDate) : Date.now();
            return <div key={c.id} className="gov-strip__seg" title={`${c.name}: ${fmtDate(c.startDate)} to ${c.endDate ? fmtDate(c.endDate) : 'now'}${c.isPm ? ' (led)' : ''}`}
              style={{ left: `${pct(a)}%`, width: `max(2px, ${pct(b) - pct(a)}%)`, background: color, opacity: c.isPm ? 1 : 0.45 }} />;
          })}
        </div>
        <div className="gov-strip__axis"><span>{new Date(span.from).getUTCFullYear()}</span><span>today</span></div>
        <details style={{ marginTop: 'var(--space-4)' }}>
          <summary style={{ cursor: 'pointer', color: 'var(--violet)' }}>List all {d.cabinets.length} cabinets</summary>
          <div style={{ marginTop: 'var(--space-3)' }}><CabinetList cabinets={[...d.cabinets].reverse()} highlight={d.party.id} /></div>
        </details>
      </div>
    </section>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="tile" role="listitem">
      <div className="tile__label">{label}</div>
      <div className="tile__value">{value}</div>
      {sub && <div className="tile__sub">{sub}</div>}
    </div>
  );
}

export function Scale({ label, value, left, right, color }: { label: string; value: number | null; left: string; right: string; color: string }) {
  if (value === null) return null;
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--t-sm)' }}><span>{label}</span><b className="num">{value.toFixed(1)}</b></div>
      <div className="scale" role="img" aria-label={`${label}: ${value.toFixed(1)} on a scale from 0 (${left}) to 10 (${right})`}>
        <div className="scale__track" />
        <div className="scale__pin" style={{ left: `${(value / 10) * 100}%`, background: color }} />
      </div>
      <div className="scale__ends"><span>{left}</span><span>{right}</span></div>
    </div>
  );
}

const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 >= 11 && n % 100 <= 13) ? 0 : n % 10 < 4 ? n % 10 : 0]}`;

export function PositionScales({ d }: { d: PartyDetail }) {
  const { party } = d;
  const color = partyColor(party.color);
  return (
    <div className="panel scales">
      <Scale label="Left–right" value={party.leftRight} left="Left" right="Right" color={color} />
      <Scale label="Economy" value={party.stateMarket} left="State" right="Market" color={color} />
      <Scale label="Society" value={party.libertyAuthority} left="Liberty" right="Authority" color={color} />
      <Scale label="European integration" value={party.euAntiPro} left="Against" right="For" color={color} />
      {party.leftRight === null && party.stateMarket === null ? (
        <p className="empty-note">No expert positions recorded. These come from ParlGov, which covers EU and OECD parliaments up to 2023.</p>
      ) : <p className="avg-note">Expert placements on 0–10 scales, from ParlGov.</p>}
    </div>
  );
}

function RegionalStrength({ r, d }: { r: PartyRegionalStrength; d: PartyDetail }) {
  const navigate = useNavigate();
  const sheet = useCssVar('--sheet', '#ffffff');
  const color = partyColor(d.party.color);
  const max = Math.max(1, ...r.regions.map((x) => x.share));
  const min = Math.min(...r.regions.map((x) => x.share));
  const byCode = new Map(r.regions.map((x) => [x.code, x]));
  const won = r.regions.filter((x) => x.won).length;
  const plural = r.levelName === 'county' ? 'counties' : `${r.levelName}s`;
  return (
    <section aria-labelledby="regional-title">
      <div className="section-head">
        <h2 id="regional-title">Where its voters are</h2>
        <p>{fmtYear(r.election.date)} {ELECTION_NOUN[r.election.type]}, by {r.levelName}</p>
      </div>
      <div className="panel panel--flush">
        <RegionMap
          geo={r.geo}
          fill={(c) => { const x = byCode.get(c); return x ? mixColor(sheet, color, 0.1 + 0.9 * (x.share / max)) : null; }}
          onSelect={(c) => navigate(`/c/${d.country.iso3}/regions/${c}`)}
          label={`${d.party.short} vote share by ${r.levelName}`}
          describe={(c) => `${byCode.get(c)?.name ?? c}: ${fmtPct(byCode.get(c)?.share)}`}
          tooltip={(c) => {
            const x = byCode.get(c);
            return x ? <><div className="tooltip__title">{x.name}</div><div className="tooltip__row"><i className="tooltip__key" style={{ background: color }} /><b>{fmtPct(x.share)}</b><span>{x.won ? 'came first' : `ranked ${x.rank} of ${r.regions.length}`}</span></div></> : null;
          }}
          maxHeight={340}
        />
        <div className="map-legend">
          <span className="ramp-legend">
            <span className="num">{fmtPct(min, 0)}</span>
            <i style={{ background: `linear-gradient(90deg, ${mixColor(sheet, color, 0.1 + 0.9 * (min / max))}, ${color})` }} />
            <span className="num">{fmtPct(max, 0)}</span>
          </span>
          <span>{won ? `Came first in ${won} of ${r.regions.length} ${plural}` : `Did not win any ${r.levelName}`}{r.nationalShare !== null ? `, ${fmtPct(r.nationalShare)} nationally` : ''}</span>
        </div>
        <div className="strength-list">
          <div>
            <h3>Strongest</h3>
            <ol>{r.regions.slice(0, 3).map((x) => <li key={x.code}><Link to={`/c/${d.country.iso3}/regions/${x.code}`}>{x.name}</Link> <span className="num">{fmtPct(x.share)}</span></li>)}</ol>
          </div>
          <div>
            <h3>Weakest</h3>
            <ol>{r.regions.slice(-3).reverse().map((x) => <li key={x.code}><Link to={`/c/${d.country.iso3}/regions/${x.code}`}>{x.name}</Link> <span className="num">{fmtPct(x.share)}</span></li>)}</ol>
          </div>
        </div>
      </div>
    </section>
  );
}
