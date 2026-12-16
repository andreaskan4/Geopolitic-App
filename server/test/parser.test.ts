import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { parseFieldworkDate, yearFromHeading } from '../src/ingest/wikipedia/dates.js';
import { buildGrid } from '../src/ingest/wikipedia/grid.js';
import { classifyColumn, parsePollPage, parseSample, parseShare } from '../src/ingest/wikipedia/pollTables.js';

describe('parseFieldworkDate', () => {
  it.each([
    ['4–7 Dec 2026', undefined, '2026-12-04', '2026-12-07'],
    ['29 Aug – 1 Sep 2025', undefined, '2025-08-29', '2025-09-01'],
    ['28 Dec 2025 – 3 Jan 2026', undefined, '2025-12-28', '2026-01-03'],
    ['28 Dec – 3 Jan 2026', undefined, '2025-12-28', '2026-01-03'],
    ['Dec 4–7, 2026', undefined, '2026-12-04', '2026-12-07'],
    ['December 4, 2026', undefined, '2026-12-04', '2026-12-04'],
    ['31 Dec', 2025, '2025-12-31', '2025-12-31'],
    ['6–7 Dec', 2026, '2026-12-06', '2026-12-07'],
    ['August 2026', undefined, '2026-08-01', '2026-08-31'],
    ['2026-12-01', undefined, '2026-12-01', '2026-12-01'],
    ['01.12.2026 – 04.12.2026', undefined, '2026-12-01', '2026-12-04'],
    ['13 – 24 May 2026', undefined, '2026-05-13', '2026-05-24'],
    // ASCII hyphens as range separators (Indonesian, South Korean pages)
    ['30 December 2023 - 6 January 2024', undefined, '2023-12-30', '2024-01-06'],
    ['4-9 February 2024', undefined, '2024-02-04', '2024-02-09'],
    ['30 Mar-2 Apr 2024', undefined, '2024-03-30', '2024-04-02'],
  ])('%s', (raw, ctx, start, end) => {
    expect(parseFieldworkDate(raw, ctx)).toEqual({ start, end });
  });

  it('returns null for text without a usable date', () => {
    expect(parseFieldworkDate('2026 election results')).toBeNull();
    expect(parseFieldworkDate('')).toBeNull();
    expect(parseFieldworkDate('31 Feb 2026')).toBeNull();
    expect(parseFieldworkDate('5 Dec')).toBeNull(); // no year, no context
  });

  it('reads years from headings', () => {
    expect(yearFromHeading('2026')).toBe(2026);
    expect(yearFromHeading('2025–2026')).toBe(2026);
    expect(yearFromHeading('Poll results')).toBeUndefined();
  });
});

describe('cell parsers', () => {
  it('parses vote shares', () => {
    expect(parseShare('26%')).toBe(26);
    expect(parseShare('28.5')).toBe(28.5);
    expect(parseShare('28,5')).toBe(28.5);
    expect(parseShare('33.0 134')).toBe(33); // share + seats in one cell
    expect(parseShare('<1')).toBe(0.5);
    expect(parseShare('–')).toBeNull();
    expect(parseShare('—N/a')).toBeNull();
    expect(parseShare('N/A')).toBeNull();
    expect(parseShare('')).toBeNull();
  });

  it('parses sample sizes with any thousands separator', () => {
    expect(parseSample('2,010')).toBe(2010);
    expect(parseSample('2.010')).toBe(2010);
    expect(parseSample('1 016')).toBe(1016);
    expect(parseSample('~1000')).toBe(1000);
    expect(parseSample('–')).toBeUndefined();
  });

  it('classifies columns', () => {
    expect(classifyColumn('Fieldwork date', '')).toBe('date');
    expect(classifyColumn('Date(s) conducted', '')).toBe('date');
    expect(classifyColumn('Polling firm', '')).toBe('pollster');
    expect(classifyColumn('Pollster', '')).toBe('pollster');
    expect(classifyColumn('Sample size', '')).toBe('sample');
    expect(classifyColumn('Lead', '')).toBe('lead');
    expect(classifyColumn('Others', '')).toBe('others');
    expect(classifyColumn("Don't know", '')).toBe('undecided');
    expect(classifyColumn('Gov.', '')).toBe('skip');
    expect(classifyColumn('Opp.', '')).toBe('skip');
    expect(classifyColumn('Red', 'Blocs')).toBe('skip');
    expect(classifyColumn('Red-Green', 'Blocs / Percentage')).toBe('skip');
    expect(classifyColumn('ALP', 'Primary vote')).toBe('party');
    expect(classifyColumn('ALP', '2PP vote')).toBe('skip');
    // Real party labels that look like metadata words must survive.
    expect(classifyColumn('Ref', '')).toBe('party');
    expect(classifyColumn('Union', '')).toBe('party');
  });
});

