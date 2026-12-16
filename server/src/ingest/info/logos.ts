/**
 * Party logos. For every party linked to Wikidata or an English Wikipedia article:
 *  1. the logo image (Wikidata P154: preferred rank, then current, then newest), or
 *  2. the `logo` in the article's party infobox. Most big parties' logos are non-free, so they
 *     live on English Wikipedia rather than Commons and Wikidata can't hold them, or
 *  3. failing that, the article's lead image when its file name looks like a logo or emblem.
 * A small raster thumbnail of the file is downloaded once into data/logos and served by the API,
 * so the site never hotlinks Wikimedia. Files are content-addressed, so parties sharing a logo share a file.
 */
import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { all, setMeta, tx } from '../../db/index.js';
import { LOGO_DIR } from '../../config.js';
import { USER_AGENT } from '../http.js';
import { apiGet } from '../wikipedia/client.js';
import { linkWikidata, type TargetParty } from './parties.js';
import { articleTitle, sparql, values } from './sparql.js';

type Log = (msg: string) => void;

/** File names that say they are a party symbol. */
const SYMBOL_WORD = /logo|emblem|symbol|insignia|\bseal\b|flag|wordmark|icon|coat of arms/i;
/** File names of maps, results charts and photos, which turn up as lead images and even in Wikidata's logo property. */
const NOT_A_LOGO = /\bmaps?\b|results?\b|election|\bby (comune|region|municipalit|constituenc|district|province|county|state)|\bseats?\b|diagram|portrait|photo|founding fathers|\(cropped\)|rally|congress|plakat|poster/i;

/**
 * Whether a file is plausibly a logo. JPEGs are nearly always photos, so they need a symbol word in the name;
 * lead images (not curated as a logo on Wikidata) need a symbol word or to be a drawing (SVG).
 */
export function looksLikeLogo(file: string, fromWikidata: boolean): boolean {
  if (NOT_A_LOGO.test(file)) return false;
  if (/\.(jpe?g|tiff?)$/i.test(file)) return SYMBOL_WORD.test(file);
  return fromWikidata || SYMBOL_WORD.test(file) || /\.svg$/i.test(file);
}
const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const MAX_BYTES = 600_000;
/** Thumbnail width; one of Wikimedia's standard thumbnail steps. */
const WIDTH = 250;

const fileName = (url: string) => decodeURIComponent(url.split('/').pop() ?? '').replace(/_/g, ' ').replace(/^File:/i, '');

/** Wikidata logo per item: preferred rank first, then statements without an end date, then the newest. */
async function wikidataLogos(qids: string[]): Promise<{ logos: Map<string, string>; articles: Map<string, string> }> {
  const logos = new Map<string, string>();
  const articles = new Map<string, string>();
  for (let i = 0; i < qids.length; i += 300) {
    const rows = await sparql(`SELECT ?item ?logo ?rank ?start ?end ?article WHERE {
      VALUES ?item { ${values(qids.slice(i, i + 300))} }
      OPTIONAL { ?item p:P154 ?st. ?st ps:P154 ?logo; wikibase:rank ?rank. OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end } }
      OPTIONAL { ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/> }
    }`);
    const score = (r: Record<string, string>) =>
      [r.rank?.endsWith('PreferredRank') ? 2 : r.rank?.endsWith('DeprecatedRank') ? 0 : 1, r.end ? 0 : 1, r.start ?? ''] as const;
    const best = new Map<string, Record<string, string>>();
    for (const r of rows) {
      const q = r.item!;
      const t = articleTitle(r.article);
      if (t) articles.set(q, t);
      if (!r.logo) continue;
      const cur = best.get(q);
      if (!cur) { best.set(q, r); continue; }
      const [a, b] = [score(r), score(cur)];
      if (a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])))) best.set(q, r);
    }
    for (const [q, r] of best) {
      const f = fileName(r.logo!);
      if (!r.rank?.endsWith('DeprecatedRank') && looksLikeLogo(f, true)) logos.set(q, f);
    }
  }
  return { logos, articles };
}

