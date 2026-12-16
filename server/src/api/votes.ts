/**
 * Accounts and voting.
 *  - Anyone can read the aggregated support for a country.
 *  - Registered users pick the country they vote in, set (and change) who they intend to vote for,
 *    and record who they actually voted for in past general elections. A recorded vote is final.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type {
  AuthState, Ballot, BallotElection, BallotOption, CountryRef, CountrySupport, ElectionType, Preference, Race, RecordedVote, SupportEntry, User, VoteChoice,
} from '@geo/shared';
import { all, one } from '../db/index.js';
import {
  clearFailures, clearSessionCookie, createSession, deleteSession, getDummyHash, hashPassword, lockedFor, readCookie, recordFailure,
  SESSION_COOKIE, sessionUser, setSessionCookie, verifyPassword, type UserRow,
} from '../auth.js';
import { countryRef, displayName, seriesAverage, seriesParties, type SeriesRow } from './queries.js';

/** Aggregates are hidden until this many people have answered. */
const MIN_RESPONSES = 3;
/** Recorded votes are offered for general elections from this year on. */
const FIRST_RECORDABLE = '1970-01-01';
const RACE_TITLE: Record<Race, string> = { parliament: 'Parliament', presidential: 'President' };

const NO_STORE = 'private, no-store';

const username = z.string().trim().min(3, 'Username must be at least 3 characters').max(32, 'Username must be at most 32 characters')
  .regex(/^[A-Za-z0-9_.-]+$/, 'Username can only contain letters, digits, dots, dashes and underscores');
const password = z.string().min(8, 'Password must be at least 8 characters').max(200, 'Password is too long');
const iso3 = z.string().regex(/^[A-Za-z]{3}$/).transform((s) => s.toUpperCase());

type Fail = { statusCode: number; error: string; message: string };
const fail = (reply: FastifyReply, statusCode: number, message: string) =>
  reply.code(statusCode).header('Cache-Control', NO_STORE).send({ statusCode, error: statusCode === 401 ? 'Unauthorized' : statusCode === 403 ? 'Forbidden' : statusCode === 409 ? 'Conflict' : statusCode === 429 ? 'Too Many Requests' : 'Bad Request', message } satisfies Fail);

function toUser(db: DatabaseSync, u: UserRow): User {
  return { id: u.id, username: u.username, country: u.country_iso3 ? countryRef(db, u.country_iso3) ?? null : null, createdAt: u.created_at };
}

// ───────────────────────────────────────────── ballot building

function latestSeries(db: DatabaseSync, iso3: string, kind: Race): SeriesRow | undefined {
  return one<SeriesRow>(db, `SELECT * FROM poll_series WHERE country_iso3 = ? AND kind = ? AND poll_count > 0 ORDER BY latest_poll_date DESC LIMIT 1`, iso3, kind);
}

/** Options for a race: everyone in the latest poll series (polling leaders first), else the last election's parties. */
function raceOptions(db: DatabaseSync, iso3: string, kind: Race): { seriesId: number | null; options: BallotOption[] } {
  const s = latestSeries(db, iso3, kind);
  if (s) {
    const avg = seriesAverage(db, s.id);
    const share = new Map((avg?.values ?? []).map((v) => [v.label, v.value]));
    const options = seriesParties(db, s.id)
      .map((p) => ({ label: p.label, name: p.name, partyId: p.partyId, color: p.color, share: share.get(p.label) ?? null }))
      .sort((a, b) => (b.share ?? -1) - (a.share ?? -1));
    if (options.length) return { seriesId: s.id, options };
  }
  if (kind !== 'parliament') return { seriesId: null, options: [] };
  const last = one<{ id: number }>(db, `SELECT e.id FROM elections e WHERE e.country_iso3 = ? AND e.type = 'parliament'
    AND EXISTS (SELECT 1 FROM election_results r WHERE r.election_id = e.id) ORDER BY e.date DESC LIMIT 1`, iso3);
  return { seriesId: null, options: last ? electionOptions(db, last.id) : [] };
}

function electionOptions(db: DatabaseSync, electionId: number): BallotOption[] {
  return all<{ id: number; name_short: string; name: string; name_english: string | null; source: string; color: string | null; vote_share: number | null }>(db, `
    SELECT p.id, p.name_short, p.name, p.name_english, p.source, p.color, r.vote_share
    FROM election_results r JOIN parties p ON p.id = r.party_id
    WHERE r.election_id = ? ORDER BY r.vote_share DESC NULLS LAST, r.seats DESC NULLS LAST`, electionId)
    .map((p) => ({ label: p.name_short, name: displayName(p), partyId: p.id, color: p.color, share: p.vote_share }));
}

