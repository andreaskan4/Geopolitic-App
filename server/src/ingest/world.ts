/**
 * Every country, not just the ones with a hand-written entry in countries.ts.
 *
 *  1. The country list: sovereign states from Wikidata, with their English Wikipedia title.
 *  2. Election history from Wikipedia, for presidential elections everywhere and parliamentary
 *     elections where ParlGov has none: articles are found through the "Presidential elections in
 *     X" / "Parliamentary elections in X" categories, and results read from their infoboxes.
 *  3. Poll-page rules for the new countries, taken from their election article titles
 *     ("2024 Senegalese parliamentary election" → adj "Senegalese", phrase "parliamentary
 *     election"), so the poll ingest can look for "Opinion polling for the next …" pages.
 */
import type { DatabaseSync } from 'node:sqlite';
import { all, one, setMeta, tx } from '../db/index.js';
import { COUNTRIES, type CountryDef, type PollSpec } from './countries.js';
import { ensureCountry, PartyMatcher } from './common.js';
import { apiGet } from './wikipedia/client.js';
import { parseElectionInfoboxes, type InfoboxElection } from './wikipedia/electionInfobox.js';
import { articleTitle, sparql } from './info/sparql.js';
import { wikidataIds } from './info/wikitext.js';
import { importPartyFactsParties } from './partyList.js';

type Log = (msg: string) => void;
type Region = CountryDef['region'];

const MIDDLE_EAST = new Set(['ARE', 'BHR', 'IRN', 'IRQ', 'ISR', 'JOR', 'KWT', 'LBN', 'OMN', 'PSE', 'QAT', 'SAU', 'SYR', 'YEM', 'TUR', 'EGY', 'CYP']);
const CONTINENT: Record<string, Region> = {
  Q46: 'Europe', Q48: 'Asia', Q15: 'Africa', Q49: 'Americas', Q18: 'Americas', Q828: 'Americas', Q538: 'Oceania', Q55643: 'Oceania', Q3960: 'Oceania',
};
/** Elections before this year are left out: the further back, the patchier the infoboxes. */
const FROM_YEAR = 1960;

export interface WorldCountry { iso3: string; iso2: string; name: string; region: Region; article: string }