/** The `logo` (or a logo-like `image`) from each article's infobox. */
async function infoboxLogos(titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const json = await apiGet<{
      query?: {
        normalized?: { from: string; to: string }[]; redirects?: { from: string; to: string }[];
        pages?: { title: string; revisions?: { slots?: { main?: { content?: string } } }[] }[];
      };
    }>({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', rvsection: '0', titles: batch.join('|'), redirects: '1' }, { maxAgeMs: 7 * 24 * 3600_000 });
    const q = json.query;
    if (!q) continue;
    const norm = new Map((q.normalized ?? []).map((n) => [n.from, n.to]));
    const redir = new Map((q.redirects ?? []).map((n) => [n.from, n.to]));
    const text = new Map((q.pages ?? []).map((p) => [p.title, p.revisions?.[0]?.slots?.main?.content ?? '']));
    for (const t of batch) {
      let r = norm.get(t) ?? t;
      r = redir.get(r) ?? r;
      const f = infoboxLogo(text.get(r) ?? '');
      if (f) out.set(t, f);
    }
  }
  return out;
}

/** "| logo = [[File:X logo.svg|200px]]" or "| logo = X logo.svg" → "X logo.svg". */
export function infoboxLogo(wikitext: string): string | undefined {
  const box = /\{\{\s*Infobox[^|}]*(?:party|organi[sz]ation|alliance|coalition)/i.exec(wikitext);
  if (!box) return undefined;
  const body = wikitext.slice(box.index, box.index + 20_000);
  for (const [key, curated] of [['logo', true], ['image', false]] as const) {
    const m = new RegExp(`\\|\\s*${key}\\s*=\\s*([^|\\n}]*(?:\\|[^\\n}\\]]*\\]\\])?)`, 'i').exec(body);
    const raw = m?.[1]?.trim();
    if (!raw) continue;
    const file = (/(?:File|Image):([^|\]]+)/i.exec(raw)?.[1] ?? raw).replace(/_/g, ' ').trim();
    if (!/\.(svg|png|gif|jpe?g|webp)$/i.test(file)) continue;
    if (looksLikeLogo(file, curated)) return file;
  }
  return undefined;
}

/** English Wikipedia lead images (including local, non-Commons files), for titles without a Wikidata logo. */
async function pageImages(titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const json = await apiGet<{
      query?: { normalized?: { from: string; to: string }[]; redirects?: { from: string; to: string }[]; pages?: { title: string; pageimage?: string }[] };
    }>({ action: 'query', prop: 'pageimages', piprop: 'name', pilicense: 'any', titles: batch.join('|'), redirects: '1' }, { maxAgeMs: 7 * 24 * 3600_000 });
    const q = json.query;
    if (!q) continue;
    const norm = new Map((q.normalized ?? []).map((n) => [n.from, n.to]));
    const redir = new Map((q.redirects ?? []).map((n) => [n.from, n.to]));
    const img = new Map((q.pages ?? []).filter((p) => p.pageimage).map((p) => [p.title, p.pageimage!]));
    for (const t of batch) {
      let r = norm.get(t) ?? t;
      r = redir.get(r) ?? r;
      const f = img.get(r);
      if (f && looksLikeLogo(f.replace(/_/g, ' '), false)) out.set(t, f.replace(/_/g, ' '));
    }
  }
  return out;
}

