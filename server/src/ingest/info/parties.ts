/**
 * Party profiles and members.
 *  1. Link parties to Wikidata (via their English Wikipedia article, or Party Facts' article link).
 *  2. Facts from Wikidata: founding date, leaders, ideologies, Europarty, membership count…
 *  3. Text from Wikipedia: the lead and the "Ideology" / "Policies" / "Platform" sections.
 *  4. Members: every person Wikidata lists as a member (P102), with their background.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { PartyLeader, PositionHeld, TextSection } from '@geo/shared';
import { all, setMeta, tx } from '../../db/index.js';
import { articleTitle, commonsThumb, sparql, values, wdDate, type Binding } from './sparql.js';
import { fetchIntros, fetchSectionBlocks, fetchSections, wikidataIds } from './wikitext.js';
import { loadPartyFacts } from './partyfacts.js';
import { linkCandidates } from '../partyList.js';

type Log = (msg: string) => void;

export interface TargetParty {
  id: number; country_iso3: string; name: string; parlgov_id: number | null; partyfacts_id: number | null;
  wikipedia_title: string | null; wikidata_qid: string | null;
}

const POLICY_SECTION = /^(ideology|ideologies|ideology and (policies|positions|platform)|political (positions?|ideology|platform|stance|programme|program)|polic(y|ies)|platform|programme|program|positions?|policy positions|views|stances?|manifesto|principles|political views|beliefs)\b/i;

/**
 * Parties worth a profile: in a current poll, with a meaningful result since 1990, or on the
 * Party Facts list for a country with no election results.
 */
function targetParties(db: DatabaseSync, only?: string[]): TargetParty[] {
  const rows = all<TargetParty>(db, `
    SELECT p.id, p.country_iso3, p.name, p.parlgov_id, p.partyfacts_id, p.wikipedia_title, p.wikidata_qid
    FROM parties p
    WHERE p.source = 'partyfacts' OR p.year_first IS NOT NULL
       OR p.id IN (SELECT party_id FROM poll_parties WHERE party_id IS NOT NULL)
       OR p.id IN (SELECT r.party_id FROM election_results r JOIN elections e ON e.id = r.election_id
                   WHERE e.date >= '1990-01-01' AND (r.vote_share >= 1 OR r.seats > 0))
    ORDER BY p.id`);
  return only ? rows.filter((r) => only.includes(r.country_iso3)) : rows;
}

