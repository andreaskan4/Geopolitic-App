import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import type { Ballot, BallotElection, BallotOption, CountrySupport, Race, RecordedVote, VoteChoice } from '@geo/shared';
import {
  ApiError, useAuth, useBallot, useClearPreference, useCountries, useRecordVote, useSetCountry, useSetPreference, useSupport,
} from '../lib/api';
import { useDocumentTitle } from '../lib/hooks';
import { flag, fmtAgo, fmtDate, fmtNum, fmtPct, partyColor } from '../lib/format';
import { AverageBars } from '../components/Figures';
import { PartyLogo } from '../components/PartyLogo';
import { ErrorState, Loading, PageLoading } from '../components/States';
import { useCountryContext } from './Country';

const RACE_QUESTION: Record<Race, string> = {
  parliament: 'Which party would you vote for if the general election were held today?',
  presidential: 'Which candidate would you vote for in the presidential election?',
};

export function VotePage() {
  useDocumentTitle('Your vote');
  const auth = useAuth();
  const user = auth.data?.user ?? null;
  const ballot = useBallot(!!user);
  const qc = useQueryClient();
  // The session expired or was revoked: forget the stale account so the header shows "Sign in" again.
  useEffect(() => {
    if (ballot.error instanceof ApiError && ballot.error.status === 401) qc.setQueryData(['auth'], { user: null });
  }, [ballot.error, qc]);

  if (auth.isError) return <div className="page"><ErrorState error={auth.error} what="your account" /></div>;
  if (!auth.data) return <PageLoading />;

  return (
    <div className="page vote-page">
      <header className="vote-head">
        <h1>Your vote</h1>
        <p className="muted">
          Say who you support in your country, change your mind whenever you like, and keep a permanent record of how you voted in past general elections.
        </p>
      </header>
      {!user || (ballot.error instanceof ApiError && ballot.error.status === 401) ? <GuestIntro />
        : ballot.isError ? <ErrorState error={ballot.error} what="your ballot" />
          : !ballot.data ? <Loading label="Loading your ballot" />
            : <BallotView ballot={ballot.data} />}
    </div>
  );
}

