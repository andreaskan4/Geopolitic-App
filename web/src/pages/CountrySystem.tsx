import { Link } from 'react-router';
import type { CountrySystem as System } from '@geo/shared';
import { useCountrySystem } from '../lib/api';
import { capitalize, fmtDate, fmtNum, fmtYear } from '../lib/format';
import { ErrorState, Loading } from '../components/States';
import { TextBlocks, WikiSource } from '../components/TextBlocks';
import { useCountryContext } from './Country';

const SYSTEM_HEADING: Record<string, string> = { parliament: 'Electing the parliament', presidential: 'Electing the president' };

export function CountrySystem() {
  const { country } = useCountryContext();
  const q = useCountrySystem(country.iso3);
  if (q.isError) return <ErrorState error={q.error} what="election information" />;
  if (!q.data) return <Loading label="Loading election information" />;
  const d = q.data;
  const nothing = !d.overview && !d.systems.length && !d.governmentForm;
  if (nothing) {
    return (
      <p className="empty-note">
        No description of {country.name}'s electoral system has been imported yet. Run <code>npm run ingest -- info</code> to fetch it from Wikipedia and Wikidata.
      </p>
    );
  }
  return (
    <div className="two-col system">
      <div className="stack">
        {d.overview && (
          <section aria-labelledby="overview-title">
            <div className="section-head"><h2 id="overview-title">How elections work in {country.name}</h2></div>
            <TextBlocks blocks={d.overview.blocks} collapseAfter={3} source={<WikiSource {...d.overview} />} />
          </section>
        )}
        {d.systems.map((s) => (
          <section key={s.kind + s.title} aria-labelledby={`sys-${s.kind}`}>
            <div className="section-head">
              <h2 id={`sys-${s.kind}`}>{d.systems.length > 1 ? SYSTEM_HEADING[s.kind] : 'The electoral system'}</h2>
            </div>
            <TextBlocks blocks={s.blocks} collapseAfter={7} source={<WikiSource title={s.title} url={s.url} />} />
          </section>
        ))}
        {!d.systems.length && (
          <p className="empty-note">Wikipedia has no "Electoral system" section for {country.name}'s recent elections, so only the overview is shown.</p>
        )}
      </div>
      <aside aria-labelledby="glance-title">
        <div className="section-head"><h2 id="glance-title">At a glance</h2></div>
        <Factsheet d={d} />
      </aside>
    </div>
  );
}

function Factsheet({ d }: { d: System }) {
  const f = d.facts;
  const rows: [string, React.ReactNode][] = [];
  if (d.governmentForm) rows.push(['System of government', capitalize(d.governmentForm)]);
  if (d.headOfState) rows.push(['Head of state', <Office key="hos" {...d.headOfState} />]);
  if (d.headOfGovernment && d.headOfGovernment.office !== d.headOfState?.office) rows.push(['Head of government', <Office key="hog" {...d.headOfGovernment} />]);
  if (d.legislatures.length) {
    rows.push([d.legislatures.length > 1 ? 'Legislature' : 'Legislature', (
      <ul className="plain" key="leg">
        {d.legislatures.map((l) => <li key={l.name}>{l.name}{l.seats ? <span className="muted">, {fmtNum(l.seats)} seats</span> : null}</li>)}
      </ul>
    )]);
  }
  if (f.seatsTotal) {
    rows.push(['Parliament size', <>{fmtNum(f.seatsTotal)} seats, {fmtNum(f.majority)} for a majority<span className="muted"> ({fmtYear(f.seatsDate)} election)</span></>]);
  }
  if (f.averageIntervalYears) rows.push(['How often', `An election every ${f.averageIntervalYears} years on average${f.firstElection && f.firstElection < '1990' ? ' since 1990' : ''}`]);
  if (f.lastElection) rows.push(['Last election', <Link key="le" to={`/election/${f.lastElection.id}`}>{fmtDate(f.lastElection.date)}</Link>]);
  if (f.nextElectionYear) rows.push(['Next election', `Due in ${f.nextElectionYear}`]);
  if (f.turnout) rows.push(['Turnout', `${f.turnout.value}% at the ${fmtYear(f.turnout.date)} election`]);
  if (f.partiesWithSeats) rows.push(['Parties in parliament', `${f.partiesWithSeats} after the ${fmtYear(f.seatsDate)} election`]);
  if (f.effectivePartiesVotes) {
    rows.push(['Fragmentation', (
      <span key="enp">
        {f.effectivePartiesVotes} effective parties by votes{f.effectivePartiesSeats ? `, ${f.effectivePartiesSeats} by seats` : ''}
        <span className="muted"> (Laakso–Taagepera index: 2 means a two-party system)</span>
      </span>
    )]);
  }
  if (f.cabinets) {
    rows.push(['Governments', `${f.cabinets} cabinets on record${f.coalitionShare !== null ? `, ${f.coalitionShare}% of them coalitions` : ''}${f.averageCabinetYears ? `, lasting ${f.averageCabinetYears} years on average` : ''}`]);
  }
  const counts = [
    f.parliamentElections ? `${f.parliamentElections} parliamentary` : null,
    f.presidentialElections ? `${f.presidentialElections} presidential` : null,
    f.epElections ? `${f.epElections} European Parliament` : null,
  ].filter(Boolean);
  if (counts.length) rows.push(['Elections on record', `${counts.join(', ')}${f.firstElection ? `, since ${fmtYear(f.firstElection)}` : ''}`]);

  return (
    <div className="panel">
      <dl className="factsheet">
        {rows.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      <p className="avg-note">
        Offices and legislatures from <a href="https://www.wikidata.org" target="_blank" rel="noreferrer">Wikidata</a>
        {d.fetchedAt ? `, as of ${fmtDate(d.fetchedAt.slice(0, 10))}` : ''}. Other figures are computed from the election and cabinet records in this app.
      </p>
    </div>
  );
}

function Office({ office, holder }: { office: string | null; holder: string | null }) {
  return <>{holder ?? 'Vacant'}{office ? <span className="muted">, {capitalize(office)}</span> : null}</>;
}
