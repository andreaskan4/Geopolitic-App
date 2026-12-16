import type { DatabaseSync } from 'node:sqlite';
import type {
  Cabinet, CountryDetail, CountryElections, CountrySummary, ElectionDetail, ElectionSummary, ElectionType,
  LatestPollItem, LeaderSummary, Meta, PartyDetail, PartyElectionRow, PartyRef, PartyStats, Poll, PollAverage,
  PollParty, PollsterStat, SearchResult, SeriesInfo, SeriesPolls,
} from '@geo/shared';
import { all, one, getMeta } from '../db/index.js';
import { pollAverage, smoothTrend, round1, type PollRow } from '../stats.js';
import { wikiUrl } from '../ingest/wikipedia/client.js';

// ---------------------------------------------------------------- helpers

export interface PartyRow {
  id: number; country_iso3: string; name_short: string; name: string; name_english: string | null;
  family: string | null; family_name: string | null; left_right: number | null; state_market: number | null;
  liberty_authority: number | null; eu_anti_pro: number | null; color: string | null; wikipedia_title: string | null;
  source: string; year_first?: number | null; year_last?: number | null;
}

export const displayName = (p: { name: string; name_english: string | null; source?: string }) =>
  (p.name_english && p.name_english !== p.name ? p.name_english : p.name);

export const partyRef = (p: PartyRow): PartyRef => ({ id: p.id, short: p.name_short, name: displayName(p), color: p.color });

export interface SeriesRow {
  id: number; country_iso3: string; kind: 'parliament' | 'presidential'; unit: 'percent' | 'seats';
  wikipedia_title: string; fetched_at: string; first_poll_date: string | null; latest_poll_date: string | null; poll_count: number;
}

export const seriesInfo = (s: SeriesRow): SeriesInfo => ({
  id: s.id, kind: s.kind, unit: s.unit, title: s.wikipedia_title, url: wikiUrl(s.wikipedia_title),
  firstPollDate: s.first_poll_date, latestPollDate: s.latest_poll_date, pollCount: s.poll_count, fetchedAt: s.fetched_at,
});

export function countryRef(db: DatabaseSync, iso3: string) {
  return one<{ iso3: string; iso2: string; name: string }>(db, 'SELECT iso3, iso2, name FROM countries WHERE iso3 = ?', iso3);
}

/**
 * The series that best represents "current polling" for a country:
 * parliamentary polls preferred, then most recent poll date.
 */
export function currentSeries(db: DatabaseSync, iso3: string): SeriesRow | undefined {
  return one<SeriesRow>(db, `
    SELECT * FROM poll_series WHERE country_iso3 = ? AND poll_count > 0
    ORDER BY (kind = 'parliament') DESC, latest_poll_date DESC LIMIT 1`, iso3);
}

function loadPollRows(db: DatabaseSync, seriesId: number, includeElections = false): (PollRow & { isElection: boolean })[] {
  const polls = all<{ id: number; pollster: string; end_date: string; sample_size: number | null; is_election: number }>(db,
    `SELECT id, pollster, end_date, sample_size, is_election FROM polls WHERE series_id = ? ${includeElections ? '' : 'AND is_election = 0'} ORDER BY end_date DESC, id`, seriesId);
  const vals = all<{ poll_id: number; label: string; value: number }>(db,
    `SELECT v.poll_id, v.label, v.value FROM poll_values v JOIN polls p ON p.id = v.poll_id WHERE p.series_id = ?`, seriesId);
  const byPoll = new Map<number, Record<string, number>>();
  for (const v of vals) {
    const rec = byPoll.get(v.poll_id) ?? {};
    rec[v.label] = v.value;
    byPoll.set(v.poll_id, rec);
  }
  return polls.map((p) => ({ id: p.id, pollster: p.pollster, endDate: p.end_date, sampleSize: p.sample_size, values: byPoll.get(p.id) ?? {}, isElection: !!p.is_election }));
}

