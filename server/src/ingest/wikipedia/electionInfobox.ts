/**
 * Results from Wikipedia's election infoboxes ({{Infobox election}}, {{Infobox legislative election}}).
 * Used for countries ParlGov doesn't cover, and for presidential elections everywhere.
 *
 * An article can hold several infoboxes (a general election's presidential and congressional
 * parts), and parameters can share a line, so templates are parsed properly rather than by line.
 */

export interface InfoboxRow {
  /** Party as shown ("Free Peru", or a link's label). */
  party: string | null;
  /** Linked party article, if the party name was a link (or a bare name, which infoboxes link). */
  partyArticle: string | null;
  candidate: string | null;
  share: number | null;
  seats: number | null;
  color: string | null;
}

export interface InfoboxElection {
  kind: 'parliament' | 'presidential';
  /** ISO date if the infobox states one. */
  date: string | null;
  seatsTotal: number | null;
  rows: InfoboxRow[];
}

/**
 * Balanced `{{Infobox election …}}` templates in a wikitext, nested ones included: a general
 * election's box often embeds the presidential and legislative boxes in its `module` parameter.
 */
export function electionTemplates(wikitext: string): string[] {
  return electionTemplateSpans(wikitext).map((t) => t.body);
}

function electionTemplateSpans(wikitext: string): { body: string; start: number; end: number }[] {
  const out: { body: string; start: number; end: number }[] = [];
  const re = /\{\{\s*Infobox\s+(?:legislative\s+)?election\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(wikitext))) {
    let depth = 0;
    for (let i = m.index; i < wikitext.length - 1; i++) {
      if (wikitext[i] === '{' && wikitext[i + 1] === '{') { depth++; i++; }
      else if (wikitext[i] === '}' && wikitext[i + 1] === '}') {
        depth--; i++;
        if (depth === 0) { out.push({ body: wikitext.slice(m.index + 2, i - 1), start: m.index, end: i }); break; }
      }
    }
    re.lastIndex = m.index + 2;
  }
  return out;
}

/** Top-level `key = value` parameters of a template body (nested templates and links kept intact). */
export function templateParams(body: string): Map<string, string> {
  const parts: string[] = [];
  let depthT = 0, depthL = 0, start = 0;
  for (let i = 0; i < body.length; i++) {
    const two = body.slice(i, i + 2);
    if (two === '{{') { depthT++; i++; } else if (two === '}}') { depthT--; i++; }
    else if (two === '[[') { depthL++; i++; } else if (two === ']]') { depthL--; i++; }
    else if (body[i] === '|' && depthT === 0 && depthL === 0) { parts.push(body.slice(start, i)); start = i + 1; }
  }
  parts.push(body.slice(start));
  const out = new Map<string, string>();
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq < 0) continue;
    const key = p.slice(0, eq).trim().toLowerCase().replace(/\s+/g, '_');
    if (key && !out.has(key)) out.set(key, p.slice(eq + 1).trim());
  }
  return out;
}

/** Strip refs, comments, footnotes and formatting; returns the text and the first link target. */
export function cleanValue(raw: string | undefined): { text: string; link: string | null } {
  if (!raw) return { text: '', link: null };
  let s = raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  // Footnote and maintenance templates carry no value; formatting templates keep their text.
  for (let k = 0; k < 4; k++) {
    s = s
      .replace(/\{\{\s*(efn|efn-[a-z]+|refn|ref|sfn|citation needed|cn|note|nb|r)\b[^{}]*\}\}/gi, '')
      .replace(/\{\{\s*(?:nowrap|nobold|small|big|abbr|lang|ill|interlanguage link)\s*\|([^{}|]*)(?:\|[^{}]*)?\}\}/gi, '$1')
      .replace(/\{\{\s*(?:party name with colou?r|party shading|party colou?r|pc)\s*\|([^{}|]*)(?:\|[^{}]*)?\}\}/gi, '$1');
  }
  let link: string | null = null;
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, target: string, label?: string) => {
    if (/^(file|image|category):/i.test(target)) return '';
    link ??= target.trim();
    return (label ?? target).trim();
  });
  s = s.replace(/\{\{[^{}]*\}\}/g, '').replace(/'{2,}/g, '').replace(/\s+/g, ' ').trim();
  return { text: s, link };
}