/** Sovereign states with ISO codes (plus the hand-listed countries, which keep their own names). */
export async function worldCountries(): Promise<WorldCountry[]> {
  const rows = await sparql(`SELECT ?c ?iso3 ?iso2 ?label ?article (SAMPLE(?cont) AS ?continent) WHERE {
    ?c wdt:P31 wd:Q3624078; wdt:P298 ?iso3; wdt:P297 ?iso2.
    FILTER NOT EXISTS { ?c wdt:P576 ?end }
    ?c rdfs:label ?label FILTER(LANG(?label) = "en")
    ?article schema:about ?c; schema:isPartOf <https://en.wikipedia.org/>.
    OPTIONAL { ?c wdt:P30 ?cont }
  } GROUP BY ?c ?iso3 ?iso2 ?label ?article`, { maxAgeMs: 30 * 24 * 3600_000 });
  const out = new Map<string, WorldCountry>();
  for (const r of rows) {
    const iso3 = r.iso3!.toUpperCase();
    if (out.has(iso3)) continue;
    const region: Region = MIDDLE_EAST.has(iso3) ? 'Middle East' : CONTINENT[r.continent ?? ''] ?? 'Asia';
    out.set(iso3, { iso3, iso2: r.iso2!.toUpperCase(), name: r.label!, region, article: articleTitle(r.article) ?? r.label! });
  }
  // Hand-listed countries keep their names; Kosovo and Taiwan aren't "sovereign states" on Wikidata.
  for (const c of COUNTRIES) {
    const w = out.get(c.iso3);
    out.set(c.iso3, { iso3: c.iso3, iso2: c.iso2, name: c.name, region: c.region, article: w?.article ?? c.name });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

interface CategoryMember { title: string; ns: number }

async function categoryMembers(cat: string, type: 'page' | 'subcat'): Promise<CategoryMember[]> {
  const out: CategoryMember[] = [];
  let cont: string | undefined;
  do {
    const json = await apiGet<{ query?: { categorymembers?: CategoryMember[] }; continue?: { cmcontinue?: string } }>({
      action: 'query', list: 'categorymembers', cmtitle: `Category:${cat}`, cmtype: type, cmlimit: '500', ...(cont ? { cmcontinue: cont } : {}),
    }, { maxAgeMs: 14 * 24 * 3600_000 });
    out.push(...(json.query?.categorymembers ?? []));
    cont = json.continue?.cmcontinue;
  } while (cont);
  return out;
}

const NATIONAL = /\b(presidential|parliamentary|legislative|general|national assembly|house of representatives|chamber of deputies|congressional|federal|house of assembly) elections\b/i;
const NOT_NATIONAL = /\b(vice|speaker|leadership|local|municipal|regional|provincial|state|gubernatorial|mayoral|senate|senatorial|by-elections?|referend|primar|european|indirect|council|county|district|city|prefectur|cantonal|tribal)\b/i;
/** An article about one national election: "2024 Senegalese parliamentary election". */
const ELECTION_ARTICLE = /^(?:\d{1,2} )?(?:(?:January|February|March|April|May|June|July|August|September|October|November|December) )?(\d{4})(?:[–-]\d{2,4})? (.+?) ((?:presidential|parliamentary|legislative|general|federal|national assembly|congressional)(?: and \w+)? elections?|House of Representatives elections?)$/i;

/** National election articles for a country, via "Elections in X" and its national subcategories. */
async function electionArticles(country: WorldCountry): Promise<string[]> {
  const bare = country.article.replace(/^The /, '');
  const roots = [...new Set([`Elections in ${country.article}`, `Elections in the ${bare}`, `Elections in ${bare}`])];
  let root: string | undefined;
  let subs: CategoryMember[] = [];
  // Small countries' categories hold the articles directly, with no subcategories.
  for (const n of roots) {
    subs = await categoryMembers(n, 'subcat');
    if (subs.length || (await categoryMembers(n, 'page')).length) { root = n; break; }
  }
  if (!root) return [];
  const names = (list: CategoryMember[]) => list.map((s) => s.title.replace(/^Category:/, ''));
  // "… elections in Ohio" is a part of the country, "… elections in the United States" the whole of it.
  const whole = (t: string) => !/ in /.test(t) || t.endsWith(bare);
  const national = (list: CategoryMember[]) => names(list).filter((t) => NATIONAL.test(t) && !NOT_NATIONAL.test(t) && whole(t));
  const titles = new Set<string>();
  // Big elections have a category of their own, named like the article: "2024 United States presidential election".
  const eponymous = (list: CategoryMember[]) => {
    for (const t of names(list)) {
      const e = ELECTION_ARTICLE.exec(t);
      if (e && Number(e[1]) >= FROM_YEAR && !NOT_NATIONAL.test(t)) titles.add(t);
    }
  };
  const cats = [root, ...national(subs)];
  // Two levels further: "Federal elections of the United States" → "Presidential elections in the United States" → per-election categories.
  for (let i = 1; i < cats.length && i < 30; i++) {
    const below = await categoryMembers(cats[i]!, 'subcat');
    eponymous(below);
    for (const t of national(below)) if (!cats.includes(t)) cats.push(t);
  }
  for (const cat of cats) {
    for (const m of await categoryMembers(cat, 'page')) {
      const e = ELECTION_ARTICLE.exec(m.title);
      if (e && Number(e[1]) >= FROM_YEAR && !NOT_NATIONAL.test(m.title)) titles.add(m.title);
    }
  }
  // Keep the country's own elections: "General elections in the United States" also lists
  // Puerto Rico's and Guam's. The most common adjective is the country's.
  const adj = (t: string) => ELECTION_ARTICLE.exec(t)![2]!;
  const counts = new Map<string, number>();
  for (const t of titles) counts.set(adj(t), (counts.get(adj(t)) ?? 0) + 1);
  const own = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  return [...titles].filter((t) => adj(t) === own);
}

/** Section-0 wikitext for up to 50 titles at a time. */
async function leadWikitext(titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const json = await apiGet<{ query?: { pages?: { title: string; revisions?: { slots?: { main?: { content?: string } } }[] }[] } }>({
      action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', rvsection: '0', titles: batch.join('|'),
    }, { maxAgeMs: 14 * 24 * 3600_000 });
    for (const p of json.query?.pages ?? []) out.set(p.title, p.revisions?.[0]?.slots?.main?.content ?? '');
  }
  return out;
}

/** Poll-page rules from election article titles: the most recent title of each kind. */
function pollSpecs(titles: string[], elections: { title: string; kind: 'parliament' | 'presidential' }[]): PollSpec[] {
  const specs: PollSpec[] = [];
  for (const kind of ['parliament', 'presidential'] as const) {
    const latest = elections.filter((e) => e.kind === kind).map((e) => e.title).sort().at(-1)
      ?? (kind === 'presidential' ? titles.filter((t) => /presidential/i.test(t)).sort().at(-1) : undefined);
    const m = latest ? ELECTION_ARTICLE.exec(latest) : null;
    if (!m) continue;
    const phrase = m[3]!.replace(/s$/, '');
    // A general election article holds both parts: search it once, as presidential polls if there are any.
    if (specs.some((s) => s.adj === m[2] && s.phrase === phrase)) continue;
    specs.push({ kind, adj: m[2]!, phrase, extraTitles: [`Next ${m[2]} ${phrase}`] });
  }
  return specs;
}

/** Countries added here (not in countries.ts) and their poll rules; read by the poll ingest. */
export function storedWorldCountries(db: DatabaseSync): CountryDef[] {
  const json = one<{ value: string }>(db, `SELECT value FROM meta WHERE key = 'world_poll_specs'`)?.value;
  if (!json) return [];
  const specs = JSON.parse(json) as Record<string, PollSpec[]>;
  const known = new Set(COUNTRIES.map((c) => c.iso3));
  return all<{ iso3: string; iso2: string; name: string; region: Region }>(db, 'SELECT iso3, iso2, name, region FROM countries')
    .filter((c) => !known.has(c.iso3) && specs[c.iso3]?.length)
    .map((c) => ({ ...c, polls: specs[c.iso3]! }));
}

export async function ingestWorld(db: DatabaseSync, { only, log = console.log as Log } = {} as { only?: string[]; log?: Log }) {
  const world = (await worldCountries()).filter((c) => !only || only.includes(c.iso3));
  log(`  ${world.length} countries`);
  for (const c of world) ensureCountry(db, { ...c, polls: [] });
  // Party lists first, so the infoboxes' parties match them instead of becoming duplicates.
  await importPartyFactsParties(db, { only: world.map((c) => c.iso3), log });

  const specs: Record<string, PollSpec[]> = JSON.parse(one<{ value: string }>(db, `SELECT value FROM meta WHERE key = 'world_poll_specs'`)?.value ?? '{}');
  const known = new Set(COUNTRIES.map((c) => c.iso3));
  let added = 0, countriesWith = 0;
  for (const c of world) {
    const titles = await electionArticles(c);
    if (!titles.length) continue;
    const text = await leadWikitext(titles);
    const parlgovParliament = one<{ last: string | null }>(db, `SELECT MAX(date) AS last FROM elections WHERE country_iso3 = ? AND type = 'parliament' AND source = 'parlgov'`, c.iso3)?.last ?? null;
    const found: { title: string; kind: 'parliament' | 'presidential'; box: InfoboxElection }[] = [];
    for (const title of titles) {
      for (const box of parseElectionInfoboxes(text.get(title) ?? '')) {
        // ParlGov is the better source for parliaments it covers (seats, cabinets, expert scores), and
        // newer elections there already come from poll-table baselines matched to ParlGov's parties.
        if (box.kind === 'parliament' && parlgovParliament) continue;
        found.push({ title, kind: box.kind, box });
      }
    }
    if (!known.has(c.iso3)) {
      const s = pollSpecs(titles, found);
      if (s.length) specs[c.iso3] = s;
    }
    // Special elections fill a handful of seats ("2025 United States House of Representatives elections").
    const fullHouse = Math.max(0, ...found.map((f) => (f.kind === 'parliament' ? f.box.seatsTotal ?? 0 : 0)));
    const kept = found.filter((f) => f.kind !== 'parliament' || f.box.seatsTotal === null || f.box.seatsTotal >= fullHouse / 2);
    if (!kept.length) continue;
    await fillDates(kept);
    countriesWith++;
    added += storeElections(db, c.iso3, order(kept), await partyQids(db, c.iso3, kept));
  }
  setMeta(db, 'world_poll_specs', JSON.stringify(specs));
  setMeta(db, 'world_imported_at', new Date().toISOString());
  log(`  Elections from Wikipedia: ${added} stored for ${countriesWith} countries`);
}

/** Election dates the infoboxes didn't give, from Wikidata ("point in time", P585). */
async function fillDates(found: { title: string; box: InfoboxElection }[]) {
  const undated = [...new Set(found.filter((f) => !f.box.date).map((f) => f.title))];
  if (!undated.length) return;
  const qid = await wikidataIds(undated, 'en');
  const qids = [...new Set(qid.values())];
  const when = new Map<string, string>();
  for (let i = 0; i < qids.length; i += 200) {
    for (const r of await sparql(`SELECT ?e ?d WHERE { VALUES ?e { ${qids.slice(i, i + 200).map((q) => `wd:${q}`).join(' ')} } ?e wdt:P585 ?d }`)) {
      const d = r.d?.slice(0, 10);
      // Year-only precision comes back as YYYY-01-01: no better than nothing.
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !d.endsWith('-01-01')) when.set(r.e!, d);
    }
  }
  for (const f of found) if (!f.box.date) f.box.date = when.get(qid.get(f.title) ?? '') ?? null;
}

