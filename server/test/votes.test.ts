import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { AuthState, Ballot, CountrySupport } from '@geo/shared';
import { openDb } from '../src/db/index.js';
import { buildApp } from '../src/app.js';
import { hashPassword, verifyPassword } from '../src/auth.js';

let db: DatabaseSync;
let app: FastifyInstance;
const ids = {} as Record<'red' | 'blue' | 'green' | 'e1' | 'e2' | 'other', number>;

function seed(db: DatabaseSync) {
  db.exec(`INSERT INTO countries VALUES ('TST', 'TS', 'Testland', 'Europe', 1), ('OTH', 'OT', 'Otherland', 'Europe', 2)`);
  const party = db.prepare(`INSERT INTO parties (country_iso3, name_short, name, color, source) VALUES (?, ?, ?, ?, 'parlgov') RETURNING id`);
  ids.red = (party.get('TST', 'RED', 'Red Party', '#d00000') as { id: number }).id;
  ids.blue = (party.get('TST', 'BLU', 'Blue Party', '#0040c0') as { id: number }).id;
  ids.green = (party.get('OTH', 'GRN', 'Green Party', '#00a000') as { id: number }).id;
  const el = db.prepare(`INSERT INTO elections (country_iso3, type, date, seats_total, source) VALUES (?, ?, ?, 100, 'parlgov') RETURNING id`);
  ids.e1 = (el.get('TST', 'parliament', '2018-05-01') as { id: number }).id;
  ids.e2 = (el.get('TST', 'parliament', '2022-05-01') as { id: number }).id;
  ids.other = (el.get('OTH', 'parliament', '2021-01-01') as { id: number }).id;
  const res = db.prepare('INSERT INTO election_results (election_id, party_id, vote_share, seats) VALUES (?, ?, ?, ?)');
  res.run(ids.e1, ids.red, 40, 45); res.run(ids.e1, ids.blue, 35, 40);
  res.run(ids.e2, ids.red, 30, 35); res.run(ids.e2, ids.blue, 45, 55);
  res.run(ids.other, ids.green, 50, 50);
  const series = (db.prepare(`INSERT INTO poll_series (country_iso3, kind, wikipedia_title, fetched_at, first_poll_date, latest_poll_date, poll_count)
    VALUES ('TST', 'parliament', 'Opinion polling', '2026-12-01T00:00:00Z', '2026-11-01', '2026-11-30', 1) RETURNING id`).get() as { id: number }).id;
  const pp = db.prepare('INSERT INTO poll_parties (series_id, label, party_id, color, article, sort_order) VALUES (?, ?, ?, ?, NULL, ?)');
  pp.run(series, 'RED', ids.red, '#d00000', 0); pp.run(series, 'BLU', ids.blue, '#0040c0', 1);
  const poll = (db.prepare(`INSERT INTO polls (series_id, pollster, start_date, end_date, sample_size) VALUES (?, 'Alpha', '2026-11-30', '2026-11-30', 1000) RETURNING id`).get(series) as { id: number }).id;
  db.prepare('INSERT INTO poll_values VALUES (?, ?, ?)').run(poll, 'RED', 41);
  db.prepare('INSERT INTO poll_values VALUES (?, ?, ?)').run(poll, 'BLU', 39);
}

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db);
  app = await buildApp(db);
});
afterAll(async () => { await app.close(); db.close(); });

/** A tiny cookie-jar client. */
function client() {
  let cookie = '';
  const call = async <T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method, url, payload, headers: { ...(cookie ? { cookie } : {}), ...headers } });
    const set = res.headers['set-cookie'];
    const c = Array.isArray(set) ? set[0] : set;
    if (c) cookie = c.split(';')[0]!.endsWith('=') ? '' : c.split(';')[0]!;
    return { status: res.statusCode, body: res.json() as T, headers: res.headers };
  };
  return { call, cookie: () => cookie };
}

describe('passwords', () => {
  it('hashes with a salt and verifies', async () => {
    const a = await hashPassword('correct horse');
    const b = await hashPassword('correct horse');
    expect(a).not.toBe(b);
    expect(a).not.toContain('correct horse');
    expect(await verifyPassword('correct horse', a)).toBe(true);
    expect(await verifyPassword('wrong horse', a)).toBe(false);
  });
});