let lastDownload = 0;
/** Download a thumbnail; returns the stored file name, or null if there is no usable image. */
async function download(file: string, log: Log): Promise<string | null> {
  const stem = createHash('sha1').update(file).digest('hex').slice(0, 20);
  for (const ext of Object.values(TYPES)) if (existsSync(path.join(LOGO_DIR, `${stem}.${ext}`))) return `${stem}.${ext}`;
  // en.wikipedia's FilePath serves both Commons and local files; with a width it returns a raster thumbnail (never SVG).
  const url = `https://en.wikipedia.org/wiki/Special:FilePath/${encodeURIComponent(file.replace(/ /g, '_'))}?width=${WIDTH}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = lastDownload + 700 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastDownload = Date.now();
    let res: Response;
    try {
      res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, redirect: 'follow' });
    } catch {
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      const ra = Number(res.headers.get('retry-after'));
      const ms = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 120_000) : 5000 * 2 ** attempt;
      if (ms > 20_000) log(`    waiting ${Math.round(ms / 1000)}s for Wikimedia…`);
      await new Promise((r) => setTimeout(r, ms));
      continue;
    }
    if (!res.ok) return null;
    const ext = TYPES[(res.headers.get('content-type') ?? '').split(';')[0]!.trim()];
    if (!ext) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_BYTES) return null;
    await writeFile(path.join(LOGO_DIR, `${stem}.${ext}`), buf);
    return `${stem}.${ext}`;
  }
  return null;
}

export async function ingestLogos(db: DatabaseSync, { only, log = console.log as Log } = {} as { only?: string[]; log?: Log }) {
  await mkdir(LOGO_DIR, { recursive: true });
  let parties = all<TargetParty>(db, 'SELECT id, country_iso3, name, parlgov_id, partyfacts_id, wikipedia_title, wikidata_qid FROM parties ORDER BY id');
  if (only) parties = parties.filter((p) => only.includes(p.country_iso3));
  log(`  ${parties.length} parties`);
  await linkWikidata(db, parties, log);

  const qids = [...new Set(parties.map((p) => p.wikidata_qid).filter((q): q is string => !!q))];
  const { logos, articles } = await wikidataLogos(qids);
  log(`  Wikidata logos: ${logos.size} of ${qids.length} linked parties`);

  // Lead images for parties without a Wikidata logo.
  const titleOf = (p: TargetParty) => (p.wikidata_qid ? articles.get(p.wikidata_qid) : undefined) ?? p.wikipedia_title ?? undefined;
  const needImage = parties.filter((p) => !(p.wikidata_qid && logos.has(p.wikidata_qid)) && titleOf(p));
  const boxes = await infoboxLogos([...new Set(needImage.map((p) => titleOf(p)!))]);
  log(`  Infobox logos: ${boxes.size}`);
  const images = await pageImages([...new Set(needImage.filter((p) => !boxes.has(titleOf(p)!)).map((p) => titleOf(p)!))]);
  log(`  Wikipedia lead images used as logos: ${images.size}`);

  const fileFor = new Map<number, string>();
  for (const p of parties) {
    const t = titleOf(p);
    const f = (p.wikidata_qid ? logos.get(p.wikidata_qid) : undefined) ?? (t ? boxes.get(t) ?? images.get(t) : undefined);
    if (f) fileFor.set(p.id, f);
  }

  const stored = new Map<string, string | null>();
  let n = 0;
  for (const f of new Set(fileFor.values())) {
    if (++n % 100 === 0) log(`  Downloaded ${n}/${new Set(fileFor.values()).size}`);
    stored.set(f, await download(f, log));
  }

  const set = db.prepare('UPDATE parties SET logo_file = ?, logo_source = ? WHERE id = ?');
  tx(db, () => {
    for (const p of parties) {
      const f = fileFor.get(p.id);
      const s = f ? stored.get(f) ?? null : null;
      set.run(s, s ? f! : null, p.id);
    }
  });
  log(`  Logos stored for ${[...fileFor.keys()].filter((id) => stored.get(fileFor.get(id)!)).length} parties`);
  // Remove files no party uses any more (e.g. replaced logos), after a full run only.
  if (!only) {
    const used = new Set(all<{ f: string }>(db, 'SELECT DISTINCT logo_file AS f FROM parties WHERE logo_file IS NOT NULL').map((r) => r.f));
    let removed = 0;
    for (const f of await readdir(LOGO_DIR)) if (!used.has(f)) { await unlink(path.join(LOGO_DIR, f)); removed++; }
    if (removed) log(`  Removed ${removed} unused logo files`);
  }
  setMeta(db, 'logos_imported_at', new Date().toISOString());
}
