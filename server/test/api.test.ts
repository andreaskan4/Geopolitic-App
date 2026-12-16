import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { CountryDetail, CountrySummary, ElectionDetail, PartyDetail, SeriesPolls } from '@geo/shared';
import { openDb } from '../src/db/index.js';
import { buildApp } from '../src/app.js';

let db: DatabaseSync;
let app: FastifyInstance;
const ids = {} as Record<'red' | 'blue' | 'e1' | 'e2' | 'cab' | 'series', number>;

/** Small, fully known fixture: one country, two elections, one cabinet, one poll series. */
function seed(db: DatabaseSync) {
  db.exec(`INSERT INTO countries VALUES ('TST', 'TS', 'Testland', 'Europe', 1)`);
  const party = db.prepare(`INSERT INTO parties (country_iso3, name_short, name, name_english, family, left_right, color, source)
    VALUES ('TST', ?, ?, ?, ?, ?, ?, 'parlgov') RETURNING id`);
  ids.red = (party.get('RED', 'Rote Partei', 'Red Party', 'soc', 3, '#d00000') as { id: number }).id;
  ids.blue = (party.get('BLU', 'Blaue Partei', 'Blue Party', 'con', 7, '#0040c0') as { id: number }).id;
  const el = db.prepare(`INSERT INTO elections (country_iso3, type, date, seats_total, source) VALUES ('TST', 'parliament', ?, 100, 'parlgov') RETURNING id`);
  ids.e1 = (el.get('2018-05-01') as { id: number }).id;
  ids.e2 = (el.get('2022-05-01') as { id: number }).id;
  const res = db.prepare('INSERT INTO election_results (election_id, party_id, vote_share, seats) VALUES (?, ?, ?, ?)');
  res.run(ids.e1, ids.red, 40, 45); res.run(ids.e1, ids.blue, 35, 40);
  res.run(ids.e2, ids.red, 30, 35); res.run(ids.e2, ids.blue, 45, 55);
  ids.cab = (db.prepare(`INSERT INTO cabinets (country_iso3, name, start_date, election_id) VALUES ('TST', 'Blue I', '2022-06-01', ?) RETURNING id`).get(ids.e2) as { id: number }).id;
  db.prepare('INSERT INTO cabinet_parties VALUES (?, ?, 1, 55)').run(ids.cab, ids.blue);
  ids.series = (db.prepare(`INSERT INTO poll_series (country_iso3, kind, wikipedia_title, fetched_at, first_poll_date, latest_poll_date, poll_count)
    VALUES ('TST', 'parliament', 'Opinion polling for the next Testland election', '2026-12-01T00:00:00Z', '2026-10-01', '2026-11-30', 4) RETURNING id`).get() as { id: number }).id;
  const pp = db.prepare('INSERT INTO poll_parties (series_id, label, party_id, color, article, sort_order) VALUES (?, ?, ?, ?, NULL, ?)');
  pp.run(ids.series, 'RED', ids.red, '#d00000', 0); pp.run(ids.series, 'BLU', ids.blue, '#0040c0', 1);
  const poll = db.prepare(`INSERT INTO polls (series_id, pollster, start_date, end_date, sample_size, is_election) VALUES (?, ?, ?, ?, 1000, ?) RETURNING id`);
  const val = db.prepare('INSERT INTO poll_values VALUES (?, ?, ?)');
  const add = (pollster: string, date: string, red: number, blue: number, isElection = 0) => {
    const id = (poll.get(ids.series, pollster, date, date, isElection) as { id: number }).id;
    val.run(id, 'RED', red); val.run(id, 'BLU', blue);
  };
  add('2022 election', '2022-05-01', 30, 45, 1);
  add('Alpha', '2026-11-30', 36, 38);
  add('Beta', '2026-11-25', 38, 36);
  add('Alpha', '2026-10-15', 30, 44);
  add('Gamma', '2026-10-01', 31, 43);
}

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db);
  app = await buildApp(db);
});
afterAll(async () => { await app.close(); db.close(); });

const get = async <T>(url: string) => {
  const res = await app.inject({ method: 'GET', url });
  return { status: res.statusCode, body: res.json() as T };
};

describe('API', () => {
  it('lists countries with the polling leader', async () => {
    const { status, body } = await get<CountrySummary[]>('/api/countries');
    expect(status).toBe(200);
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ iso3: 'TST', electionCount: 2, latestPoll: '2026-11-30', pollCount: 4 });
    // Only two polls fall in the 30-day window, so it widens to the last few polls and takes the
    // latest per pollster: Alpha 38, Beta 36, Gamma 43 → BLU 39.
    expect(body[0]!.leader).toMatchObject({ label: 'BLU', value: 39 });
  });

  it('returns country detail with government and last election', async () => {
    const { body } = await get<CountryDetail>('/api/countries/tst');
    expect(body.country.name).toBe('Testland');
    expect(body.currentSeriesId).toBe(ids.series);
    expect(body.lastElection!.id).toBe(ids.e2);
    expect(body.government!.parties[0]).toMatchObject({ short: 'BLU', isPm: true });
    expect(body.average!.values.map((v) => v.label).sort()).toEqual(['BLU', 'RED']);
  });

  it('serves polls with trend and pollster stats', async () => {
    const { body } = await get<SeriesPolls>(`/api/series/${ids.series}/polls`);
    expect(body.polls).toHaveLength(5);
    expect(body.polls[0]!.endDate).toBe('2026-11-30');
    expect(body.polls.find((p) => p.isElection)).toBeTruthy();
    expect(body.pollsters[0]).toMatchObject({ pollster: 'Alpha', polls: 2 });
    expect(body.trend.length).toBeGreaterThan(5);
  });

  it('computes vote and seat changes for an election', async () => {
    const { body } = await get<ElectionDetail>(`/api/elections/${ids.e2}`);
    const blue = body.results.find((r) => r.party.short === 'BLU')!;
    expect(blue).toMatchObject({ voteShare: 45, voteChange: 10, seats: 55, seatChange: 15 });
    expect(body.previous!.id).toBe(ids.e1);
    expect(body.next).toBeNull();
    expect(body.cabinets).toHaveLength(1);
  });

  it('computes party statistics', async () => {
    const { body } = await get<PartyDetail>(`/api/parties/${ids.blue}`);
    expect(body.stats).toMatchObject({ electionsContested: 2, wins: 1, cabinets: 1, pmCabinets: 1, currentlyInGovernment: true });
    expect(body.stats.bestVote).toEqual({ value: 45, date: '2022-05-01' });
    expect(body.elections.map((e) => e.rank)).toEqual([2, 1]);
    expect(body.polling).toMatchObject({ label: 'BLU', average: 39, rank: 1 });
  });

  it('searches countries and parties', async () => {
    const { body } = await get<{ countries: unknown[]; parties: { short: string }[] }>('/api/search?q=blue');
    expect(body.parties.map((p) => p.short)).toEqual(['BLU']);
  });

  it('returns latest polls across countries', async () => {
    const { body } = await get<{ pollster: string }[]>('/api/polls/latest?limit=2');
    expect(body.map((p) => p.pollster)).toEqual(['Alpha', 'Beta']);
  });

  it('rejects bad input and unknown ids', async () => {
    expect((await get('/api/countries/XYZ')).status).toBe(404);
    expect((await get('/api/countries/toolong')).status).toBe(400);
    expect((await get('/api/elections/abc')).status).toBe(400);
    expect((await get('/api/parties/999999')).status).toBe(404);
    expect((await get('/api/search?q=')).status).toBe(400);
  });
});
