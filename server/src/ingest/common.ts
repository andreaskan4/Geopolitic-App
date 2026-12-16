import type { DatabaseSync } from 'node:sqlite';
import type { CountryDef } from './countries.js';

export function ensureCountry(db: DatabaseSync, c: CountryDef) {
  db.prepare(`
    INSERT INTO countries (iso3, iso2, name, region) VALUES (?, ?, ?, ?)
    ON CONFLICT(iso3) DO UPDATE SET iso2 = excluded.iso2, name = excluded.name, region = excluded.region`)
    .run(c.iso3, c.iso2, c.name, c.region);
}

/** Lower-case, strip accents and punctuation: "Fidesz–KDNP" → "fideszkdnp". */
export function normName(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    // Trailing parentheticals are Wikipedia disambiguators: "(Denmark)", "(political party)", "(2021)".
    .replace(/\s*\([^)]*\)\s*$/, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9+]/g, '')
    // German-style transliterations: "gruene" ≡ "grüne" (accents were stripped above).
    .replace(/([aou])e/g, '$1');
}

/** Strip Wikipedia disambiguators: "Social Democrats (Denmark)" → "Social Democrats". */
export function cleanArticleTitle(t: string | undefined | null): string | undefined {
  if (!t) return undefined;
  return t.replace(/\s*\([^)]*\)\s*$/, '').trim() || undefined;
}

/**
 * Hand-maintained aliases where Wikipedia poll labels differ from ParlGov
 * short names. Keys: ISO3 → normalised poll label → normalised ParlGov name_short.
 */
export const PARTY_ALIASES: Record<string, Record<string, string[]>> = {
  DEU: { union: ['cdu'], cducsu: ['cdu'], grune: ['b90gru'], greens: ['b90gru'], linke: ['pdsli'], left: ['pdsli'] },
  GBR: { ld: ['lib'], libdem: ['lib'], grn: ['gp'], green: ['gp'] },
  AUS: { lib: ['lpa'], nat: ['ncpnpa'], grn: ['ag'], greens: ['ag'] },
  CAN: { lpc: ['lp'], lib: ['lp'], con: ['cpc'], grn: ['gpc'] },
  NZL: { nat: ['np'], lab: ['lp'], grn: ['greens'], nzf: ['nzfp'] },
  ITA: { lega: ['ln'], fi: ['fipdl'] },
  ESP: { podemos: ['p'] },
  FRA: { rn: ['fn'], lfi: ['fi'], ens: ['rem'], ren: ['rem'] },
  JPN: { ishin: ['jarep'], komei: ['k'], dpfp: ['dpp'], reiwa: ['reishin'] },
  POL: { ko: ['po'], lewica: ['sld'] },
  SWE: { s: ['sap'], l: ['fp'] },
};

interface PartyKeyRow {
  id: number; name_short: string; name: string; name_english: string | null; wikipedia_title: string | null;
  wikidata_qid: string | null; last_date: string | null; votes: number | null;
}

/** Resolves free-text party labels (from poll tables) to rows in `parties`. */
export class PartyMatcher {
  private byKey = new Map<string, PartyKeyRow[]>();
  private byTitle = new Map<string, PartyKeyRow>();
  private byQid = new Map<string, PartyKeyRow>();
  constructor(private db: DatabaseSync, private iso3: string) {
    const rows = db.prepare(`
      SELECT p.id, p.name_short, p.name, p.name_english, p.wikipedia_title, p.wikidata_qid,
             MAX(e.date) AS last_date, MAX(r.vote_share) AS votes
      FROM parties p
      LEFT JOIN election_results r ON r.party_id = p.id
      LEFT JOIN elections e ON e.id = r.election_id
      WHERE p.country_iso3 = ?
      GROUP BY p.id`).all(iso3) as unknown as PartyKeyRow[];
    for (const r of rows) this.index(r);
  }

  private index(r: PartyKeyRow) {
    if (r.wikipedia_title && !this.byTitle.has(r.wikipedia_title)) this.byTitle.set(r.wikipedia_title, r);
    if (r.wikidata_qid && !this.byQid.has(r.wikidata_qid)) this.byQid.set(r.wikidata_qid, r);
    const keys = new Set([r.name_short, r.name, r.name_english, r.wikipedia_title, cleanArticleTitle(r.wikipedia_title)].map(normName).filter(Boolean));
    for (const k of keys) {
      const list = this.byKey.get(k) ?? [];
      list.push(r);
      this.byKey.set(k, list);
    }
  }

  /** Most recently active party among candidates. */
  private best(list: PartyKeyRow[] | undefined): PartyKeyRow | undefined {
    if (!list?.length) return undefined;
    return [...list].sort((a, b) => (b.last_date ?? '').localeCompare(a.last_date ?? '') || (b.votes ?? 0) - (a.votes ?? 0))[0];
  }

  match(label: string, article?: string, qid?: string): number | undefined {
    // The same Wikidata item (which sees through redirects) or an exact article title settles it.
    if (qid) {
      const same = this.byQid.get(qid);
      if (same) return same.id;
    }
    // Otherwise names are compared without Wikipedia's
    // disambiguators, but never across two different disambiguated articles:
    // "Liberal Party (Brazil, 2006)" is not "Liberal Party (Brazil, 1985)".
    if (article) {
      const exact = this.byTitle.get(article);
      if (exact) return exact.id;
    }
    const compatible = (r: PartyKeyRow) => !(qid && r.wikidata_qid && r.wikidata_qid !== qid)
      && !(article && /\(.+\)$/.test(article) && r.wikipedia_title && /\(.+\)$/.test(r.wikipedia_title) && r.wikipedia_title !== article);
    const keys = [article, cleanArticleTitle(article), label].map(normName).filter(Boolean);
    for (const k of keys) {
      const hit = this.best(this.byKey.get(k)?.filter(compatible));
      if (hit) return hit.id;
    }
    const aliases = PARTY_ALIASES[this.iso3]?.[normName(label)];
    for (const a of aliases ?? []) {
      const hit = this.best(this.byKey.get(normName(a)));
      if (hit) return hit.id;
    }
    return undefined;
  }

  /** Find or create a party for a poll label. */
  resolve(label: string, article: string | undefined, color: string | undefined, qid?: string): number {
    const found = this.match(label, article, qid);
    const name = cleanArticleTitle(article) ?? label;
    if (found !== undefined) {
      // Fill in colour / wiki link if we didn't have them.
      this.db.prepare(`UPDATE parties SET color = COALESCE(color, ?), wikipedia_title = COALESCE(wikipedia_title, ?), wikidata_qid = COALESCE(wikidata_qid, ?) WHERE id = ?`)
        .run(color ?? null, article ?? null, qid ?? null, found);
      return found;
    }
    const row = this.db.prepare(`
      INSERT INTO parties (country_iso3, name_short, name, name_english, color, wikipedia_title, wikidata_qid, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'wikipedia') RETURNING id`)
      .get(this.iso3, label, name, name, color ?? null, article ?? null, qid ?? null) as { id: number };
    this.index({ id: row.id, name_short: label, name, name_english: name, wikipedia_title: article ?? null, wikidata_qid: qid ?? null, last_date: null, votes: null });
    return row.id;
  }
}
