/**
 * Regional results of national and European Parliament elections.
 *  - Results: EU-NED, the European NUTS-Level Election Dataset (Schraff, Vergioglou & Demirci;
 *    Harvard Dataverse doi:10.7910/DVN/IQRYP5, CC0). National elections at NUTS 3, EP elections at NUTS 2.
 *  - Boundaries: Eurostat GISCO NUTS (© EuroGeographics for the administrative boundaries).
 * Results are summed up to one display level per country (German states, Italian regions, Swedish counties…).
 */
import { parse } from 'csv-parse/sync';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { DatabaseSync } from 'node:sqlite';
import { all, setMeta, tx } from '../db/index.js';
import { cachedText, DAY } from './http.js';
import { loadPartyFacts } from './info/partyfacts.js';
import { PartyMatcher } from './common.js';
import { COUNTRY_BY_ISO3 } from './countries.js';
import { REGION_LEVEL } from '../regionsConfig.js';
import { sparql, values, wdDate } from './info/sparql.js';
import { wikidataIds } from './info/wikitext.js';

type Log = (msg: string) => void;

const EUNED = {
  national: 'https://dataverse.harvard.edu/api/access/datafile/14444453?format=original',
  ep: 'https://dataverse.harvard.edu/api/access/datafile/6157984?format=original',
};
const gisco = (year: number, level: number) =>
  `https://gisco-services.ec.europa.eu/distribution/v2/nuts/topojson/NUTS_RG_20M_${year}_4326_LEVL_${level}.json`;

/** EU-NED country code → ISO3 and NUTS prefix (Greece is "EL" and the UK "UK" in NUTS). */
const COUNTRY: Record<string, { iso3: string; nuts: string }> = {
  AT: { iso3: 'AUT', nuts: 'AT' }, BE: { iso3: 'BEL', nuts: 'BE' }, BG: { iso3: 'BGR', nuts: 'BG' }, CH: { iso3: 'CHE', nuts: 'CH' },
  CY: { iso3: 'CYP', nuts: 'CY' }, CZ: { iso3: 'CZE', nuts: 'CZ' }, DE: { iso3: 'DEU', nuts: 'DE' }, DK: { iso3: 'DNK', nuts: 'DK' },
  EE: { iso3: 'EST', nuts: 'EE' }, ES: { iso3: 'ESP', nuts: 'ES' }, FI: { iso3: 'FIN', nuts: 'FI' }, FR: { iso3: 'FRA', nuts: 'FR' },
  GB: { iso3: 'GBR', nuts: 'UK' }, UK: { iso3: 'GBR', nuts: 'UK' }, GR: { iso3: 'GRC', nuts: 'EL' }, EL: { iso3: 'GRC', nuts: 'EL' },
  HR: { iso3: 'HRV', nuts: 'HR' }, HU: { iso3: 'HUN', nuts: 'HU' }, IE: { iso3: 'IRL', nuts: 'IE' }, IT: { iso3: 'ITA', nuts: 'IT' },
  LT: { iso3: 'LTU', nuts: 'LT' }, LU: { iso3: 'LUX', nuts: 'LU' }, LV: { iso3: 'LVA', nuts: 'LV' }, MT: { iso3: 'MLT', nuts: 'MT' },
  NL: { iso3: 'NLD', nuts: 'NL' }, NO: { iso3: 'NOR', nuts: 'NO' }, PL: { iso3: 'POL', nuts: 'PL' }, PT: { iso3: 'PRT', nuts: 'PT' },
  RO: { iso3: 'ROU', nuts: 'RO' }, SE: { iso3: 'SWE', nuts: 'SE' }, SI: { iso3: 'SVN', nuts: 'SI' }, SK: { iso3: 'SVK', nuts: 'SK' },
  TR: { iso3: 'TUR', nuts: 'TR' },
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "2023 (May)" → { year: '2023', month: '05' }. */
export function parseElectionLabel(label: string): { year: string; month: string | null } | null {
  const m = /^(\d{4})(?:\s*\(([A-Za-z]+)\.?\))?/.exec(label.trim());
  if (!m) return null;
  const idx = m[2] ? MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) : -1;
  return { year: m[1]!, month: idx >= 0 ? String(idx + 1).padStart(2, '0') : null };
}

/** Drop codes that have finer-grained children in the same data (avoids double counting). */
export function finestCodes(codes: Iterable<string>): Set<string> {
  const list = [...new Set(codes)];
  return new Set(list.filter((c) => !list.some((d) => d !== c && d.startsWith(c))));
}