describe('buildGrid', () => {
  it('expands rowspan and colspan', () => {
    const $ = cheerio.load(`<table>
      <tr><th rowspan="2">A</th><th colspan="2">B</th></tr>
      <tr><th>B1</th><th>B2</th></tr>
      <tr><td>1</td><td colspan="2">2</td></tr>
    </table>`);
    const g = buildGrid($, $('table').get(0)!);
    expect(g.map((r) => r.map((c) => c.text))).toEqual([['A', 'B', 'B'], ['A', 'B1', 'B2'], ['1', '2', '2']]);
    expect(g[1]![0]!.spanned).toBe(true);
    expect(g[2]![1]!.originId).toBe(g[2]![2]!.originId);
  });

  it('drops footnote markers from cell text', () => {
    const $ = cheerio.load('<table><tr><td>INSA<sup class="reference">[2]</sup></td></tr></table>');
    expect(buildGrid($, $('table').get(0)!)[0]![0]!.text).toBe('INSA');
  });
});

const colour = (c: string) => `<th style="background:${c};"></th>`;

/** A table shaped like Wikipedia's national polling tables. */
const PAGE = `
<div class="mw-heading mw-heading2"><h2>Opinion polls</h2></div>
<div class="mw-heading mw-heading3"><h3>2026</h3></div>
<table class="wikitable">
  <tr><th rowspan="2">Polling firm</th><th rowspan="2">Fieldwork date</th><th rowspan="2">Sample size</th>
      <th><a href="/wiki/Alpha_Party" title="Alpha Party (Testland)">ALP</a></th><th>BET</th><th>GAM</th><th>DEL</th>
      <th rowspan="2">Others</th><th rowspan="2">Lead</th><th rowspan="2">Gov.</th></tr>
  <tr>${colour('#ff0000')}${colour('#0000ff')}${colour('#00aa00')}${colour('#999900')}</tr>
  <tr><td>Pollster A<sup class="reference">[1]</sup></td><td>4–7 Dec</td><td>2,010</td><td>30</td><td>25</td><td>20</td><td>15</td><td>10</td><td>5</td><td>55</td></tr>
  <tr><td colspan="11">Party BET elects a new leader</td></tr>
  <tr><td>Pollster B</td><td>1–3 Jan</td><td>1.016</td><td>31</td><td>24</td><td colspan="2">36</td><td>9</td><td>7</td><td>55</td></tr>
  <tr><td>2025 general election</td><td>14 Dec</td><td>–</td><td>28</td><td>27</td><td>21</td><td>14</td><td>10</td><td>1</td><td>55</td></tr>
</table>
<div class="mw-heading mw-heading2"><h2>Leadership approval</h2></div>
<table class="wikitable">
  <tr><th>Polling firm</th><th>Fieldwork date</th><th>Smith</th><th>Jones</th></tr>
  <tr><td>Pollster A</td><td>4 Dec 2026</td><td>40</td><td>35</td></tr>
  <tr><td>Pollster A</td><td>4 Nov 2026</td><td>41</td><td>34</td></tr>
</table>`;