interface RecordedRow {
  country_iso3: string; election_type: ElectionType; election_date: string; choice: VoteChoice;
  party_id: number | null; party_short: string | null; party_name: string | null; party_color: string | null; recorded_at: string;
}

function toRecorded(db: DatabaseSync, r: RecordedRow): RecordedVote {
  const e = one<{ id: number }>(db, 'SELECT id FROM elections WHERE country_iso3 = ? AND type = ? AND date = ?', r.country_iso3, r.election_type, r.election_date);
  return {
    country: countryRef(db, r.country_iso3) ?? { iso3: r.country_iso3, iso2: '', name: r.country_iso3 },
    type: r.election_type, date: r.election_date, electionId: e?.id ?? null, choice: r.choice,
    party: r.choice === 'party' ? { id: r.party_id, short: r.party_short ?? '', name: r.party_name ?? '', color: r.party_color } : null,
    recordedAt: r.recorded_at,
  };
}

function ballot(db: DatabaseSync, u: UserRow): Ballot {
  const user = toUser(db, u);
  const record = all<RecordedRow>(db, 'SELECT * FROM recorded_votes WHERE user_id = ? ORDER BY election_date DESC', u.id).map((r) => toRecorded(db, r));
  if (!u.country_iso3) return { user, races: [], elections: [], record };
  const c = u.country_iso3;

  const prefs = new Map(all<{ kind: Race; label: string; party_id: number | null; name: string; color: string | null; updated_at: string }>(db,
    'SELECT * FROM vote_preferences WHERE user_id = ? AND country_iso3 = ?', u.id, c)
    .map((p) => [p.kind, { kind: p.kind, label: p.label, name: p.name, partyId: p.party_id, color: p.color, updatedAt: p.updated_at } satisfies Preference]));
  const races = (['parliament', 'presidential'] as const).map((kind) => ({ kind, title: RACE_TITLE[kind], ...raceOptions(db, c, kind), preference: prefs.get(kind) ?? null }))
    .filter((r) => r.options.length || r.preference);

  const today = new Date().toISOString().slice(0, 10);
  const byKey = new Map(record.filter((r) => r.country.iso3 === c).map((r) => [`${r.type}|${r.date}`, r]));
  const elections: BallotElection[] = all<{ id: number; date: string; type: ElectionType }>(db, `
    SELECT e.id, e.date, e.type FROM elections e
    WHERE e.country_iso3 = ? AND e.type = 'parliament' AND e.date <= ? AND e.date >= ?
      AND EXISTS (SELECT 1 FROM election_results r WHERE r.election_id = e.id)
    ORDER BY e.date DESC`, c, today, FIRST_RECORDABLE)
    .map((e) => ({ ...e, options: electionOptions(db, e.id), recorded: byKey.get(`${e.type}|${e.date}`) ?? null }));
  return { user, races, elections, record };
}

// ───────────────────────────────────────────── aggregates

function support(db: DatabaseSync, iso: string): CountrySupport | null {
  const country = countryRef(db, iso) as CountryRef | undefined;
  if (!country) return null;
  const users = one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM users WHERE country_iso3 = ?', iso)!.n;
  const entries = (rows: { label: string; name: string; party_id: number | null; color: string | null; n: number }[]): { total: number; entries: SupportEntry[] } => {
    const total = rows.reduce((a, r) => a + r.n, 0);
    if (total < MIN_RESPONSES) return { total, entries: [] };
    return { total, entries: rows.map((r) => ({ label: r.label, name: r.name, partyId: r.party_id, color: r.color, count: r.n, share: (100 * r.n) / total })) };
  };
  const races = (['parliament', 'presidential'] as const).map((kind) => ({
    kind,
    ...entries(all(db, `SELECT label, MAX(name) AS name, MAX(party_id) AS party_id, MAX(color) AS color, COUNT(*) AS n
      FROM vote_preferences WHERE country_iso3 = ? AND kind = ? GROUP BY label ORDER BY n DESC, label`, iso, kind)),
  })).filter((r) => r.total > 0);
  const dates = all<{ election_date: string }>(db, `SELECT DISTINCT election_date FROM recorded_votes
    WHERE country_iso3 = ? AND election_type = 'parliament' ORDER BY election_date DESC LIMIT 6`, iso);
  const elections = dates.map(({ election_date: date }) => ({
    id: one<{ id: number }>(db, `SELECT id FROM elections WHERE country_iso3 = ? AND type = 'parliament' AND date = ?`, iso, date)?.id ?? null,
    date,
    ...entries(all(db, `SELECT CASE choice WHEN 'party' THEN COALESCE(party_short, party_name) WHEN 'other' THEN 'Other' ELSE 'Blank / spoilt' END AS label,
        MAX(CASE choice WHEN 'party' THEN party_name WHEN 'other' THEN 'Another party' ELSE 'Blank or spoilt ballot' END) AS name,
        MAX(party_id) AS party_id, MAX(party_color) AS color, COUNT(*) AS n
      FROM recorded_votes WHERE country_iso3 = ? AND election_type = 'parliament' AND election_date = ?
      GROUP BY choice, party_id ORDER BY n DESC`, iso, date)),
  }));
  return { country, users, minResponses: MIN_RESPONSES, races, elections };
}

