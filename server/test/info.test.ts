import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { CountryDetail, CountryRegions, CountrySystem, PartyMembers, PartyProfile, PartyRegionalStrength, RegionDetail } from '@geo/shared';
import { openDb } from '../src/db/index.js';
import { looksLikeLogo } from '../src/ingest/info/logos.js';
import { buildApp } from '../src/app.js';
import { bestFit, detectSwaps, finestCodes, parseElectionLabel } from '../src/ingest/regions.js';
import { cleanText, htmlToBlocks } from '../src/ingest/info/wikitext.js';
import { electionArticleFromPollTitle } from '../src/ingest/info/countries.js';
import { effectiveParties, mergePositions } from '../src/api/info.js';
import { articleTitle, commonsThumb, wdDate } from '../src/ingest/info/sparql.js';

// ───────────────────────────────────────────── pure helpers

describe('regional ingest helpers', () => {
  it('parses EU-NED election labels', () => {
    expect(parseElectionLabel('2021')).toEqual({ year: '2021', month: null });
    expect(parseElectionLabel('2023 (May)')).toEqual({ year: '2023', month: '05' });
    expect(parseElectionLabel('2024 (Oct.)')).toEqual({ year: '2024', month: '10' });
    expect(parseElectionLabel('2019 (June)')).toEqual({ year: '2019', month: '06' });
    expect(parseElectionLabel('unknown')).toBeNull();
  });

  it('keeps only the finest regional codes to avoid double counting', () => {
    expect([...finestCodes(['ES53', 'ES111', 'ES112', 'ES11', 'ES70'])].sort()).toEqual(['ES111', 'ES112', 'ES53', 'ES70']);
  });

  it('detects two parties whose labels were swapped', () => {
    // UK 2019 in EU-NED: Labour's votes filed under the Liberal Democrats and vice versa.
    const implied = new Map([[1, 43.6], [2, 11.5], [3, 32.1], [4, 3.9]]);
    const national = new Map([[1, 43.6], [2, 32.2], [3, 11.6], [4, 3.9]]);
    expect(detectSwaps(implied, national)).toEqual([[2, 3]]);
    // Normal regional noise is left alone.
    expect(detectSwaps(new Map([[1, 30], [2, 25]]), new Map([[1, 31], [2, 24]]))).toEqual([]);
  });

  it('picks the same-year election whose national result fits best', () => {
    const db = openDb(':memory:');
    db.exec(`INSERT INTO countries VALUES ('GRC', 'GR', 'Greece', 'Europe', NULL)`);
    const p1 = (db.prepare(`INSERT INTO parties (country_iso3, name_short, name, source) VALUES ('GRC', 'ND', 'New Democracy', 'parlgov') RETURNING id`).get() as { id: number }).id;
    const p2 = (db.prepare(`INSERT INTO parties (country_iso3, name_short, name, source) VALUES ('GRC', 'SYRIZA', 'Syriza', 'parlgov') RETURNING id`).get() as { id: number }).id;
    const el = db.prepare(`INSERT INTO elections (country_iso3, type, date, source) VALUES ('GRC', 'parliament', ?, 'parlgov') RETURNING id`);
    const may = (el.get('2012-05-06') as { id: number }).id;
    const june = (el.get('2012-06-17') as { id: number }).id;
    const res = db.prepare('INSERT INTO election_results (election_id, party_id, vote_share, seats) VALUES (?, ?, ?, NULL)');
    res.run(may, p1, 18.9); res.run(may, p2, 16.8);
    res.run(june, p1, 29.7); res.run(june, p2, 26.9);
    expect(bestFit(db, [may, june], new Map([[p1, 29.5], [p2, 27.1]]))).toBe(june);
    expect(bestFit(db, [may, june], new Map([[p1, 19.2], [p2, 16.5]]))).toBe(may);
    expect(bestFit(db, [may, june], new Map([[p1, 50], [p2, 2]]))).toBeUndefined();
    db.close();
  });
});

