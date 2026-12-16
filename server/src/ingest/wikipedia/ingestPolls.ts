import type { DatabaseSync } from 'node:sqlite';
import { tx, setMeta } from '../../db/index.js';
import { COUNTRIES, candidateTitles, fallbackTitles, type CountryDef, type PollSpec } from '../countries.js';
import { ensureCountry, PartyMatcher } from '../common.js';
import { storedWorldCountries } from '../world.js';
import { fetchPageHtml, resolveTitles } from './client.js';
import { parsePollPage, type ParsedPoll, type ParsedPollTable } from './pollTables.js';

interface SeriesCandidate {
  title: string;
  revid: number;
  tables: ParsedPollTable[];
  polls: ParsedPoll[];
  latest: string; // latest non-election poll date
}

const NOT_SAME_ELECTION = /\b(ep|eu|european|euro|europarl|local|municipal|presidential|president|senate|regional|hoc|councils?|mayor|referendum|state|provincial|county|by-?election|primary|round)\b/i;

/** European Parliament election windows: baseline rows on these dates are EP results. */
const EP_WINDOWS: [string, string][] = [
  ['2004-06-10', '2004-06-13'], ['2009-06-04', '2009-06-07'], ['2014-05-22', '2014-05-25'],
  ['2019-05-23', '2019-05-26'], ['2024-06-06', '2024-06-09'], ['2029-05-24', '2029-06-10'],
];

export interface PollIngestOptions {
  only?: string[];
  maxAgeMs?: number;
  log?: (msg: string) => void;
  /** Keep this many most-recent series (cycles) per country & kind. */
  keepSeries?: number;
}

export async function ingestPolls(db: DatabaseSync, opts: PollIngestOptions = {}) {
  const log = opts.log ?? console.log;
  const refYear = new Date().getFullYear();
  const keep = opts.keepSeries ?? 2;
  let totalPolls = 0;
  const failures: string[] = [];
  // Hand-listed countries, then the ones the world step found poll-page rules for.
  for (const country of [...COUNTRIES, ...storedWorldCountries(db)]) {
    if (opts.only && !opts.only.includes(country.iso3)) continue;
    ensureCountry(db, country);
    for (const spec of country.polls) {
      try {
        const found = await discoverSeries(spec, refYear, opts.maxAgeMs);
        const chosen = found.sort((a, b) => b.latest.localeCompare(a.latest)).slice(0, keep);
        if (!chosen.length) {
          failures.push(`${country.iso3}/${spec.kind}`);
          log(`  ${country.iso3} ${spec.kind}: no poll tables found`);
          continue;
        }
        for (const s of chosen) {
          const n = storeSeries(db, country, spec, s);
          totalPolls += n;
          log(`  ${country.iso3} ${spec.kind.padEnd(12)} ${n.toString().padStart(5)} polls  latest ${s.latest || '—'}  ← ${s.title}`);
        }
      } catch (e) {
        failures.push(`${country.iso3}/${spec.kind}`);
        log(`  ${country.iso3} ${spec.kind}: ERROR ${(e as Error).message}`);
      }
    }
  }
  db.exec(`DELETE FROM elections WHERE source = 'wikipedia' AND id NOT IN (SELECT DISTINCT election_id FROM election_results)`);
  setMeta(db, 'polls_imported_at', new Date().toISOString());
  log(`  Polls: ${totalPolls} stored${failures.length ? `; nothing found for ${failures.join(', ')}` : ''}`);
}

async function discoverSeries(spec: PollSpec, refYear: number, maxAgeMs?: number): Promise<SeriesCandidate[]> {
  const out = await seriesFromTitles(candidateTitles(spec, refYear), maxAgeMs, false);
  const recentCutoff = `${refYear - 2}-01-01`;
  if (!out.some((s) => s.latest >= recentCutoff)) {
    // No dedicated, current polling page: look in the election articles themselves.
    const extra = await seriesFromTitles(fallbackTitles(spec, refYear), maxAgeMs, true);
    for (const s of extra) if (!out.some((o) => o.title === s.title)) out.push(s);
  }
  return out;
}