function GuestIntro() {
  const countries = useCountries();
  const [iso3, setIso3] = useState('');
  const sorted = [...(countries.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="stack">
      <section className="panel vote-cta">
        <div>
          <h2>Join to take part</h2>
          <p className="muted">
            Browsing polls, elections and parties is free and needs no account. To say who you support, or to record how you voted, sign in or create a free account.
          </p>
        </div>
        <div className="vote-cta__actions">
          <Link to="/register?next=/vote" className="btn btn--primary">Create an account</Link>
          <Link to="/login?next=/vote" className="btn btn--ghost">Sign in</Link>
        </div>
      </section>
      <section>
        <div className="section-head">
          <h2>What our users support</h2>
          <select className="select" value={iso3} onChange={(e) => setIso3(e.target.value)} aria-label="Country">
            <option value="">Choose a country</option>
            {sorted.map((c) => <option key={c.iso3} value={c.iso3}>{flag(c.iso2)} {c.name}</option>)}
          </select>
        </div>
        {iso3 ? <SupportPanel iso3={iso3} /> : <p className="empty-note">Pick a country to see what registered users there support.</p>}
      </section>
    </div>
  );
}

function BallotView({ ballot }: { ballot: Ballot }) {
  const country = ballot.user.country;
  const elsewhere = ballot.record.filter((r) => r.country.iso3 !== country?.iso3);
  return (
    <div className="stack">
      <CountryChooser ballot={ballot} />
      {country && (
        <>
          <section aria-labelledby="intent-title">
            <div className="section-head">
              <h2 id="intent-title">Who you support today</h2>
              <p>You can change this at any time</p>
            </div>
            {ballot.races.length === 0
              ? <p className="empty-note">We have no current polls or recent results for {country.name}, so there is nothing to choose from yet.</p>
              : <div className="race-grid">{ballot.races.map((r) => <RaceCard key={r.kind} race={r} />)}</div>}
          </section>

          <section aria-labelledby="record-title">
            <div className="section-head">
              <h2 id="record-title">How you voted</h2>
              <p>Past general elections in {country.name}. Once recorded, a vote can&rsquo;t be changed.</p>
            </div>
            {ballot.elections.length === 0
              ? <p className="empty-note">No past general elections with results are on record for {country.name}.</p>
              : <ElectionList elections={ballot.elections} />}
          </section>

          <section aria-labelledby="community-title">
            <div className="section-head">
              <h2 id="community-title">Users in {country.name}</h2>
              <Link to={`/c/${country.iso3}/community`}>Open on the country page</Link>
            </div>
            <SupportPanel iso3={country.iso3} />
          </section>
        </>
      )}
      {elsewhere.length > 0 && (
        <section aria-labelledby="elsewhere-title">
          <div className="section-head"><h2 id="elsewhere-title">Votes recorded in other countries</h2></div>
          <div className="panel panel--flush">
            <ul className="vote-list">
              {elsewhere.map((r) => (
                <li key={`${r.country.iso3}${r.date}`} className="vote-item">
                  <div className="vote-item__when"><b>{flag(r.country.iso2)} {r.country.name}</b><span className="muted">{fmtDate(r.date)}</span></div>
                  <RecordedChoice r={r} />
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
    </div>
  );
}

function CountryChooser({ ballot }: { ballot: Ballot }) {
  const countries = useCountries();
  const setCountry = useSetCountry();
  const current = ballot.user.country;
  const [editing, setEditing] = useState(!current);
  const [choice, setChoice] = useState(current?.iso3 ?? '');
  const sorted = [...(countries.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const hasIntentions = ballot.races.some((r) => r.preference);

  if (!editing && current) {
    return (
      <div className="vote-country">
        <span className="vote-country__flag" aria-hidden>{flag(current.iso2)}</span>
        <div>
          <div className="faint" style={{ fontSize: 'var(--t-xs)' }}>Signed in as {ballot.user.username}. You vote in</div>
          <div className="vote-country__name"><Link to={`/c/${current.iso3}`}>{current.name}</Link></div>
        </div>
        <button type="button" className="btn-link" onClick={() => setEditing(true)}>Change country</button>
      </div>
    );
  }
  const changing = !!current && choice !== current.iso3;
  return (
    <form
      className="panel vote-country-form"
      onSubmit={(e) => { e.preventDefault(); if (choice) setCountry.mutate(choice, { onSuccess: () => setEditing(false) }); }}
    >
      <label className="field">
        <span>{current ? 'Country you vote in' : 'First, which country do you vote in?'}</span>
        <select className="select" value={choice} onChange={(e) => setChoice(e.target.value)} required>
          <option value="" disabled>Choose a country</option>
          {sorted.map((c) => <option key={c.iso3} value={c.iso3}>{flag(c.iso2)} {c.name}</option>)}
        </select>
      </label>
      {changing && hasIntentions && (
        <p className="form-note">Who you support in {current!.name} will be cleared. Votes you&rsquo;ve already recorded are kept.</p>
      )}
      {setCountry.error && <p className="form-error" role="alert">{setCountry.error.message}</p>}
      <div className="row-actions">
        <button type="submit" className="btn btn--primary" disabled={!choice || setCountry.isPending || choice === current?.iso3}>Save</button>
        {current && <button type="button" className="btn btn--ghost" onClick={() => { setChoice(current.iso3); setEditing(false); }}>Cancel</button>}
      </div>
    </form>
  );
}

function RaceCard({ race }: { race: Ballot['races'][number] }) {
  const set = useSetPreference();
  const clear = useClearPreference();
  const [showAll, setShowAll] = useState(false);
  const pref = race.preference;
  const LIMIT = 10;
  // Keep the user's pick visible even when it is outside the top of the list.
  const shown = showAll ? race.options : race.options.filter((o, i) => i < LIMIT || o.label === pref?.label);
  const pending = set.isPending || clear.isPending;
  const stale = pref && !race.options.some((o) => o.label === pref.label);
  const err = set.error ?? clear.error;

  return (
    <fieldset className="panel race" disabled={pending}>
      <legend className="race__title">{race.title}</legend>
      <p className="race__question">{RACE_QUESTION[race.kind]}</p>
      <div className="race__options" role="radiogroup">
        {shown.map((o) => (
          <OptionRow
            key={o.label} o={o} name={`race-${race.kind}`} checked={pref?.label === o.label}
            onPick={() => set.mutate({ kind: race.kind, label: o.label })}
          />
        ))}
      </div>
      {race.options.length > LIMIT && (
        <button type="button" className="btn-link" onClick={() => setShowAll((s) => !s)}>
          {showAll ? 'Show fewer' : `Show all ${race.options.length}`}
        </button>
      )}
      <div className="race__status" aria-live="polite">
        {err ? <span className="form-error">{err.message}</span>
          : pref ? (
            <>
              <span>
                You support <b>{pref.name}</b>{stale ? ' (no longer in the polls)' : ''}. Updated {fmtAgo(pref.updatedAt)}.
              </span>
              <button type="button" className="btn-link" onClick={() => clear.mutate(race.kind)}>Clear</button>
            </>
          ) : <span className="muted">Not chosen yet</span>}
      </div>
    </fieldset>
  );
}

function OptionRow({ o, name, checked, onPick, showShare = true }: { o: BallotOption; name: string; checked: boolean; onPick: () => void; showShare?: boolean }) {
  return (
    <label className={`option${checked ? ' option--checked' : ''}`}>
      <input type="radio" name={name} checked={checked} onChange={onPick} />
      <span className="swatch" style={{ background: partyColor(o.color) }} />
      <PartyLogo id={o.partyId} size={22} />
      <span className="option__name">
        <b>{o.label}</b>{o.name !== o.label && <span className="muted"> {o.name}</span>}
      </span>
      {showShare && o.share !== null && <span className="option__share num faint">{fmtPct(o.share)}</span>}
    </label>
  );
}

function ElectionList({ elections }: { elections: BallotElection[] }) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? elections : elections.slice(0, 5);
  return (
    <div className="panel panel--flush">
      <ul className="vote-list">
        {shown.map((e) => <ElectionItem key={e.id} e={e} />)}
      </ul>
      {elections.length > 5 && (
        <div style={{ padding: 'var(--space-3) var(--space-4)', borderTop: '1px solid var(--rule-soft)' }}>
          <button type="button" className="btn-link" onClick={() => setShowAll((s) => !s)}>
            {showAll ? 'Show recent elections only' : `Show all ${elections.length} elections`}
          </button>
        </div>
      )}
    </div>
  );
}

function ElectionItem({ e }: { e: BallotElection }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="vote-item">
      <div className="vote-item__when">
        <Link to={`/election/${e.id}`}><b>{e.date.slice(0, 4)} general election</b></Link>
        <span className="muted">{fmtDate(e.date)}</span>
      </div>
      {e.recorded ? <RecordedChoice r={e.recorded} />
        : open ? <RecordForm e={e} onCancel={() => setOpen(false)} />
          : <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen(true)}>Record my vote</button>}
    </li>
  );
}

function RecordedChoice({ r }: { r: RecordedVote }) {
  return (
    <div className="recorded">
      <span className="recorded__lock" aria-hidden>
        <svg width="12" height="12" viewBox="0 0 16 16"><path fill="currentColor" d="M4 7V5a4 4 0 1 1 8 0v2h1v8H3V7h1Zm2 0h4V5a2 2 0 1 0-4 0v2Z" /></svg>
      </span>
      {r.party ? (
        <span className="recorded__choice">
          <span className="swatch" style={{ background: partyColor(r.party.color) }} />
          <PartyLogo id={r.party.id} size={20} />
          {r.party.id ? <Link to={`/party/${r.party.id}`}><b>{r.party.short}</b></Link> : <b>{r.party.short}</b>}
          {r.party.name !== r.party.short && <span className="muted"> {r.party.name}</span>}
        </span>
      ) : <span className="recorded__choice"><b>{r.choice === 'blank' ? 'Blank or spoilt ballot' : 'Another party'}</b></span>}
      <span className="faint recorded__when">Recorded {fmtDate(r.recordedAt.slice(0, 10))}</span>
    </div>
  );
}

function RecordForm({ e, onCancel }: { e: BallotElection; onCancel: () => void }) {
  const record = useRecordVote();
  const [pick, setPick] = useState<string>('');
  const [sure, setSure] = useState(false);
  const choice: VoteChoice | null = pick === 'other' ? 'other' : pick === 'blank' ? 'blank' : pick ? 'party' : null;
  const picked = e.options.find((o) => String(o.partyId) === pick);
  const submit = () => {
    if (!choice) return;
    record.mutate({ electionId: e.id, choice, partyId: choice === 'party' ? Number(pick) : undefined });
  };
  return (
    <form className="record-form" onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
      <fieldset disabled={record.isPending}>
        <legend className="visually-hidden">Who did you vote for in {e.date.slice(0, 4)}?</legend>
        <div className="race__options race__options--compact" role="radiogroup">
          {e.options.map((o) => (
            <OptionRow key={o.partyId} o={o} name={`vote-${e.id}`} checked={pick === String(o.partyId)} onPick={() => setPick(String(o.partyId))} />
          ))}
          <label className={`option${pick === 'other' ? ' option--checked' : ''}`}>
            <input type="radio" name={`vote-${e.id}`} checked={pick === 'other'} onChange={() => setPick('other')} />
            <span className="option__name"><b>Another party</b><span className="muted"> not listed here</span></span>
          </label>
          <label className={`option${pick === 'blank' ? ' option--checked' : ''}`}>
            <input type="radio" name={`vote-${e.id}`} checked={pick === 'blank'} onChange={() => setPick('blank')} />
            <span className="option__name"><b>Blank or spoilt ballot</b></span>
          </label>
        </div>
        <label className="confirm">
          <input type="checkbox" checked={sure} onChange={(ev) => setSure(ev.target.checked)} />
          <span>
            I voted {picked ? <>for <b>{picked.label}</b></> : choice === 'blank' ? <>blank</> : choice === 'other' ? <>for another party</> : '…'} in
            the {fmtDate(e.date)} election. I understand this record is permanent and can&rsquo;t be changed.
          </span>
        </label>
        {record.error && <p className="form-error" role="alert">{record.error.message}</p>}
        <div className="row-actions">
          <button type="submit" className="btn btn--primary" disabled={!choice || !sure}>Record vote permanently</button>
          <button type="button" className="btn btn--ghost" onClick={onCancel}>Cancel</button>
        </div>
      </fieldset>
    </form>
  );
}

// ───────────────────────────────────────────── aggregated support (public)

export function SupportPanel({ iso3 }: { iso3: string }) {
  const q = useSupport(iso3);
  if (q.isError) return <ErrorState error={q.error} what="community figures" />;
  if (!q.data) return <Loading />;
  return <SupportView s={q.data} />;
}

function SupportView({ s }: { s: CountrySupport }) {
  if (s.users === 0) {
    return <p className="empty-note">No registered users vote in {s.country.name} yet.</p>;
  }
  const bars = (entries: CountrySupport['races'][number]['entries']) =>
    entries.map((e) => ({ label: e.label, name: e.name, value: e.share, change: null, color: e.color, partyId: e.partyId }));
  const notEnough = (total: number) => (
    <p className="empty-note">
      {total} {total === 1 ? 'person has' : 'people have'} answered so far. Results appear once at least {s.minResponses} have, so no one&rsquo;s choice can be singled out.
    </p>
  );
  return (
    <div className="stack stack--tight">
      <p className="muted">{fmtNum(s.users)} registered {s.users === 1 ? 'user votes' : 'users vote'} in {s.country.name}. This is a self-selected group, not a poll.</p>
      {s.races.length === 0 && <p className="empty-note">Nobody has said who they support yet.</p>}
      {s.races.map((r) => (
        <div className="panel" key={r.kind}>
          <h3 className="panel__title">{r.kind === 'parliament' ? 'Party they would vote for today' : 'Presidential candidate they support'} <span className="faint num">({fmtNum(r.total)})</span></h3>
          {r.entries.length ? <AverageBars values={bars(r.entries)} max={100} limit={10} /> : notEnough(r.total)}
        </div>
      ))}
      {s.elections.map((e) => (
        <div className="panel" key={e.date}>
          <h3 className="panel__title">
            How they voted in {e.id ? <Link to={`/election/${e.id}`}>{fmtDate(e.date)}</Link> : fmtDate(e.date)} <span className="faint num">({fmtNum(e.total)})</span>
          </h3>
          {e.entries.length ? <AverageBars values={bars(e.entries)} max={100} limit={10} /> : notEnough(e.total)}
        </div>
      ))}
    </div>
  );
}

/** Country tab: what registered users there support. */
export function CountryCommunity() {
  const { country } = useCountryContext();
  const { iso3 = '' } = useParams();
  const auth = useAuth();
  const user = auth.data?.user;
  return (
    <div className="stack">
      <section>
        <div className="section-head">
          <h2>What users in {country.name} support</h2>
          {user
            ? <Link to="/vote">{user.country?.iso3 === iso3.toUpperCase() ? 'Change your choice' : 'Go to your vote'}</Link>
            : <Link to={`/register?next=/vote&country=${country.iso3}`}>Create an account to take part</Link>}
        </div>
        <SupportPanel iso3={country.iso3} />
      </section>
    </div>
  );
}