describe('Wikipedia text extraction', () => {
  it('turns sections into plain blocks without references or markup', () => {
    const html = `<div class="mw-parser-output">
      <div class="mw-heading mw-heading2"><h2>Electoral system</h2></div>
      <p>The 630 members are elected by <b>proportional</b> representation.<sup class="reference">[1]</sup></p>
      <table class="infobox"><tr><td>Ignore me</td></tr></table>
      <ul><li>First vote <ul><li>nested</li></ul></li><li>Second vote</li></ul>
      <div class="mw-heading mw-heading3"><h3>Threshold</h3></div>
      <p>Parties need 5%.[citation needed]</p>
      <script>alert(1)</script>
    </div>`;
    expect(htmlToBlocks(html)).toEqual([
      { t: 'p', text: 'The 630 members are elected by proportional representation.' },
      { t: 'li', text: 'First vote' },
      { t: 'li', text: 'Second vote' },
      { t: 'h', text: 'Threshold', level: 3 },
      { t: 'p', text: 'Parties need 5%.' },
    ]);
  });

  it('cleans footnote markers and whitespace', () => {
    expect(cleanText('Founded in 1863 [2] , it is  old [a].')).toBe('Founded in 1863, it is old.');
  });

  it('derives election articles from polling article titles', () => {
    expect(electionArticleFromPollTitle('Opinion polling for the next German federal election')).toBe('Next German federal election');
    expect(electionArticleFromPollTitle('Opinion polling for the 2027 Italian general election')).toBe('2027 Italian general election');
    expect(electionArticleFromPollTitle('Nationwide opinion polling for the 2028 United States presidential election')).toBe('2028 United States presidential election');
  });

  it('normalises Wikidata values', () => {
    expect(wdDate('2021-09-26T00:00:00Z')).toBe('2021-09-26');
    expect(wdDate('t123')).toBeUndefined();
    expect(articleTitle('https://en.wikipedia.org/wiki/Alliance_90%2FThe_Greens')).toBe('Alliance 90/The Greens');
    expect(commonsThumb('http://commons.wikimedia.org/wiki/Special:FilePath/Olaf%20Scholz%202024.jpg', 120))
      .toBe('https://commons.wikimedia.org/wiki/Special:FilePath/Olaf_Scholz_2024.jpg?width=120');
  });
});

describe('statistics helpers', () => {
  it('computes the effective number of parties', () => {
    expect(effectiveParties([50, 50])).toBe(2);
    expect(effectiveParties([25, 25, 25, 25])).toBe(4);
    expect(effectiveParties([])).toBeNull();
  });

  it('merges repeated terms in the same office', () => {
    const merged = mergePositions([
      { title: 'member of the Bundestag', start: '2021-10-26', end: '2025-03-24' },
      { title: 'Federal Chancellor', start: '2021-12-08', end: '2025-05-06' },
      { title: 'member of the Bundestag', start: '2025-03-25', end: null },
      { title: 'member of the Bundestag', start: '1998-10-26', end: '2001-01-01' },
    ]);
    expect(merged).toEqual([
      { title: 'member of the Bundestag', start: '1998-10-26', end: null, terms: 3 },
      { title: 'Federal Chancellor', start: '2021-12-08', end: '2025-05-06', terms: 1 },
    ]);
  });
});

// ───────────────────────────────────────────── API

let db: DatabaseSync;
let app: FastifyInstance;
const ids = {} as Record<'red' | 'blue' | 'e1' | 'e2', number>;

