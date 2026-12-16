/**
 * Party Facts (https://partyfacts.herokuapp.com, CC BY-SA; Döring & Regel) links party IDs across
 * datasets. We use it to connect ParlGov parties to Wikipedia articles and to EU-NED's party IDs,
 * and as the party list for countries ParlGov doesn't cover (its "core" parties are those that
 * have won seats in a national parliament).
 */
import { parse } from 'csv-parse/sync';
import { cachedText, DAY } from '../http.js';

const BASE = 'https://partyfacts.herokuapp.com/download';

export interface PartyFacts {
  /** ParlGov party id → Party Facts id. */
  parlgovToPf: Map<number, number>;
  /** Party Facts id → Wikipedia article URL (any language). */
  wikipedia: Map<number, string>;
  /** Core parties by ISO3 country code, technical entries ("other", "independent"…) left out. */
  core: Map<string, PfParty[]>;
}

export interface PfParty {
  id: number;
  country: string;
  short: string;
  name: string;
  nameEnglish: string | null;
  yearFirst: number | null;
  /** Null while the party is still active. */
  yearLast: number | null;
  wikipedia: string | null;
}

const year = (s: string | undefined) => (s && /^\d{4}$/.test(s.trim()) ? Number(s.trim()) : null);

let cached: PartyFacts | null = null;

export async function loadPartyFacts(maxAgeMs = 30 * DAY): Promise<PartyFacts> {
  if (cached) return cached;
  const [core, external] = await Promise.all([
    cachedText(`${BASE}/core-parties-csv/`, { dir: 'partyfacts', maxAgeMs }),
    cachedText(`${BASE}/external-parties-csv/`, { dir: 'partyfacts', maxAgeMs }),
  ]);
  const rows = (s: string) => parse(s, { columns: true, skip_empty_lines: true, bom: true, relax_quotes: true }) as Record<string, string>[];
  const parlgovToPf = new Map<number, number>();
  for (const r of rows(external)) {
    if (r.dataset_key === 'parlgov' && r.partyfacts_id) parlgovToPf.set(Number(r.dataset_party_id), Number(r.partyfacts_id));
  }
  const wikipedia = new Map<number, string>();
  const byCountry = new Map<string, PfParty[]>();
  for (const r of rows(core)) {
    const id = Number(r.partyfacts_id);
    if (r.wikipedia) wikipedia.set(id, r.wikipedia.trim());
    if (r.technical?.trim() || !r.country || !r.name) continue;
    const list = byCountry.get(r.country) ?? [];
    byCountry.set(r.country, list);
    list.push({
      id, country: r.country, short: (r.name_short || r.name).trim(), name: r.name.trim(),
      nameEnglish: r.name_english?.trim() || null, yearFirst: year(r.year_first), yearLast: year(r.year_last),
      wikipedia: r.wikipedia?.trim() || null,
    });
  }
  cached = { parlgovToPf, wikipedia, core: byCountry };
  return cached;
}