interface GeoRegion { code: string; name: string; geometry: unknown }

const round = (v: unknown): unknown => (Array.isArray(v) ? v.map(round) : typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);

async function loadGeometry(maxAgeMs: number): Promise<Map<string, GeoRegion>> {
  const out = new Map<string, GeoRegion>();
  // 2024 boundaries for everyone; the UK is only in the 2021 edition.
  for (const [year, filter] of [[2024, (c: string) => c !== 'UK'], [2021, (c: string) => c === 'UK']] as const) {
    for (const level of [1, 2, 3]) {
      const topo = JSON.parse(await cachedText(gisco(year, level), { dir: 'gisco', maxAgeMs })) as Topology;
      const obj = Object.values(topo.objects)[0] as GeometryCollection<{ NUTS_ID: string; NAME_LATN: string; CNTR_CODE: string }>;
      const fc = feature(topo, obj) as unknown as { features: { properties: { NUTS_ID: string; NAME_LATN: string; CNTR_CODE: string }; geometry: { coordinates: unknown } & Record<string, unknown> }[] };
      for (const f of fc.features) {
        if (!filter(f.properties.CNTR_CODE)) continue;
        out.set(f.properties.NUTS_ID, {
          code: f.properties.NUTS_ID,
          name: f.properties.NAME_LATN,
          geometry: { ...f.geometry, coordinates: round(f.geometry.coordinates) },
        });
      }
    }
  }
  return out;
}

interface Row {
  country_code: string; nutslevel: string; code: string; regionname: string; type: string; year: string;
  party_abbreviation: string; party_english: string; party_native: string; partyfacts_id: string;
  partyvote: string; electorate: string; totalvote: string; validvote: string;
}

const int = (s: string | undefined) => {
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : null;
};