function seed(db: DatabaseSync) {
  db.exec(`INSERT INTO countries VALUES ('TST', 'TS', 'Testland', 'Europe', 1)`);
  const party = db.prepare(`INSERT INTO parties (country_iso3, name_short, name, color, source, wikidata_qid) VALUES ('TST', ?, ?, ?, 'parlgov', ?) RETURNING id`);
  ids.red = (party.get('RED', 'Red Party', '#d00000', 'Q1') as { id: number }).id;
  ids.blue = (party.get('BLU', 'Blue Party', '#0040c0', 'Q2') as { id: number }).id;
  const el = db.prepare(`INSERT INTO elections (country_iso3, type, date, seats_total, source) VALUES ('TST', 'parliament', ?, 100, 'parlgov') RETURNING id`);
  ids.e1 = (el.get('2018-05-01') as { id: number }).id;
  ids.e2 = (el.get('2022-05-01') as { id: number }).id;
  const res = db.prepare('INSERT INTO election_results (election_id, party_id, vote_share, seats) VALUES (?, ?, ?, ?)');
  res.run(ids.e1, ids.red, 50, 50); res.run(ids.e1, ids.blue, 50, 50);
  res.run(ids.e2, ids.red, 40, 40); res.run(ids.e2, ids.blue, 60, 60);

  // Two regions: North leans red, South leans blue.
  const region = db.prepare(`INSERT INTO regions VALUES (?, 'TST', 1, ?, ?)`);
  const square = (x: number) => JSON.stringify({ type: 'Polygon', coordinates: [[[x, 0], [x, 1], [x + 1, 1], [x + 1, 0], [x, 0]]] });
  region.run('TS1', 'North', square(0));
  region.run('TS2', 'South', square(1));
  const rr = db.prepare('INSERT INTO region_results VALUES (?, ?, ?, ?)');
  const rt = db.prepare('INSERT INTO region_turnout VALUES (?, ?, ?, ?, ?)');
  // 2018: North red 600 / blue 400; South red 400 / blue 600
  rr.run(ids.e1, 'TS1', ids.red, 600); rr.run(ids.e1, 'TS1', ids.blue, 400);
  rr.run(ids.e1, 'TS2', ids.red, 400); rr.run(ids.e1, 'TS2', ids.blue, 600);
  rt.run(ids.e1, 'TS1', 2000, 1000, 1000); rt.run(ids.e1, 'TS2', 2000, 1000, 1000);
  // 2022: North red 500 / blue 450 / others 50; South red 300 / blue 700
  rr.run(ids.e2, 'TS1', ids.red, 500); rr.run(ids.e2, 'TS1', ids.blue, 450); rr.run(ids.e2, 'TS1', null, 50);
  rr.run(ids.e2, 'TS2', ids.red, 300); rr.run(ids.e2, 'TS2', ids.blue, 700);
  rt.run(ids.e2, 'TS1', 1250, 1000, 1000); rt.run(ids.e2, 'TS2', 2000, 1000, 1000);

  db.prepare(`INSERT INTO country_info (iso3, government_form, head_of_state_office, head_of_state, legislatures, overview_title, overview, systems, fetched_at)
    VALUES ('TST', 'parliamentary republic', 'President of Testland', 'A. President', ?, 'Elections in Testland', ?, ?, '2026-12-09T00:00:00Z')`)
    .run(JSON.stringify([{ name: 'Testland Assembly', seats: 100 }]), JSON.stringify([{ t: 'p', text: 'Testland holds elections.' }]),
      JSON.stringify([{ kind: 'parliament', title: '2022 Testland election', url: 'https://en.wikipedia.org/wiki/2022_Testland_election', blocks: [{ t: 'p', text: 'Proportional.' }] }]));

  db.prepare(`INSERT INTO party_profiles (party_id, qid, description, founded, leaders, ideologies, alignment, memberships, intro, policies, fetched_at)
    VALUES (?, 'Q1', 'left party', '1900-01-01', ?, ?, '["centre-left"]', '[]', ?, ?, '2026-12-09T00:00:00Z')`)
    .run(ids.red, JSON.stringify([{ name: 'Rosa Red', qid: 'Q10', since: '2020-01-01' }]), JSON.stringify(['social democracy']),
      JSON.stringify([{ t: 'p', text: 'The Red Party is a party.' }]), JSON.stringify([{ title: 'Ideology', blocks: [{ t: 'p', text: 'Fairness.' }] }]));
  const person = db.prepare(`INSERT INTO persons (qid, name, description, birth, death, gender, sitelinks, occupations, education, positions)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?)`);
  person.run('Q10', 'Rosa Red', 'leader', '1970-03-01', null, 'female', 40, '["lawyer","politician"]', JSON.stringify([{ title: 'MP', start: '2010-01-01', end: null }]));
  person.run('Q11', 'Otto Old', 'founder', '1880-01-01', '1950-01-01', 'male', 10, '["teacher"]', '[]');
  person.run('Q12', 'Petra Switch', 'switched', '1985-01-01', null, 'female', 5, '["lawyer"]', '[]');
  const member = db.prepare('INSERT INTO party_members VALUES (?, ?, ?, ?)');
  member.run(ids.red, 'Q10', '1990-01-01', null);
  member.run(ids.red, 'Q11', null, null);
  member.run(ids.red, 'Q12', '2005-01-01', '2015-01-01');
  member.run(ids.blue, 'Q12', '2015-01-01', null);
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

describe('API: how elections work', () => {
  it('combines stored text with computed facts', async () => {
    const { status, body } = await get<CountrySystem>('/api/countries/TST/system');
    expect(status).toBe(200);
    expect(body.governmentForm).toBe('parliamentary republic');
    expect(body.headOfState).toEqual({ office: 'President of Testland', holder: 'A. President' });
    expect(body.overview?.blocks[0]?.text).toBe('Testland holds elections.');
    expect(body.systems).toHaveLength(1);
    expect(body.facts).toMatchObject({
      parliamentElections: 2, seatsTotal: 100, majority: 51, partiesWithSeats: 2, averageIntervalYears: 4,
      effectivePartiesVotes: 1.9, turnout: { date: '2022-05-01', value: 61.5 },
    });
  });

  it('flags availability on the country detail', async () => {
    const { body } = await get<CountryDetail>('/api/countries/TST');
    expect(body.regionCount).toBe(2);
    expect(body.hasSystemInfo).toBe(true);
  });
});

describe('API: regions', () => {
  it('summarises an election by region, defaulting to the latest', async () => {
    const { body } = await get<CountryRegions>('/api/countries/TST/regions');
    expect(body.election?.id).toBe(ids.e2);
    expect(body.elections.map((e) => e.id)).toEqual([ids.e2, ids.e1]);
    const north = body.regions.find((r) => r.code === 'TS1')!;
    expect(north.winner).toMatchObject({ party: { short: 'RED' }, share: 50 });
    expect(north.margin).toBe(5);
    expect(north.turnout).toBe(80);
    expect(body.parties.map((p) => [p.short, p.share])).toEqual([['BLU', 57.5], ['RED', 40]]);
    expect(body.geo.features).toHaveLength(2);
  });

  it('can select an older election', async () => {
    const { body } = await get<CountryRegions>(`/api/countries/TST/regions?election=${ids.e1}`);
    expect(body.election?.id).toBe(ids.e1);
    expect(body.regions.find((r) => r.code === 'TS2')!.winner?.party?.short).toBe('BLU');
  });

  it('gives a region its results, national comparison and change', async () => {
    const { status, body } = await get<RegionDetail>('/api/regions/ts1');
    expect(status).toBe(200);
    expect(body.region.name).toBe('North');
    const latest = body.elections[0]!;
    expect(latest.election.id).toBe(ids.e2);
    const red = latest.results.find((r) => r.party?.short === 'RED')!;
    expect(red).toMatchObject({ votes: 500, share: 50, nationalShare: 40, diff: 10, change: -10 });
    expect(latest.results.at(-1)!.party).toBeNull(); // others last
    expect(body.history.map((h) => h.date)).toEqual(['2018-05-01', '2022-05-01']);
    expect(body.siblings.map((s) => s.code)).toEqual(['TS1', 'TS2']);
  });

  it('ranks a party\'s regions', async () => {
    const { body } = await get<PartyRegionalStrength>(`/api/parties/${ids.red}/regions`);
    expect(body.regions.map((r) => [r.code, r.share, r.won])).toEqual([['TS1', 50, true], ['TS2', 30, false]]);
    expect(body.nationalShare).toBe(40);
  });

  it('404s on unknown regions', async () => {
    expect((await get('/api/regions/XX9')).status).toBe(404);
    expect((await get('/api/regions/!!')).status).toBe(400);
  });
});

describe('API: party profiles and members', () => {
  it('returns the profile with member counts', async () => {
    const { status, body } = await get<PartyProfile>(`/api/parties/${ids.red}/profile`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ qid: 'Q1', founded: '1900-01-01', ideologies: ['social democracy'], alignment: ['centre-left'], notableMembers: 3, currentMembers: 1 });
    expect(body.policies[0]?.title).toBe('Ideology');
    expect((await get(`/api/parties/${ids.blue}/profile`)).status).toBe(404);
  });

  it('lists current members by default, most prominent first', async () => {
    const { body } = await get<PartyMembers>(`/api/parties/${ids.red}/members`);
    expect(body.items.map((m) => m.name)).toEqual(['Rosa Red']);
    expect(body.counts).toEqual({ current: 1, former: 2, all: 3 });
    expect(body.items[0]).toMatchObject({ current: true, occupations: ['lawyer', 'politician'], positions: [{ title: 'MP', terms: 1 }] });
  });

  it('filters former members, searches and links other parties', async () => {
    const former = await get<PartyMembers>(`/api/parties/${ids.red}/members?status=former&sort=name`);
    expect(former.body.items.map((m) => m.name)).toEqual(['Otto Old', 'Petra Switch']);
    const petra = former.body.items.find((m) => m.qid === 'Q12')!;
    expect(petra.otherParties.map((p) => p.short)).toEqual(['BLU']);
    const search = await get<PartyMembers>(`/api/parties/${ids.red}/members?status=all&q=lawyer`);
    expect(search.body.total).toBe(2);
    const office = await get<PartyMembers>(`/api/parties/${ids.red}/members?status=all&office=1`);
    expect(office.body.items.map((m) => m.qid)).toEqual(['Q10']);
  });

  it('pages through members', async () => {
    const a = await get<PartyMembers>(`/api/parties/${ids.red}/members?status=all&sort=name&limit=2`);
    const b = await get<PartyMembers>(`/api/parties/${ids.red}/members?status=all&sort=name&limit=2&offset=2`);
    expect(a.body.items.map((m) => m.name)).toEqual(['Otto Old', 'Petra Switch']);
    expect(b.body.items.map((m) => m.name)).toEqual(['Rosa Red']);
    expect(a.body.total).toBe(3);
  });

  it('reports member demographics', async () => {
    const { body } = await get<PartyMembers>(`/api/parties/${ids.red}/members`);
    expect(body.gender).toEqual({ female: 1, male: 0, other: 0, unknown: 0 });
    expect(body.topOccupations).toEqual([{ label: 'lawyer', count: 1 }]);
    expect(body.medianBirthYear).toBe(1970);
  });

  it('validates member queries', async () => {
    expect((await get(`/api/parties/${ids.red}/members?status=bogus`)).status).toBe(400);
    expect((await get(`/api/parties/${ids.red}/members?limit=1000`)).status).toBe(400);
  });
});

describe('party logo filter', () => {
  it('keeps logos and emblems', () => {
    expect(looksLikeLogo('CDU Logo 2023.svg', true)).toBe(true);
    expect(looksLikeLogo("German People's Party.svg", true)).toBe(true);
    expect(looksLikeLogo('Partai Gerindra logo.jpg', false)).toBe(true);
    expect(looksLikeLogo('Emblem of the Communist Party of Czechoslovakia.svg', false)).toBe(true);
  });
  it('drops maps, results and photos', () => {
    expect(looksLikeLogo('Results of the 2024 European Parliament Election in Italy by Comune (cropped).svg', false)).toBe(false);
    expect(looksLikeLogo('Party Maps-Slovakia-2026.svg', false)).toBe(false);
    expect(looksLikeLogo('Milan-bandic-bm-365.jpg', true)).toBe(false);
    expect(looksLikeLogo('Founding Fathers of the United Development Party.jpg', true)).toBe(false);
    expect(looksLikeLogo('Some leader.png', false)).toBe(false);
  });
});