/**
 * Dated boxes first, and a dedicated article ("2016 Philippine presidential election") after a
 * general one, so that when both describe the same election the dedicated one's results win.
 */
function order<T extends { title: string; kind: string; box: InfoboxElection }>(found: T[]): T[] {
  const dedicated = (f: T) => (f.kind === 'presidential' ? /presidential/i : /parliamentary|legislative|house of/i).test(f.title);
  return [...found].sort((a, b) => Number(!a.box.date) - Number(!b.box.date) || Number(dedicated(a)) - Number(dedicated(b)));
}

/**
 * Wikidata IDs for the infoboxes' party articles, so parties match through redirects
 * ("Democratic Party (US)" → "Democratic Party (United States)"). The country's parties that
 * have an article but no ID yet get theirs here too.
 */
async function partyQids(db: DatabaseSync, iso3: string, found: { box: InfoboxElection }[]): Promise<Map<string, string>> {
  const articles = [...new Set(found.flatMap((f) => f.box.rows.map((r) => r.partyArticle).filter((a): a is string => !!a)))];
  const qids = await wikidataIds(articles, 'en');
  const unlinked = all<{ id: number; title: string }>(db, 'SELECT id, wikipedia_title AS title FROM parties WHERE country_iso3 = ? AND wikipedia_title IS NOT NULL AND wikidata_qid IS NULL', iso3);
  if (unlinked.length) {
    const own = await wikidataIds([...new Set(unlinked.map((u) => u.title))], 'en');
    const set = db.prepare('UPDATE parties SET wikidata_qid = ? WHERE id = ?');
    tx(db, () => { for (const u of unlinked) { const q = own.get(u.title); if (q) set.run(q, u.id); } });
  }
  return qids;
}

