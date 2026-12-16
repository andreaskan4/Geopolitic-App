/**
 * Imports historical elections, parties and cabinets from ParlGov
 * (https://www.parlgov.org, CC-BY-SA; Döring, Huber & Manow).
 */
import { parse } from 'csv-parse/sync';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { CACHE_DIR } from '../config.js';
import { tx, setMeta } from '../db/index.js';
import { COUNTRY_BY_ISO3 } from './countries.js';
import { ensureCountry } from './common.js';

const BASE = 'https://parlgov.org/data/parlgov-development_csv-utf-8';
const FILES = ['view_election', 'view_party', 'view_cabinet'] as const;

async function download(name: string, maxAgeMs: number): Promise<string> {
  const file = path.join(CACHE_DIR, 'parlgov', `${name}.csv`);
  try {
    const s = await stat(file);
    if (Date.now() - s.mtimeMs < maxAgeMs) return readFile(file, 'utf8');
  } catch { /* fetch */ }
  const res = await fetch(`${BASE}/${name}.csv`);
  if (!res.ok) throw new Error(`ParlGov ${name}: HTTP ${res.status}`);
  const text = await res.text();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
  return text;
}

type Row = Record<string, string>;
const num = (s: string | undefined): number | null => {
  if (s === undefined || s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

export async function importParlGov(db: DatabaseSync, { maxAgeMs = 7 * 24 * 3600_000, log = console.log } = {}) {
  const [elections, parties, cabinets] = await Promise.all(FILES.map((f) => download(f, maxAgeMs)));
  const parseCsv = (s: string) => parse(s, { columns: true, skip_empty_lines: true, bom: true }) as Row[];
  const electionRows = parseCsv(elections!);
  const partyRows = parseCsv(parties!);
  const cabinetRows = parseCsv(cabinets!);

  tx(db, () => {
    // Countries
    const countryIds = new Map<string, number>();
    for (const r of partyRows) countryIds.set(r.country_name_short!, Number(r.country_id));
    for (const [iso3, id] of countryIds) {
      const def = COUNTRY_BY_ISO3.get(iso3);
      if (!def) { log(`  ParlGov country ${iso3} not configured – skipped`); continue; }
      ensureCountry(db, def);
      db.prepare('UPDATE countries SET parlgov_id = ? WHERE iso3 = ?').run(id, iso3);
    }

    // Parties (upsert by parlgov_id, keep colours/wiki titles assigned later)
    const upsertParty = db.prepare(`
      INSERT INTO parties (country_iso3, name_short, name, name_english, family, family_name, left_right,
                           state_market, liberty_authority, eu_anti_pro, parlgov_id, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'parlgov')
      ON CONFLICT(parlgov_id) DO UPDATE SET
        name_short = excluded.name_short, name = excluded.name, name_english = excluded.name_english,
        family = excluded.family, family_name = excluded.family_name, left_right = excluded.left_right,
        state_market = excluded.state_market, liberty_authority = excluded.liberty_authority,
        eu_anti_pro = excluded.eu_anti_pro`);
    for (const r of partyRows) {
      if (!COUNTRY_BY_ISO3.has(r.country_name_short!)) continue;
      upsertParty.run(
        r.country_name_short!, r.party_name_short!, r.party_name!, r.party_name_english || null,
        r.family_name_short || null, r.family_name || null, num(r.left_right), num(r.state_market),
        num(r.liberty_authority), num(r.eu_anti_pro), Number(r.party_id),
      );
    }
    const partyIdByPg = new Map<number, number>();
    for (const row of db.prepare('SELECT id, parlgov_id FROM parties WHERE parlgov_id IS NOT NULL').all() as { id: number; parlgov_id: number }[]) {
      partyIdByPg.set(row.parlgov_id, row.id);
    }

    // Elections + results
    const upsertElection = db.prepare(`
      INSERT INTO elections (country_iso3, type, date, seats_total, source, source_ref, parlgov_id)
      VALUES (?, ?, ?, ?, 'parlgov', ?, ?)
      ON CONFLICT(parlgov_id) DO UPDATE SET date = excluded.date, seats_total = excluded.seats_total, type = excluded.type
      RETURNING id`);
    // A Wikipedia-derived election on the same day is superseded by ParlGov.
    const dropDup = db.prepare(`DELETE FROM elections WHERE country_iso3 = ? AND type = ? AND date = ? AND source != 'parlgov'`);
    const insertResult = db.prepare(`
      INSERT INTO election_results (election_id, party_id, vote_share, seats) VALUES (?, ?, ?, ?)
      ON CONFLICT(election_id, party_id) DO UPDATE SET vote_share = excluded.vote_share, seats = excluded.seats`);
    const electionIdByPg = new Map<number, number>();
    let nResults = 0;
    for (const r of electionRows) {
      const iso3 = r.country_name_short!;
      if (!COUNTRY_BY_ISO3.has(iso3)) continue;
      const pgId = Number(r.election_id);
      let id = electionIdByPg.get(pgId);
      if (id === undefined) {
        dropDup.run(iso3, r.election_type!, r.election_date!);
        const row = upsertElection.get(iso3, r.election_type!, r.election_date!, num(r.seats_total), `parlgov:${pgId}`, pgId) as { id: number };
        id = row.id;
        electionIdByPg.set(pgId, id);
      }
      const partyId = partyIdByPg.get(Number(r.party_id));
      if (partyId === undefined) continue;
      insertResult.run(id, partyId, num(r.vote_share), num(r.seats));
      nResults++;
    }

    // Cabinets
    const upsertCabinet = db.prepare(`
      INSERT INTO cabinets (country_iso3, name, start_date, election_id, caretaker, parlgov_id)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(parlgov_id) DO UPDATE SET name = excluded.name, start_date = excluded.start_date,
        election_id = excluded.election_id, caretaker = excluded.caretaker
      RETURNING id`);
    const insertCabParty = db.prepare(`
      INSERT INTO cabinet_parties (cabinet_id, party_id, is_pm, seats) VALUES (?, ?, ?, ?)
      ON CONFLICT(cabinet_id, party_id) DO UPDATE SET is_pm = excluded.is_pm, seats = excluded.seats`);
    const cabinetIdByPg = new Map<number, number>();
    for (const r of cabinetRows) {
      const iso3 = r.country_name_short!;
      if (!COUNTRY_BY_ISO3.has(iso3)) continue;
      const pgId = Number(r.cabinet_id);
      let id = cabinetIdByPg.get(pgId);
      if (id === undefined) {
        const electionId = electionIdByPg.get(Number(r.election_id)) ?? null;
        id = (upsertCabinet.get(iso3, r.cabinet_name!, r.start_date!, electionId, r.caretaker === '1' ? 1 : 0, pgId) as { id: number }).id;
        cabinetIdByPg.set(pgId, id);
      }
      if (r.cabinet_party !== '1') continue;
      const partyId = partyIdByPg.get(Number(r.party_id));
      if (partyId === undefined) continue;
      insertCabParty.run(id, partyId, r.prime_minister === '1' ? 1 : 0, num(r.seats));
    }
    log(`  ParlGov: ${countryIds.size} countries, ${partyIdByPg.size} parties, ${electionIdByPg.size} elections (${nResults} results), ${cabinetIdByPg.size} cabinets`);
    setMeta(db, 'parlgov_imported_at', new Date().toISOString());
  });
}
