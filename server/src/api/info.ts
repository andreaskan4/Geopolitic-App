/** Queries for "how elections work", regional results and party profiles/members. */
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type {
  CountryRegions, CountrySystem, CountrySystemFacts, ElectionRef, ElectionType, GeoCollection, PartyMember, PartyMembers,
  PartyProfile, PartyRef, PartyRegionalStrength, PositionHeld, RegionDetail, RegionElection, RegionShare, RegionSummary, TrendPoint,
} from '@geo/shared';
import { all, one } from '../db/index.js';
import { REGION_NOUN } from '../regionsConfig.js';
import { wikiUrl } from '../ingest/wikipedia/client.js';
import { round1 } from '../stats.js';
import { countryRef, currentSeries, partyRef, type PartyRow } from './queries.js';

const json = <T>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
};
const years = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / (365.25 * 86_400_000);

function partiesById(db: DatabaseSync, ids: Iterable<number>): Map<number, PartyRow> {
  const list = [...new Set(ids)];
  if (!list.length) return new Map();
  return new Map(all<PartyRow>(db, `SELECT * FROM parties WHERE id IN (${list.map(() => '?').join(',')})`, ...list).map((p) => [p.id, p]));
}

// ───────────────────────────────────────────── how elections work

export function countrySystem(db: DatabaseSync, iso3: string): CountrySystem | null {
  const country = countryRef(db, iso3);
  if (!country) return null;
  const info = one<{
    government_form: string | null; head_of_state_office: string | null; head_of_state: string | null;
    head_of_government_office: string | null; head_of_government: string | null; legislatures: string | null;
    overview_title: string | null; overview: string | null; systems: string | null; fetched_at: string;
  }>(db, 'SELECT * FROM country_info WHERE iso3 = ?', iso3);

  const overviewBlocks = json<CountrySystem['systems'][number]['blocks']>(info?.overview, []);
  return {
    country,
    governmentForm: info?.government_form ?? null,
    headOfState: info && (info.head_of_state || info.head_of_state_office) ? { office: info.head_of_state_office, holder: info.head_of_state } : null,
    headOfGovernment: info && (info.head_of_government || info.head_of_government_office)
      ? { office: info.head_of_government_office, holder: info.head_of_government } : null,
    legislatures: json(info?.legislatures, []),
    overview: info?.overview_title && overviewBlocks.length
      ? { title: info.overview_title, url: wikiUrl(info.overview_title), blocks: overviewBlocks } : null,
    systems: json(info?.systems, []),
    facts: systemFacts(db, iso3),
    fetchedAt: info?.fetched_at ?? null,
  };
}

/** Laakso–Taagepera effective number of parties from shares (any unit). */
export function effectiveParties(values: number[]): number | null {
  const total = values.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  const sumSq = values.reduce((a, v) => a + (v / total) ** 2, 0);
  return sumSq > 0 ? round1(1 / sumSq) : null;
}

