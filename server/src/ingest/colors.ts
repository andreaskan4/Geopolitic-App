import type { DatabaseSync } from 'node:sqlite';

/**
 * Fallback colours by ParlGov party family for parties never seen in a poll
 * table (where Wikipedia gives us the party's own colour).
 */
const FAMILY_COLORS: Record<string, string[]> = {
  com: ['#a3001b', '#8b1a1a', '#b22222'], // Communist/Socialist
  soc: ['#e3262f', '#d7263d', '#f0514c', '#c0392b'], // Social democracy
  eco: ['#3aa63a', '#2e8b57', '#57a639'], // Green/Ecologist
  lib: ['#f5b800', '#e6a700', '#ffcc33'], // Liberal
  chr: ['#f08a24', '#e67e22', '#d35400'], // Christian democracy
  con: ['#1f4e9c', '#2c6fbb', '#3d7dd8', '#174a7c'], // Conservative
  agr: ['#2f7d32', '#4c8c2b', '#6b8e23'], // Agrarian
  right: ['#4b2e83', '#5b3a29', '#36454f'], // Right-wing
  spec: ['#8e8e8e', '#7b6f9b', '#a67b5b'], // Special issue
};

export function applyFamilyColors(db: DatabaseSync) {
  // Only parties with a known family. The rest are left without a colour for the info step
  // (Wikidata's party colour) and then applyFallbackColors.
  const rows = (db.prepare(`SELECT id, country_iso3, family FROM parties WHERE color IS NULL AND source <> 'partyfacts' ORDER BY country_iso3, id`).all() as { id: number; country_iso3: string; family: string | null }[])
    .filter((r) => r.family && FAMILY_COLORS[r.family]);
  const used = new Map<string, number>();
  const upd = db.prepare('UPDATE parties SET color = ? WHERE id = ?');
  db.exec('BEGIN IMMEDIATE');
  for (const r of rows) {
    const fam = r.family ?? '';
    const palette = FAMILY_COLORS[fam]!;
    const k = `${r.country_iso3}:${fam}`;
    const i = used.get(k) ?? 0;
    used.set(k, i + 1);
    upd.run(palette[i % palette.length]!, r.id);
  }
  db.exec('COMMIT');
}

/**
 * Last resort, after Wikipedia and Wikidata have had their say: parties still without a colour get
 * distinct ones from a categorical palette, so a chart of several such parties isn't all grey.
 * Presentation only; the party's own colour replaces it whenever a source provides one.
 */
const PALETTE = ['#4e79a7', '#f28e2b', '#59a14f', '#e15759', '#76b7b2', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#8cd17d', '#d37295', '#499894'];
export function applyFallbackColors(db: DatabaseSync) {
  const rows = db.prepare(`
    SELECT p.id, p.country_iso3 FROM parties p
    WHERE p.color IS NULL AND p.name_short NOT LIKE 'Independent%'
    ORDER BY p.country_iso3, (SELECT MAX(r.vote_share) FROM election_results r WHERE r.party_id = p.id) DESC NULLS LAST, p.id`).all() as { id: number; country_iso3: string }[];
  const used = new Map<string, number>();
  const upd = db.prepare('UPDATE parties SET color = ? WHERE id = ?');
  db.exec('BEGIN IMMEDIATE');
  for (const r of rows) {
    const i = used.get(r.country_iso3) ?? 0;
    used.set(r.country_iso3, i + 1);
    upd.run(PALETTE[i % PALETTE.length]!, r.id);
  }
  db.exec('COMMIT');
}
