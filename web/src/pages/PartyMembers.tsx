import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { PartyMember, PartyMembers as Page } from '@geo/shared';
import { usePartyMembers, type MemberFilters } from '../lib/api';
import { useDebounced } from '../lib/hooks';
import { age, capitalize, fmtNum, fmtWdDate, fmtYear, partyColor } from '../lib/format';
import { ErrorState, Loading } from '../components/States';
import { usePartyContext } from './Party';
import { PartyLogo } from '../components/PartyLogo';

const SORTS: { value: MemberFilters['sort']; label: string }[] = [
  { value: 'notable', label: 'Most prominent first' },
  { value: 'name', label: 'Name' },
  { value: 'youngest', label: 'Youngest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'joined', label: 'Most recently joined' },
];

export function PartyMembers() {
  const d = usePartyContext();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const q = useDebounced(text.trim(), 250);
  const filters: MemberFilters = {
    q,
    status: (params.get('status') as MemberFilters['status']) ?? 'current',
    sort: (params.get('sort') as MemberFilters['sort']) ?? 'notable',
    office: params.get('office') === '1',
  };
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v === null) next.delete(k); else next.set(k, v);
    setParams(next, { replace: true });
  };
  const query = usePartyMembers(d.party.id, filters);

  if (query.isError) {
    return (query.error as { status?: number }).status === 404
      ? <p className="empty-note">No member list for this party.</p>
      : <ErrorState error={query.error} what="members" />;
  }
  const first = query.data?.pages[0];
  if (!first) return <Loading label="Loading members" />;
  if (first.counts.all === 0) {
    return (
      <p className="empty-note">
        Wikidata lists no members of {d.party.name}{q ? ` matching “${q}”` : ''}. Members appear here when Wikidata records them as belonging to the party.
      </p>
    );
  }
  const items = query.data!.pages.flatMap((p) => p.items);
  const color = partyColor(d.party.color);

  return (
    <div className="stack">
      <section aria-labelledby="members-title">
        <div className="section-head">
          <h2 id="members-title">Members</h2>
          <p>Politicians and public figures Wikidata records as {d.party.short} members</p>
        </div>
        <MemberSummary page={first} color={color} onOccupation={(o) => setText(o)} />
      </section>

      <section aria-label="Member list">
        <div className="filters member-filters">
          <input className="input" type="search" placeholder="Search names, roles, places" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search members" />
          <div className="seg" role="group" aria-label="Membership status">
            {(['current', 'former', 'all'] as const).map((s) => (
              <button key={s} type="button" aria-pressed={filters.status === s} onClick={() => set('status', s === 'current' ? null : s)}>
                {s === 'current' ? `Current ${fmtNum(first.counts.current)}` : s === 'former' ? `Former ${fmtNum(first.counts.former)}` : 'All'}
              </button>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={filters.office} onChange={(e) => set('office', e.target.checked ? '1' : null)} />
            Held public office
          </label>
          <label className="filters__label">
            Sort{' '}
            <select className="select" value={filters.sort} onChange={(e) => set('sort', e.target.value === 'notable' ? null : e.target.value)}>
              {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
        </div>
        <p className="muted result-count" aria-live="polite">
          {fmtNum(first.total)} {first.total === 1 ? 'person' : 'people'}{q ? ` matching “${q}”` : ''}
        </p>
        {items.length === 0 ? (
          <p className="empty-note">Nobody matches. Try a different search, or include former members.</p>
        ) : (
          <ul className={`members ${query.isPlaceholderData ? 'is-refreshing' : ''}`}>
            {items.map((m) => <MemberRow key={m.qid} m={m} color={color} />)}
          </ul>
        )}
        {query.hasNextPage && (
          <button type="button" className="btn" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>
            {query.isFetchingNextPage ? 'Loading…' : `Show ${Math.min(30, first.total - items.length)} more of ${fmtNum(first.total - items.length)}`}
          </button>
        )}
        <p className="avg-note">
          From <a href="https://www.wikidata.org" target="_blank" rel="noreferrer">Wikidata</a> (CC0): people with a “member of political party” statement.
          Coverage is best for elected politicians; “current” means no end date is recorded and the person is alive.
        </p>
      </section>
    </div>
  );
}

function MemberSummary({ page, color, onOccupation }: { page: Page; color: string; onOccupation: (o: string) => void }) {
  const g = page.gender;
  const known = g.female + g.male + g.other;
  const women = known ? Math.round((g.female / known) * 100) : null;
  return (
    <div className="member-summary panel">
      <div>
        <div className="tile__label">On record</div>
        <div className="tile__value">{fmtNum(page.counts.current)}</div>
        <div className="tile__sub">current, and {fmtNum(page.counts.former)} former</div>
      </div>
      {women !== null && (
        <div>
          <div className="tile__label">Women</div>
          <div className="tile__value">{women}%</div>
          <div className="gender-bar" role="img" aria-label={`${g.female} women, ${g.male} men${g.other ? `, ${g.other} other` : ''}`}>
            <span style={{ width: `${women}%`, background: color }} />
          </div>
        </div>
      )}
      {page.medianBirthYear && (
        <div>
          <div className="tile__label">Median birth year</div>
          <div className="tile__value">{page.medianBirthYear}</div>
          <div className="tile__sub">among {page.counts.current ? 'current' : 'all'} members</div>
        </div>
      )}
      {page.topOccupations.length > 0 && (
        <div className="member-summary__occ">
          <div className="tile__label">Most common backgrounds</div>
          <div className="chips">
            {page.topOccupations.slice(0, 8).map((o) => (
              <button key={o.label} type="button" className="chip" onClick={() => onOccupation(o.label)} title={`Show members who are a ${o.label}`}>
                {capitalize(o.label)} <span className="faint num">{fmtNum(o.count)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function initials(name: string) {
  const parts = name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1]![0] : '')).toUpperCase();
}

function MemberRow({ m, color }: { m: PartyMember; color: string }) {
  const [open, setOpen] = useState(false);
  const [imgOk, setImgOk] = useState(true);
  const link = m.articleUrl ?? `https://www.wikidata.org/wiki/${m.qid}`;
  const life = m.birth
    ? m.death ? `${fmtYear(m.birth)}–${fmtYear(m.death)}` : `Born ${fmtWdDate(m.birth)} (age ${age(m.birth)})`
    : m.death ? `Died ${fmtWdDate(m.death)}` : null;
  const positions = open ? m.positions : m.positions.slice(0, 3);
  const span = (a: string | null, b: string | null) => (a || b ? ` (${a ? fmtYear(a) : '?'}–${b ? fmtYear(b) : ''})` : '');
  return (
    <li className="member">
      <div className="member__photo" style={{ borderColor: color }}>
        {m.image && imgOk
          ? <img src={m.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgOk(false)} />
          : <span aria-hidden>{initials(m.name)}</span>}
      </div>
      <div className="member__body">
        <div className="member__name">
          <a href={link} target="_blank" rel="noreferrer">{m.name}</a>
          {!m.current && <span className="member__badge">{m.death ? 'Deceased' : 'Former member'}</span>}
        </div>
        {m.description && <p className="member__desc">{capitalize(m.description)}</p>}
        <dl className="member__facts">
          {(life || m.birthplace) && <div><dt>Life</dt><dd>{[life, m.birthplace ? `from ${m.birthplace}` : null].filter(Boolean).join(', ')}</dd></div>}
          {m.occupations.length > 0 && <div><dt>Work</dt><dd>{m.occupations.map(capitalize).join(', ')}</dd></div>}
          {m.education.length > 0 && <div><dt>Education</dt><dd>{m.education.join('; ')}</dd></div>}
          {m.positions.length > 0 && (
            <div>
              <dt>Offices</dt>
              <dd>
                {positions.map((p, i) => <span key={p.title + i} className="member__pos">{capitalize(p.title)}{span(p.start, p.end)}{p.terms && p.terms > 1 ? `, ${p.terms} terms` : ''}</span>)}
                {m.positions.length > 3 && (
                  <button type="button" className="btn-link" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                    {open ? 'fewer' : `${m.positions.length - 3} more`}
                  </button>
                )}
              </dd>
            </div>
          )}
          {(m.memberSince || m.memberUntil) && <div><dt>In party</dt><dd>{m.memberSince ? `From ${fmtWdDate(m.memberSince)}` : 'Joined ?'}{m.memberUntil ? ` to ${fmtWdDate(m.memberUntil)}` : ''}</dd></div>}
          {m.otherParties.length > 0 && (
            <div>
              <dt>Also in</dt>
              <dd className="member__others">{m.otherParties.map((p) => <Link key={p.id} to={`/party/${p.id}/members`} className="chip"><span className="swatch" style={{ background: partyColor(p.color) }} /><PartyLogo id={p.id} size={16} />{p.short}</Link>)}</dd>
            </div>
          )}
        </dl>
      </div>
    </li>
  );
}
