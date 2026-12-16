import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { CountryElections as CE, ElectionSummary, ElectionType } from '@geo/shared';
import { useCountryElections } from '../lib/api';
import { ELECTION_TYPE_LABEL, FAMILY_LABEL, fmtDate, fmtPct, fmtYear, partyColor } from '../lib/format';
import { useCountryContext } from './Country';
import { LineChart, type LinePoint } from '../components/LineChart';
import { Legend, SegBar } from '../components/Figures';
import { ErrorState, Loading } from '../components/States';
import { PartyLogo } from '../components/PartyLogo';

export function CountryElections() {
  const detail = useCountryContext();
  const q = useCountryElections(detail.country.iso3);
  const [params, setParams] = useSearchParams();
  const types = detail.electionTypes.map((t) => t.type);
  const type = (params.get('type') as ElectionType | null) ?? types[0] ?? 'parliament';

  if (q.isError) return <ErrorState error={q.error} what="the election history" />;
  if (!q.data) return <Loading label="Loading elections" />;
  if (!q.data.elections.length) {
    return (
      <div className="state">
        <h2>No election results on record</h2>
        <p>
          Neither ParlGov nor Wikipedia&rsquo;s election articles had results we could read for {detail.country.name}.
          {detail.series.length > 0 && <> The <Link to="..">polls</Link> are still available.</>}
        </p>
      </div>
    );
  }
  const elections = q.data.elections.filter((e) => e.type === type);
  return (
    <div className="stack">
      {types.length > 1 && (
        <div className="filters">
          <div className="seg" role="group" aria-label="Election type">
            {types.map((t) => (
              <button key={t} type="button" aria-pressed={t === type} onClick={() => setParams(t === types[0] ? {} : { type: t }, { replace: true })}>
                {ELECTION_TYPE_LABEL[t] ?? t}
              </button>
            ))}
          </div>
        </div>
      )}
      <HistoryChart data={q.data} elections={elections} />
      <section aria-labelledby="all-elections">
        <div className="section-head">
          <h2 id="all-elections">Every {ELECTION_TYPE_LABEL[type]?.toLowerCase()} election</h2>
          <p>{elections.length} elections, {fmtYear(elections[elections.length - 1]?.date)} to {fmtYear(elections[0]?.date)}</p>
        </div>
        <ElectionTimeline data={q.data} elections={elections} />
      </section>
    </div>
  );
}