/** Step 1: find each party's Wikidata item. */
export async function linkWikidata(db: DatabaseSync, parties: TargetParty[], log: Log) {
  const pf = await loadPartyFacts();
  // English article titles first (from poll tables), then Party Facts links in any language.
  const byLang = new Map<string, Map<string, TargetParty[]>>();
  const add = (lang: string, title: string, p: TargetParty) => {
    const m = byLang.get(lang) ?? new Map<string, TargetParty[]>();
    byLang.set(lang, m);
    m.set(title, [...(m.get(title) ?? []), p]);
  };
  const setPf = db.prepare('UPDATE parties SET partyfacts_id = ? WHERE id = ?');
  for (const p of parties) {
    const pfId = p.parlgov_id !== null ? pf.parlgovToPf.get(p.parlgov_id) : p.partyfacts_id ?? undefined;
    if (pfId !== undefined && pfId !== p.partyfacts_id) setPf.run(pfId, p.id);
    if (p.wikidata_qid) continue;
    // Party Facts' links are curated; poll-table links can point at an alliance ("CDU/CSU").
    const url = pfId !== undefined ? pf.wikipedia.get(pfId) : undefined;
    const m = url ? /^https?:\/\/([a-z-]+)\.(?:m\.)?wikipedia\.org\/wiki\/(.+)$/.exec(url) : null;
    if (m) add(m[1]!, decodeURIComponent(m[2]!).replace(/_/g, ' ').replace(/#.*$/, ''), p);
    else if (p.wikipedia_title) add('en', p.wikipedia_title, p);
  }
  const setQid = db.prepare('UPDATE parties SET wikidata_qid = ? WHERE id = ?');
  let linked = 0;
  for (const [lang, titles] of byLang) {
    const ids = await wikidataIds([...titles.keys()], lang);
    for (const [title, ps] of titles) {
      const qid = ids.get(title);
      if (!qid) continue;
      for (const p of ps) { setQid.run(qid, p.id); p.wikidata_qid = qid; linked++; }
    }
  }
  log(`  Linked ${linked} more parties to Wikidata (${parties.filter((p) => p.wikidata_qid).length}/${parties.length} total)`);
}

const first = (rows: Binding[], key: string) => rows.find((r) => r[key])?.[key];

/** Step 2 + 3: facts and text. */
async function buildProfiles(db: DatabaseSync, parties: TargetParty[], log: Log) {
  const byQid = new Map<string, TargetParty[]>();
  for (const p of parties) if (p.wikidata_qid) byQid.set(p.wikidata_qid, [...(byQid.get(p.wikidata_qid) ?? []), p]);
  const qids = [...byQid.keys()];
  const facts = new Map<string, Binding[]>();
  const lists = new Map<string, { ideology: Set<string>; alignment: Set<string>; member: Set<string> }>();
  const leaders = new Map<string, (PartyLeader & { end: string | null })[]>();
  const counts = new Map<string, { value: number; date: string | null }>();

  for (let i = 0; i < qids.length; i += 150) {
    const batch = values(qids.slice(i, i + 150));
    for (const r of await sparql(`SELECT ?item ?desc ?inception ?dissolved ?hqL ?logo ?website ?article ?color WHERE {
      VALUES ?item { ${batch} }
      OPTIONAL { ?item wdt:P465 ?color }
      OPTIONAL { ?item schema:description ?desc FILTER(LANG(?desc) = "en") }
      OPTIONAL { ?item wdt:P571 ?inception } OPTIONAL { ?item wdt:P576 ?dissolved }
      OPTIONAL { ?item wdt:P159 ?hq. ?hq rdfs:label ?hqL FILTER(LANG(?hqL) = "en") }
      OPTIONAL { ?item wdt:P154 ?logo } OPTIONAL { ?item wdt:P856 ?website }
      OPTIONAL { ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/> }
    }`)) facts.set(r.item!, [...(facts.get(r.item!) ?? []), r]);

    for (const r of await sparql(`SELECT ?item ?kind ?vL WHERE {
      VALUES ?item { ${batch} }
      { ?item wdt:P1142 ?v BIND("ideology" AS ?kind) } UNION { ?item wdt:P1387 ?v BIND("alignment" AS ?kind) }
      UNION { ?item wdt:P463 ?v BIND("member" AS ?kind) }
      ?v rdfs:label ?vL FILTER(LANG(?vL) = "en")
    }`)) {
      const l = lists.get(r.item!) ?? { ideology: new Set(), alignment: new Set(), member: new Set() };
      lists.set(r.item!, l);
      l[r.kind as 'ideology' | 'alignment' | 'member'].add(r.vL!);
    }

    for (const r of await sparql(`SELECT ?item ?leader ?en ?mul ?start ?end WHERE {
      VALUES ?item { ${batch} }
      ?item p:P488 ?st. ?st ps:P488 ?leader.
      OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end }
      OPTIONAL { ?leader rdfs:label ?en FILTER(LANG(?en) = "en") }
      OPTIONAL { ?leader rdfs:label ?mul FILTER(LANG(?mul) = "mul") }
    }`)) {
      const name = r.en ?? r.mul;
      if (!name) continue;
      const l = leaders.get(r.item!) ?? [];
      leaders.set(r.item!, l);
      if (!l.some((x) => x.qid === r.leader && x.since === (wdDate(r.start) ?? null))) {
        l.push({ name, qid: r.leader ?? null, since: wdDate(r.start) ?? null, end: wdDate(r.end) ?? null });
      }
    }

    for (const r of await sparql(`SELECT ?item ?n ?date WHERE {
      VALUES ?item { ${batch} } ?item p:P2124 ?st. ?st ps:P2124 ?n. OPTIONAL { ?st pq:P585 ?date }
    }`)) {
      const prev = counts.get(r.item!);
      const date = wdDate(r.date) ?? null;
      if (!prev || (date ?? '') > (prev.date ?? '')) counts.set(r.item!, { value: Math.round(Number(r.n)), date });
    }
  }

  // Wikipedia text
  const articles = new Map<string, string>();
  for (const q of qids) {
    const t = articleTitle(first(facts.get(q) ?? [], 'article'));
    if (t) articles.set(q, t);
  }
  const intros = await fetchIntros([...new Set(articles.values())]);
  const policies = new Map<string, TextSection[]>();
  let n = 0;
  for (const [q, title] of articles) {
    if (++n % 50 === 0) log(`  Wikipedia text ${n}/${articles.size}`);
    const page = await fetchSections(title);
    if (!page) continue;
    const picked = page.sections.filter((s) => s.level === 2 && POLICY_SECTION.test(s.line.trim())).slice(0, 3);
    const sections: TextSection[] = [];
    for (const s of picked) {
      const blocks = await fetchSectionBlocks(page.title, s.index, 45);
      if (blocks.some((b) => b.t !== 'h')) sections.push({ title: s.line.trim(), blocks });
    }
    policies.set(q, sections);
  }

  const now = new Date().toISOString();
  const upsert = db.prepare(`
    INSERT INTO party_profiles (party_id, qid, description, founded, dissolved, headquarters, leaders, ideologies, alignment,
      memberships, logo, website, member_count, member_count_date, article, intro, policies, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(party_id) DO UPDATE SET qid = excluded.qid, description = excluded.description, founded = excluded.founded,
      dissolved = excluded.dissolved, headquarters = excluded.headquarters, leaders = excluded.leaders,
      ideologies = excluded.ideologies, alignment = excluded.alignment, memberships = excluded.memberships,
      logo = excluded.logo, website = excluded.website, member_count = excluded.member_count,
      member_count_date = excluded.member_count_date, article = excluded.article, intro = excluded.intro,
      policies = excluded.policies, fetched_at = excluded.fetched_at`);
  // Wikidata's party colour (P465, "sRGB colour hex triplet") for parties that have none yet:
  // poll-table and ParlGov-family colours take precedence.
  const setColor = db.prepare('UPDATE parties SET color = ? WHERE id = ? AND color IS NULL');
  tx(db, () => {
    for (const [q, ps] of byQid) {
      const f = facts.get(q) ?? [];
      const color = first(f, 'color');
      if (color && /^[0-9a-f]{6}$/i.test(color)) for (const p of ps) setColor.run(`#${color.toLowerCase()}`, p.id);
      const l = lists.get(q);
      // Current leaders: no end date; fall back to the most recent ones.
      const ls = (leaders.get(q) ?? []).sort((a, b) => (b.since ?? '').localeCompare(a.since ?? ''));
      const current = ls.filter((x) => !x.end);
      // Wikidata often never closes a leader's term; co-leaderships are pairs, so keep the latest two.
      const shown = (current.length ? current : ls.slice(0, 1)).slice(0, 2).map(({ name, qid, since }) => ({ name, qid, since }));
      const article = articles.get(q);
      const count = counts.get(q);
      for (const p of ps) {
        upsert.run(
          p.id, q, first(f, 'desc') ?? null, wdDate(first(f, 'inception')) ?? null, wdDate(first(f, 'dissolved')) ?? null,
          first(f, 'hqL') ?? null, JSON.stringify(shown), JSON.stringify([...(l?.ideology ?? [])].slice(0, 16)),
          JSON.stringify([...(l?.alignment ?? [])]), JSON.stringify([...(l?.member ?? [])].slice(0, 8)),
          commonsThumb(first(f, 'logo'), 240) ?? null, first(f, 'website') ?? null, count?.value ?? null, count?.date ?? null,
          article ?? null, JSON.stringify(article ? intros.get(article)?.blocks ?? [] : []),
          JSON.stringify(policies.get(q) ?? []), now,
        );
      }
    }
  });
  log(`  Profiles: ${byQid.size} parties (${[...policies.values()].filter((s) => s.length).length} with policy text)`);
}

interface PersonAcc {
  qid: string; name?: string; description?: string; birth?: string; death?: string; gender?: string; birthplace?: string;
  image?: string; article?: string; sitelinks: number; occupations: Set<string>; education: Set<string>; positions: PositionHeld[];
}

const GENDER: Record<string, string> = { Q6581072: 'female', Q6581097: 'male', Q1052281: 'female', Q2449503: 'male', Q48270: 'non-binary' };

/** Step 4: members. Batches parties so each query returns at most ~20k people. */
async function ingestMembers(db: DatabaseSync, parties: TargetParty[], log: Log) {
  const byQid = new Map<string, TargetParty[]>();
  for (const p of parties) if (p.wikidata_qid) byQid.set(p.wikidata_qid, [...(byQid.get(p.wikidata_qid) ?? []), p]);
  const qids = [...byQid.keys()];
  const sizes = new Map<string, number>();
  for (let i = 0; i < qids.length; i += 300) {
    for (const r of await sparql(`SELECT ?party (COUNT(DISTINCT ?p) AS ?n) WHERE {
      VALUES ?party { ${values(qids.slice(i, i + 300))} } ?p wdt:P102 ?party; wdt:P31 wd:Q5 } GROUP BY ?party`)) {
      sizes.set(r.party!, Number(r.n));
    }
  }
  const batches: string[][] = [];
  let cur: string[] = [], curSize = 0;
  for (const q of qids.filter((q) => sizes.get(q))) {
    const s = sizes.get(q)!;
    if (cur.length && (curSize + s > 20000 || cur.length >= 60)) { batches.push(cur); cur = []; curSize = 0; }
    cur.push(q); curSize += s;
  }
  if (cur.length) batches.push(cur);
  log(`  Members: ${[...sizes.values()].reduce((a, b) => a + b, 0)} memberships across ${sizes.size} parties, ${batches.length} queries`);

  const insPerson = db.prepare(`
    INSERT INTO persons (qid, name, description, birth, death, gender, birthplace, image, article, sitelinks, occupations, education, positions)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(qid) DO UPDATE SET name = excluded.name, description = excluded.description, birth = excluded.birth,
      death = excluded.death, gender = excluded.gender, birthplace = excluded.birthplace, image = excluded.image,
      article = excluded.article, sitelinks = excluded.sitelinks, occupations = excluded.occupations,
      education = excluded.education, positions = excluded.positions`);
  const insMember = db.prepare(`INSERT INTO party_members (party_id, qid, start, end) VALUES (?, ?, ?, ?)
    ON CONFLICT(party_id, qid) DO UPDATE SET start = excluded.start, end = excluded.end`);
  const delMembers = db.prepare('DELETE FROM party_members WHERE party_id = ?');

  for (const [bi, batch] of batches.entries()) {
    const v = values(batch);
    const people = new Map<string, PersonAcc>();
    const get = (q: string) => {
      let p = people.get(q);
      if (!p) { p = { qid: q, sitelinks: 0, occupations: new Set(), education: new Set(), positions: [] }; people.set(q, p); }
      return p;
    };
    const links: { party: string; person: string; start?: string; end?: string }[] = [];

    const core = await sparql(`SELECT ?party ?p ?start ?end ?en ?mul ?desc ?birth ?death ?gender ?img ?article ?sl WHERE {
      VALUES ?party { ${v} }
      ?p p:P102 ?st. ?st ps:P102 ?party. ?p wdt:P31 wd:Q5.
      OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end }
      OPTIONAL { ?p rdfs:label ?en FILTER(LANG(?en) = "en") }
      OPTIONAL { ?p rdfs:label ?mul FILTER(LANG(?mul) = "mul") }
      OPTIONAL { ?p schema:description ?desc FILTER(LANG(?desc) = "en") }
      OPTIONAL { ?p wdt:P569 ?birth } OPTIONAL { ?p wdt:P570 ?death } OPTIONAL { ?p wdt:P21 ?gender }
      OPTIONAL { ?p wdt:P18 ?img } OPTIONAL { ?p wikibase:sitelinks ?sl }
      OPTIONAL { ?article schema:about ?p; schema:isPartOf <https://en.wikipedia.org/> }
    }`);
    for (const r of core) {
      const p = get(r.p!);
      p.name ??= r.en ?? r.mul;
      p.description ??= r.desc;
      p.birth ??= wdDate(r.birth);
      p.death ??= wdDate(r.death);
      p.gender ??= r.gender ? GENDER[r.gender] ?? 'other' : undefined;
      p.image ??= r.img;
      p.article ??= r.article;
      p.sitelinks = Math.max(p.sitelinks, Number(r.sl ?? 0));
      links.push({ party: r.party!, person: r.p!, start: wdDate(r.start), end: wdDate(r.end) });
    }

    for (const r of await sparql(`SELECT ?p ?kind ?vL WHERE {
      VALUES ?party { ${v} } ?p wdt:P102 ?party; wdt:P31 wd:Q5.
      { ?p wdt:P106 ?x BIND("occ" AS ?kind) } UNION { ?p wdt:P69 ?x BIND("edu" AS ?kind) } UNION { ?p wdt:P19 ?x BIND("born" AS ?kind) }
      ?x rdfs:label ?vL FILTER(LANG(?vL) = "en")
    }`)) {
      const p = people.get(r.p!);
      if (!p) continue;
      if (r.kind === 'occ') p.occupations.add(r.vL!);
      else if (r.kind === 'edu') p.education.add(r.vL!);
      else p.birthplace ??= r.vL;
    }

    for (const r of await sparql(`SELECT ?p ?posL ?start ?end WHERE {
      VALUES ?party { ${v} } ?p wdt:P102 ?party; wdt:P31 wd:Q5.
      ?p p:P39 ?s. ?s ps:P39 ?pos. ?pos rdfs:label ?posL FILTER(LANG(?posL) = "en")
      OPTIONAL { ?s pq:P580 ?start } OPTIONAL { ?s pq:P582 ?end }
    }`)) {
      const p = people.get(r.p!);
      if (!p) continue;
      const pos = { title: r.posL!, start: wdDate(r.start) ?? null, end: wdDate(r.end) ?? null };
      if (!p.positions.some((x) => x.title === pos.title && x.start === pos.start)) p.positions.push(pos);
    }

    // People without an English or multilingual label: take any label.
    const unnamed = [...people.values()].filter((p) => !p.name).map((p) => p.qid);
    for (let i = 0; i < unnamed.length; i += 2000) {
      for (const r of await sparql(`SELECT ?p (SAMPLE(?l) AS ?label) WHERE { VALUES ?p { ${values(unnamed.slice(i, i + 2000))} } ?p rdfs:label ?l } GROUP BY ?p`)) {
        const p = people.get(r.p!);
        if (p) p.name = r.label;
      }
    }

    tx(db, () => {
      for (const q of batch) for (const party of byQid.get(q)!) delMembers.run(party.id);
      for (const p of people.values()) {
        if (!p.name) continue;
        const positions = p.positions.sort((a, b) => (b.start ?? '').localeCompare(a.start ?? '')).slice(0, 40);
        insPerson.run(
          p.qid, p.name, p.description ?? null, p.birth ?? null, p.death ?? null, p.gender ?? null, p.birthplace ?? null,
          commonsThumb(p.image, 120) ?? null, articleTitle(p.article) ?? null, p.sitelinks,
          JSON.stringify([...p.occupations].slice(0, 8)), JSON.stringify([...p.education].slice(0, 6)), JSON.stringify(positions),
        );
      }
      for (const l of links) {
        if (!people.get(l.person)?.name) continue;
        for (const party of byQid.get(l.party) ?? []) insMember.run(party.id, l.person, l.start ?? null, l.end ?? null);
      }
    });
    log(`  Members batch ${bi + 1}/${batches.length}: ${people.size} people`);
  }
  db.exec('DELETE FROM persons WHERE qid NOT IN (SELECT qid FROM party_members)');
}

export async function ingestPartyInfo(db: DatabaseSync, { only, members = true, log = console.log as Log } = {} as { only?: string[]; members?: boolean; log?: Log }) {
  const parties = targetParties(db, only);
  log(`  ${parties.length} parties to profile`);
  await linkWikidata(db, parties, log);
  await buildProfiles(db, parties, log);
  await linkCandidates(db, { only, log });
  if (members) await ingestMembers(db, parties, log);
  setMeta(db, 'party_info_imported_at', new Date().toISOString());
}
