/**
 * Minimal Wikidata SPARQL client. Defaults to QLever (https://qlever.dev), a fast public
 * Wikidata endpoint that answers whole-party membership queries in seconds; the official
 * query service times out on large parties. Override with GEO_SPARQL_ENDPOINT.
 */
import { cachedText, DAY } from '../http.js';

export const SPARQL_ENDPOINT = process.env.GEO_SPARQL_ENDPOINT ?? 'https://qlever.dev/api/wikidata';

const PREFIXES = `PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX p: <http://www.wikidata.org/prop/>
PREFIX ps: <http://www.wikidata.org/prop/statement/>
PREFIX pq: <http://www.wikidata.org/prop/qualifier/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX schema: <http://schema.org/>
PREFIX wikibase: <http://wikiba.se/ontology#>
`;

export type Binding = Record<string, string>;

const ENTITY = 'http://www.wikidata.org/entity/';

/** Run a query; returns rows of plain strings, with entity URIs shortened to QIDs. */
export async function sparql(query: string, { maxAgeMs = 7 * DAY } = {}): Promise<Binding[]> {
  const text = await cachedText(SPARQL_ENDPOINT, {
    dir: 'sparql',
    maxAgeMs,
    minIntervalMs: 1000,
    form: { query: PREFIXES + query },
    headers: { Accept: 'application/sparql-results+json' },
    validate: (t) => {
      try { return Array.isArray(JSON.parse(t)?.results?.bindings); } catch { return false; }
    },
    // QLever meters query time per client per hour and says when to come back ("retry in 320s").
    retryAfter: (t) => {
      const m = /retry in (\d+)\s*s/i.exec(t);
      return m ? (Number(m[1]) + 5) * 1000 : undefined;
    },
  });
  const json = JSON.parse(text) as { results: { bindings: Record<string, { type: string; value: string }>[] } };
  return json.results.bindings.map((b) => {
    const row: Binding = {};
    for (const [k, v] of Object.entries(b)) row[k] = v.type === 'uri' && v.value.startsWith(ENTITY) ? v.value.slice(ENTITY.length) : v.value;
    return row;
  });
}

export const values = (qids: Iterable<string>) => [...qids].map((q) => `wd:${q}`).join(' ');

/** "2021-09-26T00:00:00Z" → "2021-09-26"; Wikidata uses -01-01 for year precision, which we keep. */
export const wdDate = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : undefined);

/** Commons file URL → a small thumbnail URL. */
export function commonsThumb(url: string | undefined, width = 160): string | undefined {
  if (!url) return undefined;
  const name = decodeURIComponent(url.split('/').pop() ?? '').replace(/ /g, '_');
  if (!name) return undefined;
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name)}?width=${width}`;
}

/** "https://en.wikipedia.org/wiki/Alternative_for_Germany" → "Alternative for Germany". */
export function articleTitle(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const m = /\/wiki\/(.+)$/.exec(url);
  return m ? decodeURIComponent(m[1]!).replace(/_/g, ' ') : undefined;
}