function HistoryChart({ data, elections }: { data: CE; elections: ElectionSummary[] }) {
  const partyById = useMemo(() => new Map(data.parties.map((p) => [p.id, p])), [data.parties]);
  // Series: parties that reached 8% at least once (or the top 8 by best result).
  const candidates = useMemo(() => {
    const best = new Map<number, number>();
    const last = new Map<number, string>();
    for (const e of elections) for (const r of e.results) {
      if (r.voteShare === null) continue;
      best.set(r.partyId, Math.max(best.get(r.partyId) ?? 0, r.voteShare));
      if (!last.has(r.partyId) || e.date > last.get(r.partyId)!) last.set(r.partyId, e.date);
    }
    return [...best.entries()]
      .filter(([id]) => { const p = partyById.get(id); return p && !/^(none|other|ind)/i.test(p.short); })
      .sort((a, b) => (last.get(b[0]) ?? '').localeCompare(last.get(a[0]) ?? '') || b[1] - a[1])
      .filter(([, v]) => v >= 8)
      .map(([id]) => id);
  }, [elections, partyById]);

  const [hidden, setHidden] = useState<Set<string>>(new Set());
  useEffect(() => setHidden(new Set(candidates.slice(8).map(String))), [candidates]);

  const points: LinePoint[] = useMemo(() => [...elections].reverse().map((e) => {
    const pt: LinePoint = { date: e.date };
    for (const r of e.results) if (r.voteShare !== null && candidates.includes(r.partyId)) pt[String(r.partyId)] = r.voteShare;
    return pt;
  }), [elections, candidates]);

  if (elections.length < 2 || !candidates.length) return null;
  const items = candidates.map((id) => { const p = partyById.get(id)!; return { key: String(id), label: p.short, color: p.color }; });
  return (
    <section aria-labelledby="history-title">
      <div className="section-head">
        <h2 id="history-title">Vote share over time</h2>
        <p>Parties that won at least 8% in an election; others are hidden</p>
      </div>
      <div className="panel">
        <Legend items={items} hidden={hidden}
          onToggle={(k) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
          onOnly={(k) => setHidden(new Set(items.map((i) => i.key).filter((x) => x !== k)))} />
        <LineChart series={items.filter((i) => !hidden.has(i.key))} points={points} discrete height={360}
          ariaLabel={`Vote share by party in ${data.country.name} elections`} formatX={fmtDate} />
      </div>
    </section>
  );
}

function ElectionTimeline({ data, elections }: { data: CE; elections: ElectionSummary[] }) {
  const partyById = useMemo(() => new Map(data.parties.map((p) => [p.id, p])), [data.parties]);
  const byDecade = useMemo(() => {
    const m = new Map<string, ElectionSummary[]>();
    for (const e of elections) {
      const d = `${e.date.slice(0, 3)}0s`;
      m.set(d, [...(m.get(d) ?? []), e]);
    }
    return [...m.entries()];
  }, [elections]);
  return (
    <>
      {byDecade.map(([decade, list]) => (
        <div className="decade" key={decade}>
          <h3>{decade}</h3>
          <div className="timeline">
            {list.map((e) => (
              <Link key={e.id} to={`/election/${e.id}`} className="election-tile">
                <div className="election-tile__year">{e.date.slice(0, 4)}</div>
                <div className="election-tile__date">{fmtDate(e.date)}</div>
                {e.winner && (
                  <div className="election-tile__winner">
                    <span className="dot" style={{ background: partyColor(e.winner.color) }} />
                    <PartyLogo id={e.winner.id} size={16} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {e.winner.candidate ? <>{e.winner.candidate} <span className="faint">({e.winner.short})</span></> : e.winner.short}
                    </span>
                    <span className="faint num" style={{ marginLeft: 'auto' }}>{e.winner.voteShare !== null ? fmtPct(e.winner.voteShare, 0) : `${e.winner.seats} seats`}</span>
                  </div>
                )}
                <SegBar thin parts={e.results.filter((r) => (r.voteShare ?? 0) > 0).slice(0, 8).map((r) => ({
                  key: String(r.partyId), label: partyById.get(r.partyId)?.short ?? '?', value: r.voteShare ?? 0, color: partyById.get(r.partyId)?.color ?? null,
                }))} total={100} />
              </Link>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

export function CountryParties() {
  const detail = useCountryContext();
  const q = useCountryElections(detail.country.iso3);
  const [sort, setSort] = useState<'recent' | 'best' | 'lr'>('recent');
  const rows = useMemo(() => {
    if (!q.data) return [];
    const stats = new Map<number, { n: number; best: number; last: number | null; lastDate: string; first: string }>();
    for (const e of [...q.data.elections].reverse()) {
      if (e.type !== 'parliament') continue;
      for (const r of e.results) {
        const s = stats.get(r.partyId) ?? { n: 0, best: 0, last: null, lastDate: '', first: e.date };
        s.n++;
        s.best = Math.max(s.best, r.voteShare ?? 0);
        s.last = r.voteShare;
        s.lastDate = e.date;
        stats.set(r.partyId, s);
      }
    }
    const govIds = new Set(detail.government?.parties.map((p) => p.id) ?? []);
    const pollAvg = new Map(detail.average?.values.filter((v) => v.partyId).map((v) => [v.partyId!, v.value]) ?? []);
    const list = q.data.parties.map((p) => ({ p, s: stats.get(p.id), gov: govIds.has(p.id), poll: pollAvg.get(p.id) ?? null }))
      .filter((r) => r.s || r.poll !== null || r.p.candidate || r.p.listed)
      .filter((r) => !/^(none|other|independents?$)/i.test(r.p.short));
    // Polling figure: the party's own, else its presidential candidate's.
    const polled = (r: (typeof list)[number]) => r.poll ?? r.p.candidate?.value ?? -1;
    list.sort((a, b) => sort === 'best' ? (b.s?.best ?? 0) - (a.s?.best ?? 0)
      : sort === 'lr' ? (a.p.leftRight ?? 99) - (b.p.leftRight ?? 99)
      : polled(b) - polled(a) || (b.s?.lastDate ?? '').localeCompare(a.s?.lastDate ?? '') || (b.s?.last ?? 0) - (a.s?.last ?? 0)
        || (a.p.founded ?? 9999) - (b.p.founded ?? 9999));
    return list;
  }, [q.data, detail, sort]);
  const has = useMemo(() => ({
    results: rows.some((r) => r.s),
    family: rows.some((r) => r.p.family),
    lr: rows.some((r) => r.p.leftRight !== null),
    poll: rows.some((r) => r.poll !== null || r.p.candidate),
  }), [rows]);

  if (q.isError) return <ErrorState error={q.error} what="the party list" />;
  if (!q.data) return <Loading label="Loading parties" />;
  return (
    <section>
      <div className="section-head">
        <h2>{rows.length} parties</h2>
        {(has.results || has.lr) && (
          <div className="seg" role="group" aria-label="Sort parties">
            <button type="button" aria-pressed={sort === 'recent'} onClick={() => setSort('recent')}>Current relevance</button>
            {has.results && <button type="button" aria-pressed={sort === 'best'} onClick={() => setSort('best')}>Best result</button>}
            {has.lr && <button type="button" aria-pressed={sort === 'lr'} onClick={() => setSort('lr')}>Left to right</button>}
          </div>
        )}
      </div>
      <div className="panel panel--flush">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Party</th>
                {has.family && <th>Family</th>}
                {has.lr && <th className="r">Left–right</th>}
                {has.poll && <th className="r">Polling now</th>}
                {has.results && <><th className="r">Last result</th><th className="r">Best result</th><th className="r">Elections</th></>}
                <th>Active</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, s, gov, poll }) => (
                <tr key={p.id}>
                  <td style={{ whiteSpace: 'normal', minWidth: 220 }}>
                    <span className="swatch" style={{ background: partyColor(p.color), marginRight: 8, verticalAlign: -1 }} />
                    <PartyLogo id={p.id} size={22} className="party-logo-mark--inline" />
                    <Link to={`/party/${p.id}`}><b>{p.short}</b></Link>{p.name !== p.short && <span className="muted"> {p.name}</span>}
                    {gov && <span className="pm-badge" style={{ marginLeft: 8 }} title="Part of the most recent cabinet on record">Gov</span>}
                  </td>
                  {has.family && <td className="muted">{p.family ? FAMILY_LABEL[p.family] ?? p.family : ''}</td>}
                  {has.lr && <td className="r">{p.leftRight !== null ? p.leftRight.toFixed(1) : ''}</td>}
                  {has.poll && (
                    <td className="r">
                      {poll !== null ? fmtPct(poll)
                        : p.candidate ? <span title={`${p.candidate.name}, the party's candidate in the presidential polls`}>{fmtPct(p.candidate.value)} <span className="muted">({p.candidate.name.split(' ').at(-1)})</span></span>
                        : ''}
                    </td>
                  )}
                  {has.results && (
                    <>
                      <td className="r">{s?.last !== null && s?.last !== undefined ? fmtPct(s.last) : ''}</td>
                      <td className="r">{s ? fmtPct(s.best) : ''}</td>
                      <td className="r">{s?.n ?? ''}</td>
                    </>
                  )}
                  <td className="muted">{s ? `${fmtYear(s.first)}–${fmtYear(s.lastDate)}` : p.founded ? `${p.founded}–${p.dissolved ?? ''}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="avg-note">
        {has.lr && 'Left–right positions are ParlGov expert scores from 0 (far left) to 10 (far right). '}
        {has.results && 'Results are parliamentary elections only. '}
        {rows.some((r) => r.p.listed) && 'Parties that have won seats in parliament, from the Party Facts database; years are when each was active. '}
        {rows.some((r) => r.p.candidate && r.poll === null) && 'Where a party has no polling of its own, the figure is its candidate’s average in the presidential polls.'}
      </p>
    </section>
  );
}