export function systemFacts(db: DatabaseSync, iso3: string): CountrySystemFacts {
  const elections = all<{ id: number; type: ElectionType; date: string; seats_total: number | null }>(db,
    'SELECT id, type, date, seats_total FROM elections WHERE country_iso3 = ? ORDER BY date', iso3);
  const parl = elections.filter((e) => e.type === 'parliament');
  const last = parl.at(-1);
  const recent = parl.filter((e) => e.date >= '1990-01-01');
  const span = recent.length >= 3 ? recent : parl;
  const averageIntervalYears = span.length >= 2 ? round1(years(span[0]!.date, span.at(-1)!.date) / (span.length - 1)) : null;

  // Parliament composition at the last election that has seats.
  const withSeats = [...parl].reverse().find((e) =>
    one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM election_results WHERE election_id = ? AND seats > 0', e.id)!.n > 0);
  const lastResults = last ? all<{ vote_share: number | null; seats: number | null }>(db,
    'SELECT vote_share, seats FROM election_results WHERE election_id = ?', last.id) : [];
  const seatResults = withSeats ? all<{ seats: number }>(db, 'SELECT seats FROM election_results WHERE election_id = ? AND seats > 0', withSeats.id) : [];
  const seatsTotal = withSeats ? (withSeats.seats_total ?? seatResults.reduce((a, r) => a + r.seats, 0)) : null;

  const series = currentSeries(db, iso3);
  const nextYear = series?.kind === 'parliament' && !/\bnext\b/i.test(series.wikipedia_title)
    ? Number(/\b(20\d{2})\b/.exec(series.wikipedia_title)?.[1]) || null : null;

  const turnoutRow = one<{ date: string; electorate: number; total: number }>(db, `
    SELECT e.date, SUM(t.electorate) AS electorate, SUM(t.total) AS total FROM region_turnout t JOIN elections e ON e.id = t.election_id
    WHERE e.country_iso3 = ? AND e.type = 'parliament' AND t.electorate IS NOT NULL AND t.total IS NOT NULL
    GROUP BY e.id ORDER BY e.date DESC LIMIT 1`, iso3);

  const cabinets = all<{ id: number; start_date: string; parties: number }>(db, `
    SELECT c.id, c.start_date, (SELECT COUNT(*) FROM cabinet_parties cp WHERE cp.cabinet_id = c.id) AS parties
    FROM cabinets c WHERE c.country_iso3 = ? ORDER BY c.start_date`, iso3);
  const durations = cabinets.slice(0, -1).map((c, i) => years(c.start_date, cabinets[i + 1]!.start_date));

  return {
    parliamentElections: parl.length,
    presidentialElections: elections.filter((e) => e.type === 'presidential').length,
    epElections: elections.filter((e) => e.type === 'ep').length,
    firstElection: parl[0]?.date ?? null,
    lastElection: last ? { id: last.id, date: last.date } : null,
    averageIntervalYears,
    nextElectionYear: nextYear,
    seatsTotal: seatsTotal || null,
    seatsDate: withSeats?.date ?? null,
    majority: seatsTotal ? Math.floor(seatsTotal / 2) + 1 : null,
    partiesWithSeats: seatResults.length || null,
    effectivePartiesVotes: effectiveParties(lastResults.map((r) => r.vote_share ?? 0)),
    effectivePartiesSeats: effectiveParties(seatResults.map((r) => r.seats)),
    turnout: turnoutRow && turnoutRow.electorate > 0
      ? { date: turnoutRow.date, value: round1((turnoutRow.total / turnoutRow.electorate) * 100) } : null,
    cabinets: cabinets.length,
    coalitionShare: cabinets.length ? Math.round((cabinets.filter((c) => c.parties > 1).length / cabinets.length) * 100) : null,
    averageCabinetYears: durations.length ? round1(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
  };
}

// ───────────────────────────────────────────── regions

function regionGeo(db: DatabaseSync, iso3: string): GeoCollection {
  const rows = all<{ code: string; name: string; geometry: string | null }>(db,
    'SELECT code, name, geometry FROM regions WHERE country_iso3 = ? ORDER BY code', iso3);
  return {
    type: 'FeatureCollection',
    features: rows.filter((r) => r.geometry).map((r) => ({
      type: 'Feature', id: r.code, properties: { code: r.code, name: r.name }, geometry: JSON.parse(r.geometry!),
    })),
  };
}

function regionElections(db: DatabaseSync, iso3: string): ElectionRef[] {
  return all<ElectionRef>(db, `
    SELECT DISTINCT e.id, e.date, e.type FROM region_turnout t JOIN elections e ON e.id = t.election_id
    WHERE e.country_iso3 = ? ORDER BY e.date DESC`, iso3);
}

interface VoteRow { region_code: string; party_id: number | null; votes: number }

/** Votes by region and party for one election, plus valid votes per region. */
function electionVotes(db: DatabaseSync, electionId: number) {
  const rows = all<VoteRow>(db, 'SELECT region_code, party_id, votes FROM region_results WHERE election_id = ?', electionId);
  const turnout = new Map(all<{ region_code: string; electorate: number | null; total: number | null; valid: number }>(db,
    'SELECT region_code, electorate, total, valid FROM region_turnout WHERE election_id = ?', electionId).map((t) => [t.region_code, t]));
  const byRegion = new Map<string, Map<number | null, number>>();
  const national = new Map<number | null, number>();
  for (const r of rows) {
    const m = byRegion.get(r.region_code) ?? byRegion.set(r.region_code, new Map()).get(r.region_code)!;
    m.set(r.party_id, (m.get(r.party_id) ?? 0) + r.votes);
    national.set(r.party_id, (national.get(r.party_id) ?? 0) + r.votes);
  }
  const validOf = (code: string) => turnout.get(code)?.valid || [...(byRegion.get(code)?.values() ?? [])].reduce((a, b) => a + b, 0);
  const nationalValid = [...byRegion.keys()].reduce((a, c) => a + validOf(c), 0);
  let el = 0, tot = 0;
  for (const t of turnout.values()) if (t.electorate && t.total) { el += t.electorate; tot += t.total; }
  return { byRegion, national, turnout, validOf, nationalValid, nationalTurnout: el > 0 ? round1((tot / el) * 100) : null };
}

const turnoutPct = (t: { electorate: number | null; total: number | null } | undefined) =>
  t?.electorate && t.total ? round1((t.total / t.electorate) * 100) : null;

export function countryRegions(db: DatabaseSync, iso3: string, electionId?: number): CountryRegions | null {
  const country = countryRef(db, iso3);
  if (!country) return null;
  const elections = regionElections(db, iso3);
  const election = (electionId ? elections.find((e) => e.id === electionId) : undefined)
    ?? elections.find((e) => e.type === 'parliament') ?? elections[0] ?? null;
  const base = { country, levelName: REGION_NOUN[iso3] ?? 'region', elections, election, geo: regionGeo(db, iso3) };
  if (!election) return { ...base, parties: [], regions: [], turnout: null };

  const v = electionVotes(db, election.id);
  const parties = partiesById(db, [...v.national.keys()].filter((k): k is number => k !== null));
  const ranked = [...v.national].filter(([id]) => id !== null).sort((a, b) => b[1] - a[1]) as [number, number][];
  const top = ranked.slice(0, 12).map(([id]) => id);
  const share = (votes: number, valid: number) => (valid > 0 ? round1((votes / valid) * 100) : 0);
  const names = new Map(base.geo.features.map((f) => [f.id, f.properties.name]));

  const regions: RegionSummary[] = [...v.byRegion].map(([code, m]) => {
    const valid = v.validOf(code);
    const sorted = [...m].filter(([id]) => id !== null).sort((a, b) => b[1] - a[1]) as [number, number][];
    const mk = (e: [number, number] | undefined): RegionShare | null =>
      e ? { party: partyRef(parties.get(e[0])!), votes: e[1], share: share(e[1], valid) } : null;
    const winner = mk(sorted[0]), runnerUp = mk(sorted[1]);
    const shares: Record<string, number> = {};
    for (const id of top) shares[id] = share(m.get(id) ?? 0, valid);
    return {
      code, name: names.get(code) ?? code, winner, runnerUp,
      margin: winner && runnerUp ? round1(winner.share - runnerUp.share) : null,
      turnout: turnoutPct(v.turnout.get(code)), valid, shares,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  return {
    ...base,
    parties: ranked.map(([id, votes]) => ({ ...partyRef(parties.get(id)!), share: share(votes, v.nationalValid) })),
    regions,
    turnout: v.nationalTurnout,
  };
}

export function regionDetail(db: DatabaseSync, code: string): RegionDetail | null {
  const region = one<{ code: string; name: string; country_iso3: string }>(db, 'SELECT code, name, country_iso3 FROM regions WHERE code = ?', code);
  if (!region) return null;
  const country = countryRef(db, region.country_iso3)!;
  const elections = all<ElectionRef>(db, `
    SELECT e.id, e.date, e.type FROM region_turnout t JOIN elections e ON e.id = t.election_id
    WHERE t.region_code = ? ORDER BY e.date DESC`, code);

  const perElection = elections.map((e) => ({ e, v: electionVotes(db, e.id) }));
  const parties = partiesById(db, perElection.flatMap(({ v }) => [...(v.byRegion.get(code)?.keys() ?? [])]).filter((k): k is number => k !== null));
  const share = (votes: number, valid: number) => (valid > 0 ? round1((votes / valid) * 100) : 0);

  const out: RegionElection[] = perElection.map(({ e, v }, i) => {
    const m = v.byRegion.get(code) ?? new Map<number | null, number>();
    const valid = v.validOf(code);
    // Previous election of the same type, for change.
    const prev = perElection.slice(i + 1).find((x) => x.e.type === e.type);
    const prevM = prev?.v.byRegion.get(code);
    const prevValid = prev ? prev.v.validOf(code) : 0;
    const results = [...m].filter(([, votes]) => votes > 0).sort((a, b) => (a[0] === null ? 1 : b[0] === null ? -1 : b[1] - a[1])).map(([pid, votes]) => {
      const s = share(votes, valid);
      const nat = v.nationalValid > 0 ? round1(((v.national.get(pid) ?? 0) / v.nationalValid) * 100) : null;
      const before = prevM && pid !== null ? share(prevM.get(pid) ?? 0, prevValid) : null;
      return {
        party: pid === null ? null : partyRef(parties.get(pid)!),
        votes, share: s, nationalShare: nat,
        diff: nat !== null ? round1(s - nat) : null,
        change: before !== null && prevM?.has(pid) ? round1(s - before) : null,
      };
    });
    return { election: e, turnout: turnoutPct(v.turnout.get(code)), nationalTurnout: v.nationalTurnout, valid, results };
  });

  // History chart: parliamentary elections, parties that reached 5% here at least once.
  const parl = out.filter((x) => x.election.type === 'parliament').reverse();
  const peak = new Map<number, number>();
  for (const x of parl) for (const r of x.results) if (r.party) peak.set(r.party.id, Math.max(peak.get(r.party.id) ?? 0, r.share));
  const latestOrder = new Map((parl.at(-1)?.results ?? []).map((r, i) => [r.party?.id, i]));
  const chartParties: PartyRef[] = [...peak].filter(([, s]) => s >= 5)
    .sort((a, b) => (latestOrder.get(a[0]) ?? 99) - (latestOrder.get(b[0]) ?? 99) || b[1] - a[1])
    .slice(0, 10).map(([id]) => partyRef(parties.get(id)!));
  const history: TrendPoint[] = parl.map((x) => {
    const pt: TrendPoint = { date: x.election.date };
    for (const p of chartParties) {
      const r = x.results.find((y) => y.party?.id === p.id);
      if (r) pt[String(p.id)] = r.share;
    }
    return pt;
  });

  return {
    region: { code: region.code, name: region.name },
    country,
    levelName: REGION_NOUN[region.country_iso3] ?? 'region',
    elections: out,
    parties: chartParties,
    history,
    siblings: all<{ code: string; name: string }>(db, 'SELECT code, name FROM regions WHERE country_iso3 = ? ORDER BY name', region.country_iso3),
    geo: regionGeo(db, region.country_iso3),
  };
}

export function partyRegions(db: DatabaseSync, partyId: number): PartyRegionalStrength | null {
  const party = one<{ country_iso3: string }>(db, 'SELECT country_iso3 FROM parties WHERE id = ?', partyId);
  if (!party) return null;
  const e = one<ElectionRef>(db, `
    SELECT e.id, e.date, e.type FROM region_results r JOIN elections e ON e.id = r.election_id
    WHERE r.party_id = ? ORDER BY (e.type = 'parliament') DESC, e.date DESC LIMIT 1`, partyId);
  if (!e) return null;
  const v = electionVotes(db, e.id);
  const names = new Map(all<{ code: string; name: string }>(db, 'SELECT code, name FROM regions WHERE country_iso3 = ?', party.country_iso3).map((r) => [r.code, r.name]));
  const regions = [...v.byRegion].map(([code, m]) => {
    const valid = v.validOf(code);
    const votes = m.get(partyId) ?? 0;
    const best = Math.max(...[...m].filter(([id]) => id !== null).map(([, x]) => x));
    return { code, name: names.get(code) ?? code, share: valid > 0 ? round1((votes / valid) * 100) : 0, rank: 0, won: votes > 0 && votes === best };
  }).sort((a, b) => b.share - a.share);
  regions.forEach((r, i) => { r.rank = i + 1; });
  return {
    election: e,
    levelName: REGION_NOUN[party.country_iso3] ?? 'region',
    nationalShare: v.nationalValid > 0 ? round1(((v.national.get(partyId) ?? 0) / v.nationalValid) * 100) : null,
    regions,
    geo: regionGeo(db, party.country_iso3),
  };
}

// ───────────────────────────────────────────── party profile and members

const CURRENT = 'm.end IS NULL AND p.death IS NULL';

export function partyProfile(db: DatabaseSync, id: number): PartyProfile | null {
  const row = one<PartyRow & {
    qid: string; description: string | null; founded: string | null; dissolved: string | null; headquarters: string | null;
    leaders: string | null; ideologies: string | null; alignment: string | null; memberships: string | null; logo: string | null;
    website: string | null; member_count: number | null; member_count_date: string | null; article: string | null;
    intro: string | null; policies: string | null; fetched_at: string;
  }>(db, `SELECT p.*, pp.qid, pp.description, pp.founded, pp.dissolved, pp.headquarters, pp.leaders, pp.ideologies, pp.alignment,
      pp.memberships, COALESCE('/api/logos/' || p.logo_file, pp.logo) AS logo, pp.website, pp.member_count, pp.member_count_date, pp.article, pp.intro, pp.policies, pp.fetched_at
    FROM parties p JOIN party_profiles pp ON pp.party_id = p.id WHERE p.id = ?`, id);
  if (!row) return null;
  const counts = one<{ total: number; current: number }>(db, `
    SELECT COUNT(*) AS total, SUM(CASE WHEN ${CURRENT} THEN 1 ELSE 0 END) AS current
    FROM party_members m JOIN persons p ON p.qid = m.qid WHERE m.party_id = ?`, id)!;
  return {
    party: { ...partyRef(row), nameEnglish: row.name_english },
    country: countryRef(db, row.country_iso3)!,
    qid: row.qid,
    wikidataUrl: `https://www.wikidata.org/wiki/${row.qid}`,
    description: row.description,
    founded: row.founded,
    dissolved: row.dissolved,
    headquarters: row.headquarters,
    leaders: json(row.leaders, []),
    ideologies: json(row.ideologies, []),
    alignment: json(row.alignment, []),
    memberships: json(row.memberships, []),
    logo: row.logo,
    website: row.website,
    memberCount: row.member_count !== null ? { value: row.member_count, date: row.member_count_date } : null,
    article: row.article ? { title: row.article, url: wikiUrl(row.article) } : null,
    intro: json(row.intro, []),
    policies: json(row.policies, []),
    notableMembers: counts.total,
    currentMembers: counts.current ?? 0,
    fetchedAt: row.fetched_at,
  };
}

export interface MemberQuery {
  q?: string;
  status: 'current' | 'former' | 'all';
  sort: 'notable' | 'name' | 'youngest' | 'oldest' | 'joined';
  office?: boolean;
  offset: number;
  limit: number;
}

interface PersonRow {
  qid: string; name: string; description: string | null; birth: string | null; death: string | null; gender: string | null;
  birthplace: string | null; image: string | null; article: string | null; sitelinks: number; occupations: string | null;
  education: string | null; positions: string | null; start: string | null; end: string | null;
}

/** Merge repeated terms in the same office: "member of the Bundestag" ×4 → one entry, 2002–2025, 4 terms. */
export function mergePositions(list: PositionHeld[]): PositionHeld[] {
  const byTitle = new Map<string, PositionHeld & { open: boolean }>();
  for (const p of list) {
    const cur = byTitle.get(p.title);
    if (!cur) { byTitle.set(p.title, { ...p, terms: 1, open: !p.end }); continue; }
    cur.terms = (cur.terms ?? 1) + 1;
    if (p.start && (!cur.start || p.start < cur.start)) cur.start = p.start;
    if (!p.end) cur.open = true;
    else if (!cur.end || p.end > cur.end) cur.end = p.end;
  }
  return [...byTitle.values()]
    .map(({ open, ...p }) => ({ ...p, end: open ? null : p.end }))
    .sort((a, b) => (a.end === null ? 0 : 1) - (b.end === null ? 0 : 1) || (b.end ?? b.start ?? '').localeCompare(a.end ?? a.start ?? ''));
}

const statsCache = new Map<number, Pick<PartyMembers, 'topOccupations' | 'gender' | 'medianBirthYear' | 'counts'>>();
export function clearInfoCaches() { statsCache.clear(); }

function memberStats(db: DatabaseSync, id: number) {
  const hit = statsCache.get(id);
  if (hit) return hit;
  const rows = all<{ current: number; gender: string | null; birth: string | null; occupations: string | null }>(db, `
    SELECT (${CURRENT}) AS current, p.gender, p.birth, p.occupations FROM party_members m JOIN persons p ON p.qid = m.qid WHERE m.party_id = ?`, id);
  const current = rows.filter((r) => r.current);
  const base = current.length ? current : rows;
  const occ = new Map<string, number>();
  const gender = { female: 0, male: 0, other: 0, unknown: 0 };
  const births: number[] = [];
  for (const r of base) {
    for (const o of json<string[]>(r.occupations, [])) if (o !== 'politician') occ.set(o, (occ.get(o) ?? 0) + 1);
    if (r.gender === 'female') gender.female++; else if (r.gender === 'male') gender.male++;
    else if (r.gender) gender.other++; else gender.unknown++;
    if (r.birth) births.push(Number(r.birth.slice(0, 4)));
  }
  births.sort((a, b) => a - b);
  const out = {
    counts: { current: current.length, former: rows.length - current.length, all: rows.length },
    topOccupations: [...occ].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([label, count]) => ({ label, count })),
    gender,
    medianBirthYear: births.length ? births[Math.floor(births.length / 2)]! : null,
  };
  statsCache.set(id, out);
  return out;
}

export function partyMembers(db: DatabaseSync, id: number, query: MemberQuery): PartyMembers | null {
  const party = one<{ id: number; wikidata_qid: string | null }>(db, 'SELECT id, wikidata_qid FROM parties WHERE id = ?', id);
  if (!party) return null;
  const where = ['m.party_id = ?'];
  const params: SQLInputValue[] = [id];
  if (query.status === 'current') where.push(CURRENT);
  if (query.status === 'former') where.push(`NOT (${CURRENT})`);
  if (query.office) where.push("p.positions IS NOT NULL AND p.positions != '[]'");
  if (query.q) {
    where.push('(p.name LIKE ? OR p.description LIKE ? OR p.occupations LIKE ? OR p.positions LIKE ? OR p.birthplace LIKE ?)');
    const like = `%${query.q.replace(/[%_]/g, '')}%`;
    params.push(like, like, like, like, like);
  }
  const order = {
    notable: 'p.sitelinks DESC, p.name',
    name: 'p.name COLLATE NOCASE',
    youngest: 'p.birth IS NULL, p.birth DESC',
    oldest: 'p.birth IS NULL, p.birth ASC',
    joined: 'm.start IS NULL, m.start DESC',
  }[query.sort];
  const sqlWhere = where.join(' AND ');
  const total = one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM party_members m JOIN persons p ON p.qid = m.qid WHERE ${sqlWhere}`, ...params)!.n;
  const rows = all<PersonRow>(db, `
    SELECT p.*, m.start, m.end FROM party_members m JOIN persons p ON p.qid = m.qid
    WHERE ${sqlWhere} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, query.limit, query.offset);

  // Other parties each person belonged to (skipping duplicates of this party's Wikidata item).
  const others = new Map<string, PartyRef[]>();
  if (rows.length) {
    const links = all<PartyRow & { member: string }>(db, `
      SELECT m.qid AS member, pa.* FROM party_members m JOIN parties pa ON pa.id = m.party_id
      WHERE m.qid IN (${rows.map(() => '?').join(',')}) AND m.party_id != ? AND (pa.wikidata_qid IS NULL OR pa.wikidata_qid != ?)`,
      ...rows.map((r) => r.qid), id, party.wikidata_qid ?? '');
    for (const l of links) {
      const list = others.get(l.member) ?? others.set(l.member, []).get(l.member)!;
      if (!list.some((p) => p.short === l.name_short)) list.push(partyRef(l));
    }
  }

  const items: PartyMember[] = rows.map((r) => ({
    qid: r.qid, name: r.name, description: r.description, birth: r.birth, death: r.death, gender: r.gender,
    birthplace: r.birthplace, image: r.image, articleUrl: r.article ? wikiUrl(r.article) : null,
    occupations: json(r.occupations, []), education: json(r.education, []), positions: mergePositions(json(r.positions, [])),
    memberSince: r.start, memberUntil: r.end, current: !r.end && !r.death, otherParties: others.get(r.qid) ?? [],
  }));
  return { total, offset: query.offset, items, ...memberStats(db, id) };
}