export function seriesParties(db: DatabaseSync, seriesId: number): PollParty[] {
  return all<{ label: string; party_id: number | null; color: string | null; article: string | null; pname: string | null; pen: string | null; pcolor: string | null }>(db, `
    SELECT pp.label, pp.party_id, pp.color, pp.article, p.name AS pname, p.name_english AS pen, p.color AS pcolor
    FROM poll_parties pp LEFT JOIN parties p ON p.id = pp.party_id
    WHERE pp.series_id = ? ORDER BY pp.sort_order`, seriesId)
    .map((r) => ({
      label: r.label,
      partyId: r.party_id,
      color: r.color ?? r.pcolor,
      name: r.pname ? displayName({ name: r.pname, name_english: r.pen }) : (r.article?.replace(/\s*\([^)]*\)$/, '') ?? r.label),
    }));
}

function decorateAverage(avg: ReturnType<typeof pollAverage>, parties: PollParty[]): PollAverage | null {
  if (!avg) return null;
  const meta = new Map(parties.map((p) => [p.label, p]));
  return {
    ...avg,
    values: avg.values.map((v) => ({ ...v, color: meta.get(v.label)?.color ?? null, partyId: meta.get(v.label)?.partyId ?? null, name: meta.get(v.label)?.name ?? v.label })),
  };
}

const averageCache = new Map<number, PollAverage | null>();
export function clearCaches() { averageCache.clear(); }

export function seriesAverage(db: DatabaseSync, seriesId: number): PollAverage | null {
  if (averageCache.has(seriesId)) return averageCache.get(seriesId)!;
  const avg = decorateAverage(pollAverage(loadPollRows(db, seriesId)), seriesParties(db, seriesId));
  averageCache.set(seriesId, avg);
  return avg;
}

// ---------------------------------------------------------------- countries

export function listCountries(db: DatabaseSync): CountrySummary[] {
  const rows = all<{ iso3: string; iso2: string; name: string; region: CountrySummary['region']; n: number; first: string | null; last: string | null }>(db, `
    SELECT c.iso3, c.iso2, c.name, c.region,
      (SELECT COUNT(*) FROM elections e WHERE e.country_iso3 = c.iso3) AS n,
      (SELECT MIN(date) FROM elections e WHERE e.country_iso3 = c.iso3) AS first,
      (SELECT MAX(date) FROM elections e WHERE e.country_iso3 = c.iso3) AS last
    FROM countries c ORDER BY c.name`);
  // Countries with neither polls nor elections have nothing to show yet.
  return rows.filter((r) => r.n > 0 || one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM poll_series WHERE country_iso3 = ?', r.iso3)!.n > 0).map((r) => {
    const s = currentSeries(db, r.iso3);
    const avg = s ? seriesAverage(db, s.id) : null;
    const lead = (i: number): LeaderSummary | null => {
      const v = avg?.values[i];
      return v ? { label: v.label, value: v.value, color: v.color, partyId: v.partyId } : null;
    };
    const pollCount = one<{ n: number }>(db, 'SELECT COALESCE(SUM(poll_count), 0) AS n FROM poll_series WHERE country_iso3 = ?', r.iso3)!.n;
    return {
      iso3: r.iso3, iso2: r.iso2, name: r.name, region: r.region,
      electionCount: r.n, firstElection: r.first, lastElection: r.last,
      latestPoll: s?.latest_poll_date ?? null, pollCount,
      leader: lead(0), runnerUp: lead(1),
    };
  });
}

