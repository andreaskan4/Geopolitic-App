/**
 * Parties for countries ParlGov doesn't cover (the Americas, most of Asia and Africa). Without
 * this they would have no parties at all wherever polls only ask about presidential candidates.
 *
 *  - importPartyFactsParties: Party Facts' core parties (ones that have won seats in a national
 *    parliament) that were active in the last decade.
 *  - linkCandidates: each presidential candidate's party, from Wikidata's "member of political
 *    party" (P102), so a party can show how its candidate is polling.
 */
import type { DatabaseSync } from 'node:sqlite';
import { all, tx } from '../db/index.js';
import { cleanArticleTitle, PartyMatcher } from './common.js';
import { loadPartyFacts } from './info/partyfacts.js';
import { sparql, values, wdDate } from './info/sparql.js';
import { wikidataIds } from './info/wikitext.js';

type Log = (msg: string) => void;

/** Parties last active before this year are left out: they are history, with no results to show. */
const ACTIVE_SINCE = new Date().getFullYear() - 10;

const enTitle = (url: string | null) => {
  const m = url ? /^https?:\/\/en\.(?:m\.)?wikipedia\.org\/wiki\/([^#]+)/.exec(url) : null;
  return m ? decodeURIComponent(m[1]!).replace(/_/g, ' ') : null;
};

export async function importPartyFactsParties(db: DatabaseSync, { only, log = console.log as Log } = {} as { only?: string[]; log?: Log }) {
  const pf = await loadPartyFacts();
  let added = 0, linked = 0;
  const covered: string[] = [];
  // Every country in the database: the hand-listed ones and those the world step added.
  for (const c of all<{ iso3: string }>(db, 'SELECT iso3 FROM countries ORDER BY iso3')) {
    if (only && !only.includes(c.iso3)) continue;
    const parlgov = (db.prepare(`SELECT COUNT(*) AS n FROM parties WHERE country_iso3 = ? AND source = 'parlgov'`).get(c.iso3) as { n: number }).n;
    if (parlgov > 0) continue;
    const list = (pf.core.get(c.iso3) ?? []).filter((p) => p.yearLast === null || p.yearLast >= ACTIVE_SINCE);
    if (!list.length) continue;
    covered.push(c.iso3);
    tx(db, () => {
      const matcher = new PartyMatcher(db, c.iso3);
      const byPf = db.prepare('SELECT id FROM parties WHERE country_iso3 = ? AND partyfacts_id = ?');
      const update = db.prepare(`UPDATE parties SET partyfacts_id = ?, year_first = ?, year_last = ?,
        wikipedia_title = COALESCE(wikipedia_title, ?) WHERE id = ?`);
      const insert = db.prepare(`INSERT INTO parties (country_iso3, name_short, name, name_english, wikipedia_title, partyfacts_id,
        year_first, year_last, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'partyfacts')`);
      for (const p of list) {
        const title = enTitle(p.wikipedia);
        const english = p.nameEnglish ?? p.name;
        // Already known from a poll table (e.g. India's alliances, Jamaica's JLP and PNP)?
        const existing = (byPf.get(c.iso3, p.id) as { id: number } | undefined)?.id
          ?? matcher.match(p.short, title ?? undefined) ?? matcher.match(english, cleanArticleTitle(title));
        if (existing !== undefined) {
          update.run(p.id, p.yearFirst, p.yearLast, title, existing);
          linked++;
        } else {
          insert.run(c.iso3, p.short, english, english, title, p.id, p.yearFirst, p.yearLast);
          added++;
        }
      }
    });
  }
  log(`  Party Facts: ${added} parties added, ${linked} matched to existing ones (${covered.join(', ') || 'no countries'})`);
}

/**
 * Link presidential candidates to their party. Needs parties' Wikidata IDs, so it runs after the
 * profile step has linked them.
 */
export async function linkCandidates(db: DatabaseSync, { only, log = console.log as Log } = {} as { only?: string[]; log?: Log }) {
  const rows = all<{ series_id: number; label: string; article: string; iso3: string }>(db, `
    SELECT pp.series_id, pp.label, pp.article, s.country_iso3 AS iso3 FROM poll_parties pp
    JOIN poll_series s ON s.id = pp.series_id
    WHERE s.kind = 'presidential' AND pp.article IS NOT NULL`).filter((r) => !only || only.includes(r.iso3));
  if (!rows.length) return;
  const qidOf = await wikidataIds([...new Set(rows.map((r) => r.article))], 'en');
  const people = [...new Set(qidOf.values())];

  // Current party: a membership with no end date, the most recent if there are several.
  const current = new Map<string, { party: string; start: string }>();
  for (let i = 0; i < people.length; i += 200) {
    for (const r of await sparql(`SELECT ?person ?party ?start WHERE {
      VALUES ?person { ${values(people.slice(i, i + 200))} }
      ?person p:P102 ?st. ?st ps:P102 ?party.
      FILTER NOT EXISTS { ?st pq:P582 ?end }
      OPTIONAL { ?st pq:P580 ?start }
    }`)) {
      const start = wdDate(r.start) ?? '';
      const prev = current.get(r.person!);
      if (!prev || start > prev.start) current.set(r.person!, { party: r.party!, start });
    }
  }

  const partyByQid = new Map<string, number>();
  for (const p of all<{ id: number; iso3: string; qid: string }>(db, 'SELECT id, country_iso3 AS iso3, wikidata_qid AS qid FROM parties WHERE wikidata_qid IS NOT NULL')) {
    partyByQid.set(`${p.iso3}:${p.qid}`, p.id);
  }
  const set = db.prepare('UPDATE poll_parties SET candidate_party_id = ? WHERE series_id = ? AND label = ?');
  let n = 0;
  tx(db, () => {
    for (const r of rows) {
      const person = qidOf.get(r.article);
      const party = person ? current.get(person)?.party : undefined;
      const id = party ? partyByQid.get(`${r.iso3}:${party}`) ?? null : null;
      set.run(id, r.series_id, r.label);
      if (id) n++;
    }
  });
  log(`  Candidates: ${n} of ${rows.length} linked to their party`);
}
