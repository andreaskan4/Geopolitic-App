import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useCountries, useLatestPolls, useMeta } from '../lib/api';
import { useDocumentTitle } from '../lib/hooks';
import { fmtAgo, fmtDate, fmtNum } from '../lib/format';
import { PollFeed } from './Home';
import { ErrorState, Loading, PageLoading } from '../components/States';

export function LatestPollsPage() {
  useDocumentTitle('Latest polls');
  const q = useLatestPolls(150);
  const countries = useCountries();
  const [region, setRegion] = useState('all');
  const regionOf = useMemo(() => new Map((countries.data ?? []).map((c) => [c.iso3, c.region])), [countries.data]);
  const regions = useMemo(() => [...new Set((countries.data ?? []).filter((c) => c.leader).map((c) => c.region))], [countries.data]);
  const items = (q.data ?? []).filter((p) => region === 'all' || regionOf.get(p.country.iso3) === region);
  return (
    <div className="page" style={{ paddingTop: 'var(--space-6)' }}>
      <div className="section-head">
        <h1 className="page-title">Latest polls</h1>
        <div className="seg" role="group" aria-label="Region">
          <button type="button" aria-pressed={region === 'all'} onClick={() => setRegion('all')}>All regions</button>
          {regions.map((r) => <button key={r} type="button" aria-pressed={region === r} onClick={() => setRegion(r)}>{r}</button>)}
        </div>
      </div>
      <p className="muted" style={{ marginBottom: 'var(--space-5)' }}>The newest national polls from every country we track, most recent first. Bars show the four largest parties or candidates.</p>
      <div className="panel panel--flush">
        {q.isError ? <div style={{ padding: 16 }}><ErrorState error={q.error} what="the latest polls" /></div> : !q.data ? <Loading /> : <PollFeed items={items} />}
      </div>
    </div>
  );
}

export function About() {
  useDocumentTitle('About the data');
  const meta = useMeta();
  const countries = useCountries();
  const coverage = useMemo(() => {
    const cs = countries.data ?? [];
    return { polls: cs.filter((c) => c.latestPoll).length, history: cs.filter((c) => c.electionCount > 0).length, missing: cs.filter((c) => !c.latestPoll) };
  }, [countries.data]);
  if (meta.isError) return <div className="page"><ErrorState error={meta.error} what="the data summary" /></div>;
  if (!meta.data) return <PageLoading />;
  const m = meta.data;
  return (
    <div className="page" style={{ paddingTop: 'var(--space-6)', maxWidth: 860 }}>
      <h1 className="page-title" style={{ marginBottom: 'var(--space-4)' }}>About the data</h1>
      <div className="stack" style={{ lineHeight: 1.6 }}>
        <section>
          <p>
            The database holds {fmtNum(m.counts.polls)} opinion polls in {m.counts.series} polling series, {fmtNum(m.counts.elections)} elections and {fmtNum(m.counts.parties)} parties
            across {m.counts.countries} countries. {coverage.polls} countries have polls and {coverage.history} have election results.
            Polls were last refreshed {fmtAgo(m.pollsImportedAt)} ({m.pollsImportedAt ? fmtDate(m.pollsImportedAt.slice(0, 10)) : 'never'}).
          </p>
        </section>
        <section>
          <h2 style={{ fontSize: 'var(--t-xl)', marginBottom: 8 }}>Sources</h2>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Source</th><th>What it provides</th><th>Licence</th></tr></thead>
            <tbody>
              {m.sources.map((s) => (
                <tr key={s.name}><td><a href={s.url} target="_blank" rel="noreferrer">{s.name}</a></td><td style={{ whiteSpace: 'normal' }}>{s.covers}</td><td>{s.license}</td></tr>
              ))}
            </tbody>
          </table></div>
        </section>
        <section>
          <h2 style={{ fontSize: 'var(--t-xl)', marginBottom: 8 }}>How it works</h2>
          <p style={{ maxWidth: '68ch' }}>
            Polls are read from the tables in each country&rsquo;s &ldquo;Opinion polling for the next … election&rdquo; article on English Wikipedia, or from the
            election article itself when there is no separate polling page. The parser finds the national voting-intention tables, reads party columns,
            party colours, fieldwork dates, pollsters and sample sizes, and skips regional, leadership and seat-projection tables.
          </p>
          <p style={{ maxWidth: '68ch', marginTop: 12 }}>
            The polling average takes the latest poll from each pollster in the 30 days before the most recent poll, so frequent pollsters don&rsquo;t dominate.
            Trend lines are a Gaussian-weighted moving average (12-day bandwidth) that gives larger samples slightly more weight.
          </p>
          <p style={{ maxWidth: '68ch', marginTop: 12 }}>
            Historical results, party families, left–right positions and cabinets come from ParlGov. Elections after ParlGov&rsquo;s cut-off (mid-2023), and for countries it
            doesn&rsquo;t cover, are taken from the election-result rows of the polling tables, so they have vote shares but no seats.
          </p>
          <p style={{ maxWidth: '68ch', marginTop: 12 }}>
            Regional results come from <a href="https://doi.org/10.7910/DVN/IQRYP5" target="_blank" rel="noreferrer">EU-NED</a>, the European NUTS-level
            election dataset (CC0), which covers 31 European countries. Region boundaries are from Eurostat&rsquo;s GISCO service, &copy; EuroGeographics for the
            administrative boundaries. <a href="https://partyfacts.herokuapp.com" target="_blank" rel="noreferrer">Party Facts</a> links EU-NED and ParlGov parties to each other and to Wikipedia.
          </p>
          <p style={{ maxWidth: '68ch', marginTop: 12 }}>
            &ldquo;How elections work&rdquo; pages and party profiles combine text from Wikipedia articles (CC BY-SA, linked on each page) with facts from
            <a href="https://www.wikidata.org" target="_blank" rel="noreferrer"> Wikidata</a> (CC0). Party members are the people Wikidata records as members
            of the party: mostly politicians and other public figures, not the full membership.
          </p>
        </section>
        <section>
          <h2 style={{ fontSize: 'var(--t-xl)', marginBottom: 8 }}>Refreshing the data</h2>
          <p>Run <code>npm run ingest:polls</code> to re-download polls (pages are cached for six hours), <code>npm run ingest:regions</code> for regional results, <code>npm run ingest:info</code> for country and party information, or <code>npm run ingest</code> to refresh everything.</p>
        </section>
        {coverage.missing.length > 0 && (
          <section>
            <h2 style={{ fontSize: 'var(--t-xl)', marginBottom: 8 }}>Countries without current polls</h2>
            <p className="muted">
              {coverage.missing.map((c, i) => <span key={c.iso3}>{i > 0 && ', '}<Link to={`/c/${c.iso3}`}>{c.name}</Link></span>)}. Their polling pages either don&rsquo;t
              exist yet or use a table layout the parser doesn&rsquo;t recognise.
            </p>
          </section>
        )}
      </div>
    </div>
  );
}

export function NotFound() {
  useDocumentTitle('Page not found');
  return (
    <div className="page"><div className="state">
      <h1>This page doesn&rsquo;t exist</h1>
      <p>Check the address, or <Link to="/">start from the world map</Link>.</p>
    </div></div>
  );
}