export function countryDetail(db: DatabaseSync, iso3: string): CountryDetail | null {
  const c = one<{ iso3: string; iso2: string; name: string; region: CountrySummary['region'] }>(db, 'SELECT iso3, iso2, name, region FROM countries WHERE iso3 = ?', iso3);
  if (!c) return null;
  const series = all<SeriesRow>(db, `SELECT * FROM poll_series WHERE country_iso3 = ? AND poll_count > 0 ORDER BY latest_poll_date DESC`, iso3);
  const cur = currentSeries(db, iso3);
  const stats = one<{ n: number; first: string | null; last: string | null }>(db,
    'SELECT COUNT(*) AS n, MIN(date) AS first, MAX(date) AS last FROM elections WHERE country_iso3 = ?', iso3)!;
  const types = all<{ type: ElectionType; count: number; first: string; last: string }>(db,
    `SELECT type, COUNT(*) AS count, MIN(date) AS first, MAX(date) AS last FROM elections WHERE country_iso3 = ? GROUP BY type ORDER BY count DESC`, iso3);
  const lastElectionId = one<{ id: number }>(db, `SELECT id FROM elections WHERE country_iso3 = ? AND type = 'parliament' ORDER BY date DESC LIMIT 1`, iso3)?.id;
  const latestCab = currentCabinet(db, iso3);
  return {
    country: {
      ...c, electionCount: stats.n, firstElection: stats.first, lastElection: stats.last,
      latestPoll: cur?.latest_poll_date ?? null, pollCount: series.reduce((a, s) => a + s.poll_count, 0),
    },
    series: series.map(seriesInfo),
    currentSeriesId: cur?.id ?? null,
    average: cur ? seriesAverage(db, cur.id) : null,
    lastElection: lastElectionId ? electionDetail(db, lastElectionId) : null,
    government: latestCab ? loadCabinets(db, 'c.id = ?', [latestCab.id])[0] ?? null : null,
    electionTypes: types,
    regionCount: one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM regions WHERE country_iso3 = ?', iso3)!.n,
    hasSystemInfo: !!one(db, 'SELECT 1 FROM country_info WHERE iso3 = ?', iso3),
  };
}

// ---------------------------------------------------------------- polls

export function seriesPolls(db: DatabaseSync, seriesId: number, opts: { since?: string } = {}): SeriesPolls | null {
  const s = one<SeriesRow>(db, 'SELECT * FROM poll_series WHERE id = ?', seriesId);
  if (!s) return null;
  const country = countryRef(db, s.country_iso3)!;
  const parties = seriesParties(db, seriesId);
  const pollRows = all<{ id: number; pollster: string; client: string | null; area: string | null; start_date: string; end_date: string; sample_size: number | null; others: number | null; undecided: number | null; is_election: number }>(db,
    `SELECT * FROM polls WHERE series_id = ? ${opts.since ? 'AND end_date >= ?' : ''} ORDER BY end_date DESC, id`, ...(opts.since ? [seriesId, opts.since] : [seriesId]));
  const raw = loadPollRows(db, seriesId, true);
  const valuesById = new Map(raw.map((r) => [r.id, r.values]));
  const polls: Poll[] = pollRows.map((p) => ({
    id: p.id, pollster: p.pollster, client: p.client, area: p.area, startDate: p.start_date, endDate: p.end_date,
    sampleSize: p.sample_size, others: p.others, undecided: p.undecided, isElection: !!p.is_election, values: valuesById.get(p.id) ?? {},
  }));
  const opinion = raw.filter((r) => !r.isElection && (!opts.since || r.endDate >= opts.since));
  const pollsterMap = new Map<string, PollsterStat>();
  for (const p of opinion) {
    const e = pollsterMap.get(p.pollster) ?? { pollster: p.pollster, polls: 0, latest: p.endDate, first: p.endDate };
    e.polls++;
    if (p.endDate > e.latest) e.latest = p.endDate;
    if (p.endDate < e.first) e.first = p.endDate;
    pollsterMap.set(p.pollster, e);
  }
  return {
    series: seriesInfo(s),
    country,
    parties,
    polls,
    average: seriesAverage(db, seriesId),
    trend: smoothTrend(opinion),
    pollsters: [...pollsterMap.values()].sort((a, b) => b.polls - a.polls),
  };
}