// ───────────────────────────────────────────── routes

export async function registerVoteRoutes(app: FastifyInstance, db: DatabaseSync) {
  // State-changing requests must come from this site: SameSite=Lax cookies, plus the browser's
  // Sec-Fetch-Site header (which pages can't forge) or, for older clients, Origin compared with Host.
  app.addHook('preHandler', async (req, reply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || !/^\/api\/(auth|me)\//.test(req.url)) return;
    const site = req.headers['sec-fetch-site'];
    if (typeof site === 'string') {
      if (site !== 'same-origin' && site !== 'none') return fail(reply, 403, 'Cross-site request refused');
      return;
    }
    const origin = req.headers.origin;
    if (origin) {
      let host: string | null = null;
      try { host = new URL(origin).host; } catch { /* invalid */ }
      const hosts = [req.headers.host, ...String(req.headers['x-forwarded-host'] ?? '').split(',').map((h) => h.trim())];
      if (!host || !hosts.includes(host)) return fail(reply, 403, 'Cross-site request refused');
    }
  });

  const requireUser = (req: FastifyRequest, reply: FastifyReply): UserRow | null => {
    const u = sessionUser(db, req);
    if (!u) { void fail(reply, 401, 'Sign in to do this'); return null; }
    return u;
  };

  app.get('/api/auth/me', async (req, reply) => {
    const u = sessionUser(db, req);
    reply.header('Cache-Control', NO_STORE);
    return { user: u ? toUser(db, u) : null } satisfies AuthState;
  });

  app.post('/api/auth/register', async (req, reply) => {
    const body = z.object({ username, password, country: iso3.optional() }).parse(req.body);
    if (body.country && !countryRef(db, body.country)) return fail(reply, 400, 'Unknown country');
    if (one(db, 'SELECT 1 FROM users WHERE username = ?', body.username)) return fail(reply, 409, 'That username is taken');
    const hash = await hashPassword(body.password);
    let id: number;
    try {
      id = Number(db.prepare('INSERT INTO users (username, password_hash, country_iso3, created_at) VALUES (?, ?, ?, ?)')
        .run(body.username, hash, body.country ?? null, new Date().toISOString()).lastInsertRowid);
    } catch {
      return fail(reply, 409, 'That username is taken');
    }
    const s = createSession(db, id);
    setSessionCookie(req, reply, s.token, s.maxAge);
    reply.header('Cache-Control', NO_STORE).code(201);
    return { user: toUser(db, one<UserRow>(db, 'SELECT id, username, country_iso3, created_at FROM users WHERE id = ?', id)!) } satisfies AuthState;
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = z.object({ username: z.string().trim().max(64), password: z.string().max(200) }).parse(req.body);
    const key = `${req.ip}|${body.username.toLowerCase()}`;
    const wait = lockedFor(key);
    if (wait) return fail(reply, 429, `Too many failed attempts. Try again in ${Math.ceil(wait / 60)} minutes.`);
    const u = one<UserRow & { password_hash: string }>(db, 'SELECT id, username, country_iso3, created_at, password_hash FROM users WHERE username = ?', body.username);
    const ok = await verifyPassword(body.password, u?.password_hash ?? (await getDummyHash()));
    if (!u || !ok) { recordFailure(key); return fail(reply, 401, 'Wrong username or password'); }
    clearFailures(key);
    const s = createSession(db, u.id);
    setSessionCookie(req, reply, s.token, s.maxAge);
    reply.header('Cache-Control', NO_STORE);
    return { user: toUser(db, u) } satisfies AuthState;
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) deleteSession(db, token);
    clearSessionCookie(req, reply);
    reply.header('Cache-Control', NO_STORE);
    return { user: null } satisfies AuthState;
  });

  app.get('/api/me/ballot', async (req, reply) => {
    const u = requireUser(req, reply);
    if (!u) return reply;
    reply.header('Cache-Control', NO_STORE);
    return ballot(db, u);
  });

  /** Change the country the user votes in. Intentions for the old country are dropped; recorded votes stay. */
  app.put('/api/me/country', async (req, reply) => {
    const u = requireUser(req, reply);
    if (!u) return reply;
    const { country } = z.object({ country: iso3 }).parse(req.body);
    if (!countryRef(db, country)) return fail(reply, 400, 'Unknown country');
    if (country !== u.country_iso3) {
      db.prepare('UPDATE users SET country_iso3 = ? WHERE id = ?').run(country, u.id);
      db.prepare('DELETE FROM vote_preferences WHERE user_id = ?').run(u.id);
    }
    reply.header('Cache-Control', NO_STORE);
    return ballot(db, { ...u, country_iso3: country });
  });

  /** Set or change who the user intends to vote for in a race. */
  app.put('/api/me/preferences/:kind', async (req, reply) => {
    const u = requireUser(req, reply);
    if (!u) return reply;
    const { kind } = z.object({ kind: z.enum(['parliament', 'presidential']) }).parse(req.params);
    const { label } = z.object({ label: z.string().min(1).max(200) }).parse(req.body);
    if (!u.country_iso3) return fail(reply, 400, 'Choose the country you vote in first');
    const opt = raceOptions(db, u.country_iso3, kind).options.find((o) => o.label === label);
    if (!opt) return fail(reply, 400, 'That option is not on the ballot');
    db.prepare(`INSERT INTO vote_preferences (user_id, kind, country_iso3, label, party_id, name, color, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, kind) DO UPDATE SET country_iso3 = excluded.country_iso3, label = excluded.label, party_id = excluded.party_id,
        name = excluded.name, color = excluded.color, updated_at = excluded.updated_at`)
      .run(u.id, kind, u.country_iso3, opt.label, opt.partyId, opt.name, opt.color, new Date().toISOString());
    reply.header('Cache-Control', NO_STORE);
    return ballot(db, u);
  });

  app.delete('/api/me/preferences/:kind', async (req, reply) => {
    const u = requireUser(req, reply);
    if (!u) return reply;
    const { kind } = z.object({ kind: z.enum(['parliament', 'presidential']) }).parse(req.params);
    db.prepare('DELETE FROM vote_preferences WHERE user_id = ? AND kind = ?').run(u.id, kind);
    reply.header('Cache-Control', NO_STORE);
    return ballot(db, u);
  });

  /** Record how the user voted in a past general election. Write-once: there is no update or delete. */
  app.post('/api/me/votes', async (req, reply) => {
    const u = requireUser(req, reply);
    if (!u) return reply;
    const body = z.object({
      electionId: z.number().int().positive(),
      choice: z.enum(['party', 'other', 'blank']),
      partyId: z.number().int().positive().optional(),
    }).parse(req.body);
    const e = one<{ id: number; country_iso3: string; type: ElectionType; date: string }>(db, 'SELECT id, country_iso3, type, date FROM elections WHERE id = ?', body.electionId);
    if (!e || e.type !== 'parliament') return fail(reply, 400, 'Votes can only be recorded for general elections');
    if (e.country_iso3 !== u.country_iso3) return fail(reply, 400, 'You can only record votes for elections in the country you vote in');
    if (e.date > new Date().toISOString().slice(0, 10)) return fail(reply, 400, 'This election has not happened yet');
    if (e.date < FIRST_RECORDABLE) return fail(reply, 400, 'This election is too old to record');
    let party: { id: number; short: string; name: string; color: string | null } | null = null;
    if (body.choice === 'party') {
      const p = one<{ id: number; name_short: string; name: string; name_english: string | null; source: string; color: string | null }>(db, `
        SELECT p.id, p.name_short, p.name, p.name_english, p.source, p.color FROM election_results r JOIN parties p ON p.id = r.party_id
        WHERE r.election_id = ? AND r.party_id = ?`, e.id, body.partyId ?? -1);
      if (!p) return fail(reply, 400, 'Pick a party that stood in this election');
      party = { id: p.id, short: p.name_short, name: displayName(p), color: p.color };
    }
    try {
      db.prepare(`INSERT INTO recorded_votes (user_id, country_iso3, election_type, election_date, choice, party_id, party_short, party_name, party_color, recorded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(u.id, e.country_iso3, e.type, e.date, body.choice, party?.id ?? null, party?.short ?? null, party?.name ?? null, party?.color ?? null, new Date().toISOString());
    } catch (err) {
      if (err instanceof Error && /UNIQUE|PRIMARY KEY/i.test(err.message)) return fail(reply, 409, 'You have already recorded your vote for this election. It cannot be changed.');
      throw err;
    }
    reply.header('Cache-Control', NO_STORE).code(201);
    return ballot(db, u);
  });

  /** Public: what registered users in a country support, aggregated. */
  app.get('/api/countries/:iso3/support', async (req, reply) => {
    const { iso3: code } = z.object({ iso3 }).parse(req.params);
    reply.header('Cache-Control', 'no-cache');
    return support(db, code) ?? reply.code(404).send({ statusCode: 404, error: 'Not Found', message: 'Country not found' });
  });
}
