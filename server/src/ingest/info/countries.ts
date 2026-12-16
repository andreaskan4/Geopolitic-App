/**
 * How each country elects its government:
 *  - structured facts from Wikidata (form of government, head of state/government, legislature size);
 *  - the lead of "Elections in X" on Wikipedia;
 *  - the "Electoral system" section of the upcoming (or most recent) election article.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { ElectoralSystemText, SeriesKind, TextBlock } from '@geo/shared';
import { all, setMeta, tx } from '../../db/index.js';
import { COUNTRY_BY_ISO3 } from '../countries.js';
import { resolveTitles, wikiUrl } from '../wikipedia/client.js';
import { sparql } from './sparql.js';
import { fetchIntros, fetchSectionBlocks, fetchSections } from './wikitext.js';

type Log = (msg: string) => void;

const SYSTEM_SECTION = /^(electoral|voting) (system|method|procedure|process|law)s?\b|^system of election|^election (system|procedure)|^electoral (rules|framework)/i;

/** "Opinion polling for the next German federal election" → "Next German federal election". */
export function electionArticleFromPollTitle(title: string): string | null {
  const m = /polling (?:for|in) (?:the )?(.+)$/i.exec(title);
  if (!m) return null;
  const t = m[1]!;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** "the" is part of some country names in titles: "Elections in the United Kingdom". */
const withArticle = (name: string) =>
  /^(United|Netherlands|Czech|Philippines|Dominican|Bahamas|Gambia|Maldives)/.test(name) ? `the ${name}` : name;

async function findSystemSection(candidates: string[]): Promise<{ title: string; blocks: TextBlock[] } | null> {
  for (const c of candidates) {
    const page = await fetchSections(c);
    if (!page) continue;
    const s = page.sections.find((x) => x.level <= 3 && SYSTEM_SECTION.test(x.line.trim()));
    if (!s) continue;
    const blocks = await fetchSectionBlocks(page.title, s.index, 30);
    if (blocks.filter((b) => b.t === 'p').length >= 1) return { title: page.title, blocks };
  }
  return null;
}

export async function ingestCountryInfo(db: DatabaseSync, { only, log = console.log as Log } = {} as { only?: string[]; log?: Log }) {
  const countries = all<{ iso3: string; iso2: string; name: string }>(db, 'SELECT iso3, iso2, name FROM countries ORDER BY iso3')
    .filter((c) => !only || only.includes(c.iso3));

  // Wikidata facts, one query for all countries (matched on ISO 3166-1 alpha-2).
  const iso2s = countries.map((c) => `"${c.iso2}"`).join(' ');
  const rows = await sparql(`SELECT ?iso2 ?c ?govL ?hosOffL ?hogOffL ?hosL ?hogL ?legL ?seats WHERE {
    VALUES ?iso2 { ${iso2s} } ?c wdt:P297 ?iso2.
    OPTIONAL { ?c wdt:P122 ?gov. ?gov rdfs:label ?govL FILTER(LANG(?govL) = "en") }
    OPTIONAL { ?c wdt:P1906 ?hosOff. ?hosOff rdfs:label ?hosOffL FILTER(LANG(?hosOffL) = "en") }
    OPTIONAL { ?c wdt:P1313 ?hogOff. ?hogOff rdfs:label ?hogOffL FILTER(LANG(?hogOffL) = "en") }
    OPTIONAL { ?c wdt:P35 ?hos. ?hos rdfs:label ?hosL FILTER(LANG(?hosL) = "en") }
    OPTIONAL { ?c wdt:P6 ?hog. ?hog rdfs:label ?hogL FILTER(LANG(?hogL) = "en") }
    OPTIONAL { ?c wdt:P194 ?leg. ?leg rdfs:label ?legL FILTER(LANG(?legL) = "en") OPTIONAL { ?leg wdt:P1342 ?seats } }
  }`);
  const facts = new Map<string, typeof rows>();
  for (const r of rows) facts.set(r.iso2!, [...(facts.get(r.iso2!) ?? []), r]);

  // "Elections in X" leads.
  const overviewTitles = new Map(countries.map((c) => [c.iso3, `Elections in ${withArticle(c.name)}`]));
  const intros = await fetchIntros([...overviewTitles.values()], 5);

  const now = new Date().toISOString();
  const upsert = db.prepare(`
    INSERT INTO country_info (iso3, qid, government_form, head_of_state_office, head_of_state, head_of_government_office,
      head_of_government, legislatures, overview_title, overview, systems, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(iso3) DO UPDATE SET qid = excluded.qid, government_form = excluded.government_form,
      head_of_state_office = excluded.head_of_state_office, head_of_state = excluded.head_of_state,
      head_of_government_office = excluded.head_of_government_office, head_of_government = excluded.head_of_government,
      legislatures = excluded.legislatures, overview_title = excluded.overview_title, overview = excluded.overview,
      systems = excluded.systems, fetched_at = excluded.fetched_at`);

  let withSystem = 0;
  for (const c of countries) {
    const f = facts.get(c.iso2) ?? [];
    const pick = (k: string) => f.find((r) => r[k])?.[k] ?? null;
    const legislatures = [...new Map(f.filter((r) => r.legL).map((r) => [r.legL!, { name: r.legL!, seats: r.seats ? Math.round(Number(r.seats)) : null }])).values()];
    const overview = intros.get(overviewTitles.get(c.iso3)!);

    // Electoral system text, per kind of election the country has polls or results for.
    const systems: ElectoralSystemText[] = [];
    const def = COUNTRY_BY_ISO3.get(c.iso3);
    const kinds: SeriesKind[] = ['parliament', 'presidential'];
    for (const kind of kinds) {
      const spec = def?.polls.find((p) => p.kind === kind);
      const series = all<{ wikipedia_title: string }>(db, `SELECT wikipedia_title FROM poll_series WHERE country_iso3 = ? AND kind = ?
        ORDER BY latest_poll_date DESC`, c.iso3, kind).map((s) => electionArticleFromPollTitle(s.wikipedia_title)).filter((t): t is string => !!t);
      if (kind === 'presidential' && !spec && !series.length) continue;
      const lastYear = all<{ y: string }>(db, `SELECT substr(MAX(date), 1, 4) AS y FROM elections WHERE country_iso3 = ? AND type = ?`, c.iso3, kind)[0]?.y;
      const phrases = spec ? (Array.isArray(spec.phrase) ? spec.phrase : [spec.phrase]) : [];
      const adj = spec?.adj ?? def?.polls[0]?.adj;
      if (adj && !phrases.includes('general election')) phrases.push('general election');
      const guessed = adj ? phrases.flatMap((ph) => [`Next ${adj} ${ph}`, ...(lastYear ? [`${lastYear} ${adj} ${ph}`] : [])]) : [];
      const name = withArticle(c.name);
      const generic = kind === 'parliament'
        ? [`Electoral system of ${name}`, `Elections in ${name}`]
        : [`President of ${name}`, `Elections in ${name}`];
      const resolved = await resolveTitles([...new Set([...series, ...guessed, ...generic])]);
      const candidates = [...new Set([...series, ...guessed, ...generic].map((t) => resolved.get(t)).filter((t): t is string => !!t))];
      const found = await findSystemSection(candidates);
      // General elections often describe both contests in one section: show it once.
      if (found && !systems.some((x) => x.title === found.title)) systems.push({ kind, title: found.title, url: wikiUrl(found.title), blocks: found.blocks });
    }
    if (systems.length) withSystem++;

    tx(db, () => upsert.run(
      c.iso3, pick('c'), pick('govL'), pick('hosOffL'), pick('hosL'), pick('hogOffL'), pick('hogL'),
      JSON.stringify(legislatures), overview?.title ?? null, JSON.stringify(overview?.blocks ?? []), JSON.stringify(systems), now,
    ));
  }
  log(`  Country info: ${countries.length} countries, ${intros.size} overviews, ${withSystem} with electoral-system text`);
  setMeta(db, 'country_info_imported_at', now);
}
