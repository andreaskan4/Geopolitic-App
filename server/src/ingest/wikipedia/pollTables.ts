import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { buildGrid, type Grid, type GridCell } from './grid.js';
import { parseFieldworkDate, yearFromHeading } from './dates.js';

export type ColumnKind =
  | 'date' | 'pollster' | 'sample' | 'client' | 'area' | 'mode' | 'margin'
  | 'others' | 'undecided' | 'lead' | 'turnout' | 'skip' | 'party';

export interface ParsedParty {
  /** Column label as shown in the table (often an abbreviation). */
  name: string;
  /** Wikipedia article title linked from the header, usually the full party name. */
  article?: string;
  color?: string;
}

export interface ParsedPoll {
  pollster: string;
  client?: string;
  area?: string;
  startDate: string;
  endDate: string;
  sampleSize?: number;
  values: Record<string, number>;
  others?: number;
  undecided?: number;
  isElection: boolean;
}

export interface ParsedPollTable {
  index: number;
  headingPath: string[];
  parties: ParsedParty[];
  polls: ParsedPoll[];
}

export interface PageParseResult {
  tables: ParsedPollTable[];
  /** Tables chosen as the main national voting-intention series. */
  main: ParsedPollTable[];
}

/** Section headings whose tables are not the national headline series. */
const EXCLUDE_SECTION = /leader|approval|preferred|voting preferences?\b|likelihood|victory|raw data|sympath|direct vote|hypothetical|scenario|seat|projection|constituenc|electorate|by state|by region|by province|sub-?national|regional|second round|run-?off|chancellor|prime minister|favou?rab|coalition|direction|senate|upper house|referendum|graphical|pollsters|reliability|exit poll|demograph|young|by age|by gender|issue|government|cabinet|mayor|district|municipal|local|european parliament|eastern|western|without|with |alternative|banned|ban\b|open to|merger|new party|individual|state|province|provincial|county|london|wales|scotland|england|northern ireland|bavaria|quebec|ontario|aggregat|poll of polls|average|head-to-head|two-way|three-way|primary|primaries|nomination|caucus|party leadership|statewide|swing state|battleground/i;

/** Group headers (upper header rows) whose columns are aggregates, not parties. */
const SKIP_GROUP = /\b(blocs?|coalitions?|seats?|percentage|majority|2pp|2cp|tpp|two[- ]party|two[- ]candidate|seat tally|projection|alliances? total)\b/i;

