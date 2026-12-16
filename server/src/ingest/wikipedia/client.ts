import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { CACHE_DIR } from '../../config.js';

const API = 'https://en.wikipedia.org/w/api.php';
// Wikimedia asks automated clients to identify themselves; keep it generic.
const USER_AGENT = 'GeopoliticsPollViewer/0.1 (self-hosted open-source election dashboard; https://www.mediawiki.org/wiki/API:Etiquette)';
const MIN_INTERVAL_MS = 400;

let lastRequest = 0;
async function throttle() {
  const wait = lastRequest + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequest = Date.now();
}

export async function apiGet<T>(params: Record<string, string>, { maxAgeMs = 6 * 3600_000 } = {}): Promise<T> {
  const qs = new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params });
  const url = `${API}?${qs}`;
  const key = createHash('sha1').update(url).digest('hex');
  const file = path.join(CACHE_DIR, 'wiki', `${key}.json`);
  try {
    const s = await stat(file);
    if (Date.now() - s.mtimeMs < maxAgeMs) return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch { /* not cached */ }

  for (let attempt = 0; ; attempt++) {
    await throttle();
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Encoding': 'gzip' } });
    if (res.status === 429 || res.status >= 500) {
      if (attempt >= 6) throw new Error(`Wikipedia API ${res.status} for ${params.page ?? params.titles}`);
      const ra = Number(res.headers.get('retry-after'));
      const wait = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 120_000) : Math.min(60_000, 2000 * 2 ** attempt);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    if (!res.ok) throw new Error(`Wikipedia API ${res.status}`);
    const json = (await res.json()) as T & { error?: { code: string; info: string } };
    if (json.error?.code === 'maxlag' && attempt < 4) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(json));
    return json;
  }
}

export interface ParsedPage { title: string; pageid: number; revid: number; html: string }

/** Fetch rendered HTML of a page (follows redirects). Returns null if missing. */
export async function fetchPageHtml(title: string, opts?: { maxAgeMs?: number }): Promise<ParsedPage | null> {
  const json = await apiGet<{ parse?: { title: string; pageid: number; revid: number; text: string }; error?: { code: string } }>(
    { action: 'parse', page: title, prop: 'text|revid', redirects: '1', disableeditsection: '1', disablelimitreport: '1' },
    opts,
  );
  if (!json.parse) return null;
  return { title: json.parse.title, pageid: json.parse.pageid, revid: json.parse.revid, html: json.parse.text };
}

/** Resolve which of the given titles exist (after redirects). Map: requested title -> resolved title. */
export async function resolveTitles(titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const json = await apiGet<{
      query?: {
        normalized?: { from: string; to: string }[];
        redirects?: { from: string; to: string }[];
        pages?: { title: string; missing?: boolean; invalid?: boolean }[];
      };
    }>({ action: 'query', titles: batch.join('|'), redirects: '1' }, { maxAgeMs: 24 * 3600_000 });
    const q = json.query;
    if (!q) continue;
    const norm = new Map((q.normalized ?? []).map((n) => [n.from, n.to]));
    const redir = new Map((q.redirects ?? []).map((n) => [n.from, n.to]));
    const existing = new Set((q.pages ?? []).filter((p) => !p.missing && !p.invalid).map((p) => p.title));
    for (const t of batch) {
      let r = norm.get(t) ?? t;
      r = redir.get(r) ?? r;
      if (existing.has(r)) out.set(t, r);
    }
  }
  return out;
}

export function wikiUrl(title: string): string {
  return `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
}
