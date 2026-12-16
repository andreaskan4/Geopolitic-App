import { Link } from 'react-router';
import type { PartyProfile as Profile } from '@geo/shared';
import { usePartyProfile } from '../lib/api';
import { capitalize, fmtNum, fmtWdDate, fmtYear } from '../lib/format';
import { Loading } from '../components/States';
import { TextBlocks, WikiSource } from '../components/TextBlocks';
import { PositionScales, usePartyContext } from './Party';


export function PartyProfile() {
  const d = usePartyContext();
  const q = usePartyProfile(d.party.id);
  if (q.isLoading) return <Loading label="Loading profile" />;
  const p = q.data;
  return (
    <div className="two-col">
      <div className="stack">
        {p?.intro.length ? (
          <section aria-labelledby="about-title">
            <div className="section-head"><h2 id="about-title">About</h2></div>
            <TextBlocks blocks={p.intro} collapseAfter={2} source={p.article ? <WikiSource {...p.article} /> : undefined} />
          </section>
        ) : null}
        {p?.policies.map((s, i) => (
          <section key={s.title} aria-labelledby={`pol-${i}`}>
            <div className="section-head"><h2 id={`pol-${i}`}>{s.title}</h2></div>
            <TextBlocks blocks={s.blocks} collapseAfter={8} source={p.article ? <WikiSource {...p.article} /> : undefined} />
          </section>
        ))}
        {p && !p.policies.length && (
          <p className="empty-note">
            Wikipedia's article on {d.party.short} has no section on ideology, policies or platform{p.article ? <>; <a href={p.article.url} target="_blank" rel="noreferrer">read the full article</a> for more</> : ''}.
          </p>
        )}
        {!p && (
          <p className="empty-note">
            This party isn't linked to Wikidata yet, so there is no profile, policy text or member list. Only the expert positions from ParlGov are shown.
          </p>
        )}
        <section aria-labelledby="scales-title">
          <div className="section-head"><h2 id="scales-title">Where experts place it</h2></div>
          <PositionScales d={d} />
        </section>
      </div>
      {p && (
        <aside aria-labelledby="facts-title">
          <div className="section-head"><h2 id="facts-title">Key facts</h2></div>
          <KeyFacts p={p} />
        </aside>
      )}
    </div>
  );
}

function KeyFacts({ p }: { p: Profile }) {
  const rows: [string, React.ReactNode][] = [];
  if (p.description) rows.push(['In short', capitalize(p.description)]);
  if (p.founded) rows.push(['Founded', fmtWdDate(p.founded)]);
  if (p.dissolved) rows.push(['Dissolved', fmtWdDate(p.dissolved)]);
  if (p.leaders.length) {
    rows.push([p.leaders.length > 1 ? 'Leaders on record' : 'Leader on record', (
      <ul className="plain" key="l">
        {p.leaders.map((l) => <li key={l.name}>{l.name}{l.since ? <span className="muted">, since {fmtYear(l.since)}</span> : null}</li>)}
      </ul>
    )]);
  }
  if (p.headquarters) rows.push(['Headquarters', p.headquarters]);
  if (p.memberCount) rows.push(['Membership', <>{fmtNum(p.memberCount.value)} members{p.memberCount.date ? <span className="muted"> ({fmtYear(p.memberCount.date)})</span> : null}</>]);
  if (p.alignment.length) rows.push(['Political position', capitalize(p.alignment.join(', '))]);
  if (p.memberships.length) rows.push(['Affiliations, past and present', (
    <ul className="plain" key="m">{p.memberships.map((m) => <li key={m}>{m}</li>)}</ul>
  )]);
  if (p.notableMembers) rows.push(['People on record', <Link key="mem" to="../members" relative="path">{fmtNum(p.currentMembers)} current and {fmtNum(p.notableMembers - p.currentMembers)} former members</Link>]);
  if (p.website) rows.push(['Website', <a key="w" href={p.website} target="_blank" rel="noreferrer">{p.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>]);

  return (
    <div className="panel">
      {p.logo && <img className="party-logo" src={p.logo} alt={`${p.party.short} logo`} loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
      <dl className="factsheet">
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {p.ideologies.length > 0 && (
        <>
          <h3 className="panel__title" style={{ marginTop: 'var(--space-5)' }}>Ideology</h3>
          <div className="chips">{p.ideologies.map((i) => <span key={i} className="chip chip--plain">{capitalize(i)}</span>)}</div>
        </>
      )}
      <p className="avg-note">From <a href={p.wikidataUrl} target="_blank" rel="noreferrer">Wikidata</a> (CC0). Ideology labels are as Wikidata's editors record them.</p>
    </div>
  );
}
