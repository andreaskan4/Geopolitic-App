import { NavLink, Link, Outlet, useOutletContext, useParams } from 'react-router';
import type { CountryDetail } from '@geo/shared';
import { useCountry } from '../lib/api';
import { useDocumentTitle } from '../lib/hooks';
import { flag, fmtAgo, fmtDate, fmtNum, fmtYear, isStale, partyColor } from '../lib/format';
import { Tabs, TabPanel } from '../components/Tabs';
import { ErrorState, Loading, PageLoading } from '../components/States';
import { PartyLogo } from '../components/PartyLogo';

export function useCountryContext() {
  return useOutletContext<CountryDetail>();
}

export function CountryLayout() {
  const { iso3 = '' } = useParams();
  const code = iso3.toUpperCase();
  const q = useCountry(code);
  useDocumentTitle(q.data?.country.name);

  if (q.isError) return <div className="page"><ErrorState error={q.error} what={`data for ${code}`} /></div>;
  if (!q.data) return <PageLoading label="Loading country" />;
  const { country, government, average, lastElection } = q.data;
  const pm = government?.parties.find((p) => p.isPm);

  return (
    <div className="page" key={code}>
      <header className="country-head">
        <div className="crumbs"><Link to="/">World</Link> / {country.region}</div>
        <div className="country-title">
          <span className="country-title__flag" aria-hidden>{flag(country.iso2)}</span>
          <h1>{country.name}</h1>
        </div>
        <div className="facts">
          {average && average.values[0] && (
            <span>
              {isStale(country.latestPoll) ? `Led the last polls (${fmtYear(country.latestPoll)}):` : 'Leading the polls:'} <strong><span className="dot" style={{ background: partyColor(average.values[0].color), marginRight: 6 }} /><PartyLogo id={average.values[0].partyId} size={18} className="party-logo-mark--inline" />{average.values[0].name}</strong>
            </span>
          )}
          {country.latestPoll && <span>Latest poll <strong>{fmtAgo(country.latestPoll)}</strong></span>}
          {lastElection && <span>Last election <strong><Link to={`/election/${lastElection.id}`}>{fmtDate(lastElection.date)}</Link></strong></span>}
          {government && (
            <span>
              Government <strong>{government.name}</strong>
              {pm ? <> led by <Link to={`/party/${pm.id}`}>{pm.short}</Link></> : null}
              <span className="faint"> (since {fmtYear(government.startDate)})</span>
            </span>
          )}
          {country.electionCount > 0 && (
            <span><strong>{fmtNum(country.electionCount)}</strong> elections since {fmtYear(country.firstElection)}</span>
          )}
        </div>
      </header>
      <Tabs label={`${country.name} sections`}>
        <NavLink to="" end>Polls</NavLink>
        <NavLink to="elections">Elections</NavLink>
        {q.data.regionCount > 1 && <NavLink to="regions">Regions</NavLink>}
        <NavLink to="parties">Parties</NavLink>
        <NavLink to="system">How elections work</NavLink>
        <NavLink to="community">Community</NavLink>
      </Tabs>
      <TabPanel context={q.data} />
    </div>
  );
}