export function classifyColumn(label: string, group: string): ColumnKind {
  const l = label.toLowerCase().replace(/\s+/g, ' ').trim();
  const g = group.toLowerCase();
  if (SKIP_GROUP.test(g) && !/primary/.test(g)) return 'skip';
  if (!l) return 'skip';
  if (/conducted by/.test(l)) return 'pollster';
  if (/fieldwork|date|period|^when$|released|publication|published|^updated$/.test(l)) return 'date';
  if (/sample|^n$|respondents/.test(l)) return 'sample';
  if (/poll(ing)?\s*(firm|organi[sz]ation|company|agency|source|aggregator)|pollster|^firm$|^agency$|institute|^source$|^polling$|^poll$|conducted|^organi[sz]ation$/.test(l)) return 'pollster';
  if (/client|commission|sponsor|^media$|publisher|^for$|^on behalf/.test(l)) return 'client';
  if (/^area$|^region$|^scope$|^coverage$|^geography$/.test(l)) return 'area';
  if (/mode|method|interview|^type$/.test(l)) return 'mode';
  if (/margin of error|^moe|^±|^error$/.test(l)) return 'margin';
  if (/^lead\b|^margin$|^diff|^gap$|^majority$/.test(l)) return 'lead';
  if (/turnout/.test(l)) return 'turnout';
  if (/^(gov|govt|gov't|opp)\.?( seats)?$|^government$|^opposition$|^(red|blue|left|right|centre|center)( bloc)?$|^total$|^bloc|^(cdx|csx|csx\+|cdx\+)$|^majority$|^seats$|^votes$|^resp(onses|\.)?$|^links?$|^notes?$|^comments?$|^remarks$|^income/.test(l)) return 'skip';
  if (/undecided|don.?t know|^dk|^no party|^none|no answer|^und\.?|refus|^abs\.?|abstain|^blank|^null|no vote|^n\/a|would not vote|^won'?t vote|no preference|^no one|^nobody|not voting|^can'?t say/.test(l)) return 'undecided';
  if (/^oth(er|ers)?\.?$|^others\b|^other\b|^rest\b|^o\/?i$|^o$|^ind(ependents?)?\.?$/.test(l)) return 'others';
  return 'party';
}

/** Parse a vote-share cell: "26%", "28.5", "28,5", "<1", "–" → number | null. */
export function parseShare(text: string): number | null {
  const t = text.replace(/ /g, ' ').trim();
  if (!t || /^[–—\-‒−?*]+/.test(t) && !/^[–—\-‒−]\d/.test(t)) return null;
  if (/^(n\/?a|tbd|tba|did not run|dnr)$/i.test(t)) return null;
  if (/^<\s*[\d.,]+/.test(t)) {
    const v = parseFloat(t.replace(/^<\s*/, '').replace(',', '.'));
    return Number.isFinite(v) ? Math.max(0, v / 2) : null;
  }
  const m = t.match(/^\d+(?:[.,]\d+)?/);
  if (!m) return null;
  const v = parseFloat(m[0].replace(',', '.'));
  if (!Number.isFinite(v) || v < 0) return null;
  return v;
}

/** "2,010" / "2.010" / "1 016" / "~1000" → integer. */
export function parseSample(text: string): number | undefined {
  const t = text.replace(/ /g, ' ').trim();
  const m = t.match(/\d{1,3}(?:[ ,.]\d{3})+|\d+/);
  if (!m) return undefined;
  const n = parseInt(m[0].replace(/[ ,.]/g, ''), 10);
  return Number.isFinite(n) && n > 0 && n < 50_000_000 ? n : undefined;
}

const ELECTION_ROW = /\b(elections?|results?|referendum)\b/i;

interface ColumnInfo { kind: ColumnKind; label: string; group: string; color?: string; article?: string }

const looksNumeric = (t: string) => /^[<~]?\d+([.,]\d+)?\s*%?$/.test(t.trim());

function isHeaderRow(row: GridCell[]): boolean {
  // Header rows: every cell is a <th>, or an empty colour bar <td>, and no numeric data.
  return row.every((c) => c.isHeader || !c.text) && !row.some((c) => !c.isHeader && looksNumeric(c.text));
}

export function analyseHeader(grid: Grid): { headerRows: number; columns: ColumnInfo[] } {
  let headerRows = 0;
  while (headerRows < grid.length && headerRows < 7 && isHeaderRow(grid[headerRows]!)) headerRows++;
  const width = grid[0]?.length ?? 0;
  const columns: ColumnInfo[] = [];
  for (let c = 0; c < width; c++) {
    const texts: string[] = [];
    let color: string | undefined;
    let article: string | undefined;
    for (let r = 0; r < headerRows; r++) {
      const cell = grid[r]![c]!;
      if (cell.text && texts[texts.length - 1] !== cell.text) texts.push(cell.text);
      if (cell.text && cell.colspan === 1 && cell.linkTitle) article = cell.linkTitle;
      // Party colour bar: an (almost) empty single-column header cell with a background.
      if (cell.background && cell.colspan === 1 && (!cell.text || cell.text.length <= 3)) color = cell.background;
    }
    // "PPLE ↑ MFP": an arrow note naming the party's predecessor.
    const label = (texts[texts.length - 1] ?? '').replace(/\s*↑.*$/, '');
    const group = texts.length > 1 ? texts.slice(0, -1).join(' / ') : '';
    columns.push({ kind: classifyColumn(label, group), label, group, color, article });
  }
  return { headerRows, columns };
}

/**
 * Labels for a run of party columns covered by one data cell (coalitions):
 * e.g. ODS | KDU–ČSL | TOP 09 under group "SPOLU" → "SPOLU".
 */
function runLabel(cols: ColumnInfo[]): string {
  if (cols.length === 1) return cols[0]!.label;
  const groups = cols.map((c) => c.group.split(' / ').pop() ?? '');
  if (groups[0] && groups.every((g) => g === groups[0]) && !/parties|party|polling/i.test(groups[0])) return groups[0];
  return cols.map((c) => c.label).join('/');
}

/** Parse one wikitable as a poll table; returns null if it doesn't look like one. */
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

export function parsePollTable($: CheerioAPI, table: Element, opts: { contextYear?: number; defaultYear?: number; index: number; headingPath: string[] }): ParsedPollTable | null {
  const grid = buildGrid($, table);
  if (grid.length < 3) return null;
  const { headerRows, columns } = analyseHeader(grid);
  if (headerRows === 0) return null;
  const dateCol = columns.findIndex((c) => c.kind === 'date');
  const pollsterCol = columns.findIndex((c) => c.kind === 'pollster');
  if (dateCol < 0 || pollsterCol < 0) return null;
  const sampleCol = columns.findIndex((c) => c.kind === 'sample');
  const clientCol = columns.findIndex((c) => c.kind === 'client');
  const areaCol = columns.findIndex((c) => c.kind === 'area');
  const othersCol = columns.findIndex((c) => c.kind === 'others');
  const undecidedCols = columns.map((c, i) => (c.kind === 'undecided' ? i : -1)).filter((i) => i >= 0);
  let partyCols = columns.map((c, i) => (c.kind === 'party' ? i : -1)).filter((i) => i >= 0);
  // Icon/metadata columns lack a colour bar; if most party columns have one, drop the rest.
  const colored = partyCols.filter((i) => columns[i]!.color);
  if (colored.length >= 2 && colored.length >= partyCols.length * 0.6) partyCols = colored;
  if (partyCols.length < 2) return null;

  const width = columns.length;
  const polls: ParsedPoll[] = [];
  const partyMeta = new Map<string, ParsedParty>();
  let year = opts.contextYear ?? opts.defaultYear;
  let prevEnd: string | undefined;
  const today = new Date().toISOString().slice(0, 10);
  let rejected = 0;

  for (let r = headerRows; r < grid.length; r++) {
    const row = grid[r]!;
    // Event/annotation rows span most of the table.
    const widest = Math.max(...row.map((c) => c.colspan));
    if (widest >= Math.max(4, width * 0.5)) continue;
    if (isHeaderRow(row)) continue; // repeated header rows
    const pollsterText = row[pollsterCol]!.text;
    const dateText = row[dateCol]!.text;
    const isElection = (ELECTION_ROW.test(pollsterText) && !/exit|poll|cooperative/i.test(pollsterText))
      || (ELECTION_ROW.test(dateText) && !/poll/i.test(dateText));
    // Election rows like "2021 federal election | 26 Sep" carry their year in the label.
    const labelYear = isElection && !/\b(19|20)\d{2}\b/.test(dateText) ? pollsterText.match(/\b(19|20)\d{2}\b/)?.[0] : undefined;
    let range = parseFieldworkDate(dateText, labelYear ? parseInt(labelYear, 10) : year);
    if (!range) continue;
    const explicitYear = /\b(19|20)\d{2}\b/.test(dateText) || labelYear !== undefined;
    if (!explicitYear && year !== undefined) {
      // Tables run newest-first: a jump forward in time (or into the future) means
      // we crossed a year boundary without the table saying so.
      const tooLate = (prevEnd && daysBetween(prevEnd, range.end) > 60) || (!isElection && daysBetween(today, range.end) > 2);
      if (tooLate) range = parseFieldworkDate(dateText, year - 1) ?? range;
    }
    if (!isElection) {
      year = parseInt(range.end.slice(0, 4), 10);
      prevEnd = range.end;
    }

    // Group adjacent party columns covered by the same cell (coalition values).
    const values: Record<string, number> = {};
    let bad = false;
    for (let k = 0; k < partyCols.length; ) {
      const pc = partyCols[k]!;
      const cell = row[pc]!;
      const run = [pc];
      while (k + run.length < partyCols.length) {
        const next = partyCols[k + run.length]!;
        // Same origin cell in adjacent columns of one row ⇒ a colspan.
        const adjacent = next === run[run.length - 1]! + 1;
        if (adjacent && cell.originId !== 0 && row[next]!.originId === cell.originId) run.push(next);
        else break;
      }
      k += run.length;
      const v = parseShare(cell.text);
      if (v === null) continue;
      if (v > 100) { bad = true; break; }
      const cols = run.map((i) => columns[i]!);
      const label = runLabel(cols);
      values[label] = (values[label] ?? 0) + v;
      if (!partyMeta.has(label)) {
        partyMeta.set(label, {
          name: label,
          article: run.length === 1 ? cols[0]!.article : undefined,
          color: cols[0]!.color,
        });
      }
    }
    if (bad) { rejected++; continue; }
    const nVals = Object.keys(values).length;
    if (nVals < 2) continue;
    const sum = Object.values(values).reduce((a, b) => a + b, 0);
    if (sum > 130 || sum < 15) { rejected++; continue; }
    const others = othersCol >= 0 ? parseShare(row[othersCol]!.text) ?? undefined : undefined;
    const undec = undecidedCols.map((i) => parseShare(row[i]!.text)).filter((v): v is number => v !== null);
    polls.push({
      pollster: cleanPollster(pollsterText) || 'Unknown',
      client: clientCol >= 0 ? emptyToUndef(row[clientCol]!.text) : undefined,
      area: areaCol >= 0 ? emptyToUndef(row[areaCol]!.text) : undefined,
      startDate: range.start,
      endDate: range.end,
      sampleSize: sampleCol >= 0 && !isElection ? parseSample(row[sampleCol]!.text) : undefined,
      values,
      others,
      undecided: undec.length ? undec.reduce((a, b) => a + b, 0) : undefined,
      isElection,
    });
  }
  if (polls.length === 0) return null;
  if (rejected > polls.length) return null; // probably seat projections etc.
  const parties = [...partyMeta.values()];
  if (parties.length < 2) return null;
  return { index: opts.index, headingPath: opts.headingPath, parties, polls };
}

function emptyToUndef(s: string): string | undefined {
  const t = s.trim();
  return t && !/^(n\/a|–|—|-)$/i.test(t) ? t : undefined;
}

function cleanPollster(s: string): string {
  return s.replace(/\s+/g, ' ').replace(/\s*\(.*?\)\s*$/, (m) => (m.length > 25 ? '' : m)).trim();
}

/** Walk a parsed Wikipedia page, returning every poll table with its heading path. */
export function parsePollPage(html: string, opts: { defaultYear?: number } = {}): PageParseResult {
  const $ = cheerio.load(html);
  const tables: ParsedPollTable[] = [];
  const path: string[] = [];
  let index = 0;
  $('div.mw-heading, h2, h3, h4, table.wikitable').each((_, el) => {
    const $e = $(el);
    if (el.tagName === 'div' || /^h[2-4]$/.test(el.tagName)) {
      // Avoid double-counting <hN> inside a .mw-heading wrapper.
      if (/^h[2-4]$/.test(el.tagName) && $e.parent().is('div.mw-heading')) return;
      const h = el.tagName === 'div' ? $e.find('h2, h3, h4').first() : $e;
      const level = parseInt((h.prop('tagName') as string | undefined)?.slice(1) ?? '2', 10);
      const text = h.text().replace(/\[edit.*$/i, '').trim();
      path.length = Math.max(0, level - 2);
      path[level - 2] = text;
      return;
    }
    // Skip tables nested inside other tables, infoboxes or navboxes.
    if ($e.parents('table').length > 0) return;
    const headingPath = path.filter(Boolean);
    const contextYear = [...headingPath].reverse().map(yearFromHeading).find((y) => y !== undefined);
    const t = parsePollTable($, el, { contextYear, defaultYear: opts.defaultYear, index: index++, headingPath });
    if (t) tables.push(t);
  });
  return { tables, main: selectMainTables(tables) };
}

function jaccard(a: string[], b: string[]): number {
  const A = new Set(a.map((x) => x.toLowerCase()));
  const B = new Set(b.map((x) => x.toLowerCase()));
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter || 1);
}

/** Headings that are just time periods or generic "poll results" labels. */
const NEUTRAL_HEADING = /^((19|20)\d{2}(\s*[–-]\s*((19|20)?\d{2}))?|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(19|20)\d{2}.*|.*\b(19|20)\d{2}\s*[–-]\s*(19|20)?\d{2,4}.*|(since|after|before|from|until|pre|post)[- ].*|polls?|opinion polls?|opinion polling|voting intentions?|national( polls?)?|nationwide( polls?)?( polling)?|poll results|national poll results|nationwide opinion polls?|party vote|party polling|vote share|polling|results|first round|1st round|national-level|nationwide polling|polls by party|poll results by party|party|parties|individual polls|national voting intention|federal|general|legislative|parliamentary|list vote|proportional|list)$/i;

/** Headings that explicitly say they hold vote shares win over an exclusion ("Seats and vote share projections"). */
const VOTE_HEADING = /vote share|voting intention|party vote|preferred party|party polling/i;
const eligible = (t: ParsedPollTable) => !t.headingPath.some((h) => EXCLUDE_SECTION.test(h) && !NEUTRAL_HEADING.test(h) && !VOTE_HEADING.test(h));

/** Choose the national voting-intention series: first eligible table + its siblings. */
export function selectMainTables(tables: ParsedPollTable[]): ParsedPollTable[] {
  const score = (t: ParsedPollTable) => t.polls.filter((p) => !p.isElection).length;
  const candidates = tables.filter(eligible);
  // Prefer the first substantial table; fall back to the largest eligible one.
  const first = candidates.find((t) => score(t) >= 5) ?? [...candidates].sort((a, b) => score(b) - score(a))[0];
  if (!first) return [];
  const out = [first];
  for (const t of candidates) {
    if (t === first || t.index < first.index) continue;
    // Siblings: same top section, sub-headings are only periods.
    if (t.headingPath[0] !== first.headingPath[0]) continue;
    const diffAt = t.headingPath.findIndex((h, i) => h !== first.headingPath[i]);
    const sub = diffAt < 0 ? [] : t.headingPath.slice(diffAt);
    if (!sub.every((h) => NEUTRAL_HEADING.test(h))) continue;
    if (jaccard(t.parties.map((p) => p.name), first.parties.map((p) => p.name)) < 0.35) continue;
    out.push(t);
  }
  return out;
}