export function parseNumber(raw: string | undefined): number | null {
  const t = cleanValue(raw).text.replace(/[,   ]/g, '').replace(/%$/, '');
  const m = /^-?\d+(?:\.\d+)?/.exec(t);
  return m ? Number(m[0]) : null;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** "{{Start date|2024|3|24}}", "24 March 2024", "March 24, 2024" → "2024-03-24". */
export function parseElectionDate(raw: string | undefined): string | null {
  if (!raw) return null;
  // Multi-phase elections: the last polling day, when counting starts.
  const range = /\{\{\s*start and end dates\s*\|\s*\d{4}\s*\|\s*\d{1,2}\s*\|\s*\d{1,2}\s*\|\s*(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})/i.exec(raw);
  if (range) return iso(Number(range[1]), Number(range[2]), Number(range[3]));
  const t = /\{\{\s*(?:start[ _]date(?:[ _]and[ _]age)?|dts|date)\s*\|\s*(?:df=y\s*\|\s*)?(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})/i.exec(raw);
  if (t) return iso(Number(t[1]), Number(t[2]), Number(t[3]));
  const text = cleanValue(raw).text.toLowerCase();
  const dmy = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4})/.exec(text);
  if (dmy && MONTHS.includes(dmy[2]!)) return iso(Number(dmy[3]), MONTHS.indexOf(dmy[2]!) + 1, Number(dmy[1]));
  const mdy = /([a-z]+)\s+(\d{1,2}),?\s+(\d{4})/.exec(text);
  if (mdy && MONTHS.includes(mdy[1]!)) return iso(Number(mdy[3]), MONTHS.indexOf(mdy[1]!) + 1, Number(mdy[2]));
  return null;
}

const color = (raw: string | undefined) => {
  const m = /#?([0-9a-f]{6}|[0-9a-f]{3})\b/i.exec(raw ?? '');
  return m ? `#${m[1]!.toLowerCase()}` : null;
};

/** Every election infobox in an article's lead, as results. Boxes with no figures are skipped. */
export function parseElectionInfoboxes(wikitext: string): InfoboxElection[] {
  const out: InfoboxElection[] = [];
  const spans = electionTemplateSpans(wikitext);
  const ownDate = spans.map((s) => { const p = templateParams(s.body); return parseElectionDate(p.get('election_date') ?? p.get('date')); });
  for (const [k, { body, start }] of spans.entries()) {
    const p = templateParams(body);
    // Embedded boxes usually leave the date to the box around them.
    const outer = spans.findLastIndex((o, j) => j < k && o.start < start && o.end > start && ownDate[j]);
    const date = ownDate[k] ?? (outer >= 0 ? ownDate[outer]! : null);
    const rows: InfoboxRow[] = [];
    const typed = /presiden/i.test(p.get('type') ?? '');
    let hasCandidates = false;
    for (let i = 1, gap = 0; i <= 40 && gap < 4; i++) {
      const cand = cleanValue(p.get(`nominee${i}`) ?? p.get(`candidate${i}`));
      const party = cleanValue(p.get(`party${i}`));
      if (!cand.text && !party.text) { gap++; continue; }
      gap = 0;
      if (cand.text) hasCandidates = true;
      const share = parseNumber(p.get(`percentage${i}`) ?? p.get(`pv_pct${i}`));
      const seats = parseNumber(p.get(`seats${i}`) ?? p.get(`seats_after${i}`));
      if (share === null && seats === null) continue;
      // An unlinked party name is still an article title: infoboxes link it automatically.
      const independent = /^(independents?|independent politician|non-partisan|nonpartisan|none|n\/a|—|-)$/i;
      const isIndependent = independent.test(party.text) || independent.test(party.link ?? '');
      const partyArticle = isIndependent ? null : party.link ?? (party.text || null);
      rows.push({
        party: isIndependent ? 'Independent' : party.text || null,
        partyArticle,
        candidate: cand.text || null,
        share: share !== null && share >= 0 && share <= 100 ? share : null,
        seats,
        color: color(p.get(`color${i}`) ?? p.get(`colour${i}`)),
      });
    }
    if (!rows.length) continue;
    // Named candidates make it presidential, unless seats were won: then they are party leaders or
    // chancellor candidates in a parliamentary election (German federal elections, for one).
    const presidential = typed || (hasCandidates && !rows.some((r) => r.seats !== null));
    const total = parseNumber(p.get('seats_for_election')?.replace(/^\D*?(\d)/, '$1'));
    out.push({ kind: presidential ? 'presidential' : 'parliament', date, seatsTotal: presidential ? null : total, rows });
  }
  return out;
}
