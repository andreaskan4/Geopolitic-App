import { Link, useParams } from 'react-router';
import type { Cabinet, ElectionDetail } from '@geo/shared';
import { useElection } from '../lib/api';
import { useDocumentTitle } from '../lib/hooks';
import { ELECTION_NOUN, FAMILY_LABEL, flag, fmtDate, fmtNum, fmtPct, fmtSigned, partyColor } from '../lib/format';
import { Hemicycle } from '../components/Hemicycle';
import { AverageBars } from '../components/Figures';
import { ErrorState, Loading, PageLoading } from '../components/States';
import { PartyLogo } from '../components/PartyLogo';

export function Election() {
  const id = Number(useParams().id);
  const q = useElection(id);
  const e = q.data;
  useDocumentTitle(e ? `${e.country.name} ${ELECTION_NOUN[e.type]} ${e.date.slice(0, 4)}` : undefined);
  if (q.isError) return <div className="page"><ErrorState error={q.error} what="this election" /></div>;
  if (!e) return <PageLoading label="Loading election" />;
  return <div className={`page ${q.isPlaceholderData ? 'is-refreshing' : ''}`}><ElectionView e={e} /></div>;
}

function ElectionView({ e }: { e: ElectionDetail }) {
  const named = e.results.filter((r) => !/^(none|other)/i.test(r.party.short) || (r.voteShare ?? 0) > 0);
  const withSeats = e.results.filter((r) => (r.seats ?? 0) > 0);
  const seatGroups = [...withSeats]
    .sort((a, b) => (a.party.leftRight ?? 5.01) - (b.party.leftRight ?? 5.01))
    .map((r) => ({ key: String(r.party.id), label: r.party.short, seats: r.seats!, color: r.party.color }));
  const winner = named[0];
  // Presidential elections: rows are candidates, each with their party.
  const byCandidate = e.results.some((r) => r.candidate);
  const label = (r: ElectionDetail['results'][number]) => (r.candidate ? `${r.candidate.split(' ').at(-1)} (${r.party.short})` : r.party.short);
  const hasFamily = e.results.some((r) => r.party.family);
  const hasSeats = e.results.some((r) => r.seats !== null);
  const totalSeats = e.seatsTotal ?? withSeats.reduce((a, r) => a + (r.seats ?? 0), 0);
  const majority = Math.floor(totalSeats / 2) + 1;

  return (
    <div className="stack">
      <header className="election-head" style={{ paddingTop: 'var(--space-6)' }}>
        <div className="crumbs">
          <Link to="/">World</Link> / <Link to={`/c/${e.country.iso3}`}>{flag(e.country.iso2)} {e.country.name}</Link> / <Link to={`/c/${e.country.iso3}/elections${e.type !== 'parliament' ? `?type=${e.type}` : ''}`}>Elections</Link>
        </div>
        <h1>{e.country.name} {ELECTION_NOUN[e.type]}, {fmtDate(e.date)}</h1>
        {winner && (
          <p className="muted" style={{ marginTop: 8, fontSize: 'var(--t-md)' }}>
            Won by {winner.candidate && <><strong style={{ color: 'var(--ink)' }}>{winner.candidate}</strong> (</>}
            <PartyLogo id={winner.party.id} size={20} className="party-logo-mark--inline" /><Link to={`/party/${winner.party.id}`} style={{ color: 'var(--ink)', fontWeight: 600 }}>{winner.party.name}</Link>{winner.candidate && ')'}
            {winner.voteShare !== null && <> with {fmtPct(winner.voteShare)} of the vote</>}
            {winner.seats !== null && totalSeats ? <> and {winner.seats} of {totalSeats} seats{winner.seats >= majority ? ', a majority' : ''}</> : null}.
          </p>
        )}
        <div className="prevnext">
          {e.previous && <Link to={`/election/${e.previous.id}`}>Previous election ({e.previous.date.slice(0, 4)})</Link>}
          {e.next && <Link to={`/election/${e.next.id}`}>Next election ({e.next.date.slice(0, 4)})</Link>}
          {e.regionCount > 1 && <Link to={`/c/${e.country.iso3}/regions?election=${e.id}`}>Results in {e.regionCount} regions</Link>}
        </div>
      </header>

      <div className={seatGroups.length ? 'two-col two-col--even' : undefined}>
        {seatGroups.length > 0 && (
          <section aria-labelledby="seats-title">
            <div className="section-head"><h2 id="seats-title">Seats</h2><p>Parties ordered from left to right</p></div>
            <div className="panel hemicycle-wrap">
              <Hemicycle groups={seatGroups} />
              <div className="chips" style={{ justifyContent: 'center' }}>
                {seatGroups.map((g) => (
                  <Link key={g.key} to={`/party/${g.key}`} className="chip"><span className="swatch" style={{ background: partyColor(g.color) }} />{g.label} {g.seats}</Link>
                ))}
              </div>
            </div>
          </section>
        )}
        <section aria-labelledby="votes-title">
          <div className="section-head"><h2 id="votes-title">Vote share</h2>{e.previous && <p>Change since {e.previous.date.slice(0, 4)}; the tick marks the previous result</p>}</div>
          <div className="panel">
            <AverageBars
              values={named.filter((r) => r.voteShare !== null).map((r) => ({ label: label(r), name: r.candidate ? `${r.candidate}, ${r.party.name}` : r.party.name, value: r.voteShare!, change: r.voteChange, color: r.party.color, partyId: r.party.id }))}
              marker={Object.fromEntries(named.filter((r) => r.voteShare !== null && r.voteChange !== null).map((r) => [label(r), r.voteShare! - r.voteChange!]))}
              limit={14}
            />
          </div>
        </section>
      </div>

      <section aria-labelledby="results-title">
        <div className="section-head"><h2 id="results-title">Full results</h2></div>
        <div className="panel panel--flush">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {byCandidate && <th>Candidate</th>}<th>Party</th>{hasFamily && <th>Family</th>}<th className="r">Votes</th><th className="r">Change</th>
                  {hasSeats && <><th className="r">Seats</th><th className="r">Change</th><th className="r">Seat share</th></>}
                </tr>
              </thead>
              <tbody>
                {e.results.map((r) => (
                  <tr key={r.party.id}>
                    {byCandidate && <td><b>{r.candidate}</b></td>}
                    <td style={{ whiteSpace: 'normal', minWidth: 220 }}>
                      <span className="swatch" style={{ background: partyColor(r.party.color), marginRight: 8, verticalAlign: -1 }} />
                      <PartyLogo id={r.party.id} size={22} className="party-logo-mark--inline" />
                      <Link to={`/party/${r.party.id}`}><b>{r.party.short}</b></Link>{r.party.name !== r.party.short && <span className="muted"> {r.party.name}</span>}
                    </td>
                    {hasFamily && <td className="muted">{r.party.family ? FAMILY_LABEL[r.party.family] ?? r.party.familyName : ''}</td>}
                    <td className="r">{fmtPct(r.voteShare)}</td>
                    <td className={`r ${r.voteChange && r.voteChange > 0 ? 'up' : r.voteChange && r.voteChange < 0 ? 'down' : ''}`}>{fmtSigned(r.voteChange)}</td>
                    {hasSeats && (
                      <>
                        <td className="r">{fmtNum(r.seats)}</td>
                        <td className="r">{r.seatChange !== null ? fmtSigned(r.seatChange, 0) : ''}</td>
                        <td className="r">{r.seats !== null && totalSeats ? fmtPct((r.seats / totalSeats) * 100) : ''}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <p className="avg-note">
          Source: {e.source === 'parlgov' ? <a href="https://www.parlgov.org" target="_blank" rel="noreferrer">ParlGov</a>
            : e.source === 'euned' ? <>votes summed over regions from <a href="https://doi.org/10.7910/DVN/IQRYP5" target="_blank" rel="noreferrer">EU-NED</a> (vote shares only, votes cast abroad not included)</>
            : /^opinion polling/i.test(e.sourceRef ?? '')
              ? <>the baseline row of <a href={`https://en.wikipedia.org/wiki/${encodeURIComponent((e.sourceRef ?? '').replace(/ /g, '_'))}`} target="_blank" rel="noreferrer">{e.sourceRef}</a> on Wikipedia (vote shares only)</>
              : <>the results box of <a href={`https://en.wikipedia.org/wiki/${encodeURIComponent((e.sourceRef ?? '').replace(/ /g, '_'))}`} target="_blank" rel="noreferrer">{e.sourceRef}</a> on Wikipedia{byCandidate ? ', which lists the main candidates (in two-round elections, usually the deciding round)' : !hasSeats ? ' (vote shares only)' : ''}</>}.
        </p>
      </section>

      {e.cabinets.length > 0 && (
        <section aria-labelledby="cab-title">
          <div className="section-head"><h2 id="cab-title">Governments formed after this election</h2></div>
          <div className="panel"><CabinetList cabinets={e.cabinets} /></div>
        </section>
      )}
    </div>
  );
}

export function CabinetList({ cabinets, highlight }: { cabinets: Cabinet[]; highlight?: number }) {
  return (
    <div>
      {cabinets.map((c) => (
        <div className="cabinet" key={c.id}>
          <div className="cabinet__name">{c.name}{c.caretaker && <span className="faint" style={{ fontWeight: 400 }}> (caretaker)</span>}</div>
          <div className="muted" style={{ fontSize: 'var(--t-sm)' }}>
            {fmtDate(c.startDate)} to {c.endDate ? fmtDate(c.endDate) : 'present or unknown'}
            {c.seats !== null && c.seatsTotal ? <>, {c.seats} of {c.seatsTotal} seats ({c.seats * 2 > c.seatsTotal ? 'majority' : 'minority'})</> : null}
          </div>
          <div className="chips">
            {c.parties.map((p) => (
              <Link key={p.id} to={`/party/${p.id}`} className="chip" style={p.id === highlight ? { borderColor: 'var(--ink)' } : undefined}>
                <span className="swatch" style={{ background: partyColor(p.color) }} /><PartyLogo id={p.id} size={16} />{p.short}{p.isPm && <span className="pm-badge">PM</span>}
              </Link>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
