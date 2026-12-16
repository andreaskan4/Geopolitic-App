import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { CACHE_DIR } from '../config.js';

// Public data services ask automated clients to identify themselves; keep it generic.
export const USER_AGENT = 'GeopoliticsPollViewer/0.1 (self-hosted open-source election dashboard)';

export const DAY = 24 * 3600_000;

interface CachedFetchOptions {
  /** Cache sub-directory under data/cache. */
  dir: string;
  maxAgeMs?: number;
  /** POST body (form-encoded); part of the cache key. */
  form?: Record<string, string>;
  headers?: Record<string, string>;
  /** Reject a response body (e.g. truncated JSON) so it is retried and never cached. */
  validate?: (text: string) => boolean;
  /** For an invalid body: how long the server asks us to wait before retrying (ms), if it says. */
  retryAfter?: (text: string) => number | undefined;
  retries?: number;
  /** Minimum milliseconds between network requests sharing this cache dir. */
  minIntervalMs?: number;
}

const lastRequestAt = new Map<string, number>();
async function throttle(key: string, minIntervalMs: number) {
  const wait = (lastRequestAt.get(key) ?? 0) + minIntervalMs - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequestAt.set(key, Date.now());
}

/** Fetch a URL as text, caching the body on disk. Retries 429/5xx and invalid bodies with backoff. */
export async function cachedText(url: string, opts: CachedFetchOptions): Promise<string> {
  const { dir, maxAgeMs = 7 * DAY, form, headers = {}, validate, retryAfter, retries = 6, minIntervalMs = 0 } = opts;
  const body = form ? new URLSearchParams(form).toString() : undefined;
  const key = createHash('sha1').update(url + (body ?? '')).digest('hex');
  const file = path.join(CACHE_DIR, dir, key);
  try {
    const s = await stat(file);
    if (Date.now() - s.mtimeMs < maxAgeMs) return await readFile(file, 'utf8');
  } catch { /* not cached */ }

  let lastError: unknown;
  let retryAfterMs = 0;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) {
      const wait = Math.max(retryAfterMs, Math.min(60_000, 2000 * 2 ** (attempt - 1)));
      if (wait > 30_000) console.log(`    waiting ${Math.round(wait / 1000)}s for ${new URL(url).host}…`);
      await new Promise((r) => setTimeout(r, wait));
    }
    retryAfterMs = 0;
    await throttle(dir, minIntervalMs);
    try {
      const res = await fetch(url, {
        method: body ? 'POST' : 'GET',
        body,
        headers: {
          'User-Agent': USER_AGENT,
          ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          ...headers,
        },
      });
      if (res.status === 429 || res.status >= 500) {
        const ra = Number(res.headers.get('retry-after'));
        if (Number.isFinite(ra) && ra > 0) retryAfterMs = Math.min(ra * 1000, 600_000);
        else if (retryAfter) retryAfterMs = retryAfter(await res.text().catch(() => '')) ?? 0;
        lastError = new Error(`HTTP ${res.status} for ${url}`);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const text = await res.text();
      if (validate && !validate(text)) {
        retryAfterMs = retryAfter?.(text) ?? 0;
        lastError = new Error(`Invalid response from ${url}: ${text.slice(0, 200)}`);
        continue;
      }
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
      return text;
    } catch (e) {
      lastError = e;
      if (e instanceof Error && /HTTP 4\d\d/.test(e.message) && !/HTTP 429/.test(e.message)) throw e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