async function seriesFromTitles(titles: string[], maxAgeMs: number | undefined, requirePollSection: boolean): Promise<SeriesCandidate[]> {
  const resolved = await resolveTitles(titles);
  const pages = [...new Set(resolved.values())];
  const out: SeriesCandidate[] = [];
  for (const title of pages) {
    const page = await fetchPageHtml(title, { maxAgeMs });
    if (!page) continue;
    // Year context for tables whose dates omit it: the election year in the title, else now.
    const titleYear = page.title.match(/\b(19|20)\d{2}\b/)?.[0];
    const parsed = parsePollPage(page.html, { defaultYear: titleYear ? Math.min(parseInt(titleYear, 10), new Date().getFullYear()) : new Date().getFullYear() });
    let main = parsed.main;
    if (requirePollSection) main = main.filter((t) => t.headingPath.some((h) => /poll/i.test(h)));
    const polls = dedupePolls(main.flatMap((t) => t.polls));
    if (polls.filter((p) => !p.isElection).length < 1) continue;
    const latest = polls.filter((p) => !p.isElection).map((p) => p.endDate).sort().at(-1) ?? '';
    out.push({ title: page.title, revid: page.revid, tables: main, polls, latest });
  }
  return out;
}

/** The same election baseline row often appears in several yearly tables. */
function dedupePolls(polls: ParsedPoll[]): ParsedPoll[] {
  const seen = new Set<string>();
  return polls.filter((p) => {
    const key = `${p.pollster}|${p.startDate}|${p.endDate}|${JSON.stringify(p.values)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

function storeSeries(db: DatabaseSync, country: CountryDef, spec: PollSpec, s: SeriesCandidate): number {
  return tx(db, () => {
    const matcher = new PartyMatcher(db, country.iso3);
    const opinion = s.polls.filter((p) => !p.isElection);
    const sums = opinion.map((p) => Object.values(p.values).reduce((a, b) => a + b, 0) + (p.others ?? 0));
    const unit = median(sums) > 105 ? 'seats' : 'percent';
    const first = opinion.map((p) => p.endDate).sort()[0] ?? null;

    const seriesId = (db.prepare(`
      INSERT INTO poll_series (country_iso3, kind, unit, wikipedia_title, wikipedia_revid, fetched_at, first_poll_date, latest_poll_date, poll_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(wikipedia_title) DO UPDATE SET country_iso3 = excluded.country_iso3, kind = excluded.kind, unit = excluded.unit,
        wikipedia_revid = excluded.wikipedia_revid, fetched_at = excluded.fetched_at, first_poll_date = excluded.first_poll_date,
        latest_poll_date = excluded.latest_poll_date, poll_count = excluded.poll_count
      RETURNING id`).get(country.iso3, spec.kind, unit, s.title, s.revid, new Date().toISOString(), first, s.latest || null, opinion.length) as { id: number }).id;

    // Candidates' parties come from a later step (linkCandidates); keep them across a re-import.
    const candidateParty = new Map((db.prepare('SELECT label, candidate_party_id FROM poll_parties WHERE series_id = ? AND candidate_party_id IS NOT NULL')
      .all(seriesId) as { label: string; candidate_party_id: number }[]).map((r) => [r.label, r.candidate_party_id]));
    db.prepare('DELETE FROM polls WHERE series_id = ?').run(seriesId);
    db.prepare('DELETE FROM poll_parties WHERE series_id = ?').run(seriesId);

    // Parties in column order of the first (most recent) table, then any extras.
    const partyMeta = new Map<string, { article?: string; color?: string }>();
    for (const t of s.tables) for (const p of t.parties) if (!partyMeta.has(p.name)) partyMeta.set(p.name, p);
    const usedLabels = new Set(s.polls.flatMap((p) => Object.keys(p.values)));
    const insParty = db.prepare('INSERT INTO poll_parties (series_id, label, party_id, color, article, sort_order, candidate_party_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const partyIdByLabel = new Map<string, number>();
    let order = 0;
    for (const [label, meta] of partyMeta) {
      if (!usedLabels.has(label)) continue;
      // Presidential "parties" are candidates: don't create party rows for them.
      const partyId = spec.kind === 'parliament' && !label.includes('/') ? matcher.resolve(label, meta.article, meta.color) : null;
      if (partyId) partyIdByLabel.set(label, partyId);
      insParty.run(seriesId, label, partyId, meta.color ?? null, meta.article ?? null, order++, candidateParty.get(label) ?? null);
    }

    const insPoll = db.prepare(`
      INSERT INTO polls (series_id, pollster, client, area, start_date, end_date, sample_size, others, undecided, is_election)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`);
    const insVal = db.prepare('INSERT OR REPLACE INTO poll_values (poll_id, label, value) VALUES (?, ?, ?)');
    for (const p of s.polls) {
      const id = (insPoll.get(seriesId, p.pollster, p.client ?? null, p.area ?? null, p.startDate, p.endDate,
        p.sampleSize ?? null, p.others ?? null, p.undecided ?? null, p.isElection ? 1 : 0) as { id: number }).id;
      for (const [label, v] of Object.entries(p.values)) insVal.run(id, label, v);
    }

    if (spec.kind === 'parliament' && unit === 'percent') addElectionsFromBaselines(db, country.iso3, s, partyIdByLabel, matcher);
    return opinion.length;
  });
}

/**
 * Baseline rows naming another country's election, e.g. "2026 Danish election" on
 * the Faroese page, are not this country's results.
 */
function otherCountryLabel(iso3: string): RegExp {
  const own = COUNTRIES.find((c) => c.iso3 === iso3)?.polls.map((p) => p.adj) ?? [];
  const others = [...new Set(COUNTRIES.filter((c) => c.iso3 !== iso3).flatMap((c) => c.polls.map((p) => p.adj)))]
    .filter((a) => !own.some((o) => o.includes(a)));
  return others.length ? new RegExp(`\\b(${others.join('|')})\\b`, 'i') : /$^/;
}

/**
 * Poll pages include past election results as baseline rows. Use them to fill
 * elections ParlGov doesn't (yet) cover, e.g. everything after mid-2023.
 */
function addElectionsFromBaselines(db: DatabaseSync, iso3: string, s: SeriesCandidate, partyIdByLabel: Map<string, number>, matcher: PartyMatcher) {
  const otherCountry = otherCountryLabel(iso3);
  const baselines = s.polls.filter((p) => p.isElection && !NOT_SAME_ELECTION.test(p.pollster) && !otherCountry.test(p.pollster));
  const near = db.prepare(`SELECT id, source FROM elections WHERE country_iso3 = ? AND type = 'parliament' AND ABS(julianday(date) - julianday(?)) <= 10`);
  const insElection = db.prepare(`
    INSERT INTO elections (country_iso3, type, date, source, source_ref) VALUES (?, 'parliament', ?, 'wikipedia', ?)
    ON CONFLICT(country_iso3, type, date) DO UPDATE SET source_ref = excluded.source_ref RETURNING id`);
  const insResult = db.prepare(`INSERT OR REPLACE INTO election_results (election_id, party_id, vote_share, seats) VALUES (?, ?, ?, NULL)`);
  for (const b of baselines) {
    if (EP_WINDOWS.some(([from, to]) => b.endDate >= from && b.endDate <= to)) continue;
    const existing = near.get(iso3, b.endDate) as { id: number; source: string } | undefined;
    if (existing?.source === 'parlgov') continue;
    const electionId = existing?.id ?? (insElection.get(iso3, b.endDate, s.title) as { id: number }).id;
    for (const [label, v] of Object.entries(b.values)) {
      const pid = partyIdByLabel.get(label) ?? (label.includes('/') ? undefined : matcher.resolve(label, undefined, undefined));
      if (pid) insResult.run(electionId, pid, v);
    }
  }
}