export function latestPolls(db: DatabaseSync, limit: number): LatestPollItem[] {
  // Only each country's current series, so we don't surface stale cycles.
  const seriesIds = all<{ iso3: string }>(db, 'SELECT DISTINCT country_iso3 AS iso3 FROM poll_series')
    .map((r) => currentSeries(db, r.iso3)?.id).filter((x): x is number => x !== undefined);
  // Presidential series are included too when they are a country's only series.
  const extra = all<{ id: number }>(db, `SELECT id FROM poll_series WHERE kind = 'presidential' AND latest_poll_date >= date('now', '-60 days')`).map((r) => r.id);
  const ids = [...new Set([...seriesIds, ...extra])];
  if (!ids.length) return [];
  const rows = all<{ id: number; series_id: number; pollster: string; end_date: string; sample_size: number | null; kind: 'parliament' | 'presidential'; iso3: string; iso2: string; name: string }>(db, `
    SELECT p.id, p.series_id, p.pollster, p.end_date, p.sample_size, s.kind, c.iso3, c.iso2, c.name
    FROM polls p JOIN poll_series s ON s.id = p.series_id JOIN countries c ON c.iso3 = s.country_iso3
    WHERE p.is_election = 0 AND p.series_id IN (${ids.map(() => '?').join(',')}) AND p.end_date <= date('now', '+1 day')
    ORDER BY p.end_date DESC, p.id LIMIT ?`, ...ids, limit);
  const colorCache = new Map<number, Map<string, string | null>>();
  return rows.map((r) => {
    let colors = colorCache.get(r.series_id);
    if (!colors) {
      colors = new Map(seriesParties(db, r.series_id).map((p) => [p.label, p.color]));
      colorCache.set(r.series_id, colors);
    }
    const vals = all<{ label: string; value: number }>(db, 'SELECT label, value FROM poll_values WHERE poll_id = ? ORDER BY value DESC LIMIT 4', r.id);
    return {
      pollId: r.id, seriesId: r.series_id, kind: r.kind, country: { iso3: r.iso3, iso2: r.iso2, name: r.name },
      pollster: r.pollster, endDate: r.end_date, sampleSize: r.sample_size,
      top: vals.map((v) => ({ label: v.label, value: v.value, color: colors!.get(v.label) ?? null })),
    };
  });
}

// ---------------------------------------------------------------- elections