function storeElections(db: DatabaseSync, iso3: string, found: { title: string; kind: 'parliament' | 'presidential'; box: InfoboxElection }[], qids: Map<string, string>): number {
  return tx(db, () => {
    const matcher = new PartyMatcher(db, iso3);
    const near = db.prepare(`SELECT id, source FROM elections WHERE country_iso3 = ? AND type = ? AND ABS(julianday(date) - julianday(?)) <= 45`);
    const ins = db.prepare(`INSERT INTO elections (country_iso3, type, date, seats_total, source, source_ref) VALUES (?, ?, ?, ?, 'wikipedia', ?)
      ON CONFLICT(country_iso3, type, date) DO UPDATE SET seats_total = COALESCE(excluded.seats_total, elections.seats_total), source_ref = excluded.source_ref
      RETURNING id`);
    const clear = db.prepare('DELETE FROM election_results WHERE election_id = ?');
    // Start from scratch: earlier runs may have stored boxes this version reads differently.
    // Poll-table baselines (source_ref "Opinion polling for …") are left alone.
    db.prepare(`DELETE FROM elections WHERE country_iso3 = ? AND source = 'wikipedia' AND source_ref NOT LIKE 'Opinion polling%'
      AND id NOT IN (SELECT election_id FROM cabinets WHERE election_id IS NOT NULL)`).run(iso3);
    const sameYear = db.prepare(`SELECT id FROM elections WHERE country_iso3 = ? AND type = ? AND substr(date, 1, 4) = ?`);
    const res = db.prepare('INSERT OR IGNORE INTO election_results (election_id, party_id, vote_share, seats, candidate) VALUES (?, ?, ?, ?, ?)');
    let n = 0;
    // Two-round presidential elections: one article, one infobox per round is rare; keep one per article and kind.
    const seen = new Set<string>();
    for (const { title, kind, box } of found) {
      const key = `${title}|${kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Undated: only if no dated election of that kind is on record for the year (it's probably the same one).
      const year = ELECTION_ARTICLE.exec(title)?.[1] ?? title.slice(0, 4);
      if (!box.date && sameYear.get(iso3, kind, year)) continue;
      const date = box.date ?? `${year}-01-01`;
      const existing = near.get(iso3, kind, date) as { id: number; source: string } | undefined;
      if (existing && existing.source !== 'wikipedia') continue;
      // Poll-table baselines (also 'wikipedia') have shares but no seats: the infobox replaces them.
      const id = existing?.id ?? (ins.get(iso3, kind, date, box.seatsTotal, title) as { id: number }).id;
      clear.run(id);
      // Shares adding up to well over 100% are per-candidate votes in multi-member races, or two
      // chambers in one box (Monaco, Colombia): keep the seats, drop the shares.
      const shareSum = box.rows.reduce((a, r) => a + (r.share ?? 0), 0);
      const shares = shareSum <= 105;
      for (const r of box.rows) {
        const label = r.party ?? r.candidate;
        if (!label) continue;
        const pid = matcher.resolve(r.party ?? 'Independent', r.partyArticle ?? undefined, r.color ?? undefined, r.partyArticle ? qids.get(r.partyArticle) : undefined);
        res.run(id, pid, shares ? r.share : null, kind === 'parliament' ? r.seats : null, r.candidate);
      }
      n++;
    }
    return n;
  });
}
