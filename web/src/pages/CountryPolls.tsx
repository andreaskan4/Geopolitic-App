import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Poll, PollParty, SeriesInfo, SeriesPolls } from '@geo/shared';
import { useSeriesPolls } from '../lib/api';
import { fmtAgo, fmtDate, fmtNum, fmtRange, isStale } from '../lib/format';
import { useCountryContext } from './Country';
import { LineChart, type LinePoint, type ScatterPoint } from '../components/LineChart';
import { AverageBars, Legend } from '../components/Figures';
import { ErrorState, Loading } from '../components/States';
import { CountryElections } from './CountryElections';

type Range = '3m' | '6m' | '1y' | 'all';
const RANGE_DAYS: Record<Range, number | null> = { '3m': 92, '6m': 183, '1y': 365, all: null };
const MAX_DEFAULT_LINES = 8;

/** "Opinion polling for the 2027 Greek parliamentary election" → "2027 election". */
function seriesLabel(s: SeriesInfo): string {
  const year = s.title.match(/\b(19|20)\d{2}\b/)?.[0];
  const ordinal = s.title.match(/\b(\d+)(st|nd|rd|th)\b/)?.[0];
  const kind = s.kind === 'presidential' ? 'Presidential' : 'Parliament';
  if (/\bnext\b/i.test(s.title)) return `${kind}: next election`;
  if (year) return `${kind}: ${year} election`;
  if (ordinal) return `${kind}: ${ordinal} election`;
  return `${kind}: ${s.title}`;
}

export function CountryPolls() {
  const detail = useCountryContext();
  const [params, setParams] = useSearchParams();
  const seriesId = Number(params.get('series')) || detail.currentSeriesId;
  const range = (params.get('range') as Range | null) ?? 'all';
  const q = useSeriesPolls(seriesId);

  if (!detail.series.length) {
    // No polls at all: say so, then show what there is, the election history.
    return (
      <div className="stack">
        <div className="notice" role="status">
          <strong>No opinion polls for {detail.country.name}.</strong>{' '}
          Wikipedia has no polling table we can read for it{detail.country.electionCount > 0 ? ', so here are its past election results instead.' : '.'}
        </div>
        {detail.country.electionCount > 0 && <CountryElections />}
      </div>
    );
  }
  const latestAny = detail.series.map((s) => s.latestPollDate).filter((d): d is string => !!d).sort().at(-1);
  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v === null) next.delete(k); else next.set(k, v);
    setParams(next, { replace: true });
  };

  return (
    <div className="stack">
      {isStale(latestAny) && (
        <div className="notice" role="status">
          <strong>No current polls for {detail.country.name}.</strong>{' '}
          The most recent poll we have is from {fmtDate(latestAny)} ({fmtAgo(latestAny)}), so these are the latest polls available, not live figures.
        </div>
      )}
      <div className="filters">
        {detail.series.length > 1 && (
          <label className="filters__label">
            <span className="visually-hidden">Polling cycle</span>
            <select className="select" value={seriesId ?? ''} onChange={(e) => setParam('series', e.target.value)}>
              {detail.series.map((s) => (
                <option key={s.id} value={s.id}>{seriesLabel(s)} ({s.pollCount} polls, latest {fmtDate(s.latestPollDate)})</option>
              ))}
            </select>
          </label>
        )}
        <div className="seg" role="group" aria-label="Time range">
          {(Object.keys(RANGE_DAYS) as Range[]).map((r) => (
            <button key={r} type="button" aria-pressed={range === r} onClick={() => setParam('range', r === 'all' ? null : r)}>
              {r === 'all' ? 'Whole cycle' : r === '1y' ? '1 year' : r.replace('m', ' months')}
            </button>
          ))}
        </div>
      </div>
      {q.isError ? <ErrorState error={q.error} what="these polls" />
        : !q.data ? <Loading label="Loading polls" />
        : <div className={q.isPlaceholderData ? 'is-refreshing' : undefined}><SeriesView data={q.data} range={range} /></div>}
    </div>
  );
}