describe('parsePollPage', () => {
  const res = parsePollPage(PAGE, { defaultYear: 2026 });
  const main = res.main[0]!;

  it('finds the national table and skips leadership polls', () => {
    expect(res.tables).toHaveLength(2);
    expect(res.main).toHaveLength(1);
    expect(main.headingPath).toEqual(['Opinion polls', '2026']);
  });

  it('reads parties, colours and linked articles; ignores aggregate columns', () => {
    expect(main.parties.map((p) => p.name)).toEqual(['ALP', 'BET', 'GAM', 'DEL', 'GAM/DEL']);
    expect(main.parties[0]).toMatchObject({ color: '#ff0000', article: 'Alpha Party (Testland)' });
    expect(main.polls[0]!.values).not.toHaveProperty('Gov.');
  });

  it('parses polls, skips event rows and marks election baselines', () => {
    expect(main.polls).toHaveLength(3);
    const [a, b, e] = main.polls;
    expect(a).toMatchObject({ pollster: 'Pollster A', startDate: '2026-12-04', endDate: '2026-12-07', sampleSize: 2010, others: 10, isElection: false });
    expect(a!.values).toEqual({ ALP: 30, BET: 25, GAM: 20, DEL: 15 });
    // A value spanning two party columns is a joint list.
    expect(b!.values).toEqual({ ALP: 31, BET: 24, 'GAM/DEL': 36 });
    expect(b!.sampleSize).toBe(1016);
    // The election row takes its year from its label, not the table context.
    expect(e).toMatchObject({ isElection: true, endDate: '2025-12-14', sampleSize: undefined });
  });

  it('rolls the year back when a newest-first table crosses New Year without saying so', () => {
    // "1–3 Jan" under a 2026 heading after a December 2026 row would be in the future.
    expect(main.polls[1]!.endDate.slice(0, 4)).toBe('2026');
    const html = PAGE.replace('4–7 Dec', '4–7 Feb').replace('1–3 Jan', '20–23 Dec');
    const t = parsePollPage(html, { defaultYear: 2026 }).main[0]!;
    expect(t.polls[0]!.endDate).toBe('2026-02-07');
    expect(t.polls[1]!.endDate).toBe('2025-12-23');
  });
});

describe('parsePollPage: headings and labels on smaller countries\' pages', () => {
  const table = (heading: string, firstParty = 'PPLE ↑ MFP') => `
<div class="mw-heading mw-heading2"><h2>Opinion polls</h2></div>
<div class="mw-heading mw-heading3"><h3>${heading}</h3></div>
<table class="wikitable">
  <tr><th>Fieldwork date(s)</th><th>Polling firm</th><th>Sample</th><th>${firstParty}</th><th>PTP</th><th>BJT</th></tr>
  <tr><td>23–27 January 2026</td><td>NIDA</td><td>2,500</td><td>34.2%</td><td>16.2%</td><td>22.6%</td></tr>
  <tr><td>20–23 January 2026</td><td>Suan Dusit</td><td>2,269</td><td>33.1%</td><td>20.8%</td><td>16.6%</td></tr>
</table>`;

  it('treats "Preferred party polls" and "Party polling …" as vote intention, not leader preference', () => {
    expect(parsePollPage(table('Preferred party polls')).main).toHaveLength(1);
    expect(parsePollPage(table('Party polling after primaries')).main).toHaveLength(1);
    expect(parsePollPage(table('Preferred prime minister polls')).main).toHaveLength(0);
  });

  it('skips provincial tables', () => {
    expect(parsePollPage(table('Provincial polls')).main).toHaveLength(0);
  });

  it('drops a predecessor note ("↑ MFP") from the party label', () => {
    expect(parsePollPage(table('Preferred party polls')).main[0]!.parties.map((p) => p.name)).toEqual(['PPLE', 'PTP', 'BJT']);
  });
});