export async function ingestRegions(db: DatabaseSync, { only, maxAgeMs = 30 * DAY, log = console.log as Log } = {} as { only?: string[]; maxAgeMs?: number; log?: Log }) {
  const [nationalCsv, epCsv, geo, pf] = await Promise.all([
    cachedText(EUNED.national, { dir: 'euned', maxAgeMs }),
    cachedText(EUNED.ep, { dir: 'euned', maxAgeMs }),
    loadGeometry(maxAgeMs),
    loadPartyFacts(),
  ]);
  const parseRows = (csv: string, codeCol: string, type: string) =>
    (parse(csv, { columns: true, skip_empty_lines: true, bom: true, relax_quotes: true }) as Record<string, string>[])
      .map((r) => ({ ...r, code: r[codeCol] ?? '', type } as unknown as Row));
  const rows = [...parseRows(nationalCsv, 'nuts2024', 'parliament'), ...parseRows(epCsv, 'nuts2', 'ep')];

  // Party Facts id → our parties (through ParlGov ids). One Party Facts id can cover several ParlGov
  // parties ("Conservatives", "Conservatives and National Liberals"): keep their active years.
  const pfParties = new Map<string, { id: number; first: number; last: number }[]>();
  for (const p of all<{ id: number; parlgov_id: number; country_iso3: string; first: string | null; last: string | null }>(db, `
    SELECT p.id, p.parlgov_id, p.country_iso3, MIN(e.date) AS first, MAX(e.date) AS last FROM parties p
    LEFT JOIN election_results r ON r.party_id = p.id LEFT JOIN elections e ON e.id = r.election_id
    WHERE p.parlgov_id IS NOT NULL GROUP BY p.id`)) {
    const pfId = pf.parlgovToPf.get(p.parlgov_id);
    if (pfId === undefined) continue;
    const key = `${p.country_iso3}:${pfId}`;
    const list = pfParties.get(key) ?? pfParties.set(key, []).get(key)!;
    list.push({ id: p.id, first: Number(p.first?.slice(0, 4) ?? 0), last: Number(p.last?.slice(0, 4) ?? 0) });
  }
  /** The party behind a Party Facts id that was active closest to the given year. */
  const pfToParty = (key: string, year: number): number | undefined => {
    const list = pfParties.get(key);
    if (!list?.length) return undefined;
    const dist = (p: { first: number; last: number }) => (!p.last ? 1e4 : year < p.first ? p.first - year : year > p.last ? year - p.last : 0);
    return [...list].sort((a, b) => dist(a) - dist(b) || b.last - a.last)[0]!.id;
  };

  // Group rows by country + election.
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const c = COUNTRY[r.country_code];
    if (!c || !COUNTRY_BY_ISO3.has(c.iso3) || (only && !only.includes(c.iso3))) continue;
    const key = `${c.iso3}|${r.type}|${r.year}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(r);
  }

  const upsertRegion = db.prepare(`INSERT INTO regions (code, country_iso3, level, name, geometry) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET country_iso3 = excluded.country_iso3, level = excluded.level, name = excluded.name, geometry = excluded.geometry`);
  const delResults = db.prepare('DELETE FROM region_results WHERE election_id = ?');
  const delTurnout = db.prepare('DELETE FROM region_turnout WHERE election_id = ?');
  const insResult = db.prepare('INSERT INTO region_results (election_id, region_code, party_id, votes) VALUES (?, ?, ?, ?)');
  const insTurnout = db.prepare('INSERT INTO region_turnout (election_id, region_code, electorate, total, valid) VALUES (?, ?, ?, ?, ?)');
  const insParty = db.prepare(`INSERT INTO parties (country_iso3, name_short, name, name_english, partyfacts_id, source)
    VALUES (?, ?, ?, ?, ?, 'euned') RETURNING id`);

  const matchers = new Map<string, PartyMatcher>();
  const stats = { elections: 0, created: 0, unmatched: [] as string[], regions: new Set<string>() };
  const missingDates = await findMissingElectionDates(db, groups);
  const insElection = db.prepare(`INSERT INTO elections (country_iso3, type, date, source, source_ref) VALUES (?, 'parliament', ?, 'euned', 'EU-NED')
    ON CONFLICT(country_iso3, type, date) DO UPDATE SET source_ref = source_ref RETURNING id`);
  const insNational = db.prepare(`INSERT INTO election_results (election_id, party_id, vote_share, seats) VALUES (?, ?, ?, NULL)
    ON CONFLICT(election_id, party_id) DO NOTHING`);

  tx(db, () => {
    for (const [key, list] of groups) {
      const [iso3, type, label] = key.split('|') as [string, string, string];
      const level = REGION_LEVEL[iso3] ?? 2;
      const width = 2 + level;
      // EP data is NUTS 2 only: it cannot fill a NUTS 3 view.
      if (type === 'ep' && level > 2) continue;
      const when = parseElectionLabel(label);
      if (!when) continue;

      const keep = finestCodes(list.map((r) => r.code));
      const votes = new Map<string, Map<number | null, number>>();      // region → party → votes
      const turnout = new Map<string, { electorate: number | null; total: number | null; valid: number }>();
      const seenUnit = new Set<string>();
      const national = new Map<string, number>();
      const sample = new Map<string, Row>();
      let nationalValid = 0;
      for (const r of list) {
        if (!keep.has(r.code)) continue;
        const v = int(r.partyvote);
        if (v === null) continue;
        national.set(r.party_abbreviation, (national.get(r.party_abbreviation) ?? 0) + v);
        sample.set(r.party_abbreviation, r);
        if (!seenUnit.has(r.code)) { seenUnit.add(r.code); nationalValid += int(r.validvote) ?? 0; }
      }
      seenUnit.clear();
      if (!nationalValid) continue;

      const matcher = matchers.get(iso3) ?? matchers.set(iso3, new PartyMatcher(db, iso3)).get(iso3)!;
      const partyIds = new Map<string, number | null>();
      const resolveParty = (r: Row): number | null => {
        const k = r.party_abbreviation;
        if (partyIds.has(k)) return partyIds.get(k)!;
        let id: number | null = null;
        if (k !== 'OTHER' && k !== 'OTHERS') {
          id = (r.partyfacts_id && r.partyfacts_id !== 'NA' ? pfToParty(`${iso3}:${r.partyfacts_id}`, Number(when.year)) : undefined)
            ?? matcher.match(k) ?? (r.party_english !== 'NA' ? matcher.match(r.party_english) : undefined)
            ?? (r.party_native !== 'NA' ? matcher.match(r.party_native) : undefined) ?? null;
          // Parties above 1% nationally that we have never seen get their own record.
          if (id === null && (national.get(k) ?? 0) / nationalValid >= 0.01) {
            const name = r.party_native !== 'NA' ? r.party_native : r.party_english !== 'NA' ? r.party_english : k;
            const existing = all<{ id: number }>(db, `SELECT id FROM parties WHERE country_iso3 = ? AND source = 'euned' AND name_short = ?`, iso3, k)[0];
            id = existing?.id ?? (insParty.get(iso3, k, name, r.party_english !== 'NA' ? r.party_english : null,
              r.partyfacts_id && r.partyfacts_id !== 'NA' ? Number(r.partyfacts_id) : null) as { id: number }).id;
          }
        }
        partyIds.set(k, id);
        return id;
      };
      // National vote shares implied by the regional data, by party id.
      const shares = new Map<number, number>();
      for (const [k, v] of national) {
        const id = resolveParty(sample.get(k)!);
        if (id !== null) shares.set(id, (shares.get(id) ?? 0) + (v / nationalValid) * 100);
      }

      // Which of our elections is this? Same year (and month, when EU-NED says); if several, the best fit.
      let candidates = all<{ id: number; date: string }>(db, `SELECT id, date FROM elections WHERE country_iso3 = ? AND type = ? AND substr(date, 1, 4) = ?`, iso3, type, when.year);
      if (when.month) candidates = candidates.filter((e) => e.date.slice(5, 7) === when.month);
      let electionId: number | undefined;
      if (candidates.length === 1) electionId = candidates[0]!.id;
      else if (candidates.length > 1) electionId = bestFit(db, candidates.map((c) => c.id), shares);
      else if (missingDates.has(key)) {
        electionId = (insElection.get(iso3, missingDates.get(key)!) as { id: number }).id;
        for (const [pid, share] of shares) if (share >= 0.1) insNational.run(electionId, pid, Math.round(share * 10) / 10);
        stats.created++;
      }
      if (electionId === undefined) { stats.unmatched.push(`${iso3} ${type} ${label}`); continue; }

      // Guard against swapped party labels in the source (EU-NED's UK 2019 file has Labour and the
      // Liberal Democrats the wrong way round): if two parties' regional totals match each other's
      // national results, swap them back.
      const nationalResults = new Map(all<{ party_id: number; vote_share: number | null }>(db,
        'SELECT party_id, vote_share FROM election_results WHERE election_id = ?', electionId).map((r) => [r.party_id, r.vote_share ?? 0]));
      for (const [a, b] of detectSwaps(shares, nationalResults)) {
        for (const [k, id] of partyIds) {
          if (id === a) partyIds.set(k, b);
          else if (id === b) partyIds.set(k, a);
        }
        log(`  ${iso3} ${label}: swapped mislabelled parties ${a} and ${b}`);
      }

      for (const r of list) {
        if (!keep.has(r.code)) continue;
        const target = r.code.length >= width ? r.code.slice(0, width) : null;
        if (!target || !geo.has(target)) continue;
        const v = int(r.partyvote);
        if (v === null) continue;
        const pid = resolveParty(r);
        const m = votes.get(target) ?? votes.set(target, new Map()).get(target)!;
        m.set(pid, (m.get(pid) ?? 0) + v);
        if (!seenUnit.has(r.code)) {
          seenUnit.add(r.code);
          const t = turnout.get(target) ?? { electorate: 0, total: 0, valid: 0 };
          const e = int(r.electorate), tot = int(r.totalvote), val = int(r.validvote);
          t.electorate = t.electorate !== null && e !== null ? t.electorate + e : null;
          t.total = t.total !== null && tot !== null ? t.total + tot : null;
          t.valid += val ?? 0;
          turnout.set(target, t);
        }
      }
      if (!votes.size) continue;

      delResults.run(electionId);
      delTurnout.run(electionId);
      for (const [code, parties] of votes) {
        const g = geo.get(code)!;
        if (!stats.regions.has(code)) {
          upsertRegion.run(code, iso3, level, g.name, JSON.stringify(g.geometry));
          stats.regions.add(code);
        }
        // EU-NED lists parties that did not stand in a region with 0 votes.
        for (const [pid, v] of parties) if (v > 0) insResult.run(electionId, code, pid, v);
        const t = turnout.get(code)!;
        const valid = t.valid || [...parties.values()].reduce((a, b) => a + b, 0);
        insTurnout.run(electionId, code, t.electorate || null, t.total || null, valid);
      }
      stats.elections++;
    }
  });
  // Regions that no longer carry results (e.g. a changed display level).
  db.exec('DELETE FROM regions WHERE code NOT IN (SELECT DISTINCT region_code FROM region_results)');
  log(`  Regions: ${stats.regions.size} regions, ${stats.elections} elections with regional results (${stats.created} elections added from EU-NED)`);
  if (stats.unmatched.length) log(`  No matching election for: ${stats.unmatched.join(', ')}`);
  setMeta(db, 'regions_imported_at', new Date().toISOString());
}


/** Among several same-year elections, the one whose national results best match these shares. */
export function bestFit(db: DatabaseSync, electionIds: number[], shares: Map<number, number>): number | undefined {
  let best: { id: number; diff: number } | undefined;
  for (const id of electionIds) {
    const results = new Map(all<{ party_id: number; vote_share: number | null }>(db,
      'SELECT party_id, vote_share FROM election_results WHERE election_id = ?', id).map((r) => [r.party_id, r.vote_share ?? 0]));
    const big = [...shares].filter(([, s]) => s >= 2);
    if (!big.length || !results.size) continue;
    const diff = big.reduce((a, [pid, s]) => a + Math.abs(s - (results.get(pid) ?? 0)), 0) / big.length;
    if (!best || diff < best.diff) best = { id, diff };
  }
  return best && best.diff < 4 ? best.id : undefined;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * Parliamentary elections in EU-NED that our database lacks (ParlGov stops in 2023): find their
 * exact date from the Wikipedia article's Wikidata item ("2023 Dutch general election" → 2023-11-22).
 */
async function findMissingElectionDates(db: DatabaseSync, groups: Map<string, Row[]>): Promise<Map<string, string>> {
  const wanted = new Map<string, { titles: string[]; year: string; month: string | null }>();
  for (const key of groups.keys()) {
    const [iso3, type, label] = key.split('|') as [string, string, string];
    const when = parseElectionLabel(label);
    if (type !== 'parliament' || !when) continue;
    const have = all<{ date: string }>(db, `SELECT date FROM elections WHERE country_iso3 = ? AND type = 'parliament' AND substr(date, 1, 4) = ?`, iso3, when.year)
      .filter((e) => !when.month || e.date.slice(5, 7) === when.month);
    if (have.length) continue;
    const spec = COUNTRY_BY_ISO3.get(iso3)?.polls.find((p) => p.kind === 'parliament');
    if (!spec) continue;
    const phrases = [...new Set([...(Array.isArray(spec.phrase) ? spec.phrase : [spec.phrase]), 'general election', 'federal election', 'parliamentary election', 'legislative election'])];
    const month = when.month ? MONTH_NAMES[Number(when.month) - 1] : null;
    const titles = phrases.flatMap((ph) => [`${when.year} ${spec.adj} ${ph}`, ...(month ? [`${month} ${when.year} ${spec.adj} ${ph}`] : [])]);
    wanted.set(key, { titles, year: when.year, month: when.month });
  }
  const out = new Map<string, string>();
  if (!wanted.size) return out;
  const qids = await wikidataIds([...new Set([...wanted.values()].flatMap((w) => w.titles))]);
  const dates = new Map<string, string[]>();
  const ids = [...new Set(qids.values())];
  for (let i = 0; i < ids.length; i += 200) {
    for (const r of await sparql(`SELECT ?e ?date WHERE { VALUES ?e { ${values(ids.slice(i, i + 200))} } ?e wdt:P585 ?date }`)) {
      const d = wdDate(r.date);
      if (d) dates.set(r.e!, [...(dates.get(r.e!) ?? []), d]);
    }
  }
  for (const [key, w] of wanted) {
    const found = new Set(w.titles.map((t) => qids.get(t)).filter((q): q is string => !!q).flatMap((q) => dates.get(q) ?? [])
      .filter((d) => d.startsWith(w.year) && (!w.month || d.slice(5, 7) === w.month) && !d.endsWith('-01-01')));
    if (found.size === 1) out.set(key, [...found][0]!);
  }
  return out;
}

/** Pairs of parties whose shares look exchanged: each within 1.5 points of the other's national result. */
export function detectSwaps(implied: Map<number, number>, national: Map<number, number>): [number, number][] {
  const ids = [...implied.keys()].filter((id) => national.has(id) && Math.abs(implied.get(id)! - national.get(id)!) > 4);
  const out: [number, number][] = [];
  const used = new Set<number>();
  for (const a of ids) for (const b of ids) {
    if (a >= b || used.has(a) || used.has(b)) continue;
    if (Math.abs(implied.get(a)! - national.get(b)!) < 1.5 && Math.abs(implied.get(b)! - national.get(a)!) < 1.5) {
      out.push([a, b]);
      used.add(a); used.add(b);
    }
  }
  return out;
}