describe('accounts', () => {
  it('registers, keeps the session in an HttpOnly cookie, and logs out', async () => {
    const c = client();
    const reg = await c.call<AuthState>('POST', '/api/auth/register', { username: 'alice', password: 'password123', country: 'TST' });
    expect(reg.status).toBe(201);
    expect(reg.body.user?.username).toBe('alice');
    expect(reg.body.user?.country?.iso3).toBe('TST');
    expect(String(reg.headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Lax/);
    expect((await c.call<AuthState>('GET', '/api/auth/me')).body.user?.username).toBe('alice');
    await c.call('POST', '/api/auth/logout');
    expect((await c.call<AuthState>('GET', '/api/auth/me')).body.user).toBeNull();
  });

  it('rejects duplicate usernames (case-insensitive), weak passwords and wrong logins', async () => {
    const c = client();
    expect((await c.call('POST', '/api/auth/register', { username: 'ALICE', password: 'password123' })).status).toBe(409);
    expect((await c.call('POST', '/api/auth/register', { username: 'bob', password: 'short' })).status).toBe(400);
    expect((await c.call('POST', '/api/auth/login', { username: 'alice', password: 'nope-nope' })).status).toBe(401);
    expect((await c.call('POST', '/api/auth/login', { username: 'nobody', password: 'password123' })).status).toBe(401);
    const ok = await c.call<AuthState>('POST', '/api/auth/login', { username: 'Alice', password: 'password123' });
    expect(ok.status).toBe(200);
    expect(ok.body.user?.username).toBe('alice');
  });

  it('throttles repeated failed logins', async () => {
    const c = client();
    await c.call('POST', '/api/auth/register', { username: 'carol', password: 'password123' });
    for (let i = 0; i < 8; i++) await c.call('POST', '/api/auth/login', { username: 'carol', password: 'bad-password' });
    expect((await c.call('POST', '/api/auth/login', { username: 'carol', password: 'password123' })).status).toBe(429);
  });

  it('refuses cross-site writes', async () => {
    const c = client();
    const res = await c.call('POST', '/api/auth/register', { username: 'mallory', password: 'password123' }, { origin: 'https://evil.example', host: 'localhost' });
    expect(res.status).toBe(403);
  });
});

describe('voting', () => {
  it('guests can read aggregates but cannot vote', async () => {
    const c = client();
    expect((await c.call('GET', '/api/countries/TST/support')).status).toBe(200);
    expect((await c.call('GET', '/api/me/ballot')).status).toBe(401);
    expect((await c.call('PUT', '/api/me/preferences/parliament', { label: 'RED' })).status).toBe(401);
    expect((await c.call('POST', '/api/me/votes', { electionId: ids.e2, choice: 'party', partyId: ids.red })).status).toBe(401);
  });

  it('lets a user set and change their preference', async () => {
    const c = client();
    await c.call('POST', '/api/auth/register', { username: 'dave', password: 'password123', country: 'TST' });
    const b = await c.call<Ballot>('GET', '/api/me/ballot');
    expect(b.status).toBe(200);
    expect(b.headers['cache-control']).toBe('private, no-store');
    expect(b.body.races[0]!.options.map((o) => o.label)).toEqual(['RED', 'BLU']);
    expect(b.body.elections.map((e) => e.date)).toEqual(['2022-05-01', '2018-05-01']);

    let r = await c.call<Ballot>('PUT', '/api/me/preferences/parliament', { label: 'RED' });
    expect(r.body.races[0]!.preference?.label).toBe('RED');
    r = await c.call<Ballot>('PUT', '/api/me/preferences/parliament', { label: 'BLU' });
    expect(r.body.races[0]!.preference?.label).toBe('BLU');
    expect((await c.call('PUT', '/api/me/preferences/parliament', { label: 'NOPE' })).status).toBe(400);
  });

  it('records an actual vote once and never lets it change', async () => {
    const c = client();
    await c.call('POST', '/api/auth/register', { username: 'erin', password: 'password123', country: 'TST' });
    const first = await c.call<Ballot>('POST', '/api/me/votes', { electionId: ids.e2, choice: 'party', partyId: ids.red });
    expect(first.status).toBe(201);
    expect(first.body.elections[0]!.recorded?.party?.short).toBe('RED');

    const again = await c.call('POST', '/api/me/votes', { electionId: ids.e2, choice: 'party', partyId: ids.blue });
    expect(again.status).toBe(409);
    expect((await c.call<Ballot>('GET', '/api/me/ballot')).body.elections[0]!.recorded?.party?.short).toBe('RED');

    // Not even the database allows it.
    expect(() => db.exec(`UPDATE recorded_votes SET party_short = 'BLU'`)).toThrow(/cannot be changed/);
    expect(() => db.exec('DELETE FROM recorded_votes')).toThrow(/cannot be deleted/);
  });

  it('only accepts parties that stood, in the user\'s own country', async () => {
    const c = client();
    await c.call('POST', '/api/auth/register', { username: 'frank', password: 'password123', country: 'TST' });
    expect((await c.call('POST', '/api/me/votes', { electionId: ids.e1, choice: 'party', partyId: ids.green })).status).toBe(400);
    expect((await c.call('POST', '/api/me/votes', { electionId: ids.other, choice: 'party', partyId: ids.green })).status).toBe(400);
    expect((await c.call('POST', '/api/me/votes', { electionId: ids.e1, choice: 'blank' })).status).toBe(201);
  });

  it('keeps recorded votes but drops intentions when the user moves country', async () => {
    const c = client();
    await c.call('POST', '/api/auth/register', { username: 'grace', password: 'password123', country: 'TST' });
    await c.call('PUT', '/api/me/preferences/parliament', { label: 'RED' });
    await c.call('POST', '/api/me/votes', { electionId: ids.e2, choice: 'party', partyId: ids.blue });
    const moved = await c.call<Ballot>('PUT', '/api/me/country', { country: 'OTH' });
    expect(moved.body.user.country?.iso3).toBe('OTH');
    expect(moved.body.races.every((r) => !r.preference)).toBe(true);
    expect(moved.body.record).toHaveLength(1);
    expect(moved.body.record[0]!.country.iso3).toBe('TST');
  });

  it('shows aggregates only once enough people answered', async () => {
    const s = (await client().call<CountrySupport>('GET', '/api/countries/TST/support')).body;
    // dave: BLU. (grace moved away; her intention was dropped.)
    const parl = s.races.find((r) => r.kind === 'parliament')!;
    expect(parl.total).toBe(1);
    expect(parl.entries).toEqual([]);
    for (const name of ['henry', 'ivy']) {
      const c = client();
      await c.call('POST', '/api/auth/register', { username: name, password: 'password123', country: 'TST' });
      await c.call('PUT', '/api/me/preferences/parliament', { label: 'RED' });
    }
    const after = (await client().call<CountrySupport>('GET', '/api/countries/TST/support')).body.races.find((r) => r.kind === 'parliament')!;
    expect(after.total).toBe(3);
    expect(after.entries.map((e) => [e.label, e.count])).toEqual([['RED', 2], ['BLU', 1]]);
  });
});

describe('same-origin checks', () => {
  const reg = (headers: Record<string, string>, username: string) =>
    app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password: 'password123' }, headers });
  it('trusts Sec-Fetch-Site from browsers', async () => {
    expect((await reg({ 'sec-fetch-site': 'same-origin', origin: 'http://localhost:5173', host: '127.0.0.1:3001' }, 'sfs_ok')).statusCode).toBe(201);
    expect((await reg({ 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' }, 'sfs_bad')).statusCode).toBe(403);
    expect((await reg({ 'sec-fetch-site': 'same-site', origin: 'https://sub.example' }, 'sfs_bad2')).statusCode).toBe(403);
  });
  it('falls back to Origin against Host or X-Forwarded-Host', async () => {
    expect((await reg({ origin: 'http://localhost:5173', host: '127.0.0.1:3001', 'x-forwarded-host': 'localhost:5173' }, 'xfh_ok')).statusCode).toBe(201);
    expect((await reg({ origin: 'http://localhost:5173', host: '127.0.0.1:3001' }, 'xfh_bad')).statusCode).toBe(403);
  });
});