export function countryElections(db: DatabaseSync, iso3: string, type?: string): CountryElections | null {
  const country = countryRef(db, iso3);
  if (!country) return null;
  const elections = all<{ id: number; date: string; type: ElectionType; seats_total: number | null; source: 'parlgov' | 'wikipedia' }>(db,
    `SELECT id, date, type, seats_total, source FROM elections WHERE country_iso3 = ? ${type ? 'AND type = ?' : ''} ORDER BY date DESC`, ...(type ? [iso3, type] : [iso3]));
  const results = all<{ election_id: number; party_id: number; vote_share: number | null; seats: number | null; candidate: string | null }>(db, `
    SELECT r.election_id, r.party_id, r.vote_share, r.seats, r.candidate FROM election_results r
    JOIN elections e ON e.id = r.election_id WHERE e.country_iso3 = ? ${type ? 'AND e.type = ?' : ''}`, ...(type ? [iso3, type] : [iso3]));
  const parties = all<PartyRow>(db, 'SELECT * FROM parties WHERE country_iso3 = ?', iso3);
  const pmap = new Map(parties.map((p) => [p.id, p]));
  const byElection = new Map<number, typeof results>();
  for (const r of results) {
    const list = byElection.get(r.election_id) ?? [];
    list.push(r);
    byElection.set(r.election_id, list);
  }
  const usedParties = new Set(results.map((r) => r.party_id));
  // Parties in this country's polls (incl. via a presidential candidate) count too, as do Party Facts' listed parties.
  for (const r of all<{ id: number }>(db, `
    SELECT COALESCE(pp.party_id, pp.candidate_party_id) AS id FROM poll_parties pp JOIN poll_series s ON s.id = pp.series_id
    WHERE s.country_iso3 = ? AND COALESCE(pp.party_id, pp.candidate_party_id) IS NOT NULL`, iso3)) usedParties.add(r.id);
  const profile = new Map(all<{ party_id: number; founded: string | null; dissolved: string | null }>(db, `
    SELECT pr.party_id, pr.founded, pr.dissolved FROM party_profiles pr JOIN parties p ON p.id = pr.party_id WHERE p.country_iso3 = ?`, iso3)
    .map((r) => [r.party_id, r]));
  const yearOf = (d: string | null | undefined) => (d ? Number(d.slice(0, 4)) : null);
  // Candidates' polling, from the latest presidential series.
  const candidates = new Map<number, { name: string; value: number }>();
  const pres = one<{ id: number }>(db, `SELECT id FROM poll_series WHERE country_iso3 = ? AND kind = 'presidential' ORDER BY latest_poll_date DESC LIMIT 1`, iso3);
  if (pres) {
    const avg = seriesAverage(db, pres.id);
    const partyOf = new Map(all<{ label: string; pid: number }>(db, 'SELECT label, candidate_party_id AS pid FROM poll_parties WHERE series_id = ? AND candidate_party_id IS NOT NULL', pres.id).map((r) => [r.label, r.pid]));
    for (const v of avg?.values ?? []) {
      const pid = partyOf.get(v.label);
      if (pid && !candidates.has(pid)) candidates.set(pid, { name: v.name, value: v.value });
    }
  }
  const out: ElectionSummary[] = elections.map((e) => {
    const res = (byElection.get(e.id) ?? []).sort((a, b) => (b.vote_share ?? -1) - (a.vote_share ?? -1) || (b.seats ?? 0) - (a.seats ?? 0));
    const w = res[0];
    const wp = w ? pmap.get(w.party_id) : undefined;
    return {
      id: e.id, date: e.date, type: e.type, seatsTotal: e.seats_total, source: e.source,
      winner: w && wp ? { ...partyRef(wp), voteShare: w.vote_share, seats: w.seats, candidate: w.candidate } : null,
      results: res.map((r) => ({ partyId: r.party_id, voteShare: r.vote_share, seats: r.seats, candidate: r.candidate })),
    };
  });
  return {
    country,
    elections: out,
    parties: parties
      .filter((p) => usedParties.has(p.id) || (p.source === 'partyfacts' && !profile.get(p.id)?.dissolved))
      .map((p) => {
        const pr = profile.get(p.id);
        return {
          ...partyRef(p), family: p.family, leftRight: p.left_right,
          founded: p.year_first ?? yearOf(pr?.founded), dissolved: p.year_last ?? yearOf(pr?.dissolved),
          listed: p.source === 'partyfacts', candidate: candidates.get(p.id) ?? null,
        };
      }),
  };
}

export function electionDetail(db: DatabaseSync, id: number): ElectionDetail | null {
  const e = one<{ id: number; country_iso3: string; date: string; type: ElectionType; seats_total: number | null; source: 'parlgov' | 'wikipedia' | 'euned'; source_ref: string | null }>(db,
    'SELECT * FROM elections WHERE id = ?', id);
  if (!e) return null;
  const prev = one<{ id: number; date: string }>(db, 'SELECT id, date FROM elections WHERE country_iso3 = ? AND type = ? AND date < ? ORDER BY date DESC LIMIT 1', e.country_iso3, e.type, e.date) ?? null;
  const next = one<{ id: number; date: string }>(db, 'SELECT id, date FROM elections WHERE country_iso3 = ? AND type = ? AND date > ? ORDER BY date ASC LIMIT 1', e.country_iso3, e.type, e.date) ?? null;
  const prevRes = new Map(prev ? all<{ party_id: number; vote_share: number | null; seats: number | null }>(db, 'SELECT party_id, vote_share, seats FROM election_results WHERE election_id = ?', prev.id).map((r) => [r.party_id, r]) : []);
  const rows = all<PartyRow & { vote_share: number | null; seats: number | null; candidate: string | null }>(db, `
    SELECT p.*, r.vote_share, r.seats, r.candidate FROM election_results r JOIN parties p ON p.id = r.party_id
    WHERE r.election_id = ? ORDER BY r.vote_share DESC NULLS LAST, r.seats DESC`, id);
  const results = rows.map((r) => {
    const pr = prevRes.get(r.id);
    return {
      party: { ...partyRef(r), family: r.family, familyName: r.family_name, leftRight: r.left_right },
      candidate: r.candidate,
      voteShare: r.vote_share,
      seats: r.seats,
      voteChange: prev && r.vote_share !== null ? round1(r.vote_share - (pr?.vote_share ?? 0)) : null,
      seatChange: prev && r.seats !== null ? r.seats - (pr?.seats ?? 0) : null,
    };
  });
  return {
    id: e.id, country: countryRef(db, e.country_iso3)!, date: e.date, type: e.type, seatsTotal: e.seats_total,
    source: e.source, sourceRef: e.source_ref, results, previous: prev, next,
    cabinets: loadCabinets(db, 'c.election_id = ?', [id]),
    regionCount: one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM region_turnout WHERE election_id = ?', id)!.n,
  };
}

