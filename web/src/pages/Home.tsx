import { useMemo } from 'react';
import { Link } from 'react-router';
import type { CountrySummary, LatestPollItem } from '@geo/shared';
import { useCountries, useLatestPolls, useMeta } from '../lib/api';
import { useDocumentTitle } from '../lib/hooks';
import { flag, fmtAgo, fmtDate, fmtNum, fmtPct, partyColor } from '../lib/format';
import { WorldMap } from '../components/WorldMap';
import { SegBar } from '../components/Figures';
import { Deferred, ErrorState, Loading } from '../components/States';
import { PartyLogo } from '../components/PartyLogo';

const REGION_ORDER = ['Europe', 'Americas', 'Asia', 'Oceania', 'Middle East', 'Africa'];

export function Home() {
  useDocumentTitle('Polls and elections worldwide');
  const countries = useCountries();
  const latest = useLatestPolls(26);
  const meta = useMeta();

  const withPolls = useMemo(() => (countries.data ?? []).filter((c) => c.leader), [countries.data]);
  const firstYear = useMemo(() => (countries.data ?? []).map((c) => c.firstElection).filter(Boolean).sort()[0]?.slice(0, 4), [countries.data]);

  if (countries.isError) return <div className="page"><ErrorState error={countries.error} what="the country list" /></div>;
  if (countries.data?.length === 0) {
    return (
      <div className="page"><div className="state">
        <h2>No data yet</h2>
        <p>Run <code>npm run ingest</code> in the project folder to download polls and election results, then reload this page.</p>
      </div></div>
    );
  }

  // The hero doesn't wait for data: it is the largest thing on screen, so painting it straight away
  // is what makes the page feel loaded. Figures fill in beside it as they arrive.
  return (
    <div className="page stack">
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero__head">
          <div>
            <h1 className="hero__title" id="hero-title">Who&rsquo;s ahead, everywhere</h1>
            <p className="hero__sub">
              The latest opinion polls from around the world, and election results going back more than a century.
              Pick a country on the map to see its polling trend, past elections and every party&rsquo;s record.
            </p>
          </div>
          <p className="hero__stats">
            {countries.data && meta.data ? (
              <>
                {withPolls.length} countries polled, {fmtNum(meta.data.counts.polls)} polls<br />
                {fmtNum(meta.data.counts.elections)} elections since {firstYear}, updated {fmtAgo(meta.data.pollsImportedAt)}
              </>
            ) : <span className="skeleton__line" style={{ width: 180 }} />}
          </p>
        </div>
        {countries.data ? <WorldMap countries={countries.data} /> : <div className="map-frame map-frame--loading" aria-hidden><div className="skeleton__block" /></div>}
      </section>
      {!countries.data ? <Loading label="Loading countries" /> : (
      <Deferred fallback={<Loading />}>
      <div className="two-col">
        <section aria-labelledby="latest-title" className="offscreen-lazy">
          <div className="section-head">
            <h2 id="latest-title">Latest polls</h2>
            <Link to="/polls">See all recent polls</Link>
          </div>
          <div className="panel panel--flush home-feed">
            {latest.isError ? <div style={{ padding: 16 }}><ErrorState error={latest.error} what="the latest polls" /></div>
              : !latest.data ? <Loading /> : <PollFeed items={latest.data} />}
          </div>
        </section>

        <section aria-labelledby="leaders-title" className="offscreen-lazy">
          <div className="section-head">
            <h2 id="leaders-title">Leading parties</h2>
            <p>From each country&rsquo;s polling average</p>
          </div>
          <LeadersByRegion countries={withPolls} />
        </section>
      </div>
      </Deferred>
      )}
    </div>
  );
}

export function PollFeed({ items }: { items: LatestPollItem[] }) {
  if (!items.length) return <p className="empty-note" style={{ padding: 16 }}>No polls have been imported yet.</p>;
  return (
    <ul className="feed">
      {items.map((p) => (
        <li key={p.pollId}>
          <Link to={`/c/${p.country.iso3}?series=${p.seriesId}`} className="feed__item">
            <span className="feed__flag" aria-hidden>{flag(p.country.iso2)}</span>
            <span style={{ minWidth: 0 }}>
              <span className="feed__country">{p.country.name}{p.kind === 'presidential' ? <span className="faint"> (presidential)</span> : null}</span>
              <span className="feed__meta" style={{ display: 'block' }}>{p.pollster}, {fmtDate(p.endDate)}</span>
            </span>
            <SegBar parts={p.top.map((t) => ({ key: t.label, label: t.label, value: t.value, color: t.color }))} total={100} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function LeadersByRegion({ countries }: { countries: CountrySummary[] }) {
  const groups = REGION_ORDER.map((r) => ({
    region: r,
    list: countries.filter((c) => c.region === r).sort((a, b) => a.name.localeCompare(b.name)),
  })).filter((g) => g.list.length);
  return (
    <div className="leaders">
      {groups.map((g) => (
        <div key={g.region}>
          <h3>{g.region}</h3>
          {g.list.map((c) => (
            <Link key={c.iso3} to={`/c/${c.iso3}`} className="leader-row">
              <span aria-hidden style={{ fontSize: 18 }}>{flag(c.iso2)}</span>
              <span className="leader-row__name">{c.name}</span>
              <span className="leader-row__party">
                <span className="dot" style={{ background: partyColor(c.leader!.color) }} />
                <PartyLogo id={c.leader!.partyId} size={18} />
                {truncate(c.leader!.label, 22)} <b className="num" style={{ color: 'var(--ink)' }}>{fmtPct(c.leader!.value, 0)}</b>
              </span>
            </Link>
          ))}
        </div>
      ))}
    </div>
  );
}

const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