function SeriesView({ data, range }: { data: SeriesPolls; range: Range }) {
  const { series, parties, average } = data;
  const unit = series.unit === 'seats' ? ' seats' as const : '%' as const;
  const latest = series.latestPollDate ?? data.polls[0]?.endDate;
  const since = useMemo(() => {
    const days = RANGE_DAYS[range];
    if (!days || !latest) return null;
    const d = new Date(latest + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - days);
    return d.toISOString().slice(0, 10);
  }, [range, latest]);

  // Parties ordered by current average, then table order for the rest.
  const ordered: PollParty[] = useMemo(() => {
    const rank = new Map(average?.values.map((v, i) => [v.label, i]) ?? []);
    return [...parties].sort((a, b) => (rank.get(a.label) ?? 999) - (rank.get(b.label) ?? 999));
  }, [parties, average]);

  const [hidden, setHidden] = useState<Set<string>>(new Set());
  useEffect(() => {
    // Default: show the leading parties, hide the long tail.
    setHidden(new Set(ordered.slice(MAX_DEFAULT_LINES).map((p) => p.label)));
  }, [ordered]);

  const visibleSeries = ordered.filter((p) => !hidden.has(p.label)).map((p) => ({ key: p.label, label: p.label, color: p.color }));
  const trend = useMemo(() => (since ? data.trend.filter((t) => t.date >= since) : data.trend) as LinePoint[], [data.trend, since]);
  const polls = useMemo(() => (since ? data.polls.filter((p) => p.endDate >= since) : data.polls), [data.polls, since]);
  const scatter: ScatterPoint[] = useMemo(() => polls.filter((p) => !p.isElection).flatMap((p) => Object.entries(p.values).map(([key, value]) => ({ date: p.endDate, key, value }))), [polls]);
  const markers = useMemo(() => polls.filter((p) => p.isElection && /election|result/i.test(p.pollster) && !/\b(EP|EU|European|local|municipal|presidential)\b/i.test(p.pollster))
    .map((p) => ({ date: p.endDate, label: 'Election' })), [polls]);
  const lastElection = useMemo(() => {
    const e = data.polls.filter((p) => p.isElection && !/\b(EP|EU|European|local|municipal|presidential|senate)\b/i.test(p.pollster))[0];
    return e?.values;
  }, [data.polls]);

  const avgValues = (average?.values ?? []).map((v) => ({ ...v }));

  return (
    <div className="stack">
      <div className="two-col">
        <section aria-labelledby="trend-title">
          <div className="section-head">
            <h2 id="trend-title">Polling trend</h2>
            <p>{fmtNum(polls.filter((p) => !p.isElection).length)} polls{since ? ` since ${fmtDate(since)}` : ''}; dots are single polls, lines a smoothed average</p>
          </div>
          <div className="panel">
            <Legend
              items={ordered.map((p) => ({ key: p.label, label: p.label, color: p.color }))}
              hidden={hidden}
              onToggle={(k) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
              onOnly={(k) => setHidden(new Set(ordered.map((p) => p.label).filter((l) => l !== k)))}
            />
            {trend.length > 1 ? (
              <LineChart series={visibleSeries} points={trend} scatter={scatter} markers={markers} unit={unit} height={380}
                ariaLabel={`Polling trend for ${data.country.name}`} />
            ) : (
              <p className="empty-note">Not enough polls in this period to draw a trend. The individual polls are listed below.</p>
            )}
            <div className="chart-foot">
              <span>Source: <a href={series.url} target="_blank" rel="noreferrer">{series.title}</a> (Wikipedia)</span>
              <span>Fetched {fmtDate(series.fetchedAt.slice(0, 10))}</span>
            </div>
          </div>
        </section>

        <section aria-labelledby="avg-title">
          <div className="section-head">
            <h2 id="avg-title">Polling average</h2>
          </div>
          <div className="panel">
            {average ? (
              <>
                <AverageBars values={avgValues} unit={unit} marker={unit === '%' ? lastElection : undefined} limit={12} />
                <p className="avg-note">
                  Latest poll from each of {average.nPolls} pollsters between {fmtDate(average.windowStart)} and {fmtDate(average.asOf)}.
                  Change is against the average a month earlier.{lastElection && unit === '%' ? ' The dark tick marks the last election result.' : ''}
                  {series.kind === 'presidential' ? ' These are first-round candidate polls.' : ''}
                  {unit === ' seats' ? ' Polls in this country report projected seats, not vote share.' : ''}
                </p>
              </>
            ) : <p className="empty-note">No average available.</p>}
          </div>
          {data.pollsters.length > 0 && (
            <div style={{ marginTop: 'var(--space-5)' }}>
              <h3 style={{ fontSize: 'var(--t-md)', marginBottom: 8 }}>Pollsters</h3>
              <table className="table">
                <thead><tr><th>Pollster</th><th className="r">Polls</th><th className="r">Latest</th></tr></thead>
                <tbody>
                  {data.pollsters.slice(0, 10).map((p) => (
                    <tr key={p.pollster}><td>{p.pollster}</td><td className="r">{p.polls}</td><td className="r">{fmtDate(p.latest)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <section aria-labelledby="table-title" className="offscreen-lazy">
        <div className="section-head">
          <h2 id="table-title">All polls</h2>
          <p>Highlighted rows are election results</p>
        </div>
        <PollTable polls={polls} parties={ordered} unit={unit} />
      </section>
    </div>
  );
}

const NO_POLLS: Poll[] = [];

function PollTable({ polls: current, parties, unit }: { polls: Poll[]; parties: PollParty[]; unit: '%' | ' seats' }) {
  // The table is below the chart and the biggest thing on the page. Rendering it as a deferred
  // value lets React build it in small interruptible slices after the chart has painted, instead of
  // in the same long task (and again in the background whenever the time range changes).
  const polls = useDeferredValue(current, NO_POLLS);
  const [limit, setLimit] = useState(60);
  if (polls === NO_POLLS && current.length) return <div className="panel panel--flush table-placeholder" aria-busy="true"><Loading label="Loading the poll table" /></div>;
  const cols = parties.filter((p) => polls.some((poll) => poll.values[p.label] !== undefined));
  const hasSample = polls.some((p) => p.sampleSize);
  const hasOthers = polls.some((p) => p.others !== null);
  const rows = polls.slice(0, limit);
  const fmt = (v: number | undefined) => (v === undefined ? '' : unit === '%' ? (Number.isInteger(v) ? String(v) : v.toFixed(1)) : String(Math.round(v)));
  return (
    <div className="panel panel--flush">
      <div className="table-wrap table-scroll">
        <table className="table table--sticky-first">
          <thead>
            <tr>
              <th>Fieldwork</th>
              <th>Pollster</th>
              {hasSample && <th className="r">Sample</th>}
              {cols.map((p) => (
                <th key={p.label} className="r" title={p.name}>
                  <span className="party-head">{p.label.length > 12 ? p.label.slice(0, 11) + '…' : p.label}<i style={{ background: p.color ?? 'var(--rule)' }} /></span>
                </th>
              ))}
              {hasOthers && <th className="r">Others</th>}
              <th className="r">Lead</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const sorted = Object.values(p.values).sort((a, b) => b - a);
              const top = sorted[0];
              const lead = sorted.length > 1 ? sorted[0]! - sorted[1]! : null;
              return (
                <tr key={p.id} className={p.isElection ? 'is-election' : undefined}>
                  <td>{fmtRange(p.startDate, p.endDate)}</td>
                  <td title={p.client ? `For ${p.client}` : undefined}>{p.pollster}{p.client && !p.isElection ? <span className="faint"> / {p.client}</span> : null}</td>
                  {hasSample && <td className="r">{fmtNum(p.sampleSize)}</td>}
                  {cols.map((c) => {
                    const v = p.values[c.label];
                    return <td key={c.label} className={`r ${v !== undefined && v === top ? 'lead' : ''}`}>{fmt(v)}</td>;
                  })}
                  {hasOthers && <td className="r">{fmt(p.others ?? undefined)}</td>}
                  <td className="r">{lead !== null ? (unit === '%' ? lead.toFixed(1) : Math.round(lead)) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="pager">
        <span>Showing {Math.min(limit, polls.length)} of {polls.length} rows{unit === '%' ? ', values in %' : ', values in seats'}</span>
        {limit < polls.length && <button type="button" className="btn-link" onClick={() => setLimit((l) => l + 100)}>Show 100 more</button>}
      </div>
    </div>
  );
}