// ---------------------------------------------------------------- cabinets

/**
 * The most recent cabinet on record, unless a parliamentary election has been
 * held since it took office (ParlGov stops in 2023, so it would be stale).
 */
function currentCabinet(db: DatabaseSync, iso3: string): { id: number } | undefined {
  const cab = one<{ id: number; start_date: string }>(db, 'SELECT id, start_date FROM cabinets WHERE country_iso3 = ? ORDER BY start_date DESC LIMIT 1', iso3);
  if (!cab) return undefined;
  const newer = one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM elections WHERE country_iso3 = ? AND type = 'parliament' AND date > ?`, iso3, cab.start_date)!.n;
  return newer > 0 ? undefined : cab;
}

function loadCabinets(db: DatabaseSync, where: string, params: (string | number)[]): Cabinet[] {
  const cabs = all<{ id: number; country_iso3: string; name: string; start_date: string; caretaker: number; election_id: number | null; seats_total: number | null }>(db, `
    SELECT c.id, c.country_iso3, c.name, c.start_date, c.caretaker, c.election_id, e.seats_total
    FROM cabinets c LEFT JOIN elections e ON e.id = c.election_id WHERE ${where} ORDER BY c.start_date`, ...params);
  return cabs.map((c) => {
    const parties = all<PartyRow & { is_pm: number; seats: number | null }>(db, `
      SELECT p.*, cp.is_pm, cp.seats FROM cabinet_parties cp JOIN parties p ON p.id = cp.party_id
      WHERE cp.cabinet_id = ? ORDER BY cp.is_pm DESC, cp.seats DESC`, c.id);
    // Ends when the next cabinet starts; failing that (data stops in 2023), at the next election.
    const end = one<{ start_date: string }>(db, 'SELECT start_date FROM cabinets WHERE country_iso3 = ? AND start_date > ? ORDER BY start_date LIMIT 1', c.country_iso3, c.start_date)
      ?? one<{ start_date: string }>(db, `SELECT date AS start_date FROM elections WHERE country_iso3 = ? AND type = 'parliament' AND date > ? ORDER BY date LIMIT 1`, c.country_iso3, c.start_date);
    const seatsKnown = parties.every((p) => p.seats !== null);
    return {
      id: c.id, name: c.name, startDate: c.start_date, endDate: end?.start_date ?? null, caretaker: !!c.caretaker,
      parties: parties.map((p) => ({ ...partyRef(p), isPm: !!p.is_pm, seats: p.seats })),
      seats: seatsKnown && parties.length ? parties.reduce((a, p) => a + (p.seats ?? 0), 0) : null,
      seatsTotal: c.seats_total,
    };
  });
}

// ---------------------------------------------------------------- parties

export function partyDetail(db: DatabaseSync, id: number): PartyDetail | null {
  const p = one<PartyRow>(db, 'SELECT * FROM parties WHERE id = ?', id);
  if (!p) return null;
  const elections = all<{ election_id: number; date: string; type: ElectionType; vote_share: number | null; seats: number | null; seats_total: number | null }>(db, `
    SELECT e.id AS election_id, e.date, e.type, r.vote_share, r.seats, e.seats_total
    FROM election_results r JOIN elections e ON e.id = r.election_id WHERE r.party_id = ? ORDER BY e.date`, id);
  // Rank within each election by vote share.
  const rankStmt = db.prepare(`SELECT COUNT(*) + 1 AS rank FROM election_results WHERE election_id = ? AND vote_share > ?`);
  const govAfter = db.prepare(`SELECT 1 FROM cabinets c JOIN cabinet_parties cp ON cp.cabinet_id = c.id WHERE c.election_id = ? AND cp.party_id = ? LIMIT 1`);
  const rows: PartyElectionRow[] = elections.map((e) => ({
    electionId: e.election_id, date: e.date, type: e.type, voteShare: e.vote_share, seats: e.seats, seatsTotal: e.seats_total,
    rank: e.vote_share !== null ? (rankStmt.get(e.election_id, e.vote_share) as { rank: number }).rank : null,
    inGovernmentAfter: !!govAfter.get(e.election_id, id),
  }));
  const cabinets = loadCabinets(db, 'c.id IN (SELECT cabinet_id FROM cabinet_parties WHERE party_id = ?)', [id])
    .map((c) => ({ ...c, isPm: c.parties.some((x) => x.id === id && x.isPm) }));
  const parl = rows.filter((r) => r.type === 'parliament' && r.voteShare !== null);
  const pick = (cmp: (a: number, b: number) => boolean) => parl.reduce<{ value: number; date: string } | null>(
    (best, r) => (best === null || cmp(r.voteShare!, best.value) ? { value: r.voteShare!, date: r.date } : best), null);
  const seatRows = rows.filter((r) => r.type === 'parliament' && r.seats !== null);
  const today = new Date().toISOString().slice(0, 10);
  const days = cabinets.reduce((acc, c) => acc + Math.max(0, (Date.parse(c.endDate ?? today) - Date.parse(c.startDate)) / 86_400_000), 0);
  const latestCountryCab = currentCabinet(db, p.country_iso3);
  const stats: PartyStats = {
    electionsContested: rows.length,
    firstElection: rows[0]?.date ?? null,
    lastElection: rows[rows.length - 1]?.date ?? null,
    bestVote: pick((a, b) => a > b),
    worstVote: pick((a, b) => a < b),
    averageVote: parl.length ? round1(parl.reduce((a, r) => a + r.voteShare!, 0) / parl.length) : null,
    lastVote: parl[parl.length - 1]?.voteShare ?? null,
    wins: parl.filter((r) => r.rank === 1).length,
    bestSeats: seatRows.reduce<{ value: number; date: string } | null>((b, r) => (b === null || r.seats! > b.value ? { value: r.seats!, date: r.date } : b), null),
    cabinets: cabinets.length,
    pmCabinets: cabinets.filter((c) => c.isPm).length,
    daysInGovernment: Math.round(days),
    currentlyInGovernment: !!latestCountryCab && cabinets.some((c) => c.id === latestCountryCab.id),
  };

  // Current polling for this party (via the country's current series).
  let polling: PartyDetail['polling'] = null;
  const cur = currentSeries(db, p.country_iso3);
  if (cur) {
    const label = one<{ label: string }>(db, 'SELECT label FROM poll_parties WHERE series_id = ? AND party_id = ?', cur.id, id)?.label;
    if (label) {
      const avg = seriesAverage(db, cur.id);
      const idx = avg?.values.findIndex((v) => v.label === label) ?? -1;
      const pollRows = loadPollRows(db, cur.id, true);
      const trend = smoothTrend(pollRows.filter((r) => !r.isElection))
        .filter((t) => typeof t[label] === 'number').map((t) => ({ date: t.date, value: t[label] as number }));
      const lastElectionRow = pollRows.filter((r) => r.isElection && r.values[label] !== undefined).sort((a, b) => b.endDate.localeCompare(a.endDate))[0];
      polling = {
        seriesId: cur.id, label,
        average: idx >= 0 ? avg!.values[idx]!.value : null,
        rank: idx >= 0 ? idx + 1 : null,
        change: idx >= 0 ? avg!.values[idx]!.change : null,
        trend,
        lastElection: lastElectionRow?.values[label] ?? null,
      };
    }
  }

  const siblings = all<PartyRow & { last_vote: number | null }>(db, `
    SELECT p.*, (SELECT r.vote_share FROM election_results r JOIN elections e ON e.id = r.election_id
                 WHERE r.party_id = p.id AND e.type = 'parliament' ORDER BY e.date DESC LIMIT 1) AS last_vote,
           (SELECT MAX(e.date) FROM election_results r JOIN elections e ON e.id = r.election_id WHERE r.party_id = p.id) AS last_date
    FROM parties p WHERE p.country_iso3 = ? AND p.id != ?
    ORDER BY last_date DESC NULLS LAST, last_vote DESC NULLS LAST LIMIT 24`, p.country_iso3, id);

  return {
    party: {
      ...partyRef(p), nameEnglish: p.name_english, family: p.family, familyName: p.family_name, leftRight: p.left_right,
      stateMarket: p.state_market, libertyAuthority: p.liberty_authority, euAntiPro: p.eu_anti_pro,
      wikipediaUrl: p.wikipedia_title ? wikiUrl(p.wikipedia_title) : null, source: p.source,
    },
    country: countryRef(db, p.country_iso3)!,
    stats,
    elections: rows,
    cabinets,
    polling,
    siblings: siblings.map((s) => ({ ...partyRef(s), lastVote: s.last_vote })),
  };
}

// ---------------------------------------------------------------- misc

export function search(db: DatabaseSync, q: string): SearchResult {
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const countries = all<{ iso3: string; iso2: string; name: string }>(db,
    'SELECT iso3, iso2, name FROM countries WHERE name LIKE ? OR iso3 LIKE ? ORDER BY name LIMIT 10', like, like);
  const parties = all<PartyRow & { country_name: string; last_date: string | null }>(db, `
    SELECT p.*, c.name AS country_name,
      (SELECT MAX(e.date) FROM election_results r JOIN elections e ON e.id = r.election_id WHERE r.party_id = p.id) AS last_date
    FROM parties p JOIN countries c ON c.iso3 = p.country_iso3
    WHERE p.name LIKE ? OR p.name_short LIKE ? OR p.name_english LIKE ?
    ORDER BY (p.name_short LIKE ?) DESC, last_date DESC NULLS LAST LIMIT 20`, like, like, like, q);
  return { countries, parties: parties.map((p) => ({ ...partyRef(p), country: p.country_iso3, countryName: p.country_name })) };
}

export function meta(db: DatabaseSync): Meta {
  const c = (sql: string) => one<{ n: number }>(db, sql)!.n;
  return {
    pollsImportedAt: getMeta(db, 'polls_imported_at') ?? null,
    historyImportedAt: getMeta(db, 'parlgov_imported_at') ?? null,
    counts: {
      countries: c('SELECT COUNT(*) AS n FROM countries'),
      parties: c('SELECT COUNT(*) AS n FROM parties'),
      elections: c('SELECT COUNT(*) AS n FROM elections'),
      polls: c('SELECT COUNT(*) AS n FROM polls WHERE is_election = 0'),
      series: c('SELECT COUNT(*) AS n FROM poll_series'),
    },
    sources: [
      { name: 'ParlGov', url: 'https://www.parlgov.org', license: 'CC BY-SA 4.0', covers: 'Parliamentary & EP elections, parties, cabinets for 37 EU/OECD democracies (1900s–2023)' },
      { name: 'Wikipedia', url: 'https://en.wikipedia.org', license: 'CC BY-SA 4.0', covers: 'Opinion polls and recent election results parsed from "Opinion polling for …" articles' },
    ],
  };
}
